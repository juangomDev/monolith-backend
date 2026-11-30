import type { EnvConfig } from '../../../core/config/env.js';
import type { UserPrincipal, UserRole } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import { isValidUuid } from '../../../core/domain/validation/uuid.js';
import type { AuditLoggerPort } from '../../../core/ports/audit-logger.port.js';
import { cleanupDerivedStorageFiles } from '../../../core/ports/file-cleanup.helper.js';
import type { FileStoragePort } from '../../../core/ports/file-storage.port.js';
import type { PasswordHasherPort } from '../../../core/ports/security.ports.js';
import type { IdGeneratorPort } from '../../../core/ports/system.ports.js';
import type { TransactionManagerPort } from '../../../core/ports/transaction-manager.port.js';
import { toSafeUser, type ListUsersFilter, type SafeUser } from '../domain/user.entity.js';
import type { RefreshTokensRepositoryPort, UsersRepositoryPort } from '../domain/users.ports.js';

export interface UsersUseCasesDeps {
  usersRepo: UsersRepositoryPort;
  refreshTokensRepo: RefreshTokensRepositoryPort;
  passwordHasher: PasswordHasherPort;
  txManager: TransactionManagerPort;
  fileStorage: FileStoragePort;
  auditLogger: AuditLoggerPort;
  idGenerator: IdGeneratorPort;
  env: Pick<EnvConfig, 'ADMIN_USERNAME' | 'AI_MANAGER_USERNAME'>;
}

export class UsersUseCases {
  constructor(private readonly deps: UsersUseCasesDeps) {}

  private assertCanManageUsers(caller: UserPrincipal): void {
    if (caller.role !== 'ADMIN' && caller.role !== 'MANAGER') {
      throw AppError.forbidden('Solo administradores o gestores pueden gestionar usuarios.');
    }
  }

  public async createUser(
    caller: UserPrincipal,
    input: { username: string; password: string; role?: UserRole },
    ipAddress?: string
  ): Promise<SafeUser> {
    this.assertCanManageUsers(caller);

    if (input.role === 'ADMIN') {
      throw AppError.badRequest(
        'No está permitido crear administradores adicionales. Solo existe un único ADMIN.',
        'ADMIN_CREATION_FORBIDDEN'
      );
    }

    let targetRole: UserRole = 'MANAGER';
    if (caller.role === 'ADMIN') {
      targetRole = input.role === 'COLLABORATOR' ? 'COLLABORATOR' : 'MANAGER';
    } else {
      if (input.role && input.role !== 'COLLABORATOR') {
        throw AppError.forbidden('Un gestor solo puede crear usuarios con rol COLLABORATOR.');
      }
      targetRole = 'COLLABORATOR';
    }

    const username = input.username.trim();
    const existing = await this.deps.usersRepo.findByUsername(username);
    if (existing) {
      throw AppError.conflict(`El usuario '${username}' ya está registrado.`, 'USERNAME_ALREADY_EXISTS');
    }

    const passwordHash = await this.deps.passwordHasher.hash(input.password);
    const created = await this.deps.txManager.withTransaction(async (tx) => {
      const user = await this.deps.usersRepo.create(
        {
          id: this.deps.idGenerator.uuid(),
          username,
          passwordHash,
          role: targetRole,
          isActive: true,
          createdById: caller.id,
        },
        tx
      );
      if (user.role === 'MANAGER') {
        await this.deps.usersRepo.createManagerRootFolder(user.id, user.username, tx);
      }
      return user;
    });

    await this.deps.auditLogger.log({
      actorId: caller.id,
      actorUsername: caller.username,
      action: 'USER_CREATE',
      resourceType: 'USER',
      resourceId: created.id,
      metadata: { username: created.username, role: created.role },
      ipAddress,
    });

    return toSafeUser(created);
  }

