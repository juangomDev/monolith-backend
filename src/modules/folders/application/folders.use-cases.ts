import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import {
  getPrincipalActorInfo,
  type FolderType,
  type Principal,
} from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import { isValidUuid } from '../../../core/domain/validation/uuid.js';
import type { AuditLoggerPort } from '../../../core/ports/audit-logger.port.js';
import type { EventBusPort } from '../../../core/ports/event-bus.port.js';
import { cleanupDerivedStorageFiles } from '../../../core/ports/file-cleanup.helper.js';
import type { FileStoragePort } from '../../../core/ports/file-storage.port.js';
import type { IdGeneratorPort } from '../../../core/ports/system.ports.js';
import type { TransactionManagerPort } from '../../../core/ports/transaction-manager.port.js';
import { toFolderView, type FolderTreeNode, type FolderView } from '../domain/folder.entity.js';
import type { FoldersRepositoryPort } from '../domain/folders.ports.js';
import {
  resolveCreateFolderOwnerAndPrivacy,
  validateFolderMoveTarget,
} from './folder-hierarchy.helper.js';

export interface FoldersUseCasesDeps {
  foldersRepo: FoldersRepositoryPort;
  txManager: TransactionManagerPort;
  fileStorage: FileStoragePort;
  eventBus: EventBusPort;
  auditLogger: AuditLoggerPort;
  idGenerator: IdGeneratorPort;
}

export class FoldersUseCases {
  constructor(private readonly deps: FoldersUseCasesDeps) {}

  public async listFolders(
    principal: Principal,
    options?: {
      type?: FolderType;
      search?: string;
      parentId?: string | null;
      page?: number;
      limit?: number;
    }
  ) {
    if (options?.parentId && !isValidUuid(options.parentId)) {
      throw AppError.badRequest('parentId debe ser un UUID válido.', 'INVALID_ID');
    }

    const scope = FolderAccessPolicy.buildVisibilityScope(principal);
    const hasPagination = options?.page !== undefined || options?.limit !== undefined;
    const page = options?.page ?? 1;
    const limit = Math.min(options?.limit ?? 50, 100);
    const filter = {
      scope,
      type: options?.type,
      search: options?.search,
      parentId: options?.parentId,
      ...(hasPagination ? { page, limit } : {}),
    };

    const [items, total] = await Promise.all([
      this.deps.foldersRepo.listVisible(filter),
      this.deps.foldersRepo.countVisible(filter),
    ]);

    const folders = items.map((f) => toFolderView(f, principal));
    const effectiveLimit = hasPagination ? limit : total > 0 ? total : 50;
    const totalPages = Math.max(1, Math.ceil(total / Math.max(1, effectiveLimit)));

    return {
      folders,
      total,
      page,
      limit: effectiveLimit,
      totalPages,
      meta: { page, limit: effectiveLimit, total, totalPages, hasNext: page < totalPages },
    };
  }

  public async getFolderTree(principal: Principal): Promise<{ tree: FolderTreeNode[] }> {
    const scope = FolderAccessPolicy.buildVisibilityScope(principal);
    const visible = await this.deps.foldersRepo.findAllVisibleForTree(scope);

    const nodeMap = new Map<string, FolderTreeNode>();
    for (const folder of visible) {
      nodeMap.set(folder.id, { ...toFolderView(folder, principal), children: [] });
    }

    const roots: FolderTreeNode[] = [];
    for (const node of nodeMap.values()) {
      if (node.parentId && nodeMap.has(node.parentId)) {
        nodeMap.get(node.parentId)!.children.push(node);
      } else {
        roots.push(node);
      }
    }
    return { tree: roots };
  }

  public async getFolderById(id: string, principal: Principal): Promise<FolderView> {
    if (!isValidUuid(id)) {
      throw AppError.badRequest('El ID de la carpeta debe ser un UUID válido.', 'INVALID_ID');
    }
    const folder = await this.deps.foldersRepo.findByIdWithContext(id);
    if (!folder) throw AppError.notFound('Carpeta no encontrada.', 'FOLDER_NOT_FOUND');
    if (!FolderAccessPolicy.canRead(principal, folder)) {
      throw AppError.forbidden('No tienes permisos para ver esta carpeta.', 'FORBIDDEN');
    }
    return toFolderView(folder, principal);
  }

