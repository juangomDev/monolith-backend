import { z } from 'zod';

export const tableIdParamsSchema = z.object({
  id: z.string().uuid('El ID de la tabla debe ser un UUID válido'),
});

export const tableShortCodeParamsSchema = z.object({
  short_code: z.string().trim().min(4).max(16),
});

export const listTablesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  folderId: z.string().uuid('folderId debe ser un UUID válido').optional(),
  search: z.string().trim().max(120).optional(),
});

export const renameTableBodySchema = z.object({
  tableName: z.string().trim().min(1, 'tableName es requerido').max(255),
});

export const updateTableMetadataBodySchema = z
  .object({
    title: z.string().trim().max(200).optional(),
    description: z.string().trim().max(1500).optional(),
    tags: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    columnsMeta: z.record(z.string(), z.unknown()).optional(),
    requireAuth: z.boolean().optional(),
  })
  .passthrough();

export const bulkDeleteTablesBodySchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(50, 'Máximo 50 elementos por lote'),
});

export const bulkMoveTablesBodySchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(50, 'Máximo 50 elementos por lote'),
  targetFolderId: z.string().uuid('targetFolderId debe ser un UUID válido'),
});

export const bulkAuthTablesBodySchema = z
  .object({
    folderId: z.string().uuid('folderId debe ser un UUID válido').optional(),
    ids: z.array(z.string().uuid()).min(1).max(50, 'Máximo 50 elementos por lote').optional(),
    requireAuth: z.boolean(),
  })
  .refine((data) => Boolean(data.folderId) !== Boolean(data.ids), {
    message: 'Debe especificar exactamente folderId o ids (no ambos).',
  });
