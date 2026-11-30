import type { FastifyInstance } from 'fastify';
import type { AuthHooks } from '../../../infrastructure/http/auth.hooks.js';
import { parseOrThrow } from '../../../infrastructure/http/validation.js';
import type { FormsEntriesUseCases } from '../application/forms-entries.use-cases.js';
import type { FormsReportsUseCases } from '../application/forms-reports.use-cases.js';
import type { FormsUseCases } from '../application/forms.use-cases.js';
import { registerFormsReportRoutes } from './forms-reports.routes.js';
import {
  createFormBodySchema,
  exportEntriesQuerySchema,
  formIdOrSlugParamsSchema,
  formSlugParamsSchema,
  formUuidParamsSchema,
  listEntriesQuerySchema,
  listFormsQuerySchema,
  resolveEntryBodySchema,
  updateFormBodySchema,
} from './forms.schemas.js';

export interface FormsRoutesDeps {
  formsUseCases: FormsUseCases;
  entriesUseCases: FormsEntriesUseCases;
  reportsUseCases: FormsReportsUseCases;
  authHooks: AuthHooks;
}

export function registerFormsRoutes(app: FastifyInstance, deps: FormsRoutesDeps): void {
  const auth = [deps.authHooks.authenticate];
  const sec: ReadonlyArray<Record<string, readonly string[]>> = [{ bearerAuth: [] }, { apiKeyAuth: [] }];

  app.post(
    '/api/v1/public/forms/:slug/entries',
    {
      config: { rateLimit: { max: 60, timeWindow: 60_000 } },
      schema: { tags: ['Forms'], summary: 'Envío público de solicitud a un formulario' },
    },
    async (request, reply) => {
      const params = parseOrThrow(formSlugParamsSchema, request.params);
      const result = await deps.entriesUseCases.submitPublicEntry(
        params.slug,
        request.body,
        request.ip
      );
      return reply.status(201).send(result);
    }
  );

  app.post(
    '/api/v1/forms',
    {
      preHandler: auth,
      schema: { tags: ['Forms'], summary: 'Crear definición de formulario con tabla viva', security: sec },
    },
    async (request, reply) => {
      const body = parseOrThrow(createFormBodySchema, request.body);
      const form = await deps.formsUseCases.createForm(body, request.principal!, request.ip);
      return reply.status(201).send(form);
    }
  );

  app.get(
    '/api/v1/forms',
    {
      preHandler: auth,
      schema: { tags: ['Forms'], summary: 'Listar formularios visibles', security: sec },
    },
    async (request, reply) => {
      const query = parseOrThrow(listFormsQuerySchema, request.query ?? {});
      const result = await deps.formsUseCases.listForms(query, request.principal!);
      return reply.status(200).send(result);
    }
  );

  registerFormsReportRoutes(app, {
    reportsUseCases: deps.reportsUseCases,
    authHooks: deps.authHooks,
  });

  app.get(
    '/api/v1/forms/entries/:id',
    {
      preHandler: auth,
      schema: { tags: ['Forms'], summary: 'Detalle de una entrada de formulario', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(formUuidParamsSchema, request.params);
      const entry = await deps.entriesUseCases.getEntry(params.id, request.principal!);
      return reply.status(200).send(entry);
    }
  );

  app.delete(
    '/api/v1/forms/entries/:id',
    {
      preHandler: auth,
      schema: { tags: ['Forms'], summary: 'Eliminar entrada de formulario', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(formUuidParamsSchema, request.params);
      const result = await deps.entriesUseCases.deleteEntry(
        params.id,
        request.principal!,
        request.ip
      );
      return reply.status(200).send(result);
    }
  );

  app.patch(
    '/api/v1/forms/entries/:id/resolve',
    {
      preHandler: auth,
      schema: { tags: ['Forms'], summary: 'Resolución única atómica (Write-Once)', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(formUuidParamsSchema, request.params);
      const body = parseOrThrow(resolveEntryBodySchema, request.body);
      const updated = await deps.entriesUseCases.resolveEntry(
        params.id,
        body,
        request.principal!,
        request.ip
      );
      return reply.status(200).send(updated);
    }
  );

  app.post(
    '/api/v1/forms/entries/:id/dispatch',
    {
      preHandler: auth,
      schema: { tags: ['Forms'], summary: 'Despachar webhook externo para una entrada (requiere EDIT)', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(formUuidParamsSchema, request.params);
      const result = await deps.entriesUseCases.dispatchEntry(
        params.id,
        request.principal!,
        request.ip
      );
      return reply.status(200).send(result);
    }
  );

  app.get(
    '/api/v1/forms/:id',
    {
      preHandler: auth,
      schema: { tags: ['Forms'], summary: 'Obtener formulario por UUID o slug', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(formIdOrSlugParamsSchema, request.params);
      const form = await deps.formsUseCases.getForm(params.id, request.principal!);
      return reply.status(200).send(form);
    }
  );

  app.patch(
    '/api/v1/forms/:id',
    {
      preHandler: auth,
      schema: { tags: ['Forms'], summary: 'Actualizar configuración de formulario', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(formUuidParamsSchema, request.params);
      const body = parseOrThrow(updateFormBodySchema, request.body);
      const updated = await deps.formsUseCases.updateForm(
        params.id,
        body,
        request.principal!,
        request.ip
      );
      return reply.status(200).send(updated);
    }
  );

  app.delete(
    '/api/v1/forms/:id',
    {
      preHandler: auth,
      schema: { tags: ['Forms'], summary: 'Eliminar formulario y tabla vinculada', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(formUuidParamsSchema, request.params);
      const result = await deps.formsUseCases.deleteForm(
        params.id,
        request.principal!,
        request.ip
      );
      return reply.status(200).send(result);
    }
  );

  app.get(
    '/api/v1/forms/:id/entries',
    {
      preHandler: auth,
      schema: { tags: ['Forms'], summary: 'Listar entradas de un formulario (máx. 200)', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(formUuidParamsSchema, request.params);
      const query = parseOrThrow(listEntriesQuerySchema, request.query ?? {});
      const result = await deps.entriesUseCases.listEntries(params.id, query, request.principal!);
      return reply.status(200).send(result);
    }
  );

  app.get(
    '/api/v1/forms/:id/export',
    {
      preHandler: auth,
      schema: { tags: ['Forms'], summary: 'Exportar entradas de formulario (CSV o XLSX)', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(formUuidParamsSchema, request.params);
      const query = parseOrThrow(exportEntriesQuerySchema, request.query ?? {});
      const { buffer, contentType, filename } = await deps.entriesUseCases.exportEntries(
        params.id,
        query,
        request.principal!
      );
      reply.header('Content-Type', contentType);
      reply.header('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
      return reply.send(buffer);
    }
  );
}
