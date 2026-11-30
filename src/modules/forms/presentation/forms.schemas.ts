import { z } from 'zod';

export const formUuidParamsSchema = z.object({
  id: z.string().uuid('El ID debe ser un UUID válido'),
});

export const formIdOrSlugParamsSchema = z.object({
  id: z.string().trim().min(1).max(80),
});

export const formSlugParamsSchema = z.object({
  slug: z.string().trim().min(1).max(80),
});

export const createFormBodySchema = z.object({
  slug: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(120),
  folderId: z.string().uuid('folderId debe ser un UUID válido'),
  entryFieldsSchema: z.array(z.record(z.string(), z.unknown())).min(1),
  resolutionFieldsSchema: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  allowedResolutionStates: z.array(z.string().trim().min(1).max(50)).optional(),
  autoResolveWithAi: z.boolean().optional(),
  externalTargetUrl: z.string().trim().max(500).nullable().optional(),
});

export const updateFormBodySchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    entryFieldsSchema: z.array(z.record(z.string(), z.unknown())).min(1).optional(),
    resolutionFieldsSchema: z.array(z.record(z.string(), z.unknown())).optional(),
    allowedResolutionStates: z.array(z.string().trim().min(1).max(50)).min(1).optional(),
    autoResolveWithAi: z.boolean().optional(),
    externalTargetUrl: z.string().trim().max(500).nullable().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'Debe incluir al menos un campo para actualizar' });

export const listFormsQuerySchema = z.object({
  folderId: z.string().uuid().optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const listEntriesQuerySchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  status: z.string().trim().max(50).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export const resolveEntryBodySchema = z.object({
  status: z.string().trim().min(1).max(50),
  resolutionPayload: z.record(z.string(), z.unknown()).optional(),
});

export const exportEntriesQuerySchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  status: z.string().trim().max(50).optional(),
  format: z.enum(['csv', 'xlsx']).optional().default('xlsx'),
});

export const reportPeriodQuerySchema = z.object({
  periodType: z.enum(['month', 'year']).optional(),
  period: z.string().trim().max(10).optional(),
});
