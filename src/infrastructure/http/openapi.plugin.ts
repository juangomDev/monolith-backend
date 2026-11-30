import swagger from '@fastify/swagger';
import scalarApiReference from '@scalar/fastify-api-reference';
import type { FastifyInstance } from 'fastify';
import type { EnvConfig } from '../../core/config/env.js';

export async function registerOpenApi(
  app: FastifyInstance,
  env: Pick<EnvConfig, 'PORT' | 'PUBLIC_BASE_URL'>
): Promise<void> {
  const serverUrl =
    env.PUBLIC_BASE_URL && env.PUBLIC_BASE_URL.trim().length > 0
      ? env.PUBLIC_BASE_URL.replace(/\/$/, '')
      : `http://localhost:${env.PORT}`;

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Monolith Backend API',
        description:
          'API REST Modular (Clean Architecture) para gestión multimedia, tablas dinámicas, PDFs, formularios, analítica, notificaciones SSE y chat IA.',
        version: '2.0.0',
      },
      servers: [{ url: serverUrl, description: 'Servidor activo' }],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
          },
          apiKeyAuth: {
            type: 'apiKey',
            in: 'header',
            name: 'x-api-key',
          },
        },
      },
    },
  });

  app.get(
    '/docs/json',
    {
      schema: { hide: true },
    },
    async () => app.swagger()
  );

  await app.register(scalarApiReference, {
    routePrefix: '/docs',
    configuration: {
      theme: 'default',
      spec: { url: '/docs/json' },
    },
  });
}
