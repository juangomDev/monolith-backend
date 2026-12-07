import type { FastifyInstance } from 'fastify';
import { AppError } from '../../../core/domain/errors/app-error.js';
import type { AuthHooks } from '../../../infrastructure/http/auth.hooks.js';
import { parseOrThrow } from '../../../infrastructure/http/validation.js';
import type { TablesUseCases } from '../application/tables.use-cases.js';
import { hasDynamicTableFilters } from '../domain/table-filter.js';
import {
  bulkAuthTablesBodySchema,
  bulkDeleteTablesBodySchema,
  bulkMoveTablesBodySchema,
  listTablesQuerySchema,
  renameTableBodySchema,
  tableIdParamsSchema,
  tableShortCodeParamsSchema,
  updateTableMetadataBodySchema,
} from './tables.schemas.js';

export interface TablesRoutesDeps {
  useCases: TablesUseCases;
  authHooks: AuthHooks;
}

export function registerTablesRoutes(app: FastifyInstance, deps: TablesRoutesDeps): void {
  const auth = [deps.authHooks.authenticate];
  const sec: ReadonlyArray<Record<string, readonly string[]>> = [{ bearerAuth: [] }, { apiKeyAuth: [] }];

  app.get(
    '/t/:short_code',
    {
      preHandler: [deps.authHooks.authenticateOptional],
      schema: { tags: ['Tables'], summary: 'Consulta paginada, filtrada o descarga pública/restringida de tabla' },
    },
    async (request, reply) => {
      const params = parseOrThrow(tableShortCodeParamsSchema, request.params);
      const query = (request.query as Record<string, unknown>) ?? {};

      if (query.download === 'true') {
        const { record, stream, isPrivate } = await deps.useCases.getPublicDownload(
          params.short_code,
          request.principal
        );
        const lower = record.storagePath.toLowerCase();
        const contentType = lower.endsWith('.csv')
          ? 'text/csv; charset=utf-8'
          : lower.endsWith('.json')
            ? 'application/json'
            : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

        reply.header('Content-Type', contentType);
        reply.header(
          'Cache-Control',
          isPrivate ? 'private, max-age=60, must-revalidate' : 'public, max-age=60, must-revalidate'
        );
        reply.header(
          'Content-Disposition',
          `attachment; filename="${encodeURIComponent(record.tableName)}"`
        );
        return reply.send(stream);
      }

      const isPaginated = query.page !== undefined || query.limit !== undefined;
      const hasFilters = hasDynamicTableFilters(query);

      if (query.format === 'rows') {
        const page = Math.max(1, parseInt(String(query.page ?? '1'), 10) || 1);
        const limit = isPaginated
          ? Math.min(5000, Math.max(1, parseInt(String(query.limit ?? '100'), 10) || 100))
          : 5000;
        const { payload, isPrivate } = await deps.useCases.getPublicDataPaginated(
          params.short_code,
          page,
          limit,
          query,
          request.principal
        );
        reply.header(
          'Cache-Control',
          isPrivate ? 'private, max-age=60, must-revalidate' : 'public, max-age=60, must-revalidate'
        );
        return reply.status(200).send(payload.data);
      }

      const acceptsGzip = Boolean(request.headers['accept-encoding']?.includes('gzip'));
      if ((query.raw === 'true' && !hasFilters) || (acceptsGzip && !isPaginated && !hasFilters)) {
        const precalc = await deps.useCases.getPrecalcGzip(params.short_code, request.principal);
        if (precalc) {
          reply.header('Content-Type', 'application/json');
          reply.header('Content-Encoding', 'gzip');
          reply.header(
            'Cache-Control',
            precalc.isPrivate
              ? 'private, max-age=60, must-revalidate'
              : query.v
                ? 'public, max-age=31536000, immutable'
                : 'public, max-age=60, must-revalidate'
          );
          return reply.send(precalc.stream);
        }
      }

      const page = Math.max(1, parseInt(String(query.page ?? '1'), 10) || 1);
      const defaultLimit = hasFilters && query.limit === undefined ? 5000 : 100;
      const maxLimit = hasFilters ? 5000 : 500;
      const limit = Math.min(
        maxLimit,
        Math.max(1, parseInt(String(query.limit ?? defaultLimit), 10) || defaultLimit)
      );

      const { payload, isPrivate } = await deps.useCases.getPublicDataPaginated(
        params.short_code,
        page,
        limit,
        query,
        request.principal
      );
      reply.header(
        'Cache-Control',
        isPrivate ? 'private, max-age=60, must-revalidate' : 'public, max-age=60, must-revalidate'
      );
      return reply.status(200).send(payload);
    }
  );

  app.get(
    '/tables',
    {
      preHandler: auth,
      schema: { tags: ['Tables'], summary: 'Listar tablas visibles paginadas', security: sec },
    },
    async (request, reply) => {
      const query = parseOrThrow(listTablesQuerySchema, request.query ?? {});
      const result = await deps.useCases.listTables(query, request.principal!);
      return reply.status(200).send(result);
    }
  );

  app.post(
    '/tables',
    {
      preHandler: auth,
      schema: { tags: ['Tables'], summary: 'Subir archivo tabular (.csv, .xlsx, .json)', security: sec },
    },
    async (request, reply) => {
      if (!request.isMultipart()) {
        throw AppError.badRequest('Debe adjuntar un archivo en el campo multipart.');
      }
      const file = await request.file();
      if (!file) throw AppError.badRequest('Debe adjuntar un archivo de tabla.');
      const buffer = await file.toBuffer();
      if (file.file.truncated) {
        throw AppError.payloadTooLarge('El archivo de tabla supera el tamaño máximo permitido.');
      }
      const fieldFolder = (file.fields?.folderId as { value?: string } | undefined)?.value;
      const folderId = fieldFolder || (request.query as { folderId?: string })?.folderId;
      const result = await deps.useCases.saveTable(
        { buffer, filename: file.filename, mimetype: file.mimetype, folderId },
        request.principal!,
        request.ip
      );
      return reply.status(201).send(result);
    }
  );

  app.patch(
    '/tables/bulk-auth',
    {
      preHandler: [deps.authHooks.authenticate, deps.authHooks.requireHumanAdmin],
      schema: {
        tags: ['Tables'],
        summary: 'Activar o desactivar requireAuth en bloque por carpeta o lista de tablas (solo ADMIN)',
        security: sec,
      },
    },
    async (request, reply) => {
      const body = parseOrThrow(bulkAuthTablesBodySchema, request.body);
      const result = await deps.useCases.bulkUpdateAuth(body, request.principal!, request.ip);
      return reply.status(200).send(result);
    }
  );

  app.patch(
    '/tables/:id',
    {
      preHandler: auth,
      schema: { tags: ['Tables'], summary: 'Renombrar tabla', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(tableIdParamsSchema, request.params);
      const body = parseOrThrow(renameTableBodySchema, request.body);
      const result = await deps.useCases.renameTable(
        params.id,
        body.tableName,
        request.principal!,
        request.ip
      );
      return reply.status(200).send(result);
    }
  );

  app.patch(
    '/tables/:id/metadata',
    {
      preHandler: auth,
      schema: { tags: ['Tables'], summary: 'Actualizar ficha técnica de tabla', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(tableIdParamsSchema, request.params);
      const body = parseOrThrow(updateTableMetadataBodySchema, request.body);
      const result = await deps.useCases.updateMetadata(
        params.id,
        body,
        request.principal!,
        request.ip
      );
      return reply.status(200).send(result);
    }
  );

  app.put(
    '/tables/:id',
    {
      preHandler: auth,
      schema: { tags: ['Tables'], summary: 'Reemplazo en caliente (Hot-Swap) de tabla', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(tableIdParamsSchema, request.params);
      if (!request.isMultipart()) {
        throw AppError.badRequest('Debe adjuntar un archivo en el campo multipart.');
      }
      const file = await request.file();
      if (!file) throw AppError.badRequest('Debe adjuntar un archivo para el reemplazo.');
      const buffer = await file.toBuffer();
      if (file.file.truncated) {
        throw AppError.payloadTooLarge('El archivo supera el tamaño máximo permitido.');
      }
      const result = await deps.useCases.replaceTable(
        params.id,
        { buffer, filename: file.filename, mimetype: file.mimetype },
        request.principal!,
        request.ip
      );
      return reply.status(200).send(result);
    }
  );

  app.delete(
    '/tables/:id',
    {
      preHandler: auth,
      schema: { tags: ['Tables'], summary: 'Eliminar tabla', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(tableIdParamsSchema, request.params);
      await deps.useCases.deleteTable(params.id, request.principal!, request.ip);
      return reply.status(204).send();
    }
  );

  app.post(
    '/tables/bulk-delete',
    {
      preHandler: auth,
      schema: { tags: ['Tables'], summary: 'Eliminación masiva de tablas (máx. 50)', security: sec },
    },
    async (request, reply) => {
      const body = parseOrThrow(bulkDeleteTablesBodySchema, request.body);
      const result = await deps.useCases.bulkDelete(body.ids, request.principal!, request.ip);
      return reply.status(200).send(result);
    }
  );

  app.post(
    '/tables/bulk-move',
    {
      preHandler: auth,
      schema: { tags: ['Tables'], summary: 'Movimiento masivo de tablas (máx. 50)', security: sec },
    },
    async (request, reply) => {
      const body = parseOrThrow(bulkMoveTablesBodySchema, request.body);
      const result = await deps.useCases.bulkMove(
        body.ids,
        body.targetFolderId,
        request.principal!,
        request.ip
      );
      return reply.status(200).send(result);
    }
  );
}
