import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import { getPrincipalActorInfo, type Principal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import type { AuditLoggerPort } from '../../../core/ports/audit-logger.port.js';
import type { EventBusPort } from '../../../core/ports/event-bus.port.js';
import type { FileStoragePort } from '../../../core/ports/file-storage.port.js';
import { resolveUploadTargetFolder } from '../../folders/application/folder-target.helper.js';
import type { FoldersRepositoryPort } from '../../folders/domain/folders.ports.js';
import type { PdfsRepositoryPort } from '../domain/pdf.entity.js';

export interface PdfsBulkDeps {
  pdfsRepo: PdfsRepositoryPort;
  foldersRepo: FoldersRepositoryPort;
  fileStorage: FileStoragePort;
  eventBus: EventBusPort;
  auditLogger: AuditLoggerPort;
}

export async function bulkDeletePdfs(
  deps: PdfsBulkDeps,
  ids: string[],
  principal: Principal,
  ipAddress?: string
): Promise<{ deletedCount: number }> {
  const records = await deps.pdfsRepo.findByIds(ids);
  for (const rec of records) {
    const folder = rec.folderId
      ? await deps.foldersRepo.findByIdWithContext(rec.folderId)
      : null;
    if (!FolderAccessPolicy.canWriteResource(principal, folder)) {
      throw AppError.forbidden('Sin permisos de edición sobre uno o más PDFs del lote.', 'FORBIDDEN');
    }
  }

  const deletedCount = await deps.pdfsRepo.deleteMany(records.map((r) => r.id));
  await Promise.allSettled(
    records.flatMap((r) => [
      deps.fileStorage.deleteFile(r.storagePath),
      deps.fileStorage.deleteFile(r.textArtifactPath),
    ])
  );
  for (const r of records) {
    deps.eventBus.emit('pdf.mutated', { pdfId: r.id, folderId: r.folderId });
  }

  const actor = getPrincipalActorInfo(principal);
  await deps.auditLogger.log({
    actorId: actor.actorId,
    actorUsername: actor.actorUsername,
    action: 'PDF_BULK_DELETE',
    resourceType: 'PDF',
    metadata: { deletedCount },
    ipAddress,
  });
  return { deletedCount };
}

export async function bulkMovePdfs(
  deps: PdfsBulkDeps,
  ids: string[],
  targetFolderId: string,
  principal: Principal,
  ipAddress?: string
): Promise<{ movedCount: number }> {
  const targetFolder = await resolveUploadTargetFolder(
    deps.foldersRepo,
    targetFolderId,
    'PDF',
    principal
  );
  const records = await deps.pdfsRepo.findByIds(ids);
  for (const rec of records) {
    const folder = rec.folderId
      ? await deps.foldersRepo.findByIdWithContext(rec.folderId)
      : null;
    if (!FolderAccessPolicy.canWriteResource(principal, folder)) {
      throw AppError.forbidden('Sin permisos de edición sobre uno o más PDFs origen.', 'FORBIDDEN');
    }
  }

  const movedCount = await deps.pdfsRepo.updateFolderMany(
    records.map((r) => r.id),
    targetFolder.id
  );
  for (const r of records) {
    deps.eventBus.emit('pdf.mutated', { pdfId: r.id, folderId: targetFolder.id });
  }

  const actor = getPrincipalActorInfo(principal);
  await deps.auditLogger.log({
    actorId: actor.actorId,
    actorUsername: actor.actorUsername,
    action: 'PDF_BULK_MOVE',
    resourceType: 'PDF',
    folderId: targetFolder.id,
    metadata: { movedCount, targetFolderId },
    ipAddress,
  });
  return { movedCount };
}
