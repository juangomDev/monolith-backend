import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import {
  getPrincipalActorInfo,
  type FolderPermission,
  type Principal,
} from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import { isValidUuid } from '../../../core/domain/validation/uuid.js';
import type { AuditLoggerPort } from '../../../core/ports/audit-logger.port.js';
import type { EventBusPort } from '../../../core/ports/event-bus.port.js';
import type { IdGeneratorPort } from '../../../core/ports/system.ports.js';
import type { FolderShareEntity, FolderShareWithUser } from '../domain/folder.entity.js';
import type {
  FolderSharesRepositoryPort,
  FoldersRepositoryPort,
  PublishTargetRef,
} from '../domain/folders.ports.js';

export interface FolderSharesUseCasesDeps {
  foldersRepo: FoldersRepositoryPort;
  sharesRepo: FolderSharesRepositoryPort;
  eventBus: EventBusPort;
  auditLogger: AuditLoggerPort;
  idGenerator: IdGeneratorPort;
  /** Username de la cuenta del Widget de Chat Público (`env.AI_MANAGER_USERNAME`). */
  aiManagerUsername: string;
}

export class FolderSharesUseCases {
  constructor(private readonly deps: FolderSharesUseCasesDeps) {}

  private async loadAndAssertCanShare(folderId: string, principal: Principal) {
    if (!isValidUuid(folderId)) {
      throw AppError.badRequest('El ID de la carpeta debe ser un UUID válido.', 'INVALID_ID');
    }
    const folder = await this.deps.foldersRepo.findByIdWithContext(folderId);
    if (!folder) {
      throw AppError.notFound('Carpeta no encontrada.', 'FOLDER_NOT_FOUND');
    }
    if (FolderAccessPolicy.isInSystemVault(folder)) {
      throw AppError.badRequest(
        'La bóveda compartida del sistema es de solo lectura global y no admite shares individuales.',
        'SYSTEM_FOLDER_UNSHAREABLE'
      );
    }
    if (!FolderAccessPolicy.canShareFolder(principal, folder)) {
      throw AppError.forbidden(
        'Solo el propietario del espacio de trabajo o el administrador puede gestionar accesos compartidos.',
        'FORBIDDEN'
      );
    }
    return folder;
  }

  public async shareFolder(
    folderId: string,
    principal: Principal,
    targetUserId: string,
    permission: FolderPermission,
    ipAddress?: string
  ): Promise<FolderShareEntity> {
    if (!isValidUuid(targetUserId)) {
      throw AppError.badRequest('El userId destino debe ser un UUID válido.', 'INVALID_ID');
    }

    const folder = await this.loadAndAssertCanShare(folderId, principal);
    const rootOwnerId = FolderAccessPolicy.resolveRootOwnerId(folder);
    if (targetUserId === rootOwnerId) {
      throw AppError.badRequest(
        'El propietario de la carpeta ya posee control total sobre ella.',
        'CANNOT_SHARE_WITH_OWNER'
      );
    }

    const target = await this.deps.sharesRepo.findTargetUser(targetUserId);
    if (!target) {
      throw AppError.notFound('Usuario destino no encontrado.', 'USER_NOT_FOUND');
    }
    if (!target.isActive) {
      throw AppError.badRequest('No se puede compartir con un usuario inactivo.', 'TARGET_USER_INACTIVE');
    }
    if (target.role === 'ADMIN') {
      throw AppError.badRequest(
        'El Administrador General ya tiene acceso global y no requiere share.',
        'CANNOT_SHARE_WITH_ADMIN'
      );
    }

    const share = await this.deps.sharesRepo.upsertShare({
      id: this.deps.idGenerator.uuid(),
      folderId,
      userId: targetUserId,
      permission,
    });

    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'FOLDER_SHARE_GRANT',
      resourceType: 'FOLDER',
      resourceId: folderId,
      folderId,
      metadata: { targetUserId, targetUsername: target.username, permission },
      ipAddress,
    });

    return share;
  }

  public async listShares(
    folderId: string,
    principal: Principal
  ): Promise<{ shares: FolderShareWithUser[]; aiManagerTarget: PublishTargetRef | null }> {
    const folder = await this.loadAndAssertCanShare(folderId, principal);
    const [shares, aiUser] = await Promise.all([
      this.deps.sharesRepo.listShares(folderId),
      this.deps.sharesRepo.findActiveUserByUsername(this.deps.aiManagerUsername),
    ]);
    // Nunca ofrecer publicar una carpeta cuyo dueño ya es el propio ai_manager
    const isOwnTree = aiUser !== null && aiUser.id === FolderAccessPolicy.resolveRootOwnerId(folder);
    return { shares, aiManagerTarget: aiUser && !isOwnTree ? aiUser : null };
  }

  public async updateSharePermission(
    folderId: string,
    principal: Principal,
    targetUserId: string,
    permission: FolderPermission,
    ipAddress?: string
  ): Promise<FolderShareEntity> {
    if (!isValidUuid(targetUserId)) {
      throw AppError.badRequest('El userId debe ser un UUID válido.', 'INVALID_ID');
    }
    await this.loadAndAssertCanShare(folderId, principal);

    const existing = await this.deps.sharesRepo.findShare(folderId, targetUserId);
    if (!existing) {
      throw AppError.notFound('La membresía compartida no existe para este usuario.', 'SHARE_NOT_FOUND');
    }

    const updated = await this.deps.sharesRepo.updateShare(folderId, targetUserId, permission);

    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'FOLDER_SHARE_UPDATE',
      resourceType: 'FOLDER',
      resourceId: folderId,
      folderId,
      metadata: { targetUserId, permission },
      ipAddress,
    });

    return updated;
  }

  public async revokeShare(
    folderId: string,
    principal: Principal,
    targetUserId: string,
    ipAddress?: string
  ): Promise<{ revoked: boolean }> {
    if (!isValidUuid(targetUserId)) {
      throw AppError.badRequest('El userId debe ser un UUID válido.', 'INVALID_ID');
    }
    await this.loadAndAssertCanShare(folderId, principal);

    const deleted = await this.deps.sharesRepo.deleteShare(folderId, targetUserId);
    if (!deleted) {
      throw AppError.notFound('No existe acceso compartido para revocar.', 'SHARE_NOT_FOUND');
    }

    this.deps.eventBus.emit('folder.share.revoked', { folderId, targetUserId });

    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'FOLDER_SHARE_REVOKE',
      resourceType: 'FOLDER',
      resourceId: folderId,
      folderId,
      metadata: { targetUserId },
      ipAddress,
    });

    return { revoked: true };
  }
}
