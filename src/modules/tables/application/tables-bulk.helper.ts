import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import { getPrincipalActorInfo, type Principal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import type { AuditLoggerPort } from '../../../core/ports/audit-logger.port.js';
import type { EventBusPort } from '../../../core/ports/event-bus.port.js';
import type { FileStoragePort } from '../../../core/ports/file-storage.port.js';
import { resolveUploadTargetFolder } from '../../folders/application/folder-target.helper.js';
import type { FoldersRepositoryPort } from '../../folders/domain/folders.ports.js';
import type { TableEntity, TablesRepositoryPort } from '../domain/table.entity.js';

export interface TablesBulkDeps {
  tablesRepo: TablesRepositoryPort;
  foldersRepo: FoldersRepositoryPort;
  fileStorage: FileStoragePort;
  eventBus: EventBusPort;
  auditLogger: AuditLoggerPort;
}

export async function bulkDeleteTables(
  deps: TablesBulkDeps,
  ids: string[],
  principal: Principal,
  ipAddress?: string
): Promise<{ deletedCount: number }> {
  const records = await deps.tablesRepo.findByIds(ids);
  for (const rec of records) {
    const folder = rec.folderId
      ? await deps.foldersRepo.findByIdWithContext(rec.folderId)
      : null;
    if (!FolderAccessPolicy.canWriteResource(principal, folder)) {
      throw AppError.forbidden('Sin permisos de edición sobre una o más tablas del lote.', 'FORBIDDEN');
    }
  }

  const deletedCount = await deps.tablesRepo.deleteMany(records.map((r) => r.id));
  await Promise.allSettled(
    records.flatMap((r) => [
      deps.fileStorage.deleteFile(r.storagePath),
      deps.fileStorage.deleteFile(`tables/${r.shortCode}.data.json.gz`),
    ])
  );
  for (const r of records) {
    deps.eventBus.emit('table.mutated', { tableId: r.id, folderId: r.folderId });
  }

  const actor = getPrincipalActorInfo(principal);
  await deps.auditLogger.log({
    actorId: actor.actorId,
    actorUsername: actor.actorUsername,
    action: 'TABLE_BULK_DELETE',
    resourceType: 'TABLE',
    metadata: { deletedCount },
    ipAddress,
  });
  return { deletedCount };
}

export async function bulkMoveTables(
  deps: TablesBulkDeps,
  ids: string[],
  targetFolderId: string,
  principal: Principal,
  ipAddress?: string
): Promise<{ movedCount: number }> {
  const targetFolder = await resolveUploadTargetFolder(
    deps.foldersRepo,
    targetFolderId,
    'TABLE',
    principal
  );
  const records: TableEntity[] = await deps.tablesRepo.findByIds(ids);
  for (const rec of records) {
    const folder = rec.folderId
      ? await deps.foldersRepo.findByIdWithContext(rec.folderId)
      : null;
    if (!FolderAccessPolicy.canWriteResource(principal, folder)) {
      throw AppError.forbidden('Sin permisos de edición sobre una o más tablas origen.', 'FORBIDDEN');
    }
  }

  const movedCount = await deps.tablesRepo.updateFolderMany(
    records.map((r) => r.id),
    targetFolder.id
  );
  for (const r of records) {
    deps.eventBus.emit('table.mutated', { tableId: r.id, folderId: targetFolder.id });
  }

  const actor = getPrincipalActorInfo(principal);
  await deps.auditLogger.log({
    actorId: actor.actorId,
    actorUsername: actor.actorUsername,
    action: 'TABLE_BULK_MOVE',
    resourceType: 'TABLE',
    folderId: targetFolder.id,
    metadata: { movedCount, targetFolderId },
    ipAddress,
  });
  return { movedCount };
}

export async function bulkUpdateTablesAuth(
  deps: TablesBulkDeps,
  input: { folderId?: string; ids?: string[]; requireAuth: boolean },
  principal: Principal,
  ipAddress?: string
): Promise<{ updatedCount: number; requireAuth: boolean; tableIds: string[] }> {
  let records: TableEntity[] = [];

  if (input.folderId) {
    const folder = await deps.foldersRepo.findByIdWithContext(input.folderId);
    if (!folder) {
      throw AppError.notFound('Carpeta no encontrada.', 'FOLDER_NOT_FOUND');
    }

    const scope = { kind: 'ALL' } as const;
    const pageSize = 100;
    let page = 1;
    let total = 0;
    do {
      const batch = await deps.tablesRepo.listVisible({
        scope,
        folderId: input.folderId,
        page,
        limit: pageSize,
      });
      records.push(...batch.items);
      total = batch.total;
      page += 1;
    } while (records.length < total);
  } else if (input.ids && input.ids.length > 0) {
    records = await deps.tablesRepo.findByIds(input.ids);
  }

  const updatedIds: string[] = [];
  for (const rec of records) {
    await deps.tablesRepo.update(rec.id, {
      metadataCard: {
        ...(rec.metadataCard ?? {}),
        requireAuth: input.requireAuth,
      },
    });
    updatedIds.push(rec.id);
    deps.eventBus.emit('table.mutated', { tableId: rec.id, folderId: rec.folderId });
  }

  const actor = getPrincipalActorInfo(principal);
  await deps.auditLogger.log({
    actorId: actor.actorId,
    actorUsername: actor.actorUsername,
    action: 'TABLE_AUTH_BULK_UPDATE',
    resourceType: 'TABLE',
    folderId: input.folderId ?? null,
    metadata: {
      updatedCount: updatedIds.length,
      requireAuth: input.requireAuth,
      tableIds: updatedIds,
    },
    ipAddress,
  });

  return {
    updatedCount: updatedIds.length,
    requireAuth: input.requireAuth,
    tableIds: updatedIds,
  };
}
