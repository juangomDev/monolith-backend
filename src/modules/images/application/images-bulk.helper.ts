import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import { getPrincipalActorInfo, type Principal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import type { AuditLoggerPort } from '../../../core/ports/audit-logger.port.js';
import type { FileStoragePort } from '../../../core/ports/file-storage.port.js';
import { resolveUploadTargetFolder } from '../../folders/application/folder-target.helper.js';
import type { FoldersRepositoryPort } from '../../folders/domain/folders.ports.js';
import type { ImageEntity, ImagesRepositoryPort } from '../domain/image.entity.js';

export interface ImagesBulkDeps {
  imagesRepo: ImagesRepositoryPort;
  foldersRepo: FoldersRepositoryPort;
  fileStorage: FileStoragePort;
  auditLogger: AuditLoggerPort;
}

export async function bulkDeleteImages(
  deps: ImagesBulkDeps,
  ids: string[],
  principal: Principal,
  ipAddress?: string
): Promise<{ deletedCount: number }> {
  const records = await deps.imagesRepo.findByIds(ids);
  const allowed: ImageEntity[] = [];
  for (const rec of records) {
    const folder = rec.folderId
      ? await deps.foldersRepo.findByIdWithContext(rec.folderId)
      : null;
    if (!FolderAccessPolicy.canWriteResource(principal, folder)) {
      throw AppError.forbidden('Sin permisos de edición sobre una o más imágenes del lote.', 'FORBIDDEN');
    }
    allowed.push(rec);
  }

  const deletedCount = await deps.imagesRepo.deleteMany(allowed.map((r) => r.id));
  await Promise.allSettled(
    allowed.flatMap((r) => [
      deps.fileStorage.deleteFile(r.storagePath),
      deps.fileStorage.deleteFile(`images/thumbs/${r.shortCode}.webp`),
    ])
  );

  const actor = getPrincipalActorInfo(principal);
  await deps.auditLogger.log({
    actorId: actor.actorId,
    actorUsername: actor.actorUsername,
    action: 'IMAGE_BULK_DELETE',
    resourceType: 'IMAGE',
    metadata: { deletedCount },
    ipAddress,
  });
  return { deletedCount };
}

export async function bulkMoveImages(
  deps: ImagesBulkDeps,
  ids: string[],
  targetFolderId: string,
  principal: Principal,
  ipAddress?: string
): Promise<{ movedCount: number }> {
  const targetFolder = await resolveUploadTargetFolder(
    deps.foldersRepo,
    targetFolderId,
    'IMAGE',
    principal
  );
  const records = await deps.imagesRepo.findByIds(ids);
  for (const rec of records) {
    const folder = rec.folderId
      ? await deps.foldersRepo.findByIdWithContext(rec.folderId)
      : null;
    if (!FolderAccessPolicy.canWriteResource(principal, folder)) {
      throw AppError.forbidden('Sin permisos de edición sobre una o más imágenes origen.', 'FORBIDDEN');
    }
  }

  const movedCount = await deps.imagesRepo.updateFolderMany(
    records.map((r) => r.id),
    targetFolder.id
  );
  const actor = getPrincipalActorInfo(principal);
  await deps.auditLogger.log({
    actorId: actor.actorId,
    actorUsername: actor.actorUsername,
    action: 'IMAGE_BULK_MOVE',
    resourceType: 'IMAGE',
    folderId: targetFolder.id,
    metadata: { movedCount, targetFolderId },
    ipAddress,
  });
  return { movedCount };
}
