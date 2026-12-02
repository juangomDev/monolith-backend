import { z } from 'zod';

const folderTypeEnum = z.preprocess(
  (v) => (typeof v === 'string' ? v.trim().toUpperCase() : v),
  z.enum(['CONTAINER', 'IMAGE', 'TABLE', 'PDF'])
);

export const listFoldersQuerySchema = z.object({
  type: folderTypeEnum.optional(),
  search: z.string().trim().max(80).optional(),
  parentId: z.string().uuid('parentId debe ser un UUID válido').optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const createFolderBodySchema = z.object({
  name: z.string().trim().min(1, 'El nombre de la carpeta es requerido').max(60),
  type: folderTypeEnum,
  color: z.string().trim().max(20).nullable().optional(),
  isPrivate: z.boolean().optional(),
  parentId: z.string().uuid('parentId debe ser un UUID válido').nullable().optional(),
});

export const updateFolderBodySchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    color: z.string().trim().max(20).nullable().optional(),
    isPrivate: z.boolean().optional(),
    parentId: z.string().uuid('parentId debe ser un UUID válido').nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Debe especificar al menos un campo para actualizar',
  });

export const folderIdParamsSchema = z.object({
  id: z.string().uuid('El ID debe ser un UUID válido'),
});

export const moveResourceBodySchema = z.object({
  folderId: z.string().uuid('folderId destino debe ser un UUID válido'),
});

export const shareBodySchema = z.object({
  userId: z.string().uuid('El userId debe ser un UUID válido'),
  permission: z.enum(['READ', 'RESOLVE', 'EDIT']).default('READ'),
});

export const updateShareBodySchema = z.object({
  permission: z.enum(['READ', 'RESOLVE', 'EDIT']),
});

export const shareUserParamsSchema = z.object({
  id: z.string().uuid('El ID de carpeta debe ser un UUID válido'),
  userId: z.string().uuid('El userId debe ser un UUID válido'),
});
