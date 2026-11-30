import type { FastifyInstance } from 'fastify';
import { AppError } from '../../../core/domain/errors/app-error.js';
import type { AuthHooks } from '../../../infrastructure/http/auth.hooks.js';
import { parseOrThrow } from '../../../infrastructure/http/validation.js';
import type { MoveResourceUseCase } from '../../folders/application/move-resource.use-case.js';
import type { PdfsUseCases } from '../application/pdfs.use-cases.js';
import {
  bulkDeletePdfsBodySchema,
  bulkMovePdfsBodySchema,
  listPdfsQuerySchema,
  movePdfBodySchema,
  pdfIdParamsSchema,
  pdfShortCodeParamsSchema,
  renamePdfBodySchema,
  updatePdfMetadataBodySchema,
} from './pdfs.schemas.js';

export interface PdfsRoutesDeps {
  useCases: PdfsUseCases;
  moveResourceUseCase: MoveResourceUseCase;
  authHooks: AuthHooks;
}

export function registerPdfsRoutes(app: FastifyInstance, deps: PdfsRoutesDeps): void {
  const auth = [deps.authHooks.authenticate];
  const sec: ReadonlyArray<Record<string, readonly string[]>> = [{ bearerAuth: [] }, { apiKeyAuth: [] }];

  app.get(
    '/p/:short_code',
    {
      schema: { tags: ['PDFs'], summary: 'Entrega pública de PDF (inline, descarga o texto extraído)' },
    },
    async (request, reply) => {
      const params = parseOrThrow(pdfShortCodeParamsSchema, request.params);
      const query = (request.query as { download?: string; format?: string; page?: string; v?: string }) ?? {};

      if (query.format === 'text') {
        const { artifact, isPrivate } = await deps.useCases.getPublicTextArtifact(params.short_code);
        reply.header(
          'Cache-Control',
          isPrivate ? 'private, max-age=60, must-revalidate' : 'public, max-age=60, must-revalidate'
        );
        if (query.page) {
          const pageNum = parseInt(query.page, 10);
          const found = artifact.pages.find((p) => p.pageNumber === pageNum);
          if (!found) throw AppError.notFound(`Página ${pageNum} no encontrada.`, 'PAGE_NOT_FOUND');
          return reply.status(200).send({ ...artifact, pages: [found] });
        }
        return reply.status(200).send(artifact);
      }

      const { record, stream, isPrivate } = await deps.useCases.getPublicPdfDownload(params.short_code);
      const cacheControl = isPrivate
        ? 'private, max-age=60, must-revalidate'
        : query.v
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=60, must-revalidate';

      reply.removeHeader('X-Frame-Options');
      reply.header('Content-Type', 'application/pdf');
      reply.header('Cache-Control', cacheControl);
      reply.header('Cross-Origin-Resource-Policy', 'cross-origin');
      reply.header('Content-Security-Policy', 'frame-ancestors *');
      const disp = query.download === 'true' ? 'attachment' : 'inline';
      reply.header(
        'Content-Disposition',
        `${disp}; filename="${encodeURIComponent(record.originalName)}"`
      );
      return reply.send(stream);
    }
  );

  app.get(
    '/api/v1/pdfs',
    {
      preHandler: auth,
      schema: { tags: ['PDFs'], summary: 'Listar documentos PDF visibles', security: sec },
    },
    async (request, reply) => {
      const query = parseOrThrow(listPdfsQuerySchema, request.query ?? {});
      const result = await deps.useCases.listPdfs(query, request.principal!);
      return reply.status(200).send(result);
    }
  );

  app.post(
    '/api/v1/pdfs',
    {
      preHandler: auth,
      schema: { tags: ['PDFs'], summary: 'Subir documento PDF multipart', security: sec },
    },
    async (request, reply) => {
      if (!request.isMultipart()) {
        throw AppError.badRequest('Debe adjuntar un archivo PDF en el campo multipart.');
      }
      const file = await request.file();
      if (!file) throw AppError.badRequest('Debe adjuntar un archivo PDF.');
      const buffer = await file.toBuffer();
      if (file.file.truncated) {
        throw AppError.payloadTooLarge('El archivo PDF supera el tamaño máximo de 50 MB.');
      }
      const fieldFolder = (file.fields?.folderId as { value?: string } | undefined)?.value;
      const folderId = fieldFolder || (request.query as { folderId?: string })?.folderId;
      const result = await deps.useCases.uploadPdf(
        { buffer, filename: file.filename, folderId },
        request.principal!,
        request.ip
      );
      return reply.status(201).send(result);
    }
  );

  app.patch(
    '/api/v1/pdfs/:id',
    {
      preHandler: auth,
      schema: { tags: ['PDFs'], summary: 'Renombrar PDF', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(pdfIdParamsSchema, request.params);
      const body = parseOrThrow(renamePdfBodySchema, request.body);
      const result = await deps.useCases.renamePdf(
        params.id,
        body.originalName,
        request.principal!,
        request.ip
      );
      return reply.status(200).send(result);
    }
  );

  app.put(
    '/api/v1/pdfs/:id',
    {
      preHandler: auth,
      schema: { tags: ['PDFs'], summary: 'Reemplazo en caliente (Hot-Swap) de PDF', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(pdfIdParamsSchema, request.params);
      if (!request.isMultipart()) {
        throw AppError.badRequest('Debe adjuntar un archivo PDF en el campo multipart.');
      }
      const file = await request.file();
      if (!file) throw AppError.badRequest('Debe adjuntar un archivo PDF para reemplazo.');
      const buffer = await file.toBuffer();
      if (file.file.truncated) {
        throw AppError.payloadTooLarge('El archivo PDF supera el tamaño máximo de 50 MB.');
      }
      const result = await deps.useCases.replacePdf(
        params.id,
        { buffer, filename: file.filename },
        request.principal!,
        request.ip
      );
      return reply.status(200).send(result);
    }
  );

  app.patch(
    '/api/v1/pdfs/:id/metadata',
    {
      preHandler: auth,
      schema: { tags: ['PDFs'], summary: 'Actualizar ficha técnica del PDF', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(pdfIdParamsSchema, request.params);
      const body = parseOrThrow(updatePdfMetadataBodySchema, request.body);
      const result = await deps.useCases.updateMetadata(
        params.id,
        body,
        request.principal!,
        request.ip
      );
      return reply.status(200).send(result);
    }
  );

  app.delete(
    '/api/v1/pdfs/:id',
    {
      preHandler: auth,
      schema: { tags: ['PDFs'], summary: 'Eliminar documento PDF', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(pdfIdParamsSchema, request.params);
      const result = await deps.useCases.deletePdf(params.id, request.principal!, request.ip);
      return reply.status(200).send(result);
    }
  );

  app.patch(
    '/api/v1/pdfs/:id/folder',
    {
      preHandler: auth,
      schema: { tags: ['PDFs', 'Folders'], summary: 'Reasignar PDF a otra carpeta PDF', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(pdfIdParamsSchema, request.params);
      const body = parseOrThrow(movePdfBodySchema, request.body);
      const pdf = await deps.moveResourceUseCase.movePdfToFolder(
        params.id,
        body.folderId,
        request.principal!,
        request.ip
      );
      return reply.status(200).send(pdf);
    }
  );

  app.post(
    '/api/v1/pdfs/bulk-delete',
    {
      preHandler: auth,
      schema: { tags: ['PDFs'], summary: 'Eliminación masiva de PDFs (máx. 50)', security: sec },
    },
    async (request, reply) => {
      const body = parseOrThrow(bulkDeletePdfsBodySchema, request.body);
      const result = await deps.useCases.bulkDelete(body.ids, request.principal!, request.ip);
      return reply.status(200).send(result);
    }
  );

  app.post(
    '/api/v1/pdfs/bulk-move',
    {
      preHandler: auth,
      schema: { tags: ['PDFs'], summary: 'Movimiento masivo de PDFs (máx. 50)', security: sec },
    },
    async (request, reply) => {
      const body = parseOrThrow(bulkMovePdfsBodySchema, request.body);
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
