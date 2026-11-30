import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { EnvConfig } from '../../core/config/env.js';
import type { TokenServicePort } from '../../core/ports/security.ports.js';
import type { AuthApiClientLookupRecord } from './auth.hooks.js';

export interface RateLimitDeps {
  env: Pick<EnvConfig, 'RATE_LIMIT_MAX' | 'RATE_LIMIT_WINDOW_MS'>;
  tokenService: TokenServicePort;
  findApiClientByHash: (keyHash: string) => Promise<AuthApiClientLookupRecord | null>;
}

export async function registerRateLimit(app: FastifyInstance, deps: RateLimitDeps): Promise<void> {
  const resolveApiClient = async (req: FastifyRequest): Promise<AuthApiClientLookupRecord | null> => {
    const raw = req.headers['x-api-key'];
    const apiKey = Array.isArray(raw) ? raw[0] : raw;
    if (!apiKey) return null;
    const hash = deps.tokenService.hashOpaqueToken(apiKey.trim());
    return deps.findApiClientByHash(hash);
  };

  await app.register(rateLimit, {
    global: true,
    timeWindow: deps.env.RATE_LIMIT_WINDOW_MS,
    max: async (req: FastifyRequest) => {
      const client = await resolveApiClient(req);
      if (client && client.isActive && client.rateLimit > 0) {
        return client.rateLimit;
      }
      return deps.env.RATE_LIMIT_MAX;
    },
    keyGenerator: async (req: FastifyRequest) => {
      const client = await resolveApiClient(req);
      if (client && client.isActive) {
        return `apikey:${client.id}`;
      }
      return req.ip;
    },
    errorResponseBuilder: (_req, context) => ({
      type: 'https://httpstatuses.com/429',
      title: 'Too Many Requests',
      status: 429,
      detail: `Límite de peticiones excedido. Intenta nuevamente en ${context.after}.`,
      code: 'RATE_LIMIT_EXCEEDED',
    }),
  });
}
