import { z } from 'zod';

export const pdfIdParamsSchema = z.object({
  id: z.string().uuid('El ID del PDF debe ser un UUID válido'),
});

export const pdfShortCodeParamsSchema = z.object({
  short_code: z.string().trim().min(4).max(16),
});

export const listPdfsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  folderId: z.string().uuid('folderId debe ser un UUID válido').optional(),
  search: z.string().trim().max(120).optional(),
});

export const renamePdfBodySchema = z.object({
  originalName: z.string().trim().min(1, 'originalName es requerido').max(255),
});

export const updatePdfMetadataBodySchema = z
  .object({
    title: z.string().trim().max(200).optional(),
    description: z.string().trim().max(1500).optional(),
    author: z.string().trim().max(150).optional(),
    tags: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  })
  .passthrough();

export const movePdfBodySchema = z.object({
  folderId: z.string().uuid('folderId destino debe ser un UUID válido'),
});

export const bulkDeletePdfsBodySchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(50, 'Máximo 50 elementos por lote'),
});

export const bulkMovePdfsBodySchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(50, 'Máximo 50 elementos por lote'),
  targetFolderId: z.string().uuid('targetFolderId debe ser un UUID válido'),
});