  public async listUsers(
    caller: UserPrincipal,
    options?: Omit<ListUsersFilter, 'createdById'>
  ): Promise<{
    users: SafeUser[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    meta: { page: number; limit: number; total: number; totalPages: number; hasNext: boolean };
  }> {
    this.assertCanManageUsers(caller);

    const filter: ListUsersFilter = {
      ...(caller.role !== 'ADMIN' ? { createdById: caller.id } : {}),
      ...(options?.search ? { search: options.search } : {}),
      ...(options?.role ? { role: options.role } : {}),
      ...(options?.isActive !== undefined ? { isActive: options.isActive } : {}),
      ...(options?.page !== undefined ? { page: options.page } : {}),
      ...(options?.limit !== undefined ? { limit: options.limit } : {}),
    };

    const [users, total] = await Promise.all([
      this.deps.usersRepo.list(filter),
      this.deps.usersRepo.count(filter),
    ]);

    const page = options?.page ?? 1;
    const limit = options?.limit ?? (total > 0 ? total : 50);
    const totalPages = Math.max(1, Math.ceil(total / Math.max(1, limit)));

    return {
      users,
      total,
      page,
      limit,
      totalPages,
      meta: { page, limit, total, totalPages, hasNext: page < totalPages },
    };
  }

  public async updateUserStatus(
    caller: UserPrincipal,
    targetUserId: string,
    isActive: boolean,
    ipAddress?: string
  ): Promise<SafeUser> {
    this.assertCanManageUsers(caller);
    if (!isValidUuid(targetUserId)) {
      throw AppError.badRequest('ID de usuario inválido.', 'INVALID_ID');
    }
    if (caller.id === targetUserId) {
      throw AppError.badRequest('No puedes modificar el estado de tu propia cuenta.', 'CANNOT_MODIFY_SELF');
    }

    const target = await this.deps.usersRepo.findById(targetUserId);
    if (!target) throw AppError.notFound('Usuario no encontrado.', 'NOT_FOUND');
    if (target.role === 'ADMIN') {
      throw AppError.forbidden('No se puede modificar el estado del Administrador General.');
    }
    if (!isActive && target.username === this.deps.env.AI_MANAGER_USERNAME) {
      throw AppError.badRequest(
        'No se puede desactivar la cuenta estructural de servicio de IA.',
        'SYSTEM_USER_PROTECTED'
      );
    }
    if (caller.role === 'MANAGER' && target.createdById !== caller.id) {
      throw AppError.forbidden('No tienes permiso para modificar este colaborador.');
    }

    const updated = await this.deps.txManager.withTransaction(async (tx) => {
      const user = await this.deps.usersRepo.update(targetUserId, { isActive }, tx);
      if (!isActive) {
        await this.deps.usersRepo.incrementTokenVersion(targetUserId, tx);
        await this.deps.refreshTokensRepo.revokeAllForUser(targetUserId, new Date(), tx);
      }
      return user;
    });

    await this.deps.auditLogger.log({
      actorId: caller.id,
      actorUsername: caller.username,
      action: 'USER_STATUS_CHANGE',
      resourceType: 'USER',
      resourceId: targetUserId,
      metadata: { isActive, targetUsername: target.username },
      ipAddress,
    });

    return toSafeUser(updated);
  }

  public async resetUserPassword(
    caller: UserPrincipal,
    targetUserId: string,
    newPassword: string,
    ipAddress?: string
  ): Promise<void> {
    this.assertCanManageUsers(caller);
    if (!isValidUuid(targetUserId)) {
      throw AppError.badRequest('ID de usuario inválido.', 'INVALID_ID');
    }
    if (caller.id === targetUserId) {
      throw AppError.badRequest(
        'Para cambiar tu propia contraseña utiliza PATCH /api/v1/auth/password con tu contraseña actual.',
        'CANNOT_RESET_SELF_PASSWORD'
      );
    }

    const target = await this.deps.usersRepo.findById(targetUserId);
    if (!target) throw AppError.notFound('Usuario no encontrado.', 'NOT_FOUND');
    if (target.role === 'ADMIN') {
      throw AppError.forbidden('No se puede restablecer la contraseña del Administrador General.');
    }
    if (caller.role === 'MANAGER' && target.createdById !== caller.id) {
      throw AppError.forbidden('No tienes permiso para restablecer la contraseña de este colaborador.');
    }

    const passwordHash = await this.deps.passwordHasher.hash(newPassword);
    await this.deps.txManager.withTransaction(async (tx) => {
      await this.deps.usersRepo.update(targetUserId, { passwordHash }, tx);
      await this.deps.usersRepo.incrementTokenVersion(targetUserId, tx);
      await this.deps.refreshTokensRepo.revokeAllForUser(targetUserId, new Date(), tx);
    });

    await this.deps.auditLogger.log({
      actorId: caller.id,
      actorUsername: caller.username,
      action: 'USER_PASSWORD_RESET',
      resourceType: 'USER',
      resourceId: targetUserId,
      metadata: { targetUsername: target.username },
      ipAddress,
    });
  }

  public async deleteUser(
    caller: UserPrincipal,
    targetUserId: string,
    ipAddress?: string
  ): Promise<{ deleted: boolean }> {
    this.assertCanManageUsers(caller);
    if (!isValidUuid(targetUserId)) {
      throw AppError.badRequest('ID de usuario inválido.', 'INVALID_ID');
    }
    if (caller.id === targetUserId) {
      throw AppError.badRequest('No puedes eliminar tu propia cuenta.', 'CANNOT_MODIFY_SELF');
    }

    const target = await this.deps.usersRepo.findById(targetUserId);
    if (!target) throw AppError.notFound('Usuario no encontrado.', 'NOT_FOUND');
    if (target.role === 'ADMIN') {
      throw AppError.forbidden('No se puede eliminar al Administrador General.');
    }
    if (
      target.username === this.deps.env.ADMIN_USERNAME ||
      target.username === this.deps.env.AI_MANAGER_USERNAME
    ) {
      throw AppError.badRequest(
        'No se pueden eliminar las cuentas estructurales del sistema.',
        'CANNOT_DELETE_SYSTEM_USER'
      );
    }
    if (caller.role === 'MANAGER' && target.createdById !== caller.id) {
      throw AppError.forbidden('No tienes permiso para eliminar este colaborador.');
    }

    const storagePaths = await this.deps.usersRepo.collectUserStoragePaths(targetUserId);
    await this.deps.txManager.withTransaction(async (tx) => {
      await this.deps.usersRepo.deleteById(targetUserId, tx);
    });

    await cleanupDerivedStorageFiles(this.deps.fileStorage, storagePaths);

    await this.deps.auditLogger.log({
      actorId: caller.id,
      actorUsername: caller.username,
      action: 'USER_DELETE',
      resourceType: 'USER',
      resourceId: targetUserId,
      metadata: { targetUsername: target.username },
      ipAddress,
    });

    return { deleted: true };
  }
}
