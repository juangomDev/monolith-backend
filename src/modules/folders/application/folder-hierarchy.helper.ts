import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import type { FolderType, Principal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import { isValidUuid } from '../../../core/domain/validation/uuid.js';
import type { TransactionContext } from '../../../core/ports/transaction-manager.port.js';
import type { FolderWithContext } from '../domain/folder.entity.js';
import type { FoldersRepositoryPort } from '../domain/folders.ports.js';

export interface ValidatedMoveResult {
  newOwnerId?: string;
  movedIntoVault: boolean;
}

export async function resolveCreateFolderOwnerAndPrivacy(
  foldersRepo: FoldersRepositoryPort,
  input: { type: FolderType; parentId: string | null; isPrivate?: boolean },
  principal: Principal
): Promise<{ ownerId: string; isPrivate: boolean }> {
  let effectivePrivate = input.isPrivate ?? false;

  if (input.parentId !== null) {
    if (!isValidUuid(input.parentId)) {
      throw AppError.badRequest('parentId debe ser un UUID válido.', 'INVALID_ID');
    }
    const parent = await foldersRepo.findByIdWithContext(input.parentId);
    if (!parent) throw AppError.notFound('Carpeta padre no encontrada.', 'FOLDER_NOT_FOUND');
    if (parent.type !== 'CONTAINER') {
      throw AppError.badRequest(
        'Solo las carpetas de tipo CONTAINER pueden contener subcarpetas.',
        'INVALID_PARENT_TYPE'
      );
    }

    const parentDepth = FolderAccessPolicy.getDepth(parent);
    if (parentDepth >= 3) {
      throw AppError.badRequest('Profundidad máxima de 3 niveles alcanzada.', 'MAX_DEPTH_EXCEEDED');
    }
    if (parentDepth === 2 && input.type === 'CONTAINER') {
      throw AppError.badRequest(
        'Las subcarpetas de nivel 3 no pueden ser de tipo CONTAINER.',
        'LEVEL_3_CONTAINER_FORBIDDEN'
      );
    }
    if (!FolderAccessPolicy.canCreateSubfolder(principal, parent)) {
      throw AppError.forbidden(
        'No tienes permisos de edición sobre la carpeta padre para crear subcarpetas.',
        'FORBIDDEN'
      );
    }

    if (FolderAccessPolicy.isInSystemVault(parent)) {
      effectivePrivate = false;
    } else if (FolderAccessPolicy.isEffectivelyPrivate(parent)) {
      effectivePrivate = true;
    }

    return { ownerId: FolderAccessPolicy.resolveRootOwnerId(parent), isPrivate: effectivePrivate };
  }

  if (principal.kind === 'USER' && principal.role === 'COLLABORATOR') {
    throw AppError.forbidden('Los colaboradores no pueden crear carpetas raíz.', 'FORBIDDEN');
  }
  const ownerId =
    principal.kind === 'USER' ? principal.id : await foldersRepo.findDefaultAdminUserId();
  return { ownerId, isPrivate: effectivePrivate };
}

export async function validateFolderMoveTarget(
  foldersRepo: FoldersRepositoryPort,
  existing: FolderWithContext,
  targetParentId: string | null,
  principal: Principal,
  tx: TransactionContext
): Promise<ValidatedMoveResult> {
  let targetParent: FolderWithContext | null = null;

  if (targetParentId !== null) {
    if (!isValidUuid(targetParentId)) {
      throw AppError.badRequest('parentId debe ser un UUID válido.', 'INVALID_ID');
    }
    if (targetParentId === existing.id) {
      throw AppError.badRequest('Una carpeta no puede ser padre de sí misma.', 'CIRCULAR_HIERARCHY');
    }

    targetParent = await foldersRepo.findByIdWithContext(targetParentId, tx);
    if (!targetParent) throw AppError.notFound('Carpeta padre destino no encontrada.', 'FOLDER_NOT_FOUND');
    if (targetParent.type !== 'CONTAINER') {
      throw AppError.badRequest('El destino debe ser una carpeta de tipo CONTAINER.', 'INVALID_PARENT_TYPE');
    }
    if (await foldersRepo.isDescendant(targetParentId, existing.id, tx)) {
      throw AppError.badRequest(
        'No se puede mover una carpeta dentro de su propia descendencia.',
        'CIRCULAR_HIERARCHY'
      );
    }
  }

  if (!FolderAccessPolicy.canMoveFolderToParent(principal, existing, targetParent)) {
    throw AppError.forbidden(
      'No tienes permisos para reubicar la carpeta en el destino seleccionado.',
      'FORBIDDEN'
    );
  }

  const subtreeHeight = await foldersRepo.getMaxSubtreeDepth(existing.id, tx);
  const targetParentDepth = targetParent ? FolderAccessPolicy.getDepth(targetParent) : 0;
  if (targetParentDepth + subtreeHeight > 3) {
    throw AppError.badRequest('La reubicación excede el límite máximo de 3 niveles.', 'MAX_DEPTH_EXCEEDED');
  }
  if (targetParentDepth === 2 && existing.type === 'CONTAINER') {
    throw AppError.badRequest(
      'No se puede mover una carpeta CONTAINER al nivel 3.',
      'LEVEL_3_CONTAINER_FORBIDDEN'
    );
  }

  if (!targetParent) return { movedIntoVault: false };
  return {
    newOwnerId: FolderAccessPolicy.resolveRootOwnerId(targetParent),
    movedIntoVault: FolderAccessPolicy.isInSystemVault(targetParent),
  };
}
