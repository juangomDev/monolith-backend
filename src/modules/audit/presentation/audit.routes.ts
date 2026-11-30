import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuthHooks } from '../../../infrastructure/http/auth.hooks.js';
import { parseOrThrow } from '../../../infrastructure/http/validation.js';
import type { AuditUseCases } from '../application/audit.use-cases.js';

const auditFilterQuerySchema = z.object({
  action: z.string().trim().max(60).optional(),
  resourceType: z.string().trim().max(40).optional(),
  folderId: z.string().uuid().optional(),
  actorId: z.string().uuid().optional(),
  from: z.string().trim().max(40).optional(),
  to: z.string().trim().max(40).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const auditExportQuerySchema = auditFilterQuerySchema.extend({
  format: z.enum(['csv', 'xlsx']).optional().default('csv'),
});

export interface AuditRoutesDeps {
  useCases: AuditUseCases;
  authHooks: AuthHooks;
}

export function registerAuditRoutes(app: FastifyInstance, deps: AuditRoutesDeps): void {
  const preHandler = [
    deps.authHooks.authenticate,
    deps.authHooks.requireRoles(['ADMIN', 'MANAGER']),
  ];
  const sec = [{ bearerAuth: [] }];

  app.get(
    '/api/v1/audit-logs',
    {
      preHandler,
      schema: { tags: ['Audit'], summary: 'Consultar bitácora de auditoría con aislamiento por espacio', security: sec },
    },
    async (request, reply) => {
      const query = parseOrThrow(auditFilterQuerySchema, request.query ?? {});
      const result = await deps.useCases.listLogs(request.principal!, query);
      return reply.status(200).send(result);
    }
  );

  app.get(
    '/api/v1/audit-logs/export',
    {
      preHandler,
      schema: { tags: ['Audit'], summary: 'Exportar bitácora de auditoría (CSV/XLSX sanitizado)', security: sec },
    },
    async (request, reply) => {
      const query = parseOrThrow(auditExportQuerySchema, request.query ?? {});
      const { buffer, contentType, filename } = await deps.useCases.exportLogs(
        request.principal!,
        query,
        query.format
      );
      reply.header('Content-Type', contentType);
      reply.header('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
      return reply.send(buffer);
    }
  );
}
