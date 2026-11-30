import type { FastifyInstance } from 'fastify';
import type { HealthCheckPort } from '../../core/ports/system.ports.js';

export function registerHealthRoutes(app: FastifyInstance, healthCheck: HealthCheckPort): void {
  app.get(
    '/',
    {
      schema: {
        tags: ['System'],
        summary: 'Root service status',
      },
    },
    async () => ({
      service: 'monolith-backend',
      version: '2.0.0',
      status: 'ok',
    })
  );

  app.get(
    '/health',
    {
      schema: {
        tags: ['System'],
        summary: 'Health check de disponibilidad y base de datos',
      },
    },
    async (_request, reply) => {
      const db = await healthCheck.checkDatabase();
      const status = db.healthy ? 'ok' : 'degraded';
      return reply.status(db.healthy ? 200 : 503).send({
        status,
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
        database: {
          status: db.healthy ? 'connected' : 'disconnected',
          driver: db.driver,
          latencyMs: db.latencyMs,
        },
      });
    }
  );
}
