import { z } from 'zod';

export const loginBodySchema = z.object({
  username: z.string().trim().min(1, 'Nombre de usuario requerido').max(50),
  password: z.string().min(1, 'Contraseña requerida').max(200),
});

export const changePasswordBodySchema = z.object({
  currentPassword: z.string().min(1, 'Contraseña actual requerida'),
  newPassword: z.string().min(6, 'La nueva contraseña debe tener al menos 6 caracteres').max(200),
});

export const createUserBodySchema = z.object({
  username: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{3,30}$/, 'El nombre de usuario debe tener 3-30 caracteres alfanuméricos, _ o -'),
  password: z.string().min(6, 'La contraseña debe tener al menos 6 caracteres').max(200),
  role: z.enum(['ADMIN', 'MANAGER', 'COLLABORATOR']).optional(),
});

export const updateUserStatusBodySchema = z.object({
  isActive: z.boolean({ message: 'Campo isActive requerido y booleano' }),
});

export const resetUserPasswordBodySchema = z.object({
  newPassword: z.string().min(6, 'La nueva contraseña debe tener al menos 6 caracteres').max(200),
});

export const listUsersQuerySchema = z.object({
  search: z.string().trim().max(80).optional(),
  role: z.enum(['ADMIN', 'MANAGER', 'COLLABORATOR']).optional(),
  isActive: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const userIdParamsSchema = z.object({
  id: z.string().uuid('ID de usuario debe ser un UUID válido'),
});

export const updateOwnProfileBodySchema = z.object({
  profile: z.record(z.string(), z.unknown(), {
    message: 'El campo profile debe ser un objeto JSON',
  }),
});

export const updateTargetUserProfileBodySchema = z.object({
  profile: z
    .record(z.string(), z.unknown(), {
      message: 'El campo profile debe ser un objeto JSON o null',
    })
    .nullable(),
});
