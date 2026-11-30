import { z } from 'zod';

export const imageIdParamsSchema = z.object({
  id: z.string().uuid('El ID de la imagen debe ser un UUID válido'),
});

export const imageShortCodeParamsSchema = z.object({
  short_code: z.string().trim().min(4).max(16),
});

export const listImagesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  folderId: z.string().uuid('folderId debe ser un UUID válido').optional(),
  search: z.string().trim().max(120).optional(),
});

export const renameImageBodySchema = z.object({
  originalName: z.string().trim().min(1, 'originalName es requerido').max(255),
});

export const updateImageMetadataBodySchema = z
  .object({
    title: z.string().trim().max(200).optional(),
    alt: z.string().trim().max(300).optional(),
    description: z.string().trim().max(1000).optional(),
    tags: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  })
  .passthrough();

export const bulkDeleteImagesBodySchema = z.object({
  ids: z.array(z.string().uuid()).min(1, 'Debe enviar al menos un ID').max(50, 'Máximo 50 elementos por lote'),
});

export const bulkMoveImagesBodySchema = z.object({
  ids: z.array(z.string().uuid()).min(1, 'Debe enviar al menos un ID').max(50, 'Máximo 50 elementos por lote'),
  targetFolderId: z.string().uuid('targetFolderId debe ser un UUID válido'),
});
