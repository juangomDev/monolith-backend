import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import sensible from '@fastify/sensible';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { AppContainer } from './infrastructure/container/create-container.js';
import { buildCorsOriginValidator } from './infrastructure/http/cors.js';
import { registerErrorHandler } from './infrastructure/http/error-handler.js';
import { registerOpenApi } from './infrastructure/http/openapi.plugin.js';
import { registerRateLimit } from './infrastructure/http/rate-limit.plugin.js';
import { registerAllRoutes } from './infrastructure/http/register-routes.js';

export async function buildApp(container: AppContainer): Promise<FastifyInstance> {
  const rawTrustProxy = container.env.TRUST_PROXY;
  const trustProxy =
    typeof rawTrustProxy === 'number'
      ? (_address: string, hop: number) => hop <= rawTrustProxy
      : rawTrustProxy;

  const app = Fastify({
    loggerInstance: container.logger as unknown as FastifyBaseLogger,
    trustProxy,
    bodyLimit: 10 * 1024 * 1024,
  });

  await app.register(helmet, {
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });

  const isOriginAllowed = buildCorsOriginValidator(container.env);
  await app.register(cors, {
    credentials: true,
    origin: (origin, cb) => {
      if (isOriginAllowed(origin)) {
        cb(null, true);
      } else {
        cb(null, false);
      }
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-API-Key',
      'X-Refresh-Token',
      'Accept',
      'Origin',
      // Requeridas por el cliente SSE fetch + ReadableStream (gestor-multimedia / ruralidad)
      'Cache-Control',
      'Last-Event-ID',
    ],
  });

  await app.register(cookie);
  await app.register(sensible);
  await app.register(multipart, {
    limits: {
      fileSize: 55 * 1024 * 1024,
      files: 1,
      fields: 20,
    },
  });

  if (container.env.NODE_ENV !== 'test') {
    await registerRateLimit(app, {
      env: container.env,
      tokenService: container.tokenService,
      findApiClientByHash: (hash) => container.repos.apiKeysRepo.findByKeyHash(hash),
    });
  }

  await registerOpenApi(app, container.env);
  registerErrorHandler(app, container.env.NODE_ENV);
  registerAllRoutes(app, container);

  app.addHook('onClose', async () => {
    await container.dispose();
  });

  return app;
}