  public async createFolder(
    input: {
      name: string;
      type: FolderType;
      color?: string | null;
      isPrivate?: boolean;
      parentId?: string | null;
    },
    principal: Principal,
    ipAddress?: string
  ): Promise<FolderView> {
    const parentId = input.parentId ?? null;
    const { ownerId, isPrivate } = await resolveCreateFolderOwnerAndPrivacy(
      this.deps.foldersRepo,
      { type: input.type, parentId, isPrivate: input.isPrivate },
      principal
    );

    const created = await this.deps.foldersRepo.create({
      id: this.deps.idGenerator.uuid(),
      name: input.name.trim(),
      type: input.type,
      color: input.color ?? null,
      isPrivate,
      parentId,
      userId: ownerId,
    });

    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'FOLDER_CREATE',
      resourceType: 'FOLDER',
      resourceId: created.id,
      folderId: created.id,
      metadata: { name: created.name, type: created.type, parentId },
      ipAddress,
    });

    return toFolderView(created, principal);
  }

  public async updateFolder(
    id: string,
    input: { name?: string; color?: string | null; isPrivate?: boolean; parentId?: string | null },
    principal: Principal,
    ipAddress?: string
  ): Promise<FolderView> {
    if (!isValidUuid(id)) {
      throw AppError.badRequest('El ID de la carpeta debe ser un UUID válido.', 'INVALID_ID');
    }

    const updated = await this.deps.txManager.withTransaction(async (tx) => {
      const existing = await this.deps.foldersRepo.findByIdWithContext(id, tx);
      if (!existing) throw AppError.notFound('Carpeta no encontrada.', 'FOLDER_NOT_FOUND');
      if (!FolderAccessPolicy.canManageFolderEntity(principal, existing)) {
        throw AppError.forbidden('No tienes permisos para modificar esta carpeta.', 'FORBIDDEN');
      }

      let newOwnerId: string | undefined;
      let movedIntoVault = false;
      if (input.parentId !== undefined && input.parentId !== existing.parentId) {
        const move = await validateFolderMoveTarget(
          this.deps.foldersRepo,
          existing,
          input.parentId,
          principal,
          tx
        );
        newOwnerId = move.newOwnerId;
        movedIntoVault = move.movedIntoVault;
      }

      const subtreeIds =
        newOwnerId || movedIntoVault
          ? await this.deps.foldersRepo.collectSubtreeFolderIds(id, tx)
          : [];

      const saved = await this.deps.foldersRepo.update(
        id,
        {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.color !== undefined ? { color: input.color } : {}),
          ...(input.isPrivate !== undefined ? { isPrivate: movedIntoVault ? false : input.isPrivate } : {}),
          ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
          ...(newOwnerId ? { userId: newOwnerId } : {}),
        },
        tx
      );

      if (newOwnerId && subtreeIds.length > 0) {
        await this.deps.foldersRepo.updateOwnerForFolders(subtreeIds, newOwnerId, tx);
      }
      if (movedIntoVault && subtreeIds.length > 0) {
        await this.deps.foldersRepo.deleteSharesForFolders(subtreeIds, tx);
      }
      return saved;
    });

    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'FOLDER_UPDATE',
      resourceType: 'FOLDER',
      resourceId: id,
      folderId: id,
      metadata: { ...input },
      ipAddress,
    });
    return toFolderView(updated, principal);
  }

  public async deleteFolder(
    id: string,
    principal: Principal,
    ipAddress?: string
  ): Promise<{ message: string; deletedCount: number }> {
    if (!isValidUuid(id)) {
      throw AppError.badRequest('El ID de la carpeta debe ser un UUID válido.', 'INVALID_ID');
    }

    const { deletedFolderIds, storagePaths, folderName } = await this.deps.txManager.withTransaction(
      async (tx) => {
        const folder = await this.deps.foldersRepo.findByIdWithContext(id, tx);
        if (!folder) throw AppError.notFound('Carpeta no encontrada.', 'FOLDER_NOT_FOUND');
        if (!FolderAccessPolicy.canManageFolderEntity(principal, folder)) {
          throw AppError.forbidden('No tienes permisos para eliminar esta carpeta.', 'FORBIDDEN');
        }
        const subtreeIds = await this.deps.foldersRepo.collectSubtreeFolderIds(id, tx);
        const paths = await this.deps.foldersRepo.collectSubtreeStoragePaths(subtreeIds, tx);
        await this.deps.foldersRepo.deleteById(id, tx);
        return { deletedFolderIds: subtreeIds, storagePaths: paths, folderName: folder.name };
      }
    );

    await cleanupDerivedStorageFiles(this.deps.fileStorage, storagePaths);
    this.deps.eventBus.emit('folder.deleted', { folderId: id, deletedFolderIds });

    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'FOLDER_DELETE',
      resourceType: 'FOLDER',
      resourceId: id,
      folderId: id,
      metadata: { name: folderName, deletedFolders: deletedFolderIds.length },
      ipAddress,
    });

    return { message: 'Carpeta eliminada exitosamente', deletedCount: deletedFolderIds.length };
  }
}
