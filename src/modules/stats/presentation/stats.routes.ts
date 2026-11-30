import type { FastifyInstance } from 'fastify';
import type { AuthHooks } from '../../../infrastructure/http/auth.hooks.js';
import type { StatsUseCases } from '../application/stats.use-cases.js';

export interface StatsRoutesDeps {
  useCases: StatsUseCases;
  authHooks: AuthHooks;
}

export function registerStatsRoutes(app: FastifyInstance, deps: StatsRoutesDeps): void {
  app.get(
    '/api/v1/stats/storage',
    {
      preHandler: [deps.authHooks.authenticate],
      schema: {
        tags: ['Stats'],
        summary: 'Métricas de almacenamiento BD y disco (cacheadas 30s)',
        security: [{ bearerAuth: [] }, { apiKeyAuth: [] }],
      },
    },
    async (request, reply) => {
      const result = await deps.useCases.getStorageStats(request.principal!);
      return reply.status(200).send(result);
    }
  );
}
