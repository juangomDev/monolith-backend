import type { FastifyInstance } from 'fastify';
import { AppError } from '../../../core/domain/errors/app-error.js';
import type { AuthHooks } from '../../../infrastructure/http/auth.hooks.js';
import { parseOrThrow } from '../../../infrastructure/http/validation.js';
import type { ImagesUseCases } from '../application/images.use-cases.js';
import {
  bulkDeleteImagesBodySchema,
  bulkMoveImagesBodySchema,
  imageIdParamsSchema,
  imageShortCodeParamsSchema,
  listImagesQuerySchema,
  renameImageBodySchema,
  updateImageMetadataBodySchema,
} from './images.schemas.js';

export interface ImagesRoutesDeps {
  useCases: ImagesUseCases;
  authHooks: AuthHooks;
}

export function registerImagesRoutes(app: FastifyInstance, deps: ImagesRoutesDeps): void {
  const auth = [deps.authHooks.authenticate];
  const sec: ReadonlyArray<Record<string, readonly string[]>> = [{ bearerAuth: [] }, { apiKeyAuth: [] }];

  app.get(
    '/i/:short_code',
    {
      schema: { tags: ['Images'], summary: 'Entrega pública de imagen por shortCode' },
    },
    async (request, reply) => {
      const params = parseOrThrow(imageShortCodeParamsSchema, request.params);
      const query = (request.query as { variant?: 'thumb' | 'original'; download?: string; v?: string }) ?? {};
      const result = await deps.useCases.getPublicImage(params.short_code, query.variant);

      const cacheControl = result.isPrivate
        ? 'private, max-age=60, must-revalidate'
        : query.v
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=60, must-revalidate';

      reply.header('Content-Type', result.mimeType);
      reply.header('Cache-Control', cacheControl);
      if (query.download === 'true' || query.download === '1') {
        reply.header(
          'Content-Disposition',
          `attachment; filename="${encodeURIComponent(result.record.originalName)}"`
        );
      }
      if (result.mimeType === 'image/svg+xml') {
        reply.header('Content-Security-Policy', "default-src 'none'");
      }
      return reply.send(result.stream);
    }
  );

  app.get(
    '/api/v1/images',
    {
      preHandler: auth,
      schema: { tags: ['Images'], summary: 'Listar imágenes visibles paginadas', security: sec },
    },
    async (request, reply) => {
      const query = parseOrThrow(listImagesQuerySchema, request.query ?? {});
      const result = await deps.useCases.listImages(query, request.principal!);
      return reply.status(200).send(result);
    }
  );

  app.post(
    '/api/v1/images',
    {
      preHandler: auth,
      schema: { tags: ['Images'], summary: 'Subir nueva imagen multipart', security: sec },
    },
    async (request, reply) => {
      if (!request.isMultipart()) {
        throw AppError.badRequest('Debe adjuntar un archivo de imagen multipart.');
      }
      const file = await request.file();
      if (!file) throw AppError.badRequest('Debe adjuntar un archivo de imagen.');
      const buffer = await file.toBuffer();
      if (file.file.truncated) {
        throw AppError.payloadTooLarge('La imagen supera el tamaño máximo permitido.');
      }
      const fieldFolder = (file.fields?.folderId as { value?: string } | undefined)?.value;
      const folderId = fieldFolder || (request.query as { folderId?: string })?.folderId;
      const result = await deps.useCases.saveImage(
        { buffer, originalName: file.filename, folderId },
        request.principal!,
        request.ip
      );
      return reply.status(201).send(result);
    }
  );

  app.patch(
    '/api/v1/images/:id',
    {
      preHandler: auth,
      schema: { tags: ['Images'], summary: 'Renombrar imagen', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(imageIdParamsSchema, request.params);
      const body = parseOrThrow(renameImageBodySchema, request.body);
      const result = await deps.useCases.renameImage(
        params.id,
        body.originalName,
        request.principal!,
        request.ip
      );
      return reply.status(200).send(result);
    }
  );

  app.patch(
    '/api/v1/images/:id/metadata',
    {
      preHandler: auth,
      schema: { tags: ['Images'], summary: 'Actualizar metadatos de imagen', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(imageIdParamsSchema, request.params);
      const body = parseOrThrow(updateImageMetadataBodySchema, request.body);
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
    '/api/v1/images/:id',
    {
      preHandler: auth,
      schema: { tags: ['Images'], summary: 'Reemplazar archivo de imagen (Hot-Swap)', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(imageIdParamsSchema, request.params);
      if (!request.isMultipart()) {
        throw AppError.badRequest('Debe adjuntar un archivo de imagen multipart.');
      }
      const file = await request.file();
      if (!file) throw AppError.badRequest('Debe adjuntar un archivo de imagen.');
      const buffer = await file.toBuffer();
      if (file.file.truncated) {
        throw AppError.payloadTooLarge('La imagen supera el tamaño máximo permitido.');
      }
      const result = await deps.useCases.replaceImage(
        params.id,
        { buffer, originalName: file.filename },
        request.principal!,
        request.ip
      );
      return reply.status(200).send(result);
    }
  );

  app.delete(
    '/api/v1/images/:id',
    {
      preHandler: auth,
      schema: { tags: ['Images'], summary: 'Eliminar imagen', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(imageIdParamsSchema, request.params);
      await deps.useCases.deleteImage(params.id, request.principal!, request.ip);
      return reply.status(204).send();
    }
  );

  app.post(
    '/api/v1/images/bulk-delete',
    {
      preHandler: auth,
      schema: { tags: ['Images'], summary: 'Eliminación masiva de imágenes (máx. 50)', security: sec },
    },
    async (request, reply) => {
      const body = parseOrThrow(bulkDeleteImagesBodySchema, request.body);
      const result = await deps.useCases.bulkDelete(body.ids, request.principal!, request.ip);
      return reply.status(200).send(result);
    }
  );

  app.post(
    '/api/v1/images/bulk-move',
    {
      preHandler: auth,
      schema: { tags: ['Images'], summary: 'Movimiento masivo de imágenes (máx. 50)', security: sec },
    },
    async (request, reply) => {
      const body = parseOrThrow(bulkMoveImagesBodySchema, request.body);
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
