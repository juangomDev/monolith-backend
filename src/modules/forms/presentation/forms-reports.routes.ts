import type { FastifyInstance } from 'fastify';
import type { AuthHooks } from '../../../infrastructure/http/auth.hooks.js';
import { parseOrThrow } from '../../../infrastructure/http/validation.js';
import type { FormsReportsUseCases } from '../application/forms-reports.use-cases.js';
import { formIdOrSlugParamsSchema, reportPeriodQuerySchema } from './forms.schemas.js';

export interface FormsReportRoutesDeps {
  reportsUseCases: FormsReportsUseCases;
  authHooks: AuthHooks;
}

export function registerFormsReportRoutes(
  app: FastifyInstance,
  deps: FormsReportRoutesDeps
): void {
  const auth = [deps.authHooks.authenticate];
  const sec: ReadonlyArray<Record<string, readonly string[]>> = [{ bearerAuth: [] }, { apiKeyAuth: [] }];

  app.get(
    '/api/v1/forms/reports/overview',
    {
      preHandler: auth,
      schema: {
        tags: ['Forms Reports'],
        summary: 'Consolidado analítico mensual/anual de formularios visibles',
        security: sec,
      },
    },
    async (request, reply) => {
      const query = parseOrThrow(reportPeriodQuerySchema, request.query ?? {});
      const overview = await deps.reportsUseCases.getOverview(query, request.principal!);
      return reply.status(200).send(overview);
    }
  );

  app.get(
    '/api/v1/forms/:id/report',
    {
      preHandler: auth,
      schema: {
        tags: ['Forms Reports'],
        summary: 'Reporte analítico completo de un formulario',
        security: sec,
      },
    },
    async (request, reply) => {
      const params = parseOrThrow(formIdOrSlugParamsSchema, request.params);
      const query = parseOrThrow(reportPeriodQuerySchema, request.query ?? {});
      const report = await deps.reportsUseCases.getFormReport(params.id, query, request.principal!);
      return reply.status(200).send(report);
    }
  );
}
