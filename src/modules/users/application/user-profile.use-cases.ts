import type { UserPrincipal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import { isValidUuid } from '../../../core/domain/validation/uuid.js';
import type { AuditLoggerPort } from '../../../core/ports/audit-logger.port.js';
import { toSafeUser, type SafeUser } from '../domain/user.entity.js';
import { sanitizeUserProfile } from '../domain/user-profile.validator.js';
import type { UsersRepositoryPort } from '../domain/users.ports.js';

export interface UserProfileUseCasesDeps {
  usersRepo: UsersRepositoryPort;
  auditLogger: AuditLoggerPort;
}

export class UserProfileUseCases {
  constructor(private readonly deps: UserProfileUseCasesDeps) {}

  public async updateOwnProfile(
    caller: UserPrincipal,
    rawProfile: unknown,
    ipAddress?: string
  ): Promise<SafeUser> {
    const existing = await this.deps.usersRepo.findById(caller.id);
    if (!existing) {
      throw AppError.notFound('Usuario no encontrado.', 'NOT_FOUND');
    }

    if (caller.role === 'COLLABORATOR' && existing.profile !== null) {
      throw AppError.conflict(
        'Tu perfil ya fue registrado previamente (política Write-Once). Solicita a tu gestor o administrador cualquier corrección.',
        'PROFILE_ALREADY_SET'
      );
    }

    const sanitized = sanitizeUserProfile(rawProfile);
    const updated = await this.deps.usersRepo.update(caller.id, { profile: sanitized });

    await this.deps.auditLogger.log({
      actorId: caller.id,
      actorUsername: caller.username,
      action: existing.profile === null ? 'USER_PROFILE_SET' : 'USER_PROFILE_UPDATE',
      resourceType: 'USER',
      resourceId: caller.id,
      metadata: { keys: Object.keys(sanitized) },
      ipAddress,
    });

    return toSafeUser(updated);
  }

  public async updateTargetUserProfile(
    caller: UserPrincipal,
    targetUserId: string,
    rawProfile: unknown,
    ipAddress?: string
  ): Promise<SafeUser> {
    if (caller.role !== 'ADMIN' && caller.role !== 'MANAGER') {
      throw AppError.forbidden('Solo administradores o gestores pueden actualizar perfiles de terceros.');
    }
    if (!isValidUuid(targetUserId)) {
      throw AppError.badRequest('ID de usuario inválido.', 'INVALID_ID');
    }

    const target = await this.deps.usersRepo.findById(targetUserId);
    if (!target) {
      throw AppError.notFound('Usuario no encontrado.', 'NOT_FOUND');
    }
    if (target.role === 'ADMIN' && caller.role !== 'ADMIN') {
      throw AppError.forbidden('No se puede modificar el perfil del Administrador General.');
    }
    if (caller.role === 'MANAGER' && target.id !== caller.id && target.createdById !== caller.id) {
      throw AppError.forbidden('No tienes permiso para modificar el perfil de este colaborador.');
    }

    const nextProfile = rawProfile === null ? null : sanitizeUserProfile(rawProfile);
    const updated = await this.deps.usersRepo.update(targetUserId, { profile: nextProfile });

    await this.deps.auditLogger.log({
      actorId: caller.id,
      actorUsername: caller.username,
      action: 'USER_PROFILE_UPDATE',
      resourceType: 'USER',
      resourceId: targetUserId,
      metadata: {
        targetUsername: target.username,
        cleared: nextProfile === null,
        keys: nextProfile ? Object.keys(nextProfile) : [],
      },
      ipAddress,
    });

    return toSafeUser(updated);
  }
}
