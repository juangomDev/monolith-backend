import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import { getPrincipalActorInfo, type Principal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import { isValidUuid } from '../../../core/domain/validation/uuid.js';
import type { AuditLoggerPort } from '../../../core/ports/audit-logger.port.js';
import type { EventBusPort } from '../../../core/ports/event-bus.port.js';
import type { FileStoragePort } from '../../../core/ports/file-storage.port.js';
import type { IdGeneratorPort } from '../../../core/ports/system.ports.js';
import { resolveUploadTargetFolder } from '../../folders/application/folder-target.helper.js';
import type { FoldersRepositoryPort } from '../../folders/domain/folders.ports.js';
import {
  buildInitialTableMetadata,
  formatTableView,
  type TableEntity,
  type TableParserPort,
  type TablesRepositoryPort,
} from '../domain/table.entity.js';
import { bulkDeleteTables, bulkMoveTables, bulkUpdateTablesAuth } from './tables-bulk.helper.js';
import {
  getPublicTableDownload,
  getPublicTableGzip,
  getPublicTablePaginated,
  resolveTableExtension,
  writeCleanTableGzip,
} from './tables-public.helper.js';

export interface TablesUseCasesDeps {
  tablesRepo: TablesRepositoryPort;
  foldersRepo: FoldersRepositoryPort;
  fileStorage: FileStoragePort;
  tableParser: TableParserPort;
  eventBus: EventBusPort;
  auditLogger: AuditLoggerPort;
  idGenerator: IdGeneratorPort;
  baseUrl: string;
}

export class TablesUseCases {
  constructor(private readonly deps: TablesUseCasesDeps) {}

  private async assertCanWriteTable(record: TableEntity, principal: Principal): Promise<void> {
    const folder = record.folderId
      ? await this.deps.foldersRepo.findByIdWithContext(record.folderId)
      : null;
    if (!FolderAccessPolicy.canWriteResource(principal, folder)) {
      throw AppError.forbidden('No tienes permisos de edición sobre esta tabla.', 'FORBIDDEN');
    }
  }

  public async saveTable(
    input: { buffer: Buffer; filename: string; mimetype?: string; folderId?: string },
    principal: Principal,
    ipAddress?: string
  ) {
    const folder = await resolveUploadTargetFolder(
      this.deps.foldersRepo,
      input.folderId,
      'TABLE',
      principal
    );
    const ext = resolveTableExtension(input.filename, input.mimetype);
    const parsed = await this.deps.tableParser.parse(input.buffer, ext);
    const shortCode = this.deps.idGenerator.shortCode();
    const id = this.deps.idGenerator.uuid();
    const storagePath = `tables/${shortCode}${ext}`;
    const tableName = input.filename || `tabla${ext}`;
    const metadataCard = buildInitialTableMetadata(tableName, parsed.columns, parsed.rows.length);

    await this.deps.fileStorage.writeBuffer(storagePath, input.buffer);
    await writeCleanTableGzip(this.deps.fileStorage, shortCode, {
      id,
      shortCode,
      tableName,
      rowCount: parsed.rows.length,
      columns: parsed.columns,
      data: parsed.rows,
      metadataCard,
    });

    try {
      const record = await this.deps.tablesRepo.create({
        id,
        shortCode,
        tableName,
        rowCount: parsed.rows.length,
        columnsSchema: parsed.columns,
        metadataCard,
        sizeBytes: input.buffer.length,
        storagePath,
        folderId: folder.id,
      });

      this.deps.eventBus.emit('table.mutated', { tableId: record.id, folderId: folder.id });
      const actor = getPrincipalActorInfo(principal);
      await this.deps.auditLogger.log({
        actorId: actor.actorId,
        actorUsername: actor.actorUsername,
        action: 'TABLE_UPLOAD',
        resourceType: 'TABLE',
        resourceId: record.id,
        folderId: folder.id,
        ipAddress,
      });
      return formatTableView(record, this.deps.baseUrl);
    } catch (err) {
      await this.deps.fileStorage.deleteFile(storagePath).catch(() => {});
      await this.deps.fileStorage.deleteFile(`tables/${shortCode}.data.json.gz`).catch(() => {});
      throw err;
    }
  }

  public async listTables(
    options: { page?: number; limit?: number; folderId?: string; search?: string },
    principal: Principal
  ) {
    if (options.folderId) {
      if (!isValidUuid(options.folderId)) {
        throw AppError.badRequest('folderId debe ser un UUID válido.', 'INVALID_ID');
      }
      const folder = await this.deps.foldersRepo.findByIdWithContext(options.folderId);
      if (!folder) throw AppError.notFound('Carpeta no encontrada.', 'FOLDER_NOT_FOUND');
      if (!FolderAccessPolicy.canRead(principal, folder)) {
        throw AppError.forbidden('No tienes permisos para ver esta carpeta.', 'FORBIDDEN');
      }
    }

    const page = options.page ?? 1;
    const limit = Math.min(options.limit ?? 20, 100);
    const scope = FolderAccessPolicy.buildVisibilityScope(principal);
    const { items, total } = await this.deps.tablesRepo.listVisible({
      scope,
      folderId: options.folderId,
      search: options.search,
      page,
      limit,
    });
    const totalPages = Math.max(1, Math.ceil(total / limit));

    return {
      tables: items.map((r) => formatTableView(r, this.deps.baseUrl)),
      total,
      page,
      limit,
      totalPages,
      meta: { page, limit, total, totalPages, hasNext: page < totalPages },
    };
  }

  public getPublicDownload(shortCode: string, principal?: Principal) {
    return getPublicTableDownload(this.deps, shortCode, principal);
  }

  public getPrecalcGzip(shortCode: string, principal?: Principal) {
    return getPublicTableGzip(this.deps, shortCode, principal);
  }

  public getPublicDataPaginated(
    shortCode: string,
    page: number,
    limit: number,
    query?: Record<string, unknown>,
    principal?: Principal
  ) {
    return getPublicTablePaginated(this.deps, shortCode, page, limit, query, principal);
  }

  public async renameTable(id: string, tableName: string, principal: Principal, ipAddress?: string) {
    const record = await this.deps.tablesRepo.findById(id);
    if (!record) throw AppError.notFound('Tabla no encontrada.', 'TABLE_NOT_FOUND');
    await this.assertCanWriteTable(record, principal);

    const updated = await this.deps.tablesRepo.update(id, { tableName: tableName.trim() });
    this.deps.eventBus.emit('table.mutated', { tableId: id, folderId: record.folderId });
    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'TABLE_RENAME',
      resourceType: 'TABLE',
      resourceId: id,
      folderId: record.folderId,
      ipAddress,
    });
    return formatTableView(updated, this.deps.baseUrl);
  }

  public async updateMetadata(
    id: string,
    patch: Record<string, unknown>,
    principal: Principal,
    ipAddress?: string
  ) {
    const record = await this.deps.tablesRepo.findById(id);
    if (!record) throw AppError.notFound('Tabla no encontrada.', 'TABLE_NOT_FOUND');
    await this.assertCanWriteTable(record, principal);

    if (
      Object.prototype.hasOwnProperty.call(patch, 'requireAuth') &&
      (principal.kind !== 'USER' || principal.role !== 'ADMIN')
    ) {
      throw AppError.forbidden(
        'Solo un administrador puede modificar la protección de acceso (requireAuth) de una tabla.',
        'FORBIDDEN'
      );
    }

    const updated = await this.deps.tablesRepo.update(id, {
      metadataCard: { ...(record.metadataCard ?? {}), ...patch },
    });
    this.deps.eventBus.emit('table.mutated', { tableId: id, folderId: record.folderId });
    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'TABLE_METADATA_UPDATE',
      resourceType: 'TABLE',
      resourceId: id,
      folderId: record.folderId,
      ipAddress,
    });
    return formatTableView(updated, this.deps.baseUrl);
  }

  public async replaceTable(
    id: string,
    input: { buffer: Buffer; filename: string; mimetype?: string },
    principal: Principal,
    ipAddress?: string
  ) {
    const record = await this.deps.tablesRepo.findById(id);
    if (!record) throw AppError.notFound('Tabla no encontrada.', 'TABLE_NOT_FOUND');
    await this.assertCanWriteTable(record, principal);

    const ext = resolveTableExtension(input.filename, input.mimetype);
    const parsed = await this.deps.tableParser.parse(input.buffer, ext);
    const newPath = `tables/${record.shortCode}${ext}`;
    const autoMeta = buildInitialTableMetadata(
      input.filename || record.tableName,
      parsed.columns,
      parsed.rows.length
    );
    const mergedMeta = { ...autoMeta, ...(record.metadataCard ?? {}), rowCount: parsed.rows.length };

    const oldPath = record.storagePath;
    await this.deps.fileStorage.writeBuffer(newPath, input.buffer);
    await writeCleanTableGzip(this.deps.fileStorage, record.shortCode, {
      id: record.id,
      shortCode: record.shortCode,
      tableName: record.tableName,
      rowCount: parsed.rows.length,
      columns: parsed.columns,
      data: parsed.rows,
      metadataCard: mergedMeta,
    });

    const updated = await this.deps.tablesRepo.update(id, {
      rowCount: parsed.rows.length,
      columnsSchema: parsed.columns,
      metadataCard: mergedMeta,
      sizeBytes: input.buffer.length,
      storagePath: newPath,
    });
    if (oldPath !== newPath) await this.deps.fileStorage.deleteFile(oldPath).catch(() => {});

    this.deps.eventBus.emit('table.mutated', { tableId: id, folderId: record.folderId });
    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'TABLE_REPLACE',
      resourceType: 'TABLE',
      resourceId: id,
      folderId: record.folderId,
      ipAddress,
    });
    return formatTableView(updated, this.deps.baseUrl);
  }

  public async deleteTable(id: string, principal: Principal, ipAddress?: string): Promise<void> {
    const record = await this.deps.tablesRepo.findById(id);
    if (!record) throw AppError.notFound('Tabla no encontrada.', 'TABLE_NOT_FOUND');
    await this.assertCanWriteTable(record, principal);

    await this.deps.tablesRepo.deleteById(id);
    await this.deps.fileStorage.deleteFile(record.storagePath).catch(() => {});
    await this.deps.fileStorage.deleteFile(`tables/${record.shortCode}.data.json.gz`).catch(() => {});
    this.deps.eventBus.emit('table.mutated', { tableId: id, folderId: record.folderId });

    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'TABLE_DELETE',
      resourceType: 'TABLE',
      resourceId: id,
      folderId: record.folderId,
      ipAddress,
    });
  }

  public bulkDelete(ids: string[], principal: Principal, ipAddress?: string) {
    return bulkDeleteTables(this.deps, ids, principal, ipAddress);
  }

  public bulkMove(ids: string[], targetFolderId: string, principal: Principal, ipAddress?: string) {
    return bulkMoveTables(this.deps, ids, targetFolderId, principal, ipAddress);
  }

  public bulkUpdateAuth(
    input: { folderId?: string; ids?: string[]; requireAuth: boolean },
    principal: Principal,
    ipAddress?: string
  ) {
    return bulkUpdateTablesAuth(this.deps, input, principal, ipAddress);
  }
}
