import { z } from 'zod';

export const createApiKeyBodySchema = z.object({
  name: z.string().trim().min(1, 'El nombre de la API Key es requerido').max(100),
  description: z.string().trim().max(255).optional(),
  rateLimit: z.number().int().min(1).max(100_000).optional(),
});

export const updateApiKeyBodySchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().max(255).nullable().optional(),
    rateLimit: z.number().int().min(1).max(100_000).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Debe proporcionar al menos un campo para actualizar',
  });

export const listApiKeysQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const apiKeyIdParamsSchema = z.object({
  id: z.string().uuid('El ID de la API Key debe ser un UUID válido'),
});
