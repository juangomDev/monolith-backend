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
  formatPdfView,
  type PdfEntity,
  type PdfParserPort,
  type PdfsRepositoryPort,
} from '../domain/pdf.entity.js';
import { bulkDeletePdfs, bulkMovePdfs } from './pdfs-bulk.helper.js';
import {
  getPublicPdfDownload,
  getPublicPdfTextArtifact,
  writePdfTextArtifact,
} from './pdfs-public.helper.js';

const MAX_PDF_BYTES = 50 * 1024 * 1024;

export interface PdfsUseCasesDeps {
  pdfsRepo: PdfsRepositoryPort;
  foldersRepo: FoldersRepositoryPort;
  fileStorage: FileStoragePort;
  pdfParser: PdfParserPort;
  eventBus: EventBusPort;
  auditLogger: AuditLoggerPort;
  idGenerator: IdGeneratorPort;
  baseUrl: string;
}

export class PdfsUseCases {
  constructor(private readonly deps: PdfsUseCasesDeps) {}

  private async assertCanWritePdf(record: PdfEntity, principal: Principal): Promise<void> {
    const folder = record.folderId
      ? await this.deps.foldersRepo.findByIdWithContext(record.folderId)
      : null;
    if (!FolderAccessPolicy.canWriteResource(principal, folder)) {
      throw AppError.forbidden('No tienes permisos de edición sobre este PDF.', 'FORBIDDEN');
    }
  }

  public async uploadPdf(
    input: { buffer: Buffer; filename: string; folderId?: string },
    principal: Principal,
    ipAddress?: string
  ) {
    if (!input.buffer || input.buffer.length === 0) {
      throw AppError.badRequest('El archivo PDF no puede estar vacío.', 'EMPTY_FILE');
    }
    if (input.buffer.length > MAX_PDF_BYTES) {
      throw AppError.payloadTooLarge('El archivo PDF supera el límite de 50 MB.');
    }

    const folder = await resolveUploadTargetFolder(
      this.deps.foldersRepo,
      input.folderId,
      'PDF',
      principal
    );
    const parsed = await this.deps.pdfParser.parse(input.buffer, input.filename);
    const shortCode = this.deps.idGenerator.shortCode();
    const id = this.deps.idGenerator.uuid();
    const storagePath = `pdfs/${shortCode}.pdf`;
    const textArtifactPath = `pdfs/${shortCode}.text.json.gz`;

    await this.deps.fileStorage.writeBuffer(storagePath, input.buffer);
    try {
      const record = await this.deps.pdfsRepo.create({
        id,
        shortCode,
        originalName: input.filename || 'document.pdf',
        storagePath,
        textArtifactPath,
        sizeBytes: input.buffer.length,
        pageCount: parsed.pageCount,
        isScanned: parsed.isScanned,
        metadataCard: parsed.metadataCard,
        folderId: folder.id,
      });

      await writePdfTextArtifact(this.deps.fileStorage, textArtifactPath, {
        id: record.id,
        shortCode,
        originalName: record.originalName,
        pageCount: record.pageCount,
        isScanned: record.isScanned,
        metadataCard: record.metadataCard,
        pages: parsed.pages,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      });

      this.deps.eventBus.emit('pdf.mutated', { pdfId: record.id, folderId: folder.id });
      const actor = getPrincipalActorInfo(principal);
      await this.deps.auditLogger.log({
        actorId: actor.actorId,
        actorUsername: actor.actorUsername,
        action: 'PDF_UPLOAD',
        resourceType: 'PDF',
        resourceId: record.id,
        folderId: folder.id,
        ipAddress,
      });
      return formatPdfView(record, this.deps.baseUrl);
    } catch (err) {
      await this.deps.fileStorage.deleteFile(storagePath).catch(() => {});
      await this.deps.fileStorage.deleteFile(textArtifactPath).catch(() => {});
      throw err;
    }
  }

  public async listPdfs(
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
    const limit = Math.min(options.limit ?? 50, 100);
    const scope = FolderAccessPolicy.buildVisibilityScope(principal);
    const { items, total } = await this.deps.pdfsRepo.listVisible({
      scope,
      folderId: options.folderId,
      search: options.search,
      page,
      limit,
    });
    const totalPages = Math.max(1, Math.ceil(total / limit));

    return {
      pdfs: items.map((r) => formatPdfView(r, this.deps.baseUrl)),
      total,
      page,
      limit,
      totalPages,
      meta: { page, limit, total, totalPages, hasNext: page < totalPages },
    };
  }

  public getPublicPdfDownload(shortCode: string) {
    return getPublicPdfDownload(this.deps, shortCode);
  }

  public getPublicTextArtifact(shortCode: string) {
    return getPublicPdfTextArtifact(this.deps, shortCode);
  }

  public async renamePdf(id: string, originalName: string, principal: Principal, ipAddress?: string) {
    const record = await this.deps.pdfsRepo.findById(id);
    if (!record) throw AppError.notFound('PDF no encontrado.', 'PDF_NOT_FOUND');
    await this.assertCanWritePdf(record, principal);

    const updated = await this.deps.pdfsRepo.update(id, { originalName: originalName.trim() });
    this.deps.eventBus.emit('pdf.mutated', { pdfId: id, folderId: record.folderId });
    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'PDF_RENAME',
      resourceType: 'PDF',
      resourceId: id,
      folderId: record.folderId,
      ipAddress,
    });
    return formatPdfView(updated, this.deps.baseUrl);
  }

  public async updateMetadata(
    id: string,
    patch: Record<string, unknown>,
    principal: Principal,
    ipAddress?: string
  ) {
    const record = await this.deps.pdfsRepo.findById(id);
    if (!record) throw AppError.notFound('PDF no encontrado.', 'PDF_NOT_FOUND');
    await this.assertCanWritePdf(record, principal);

    const updated = await this.deps.pdfsRepo.update(id, {
      metadataCard: { ...(record.metadataCard ?? {}), ...patch },
    });
    this.deps.eventBus.emit('pdf.mutated', { pdfId: id, folderId: record.folderId });
    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'PDF_METADATA_UPDATE',
      resourceType: 'PDF',
      resourceId: id,
      folderId: record.folderId,
      ipAddress,
    });
    return formatPdfView(updated, this.deps.baseUrl);
  }

  public async replacePdf(
    id: string,
    input: { buffer: Buffer; filename: string },
    principal: Principal,
    ipAddress?: string
  ) {
    const record = await this.deps.pdfsRepo.findById(id);
    if (!record) throw AppError.notFound('PDF no encontrado.', 'PDF_NOT_FOUND');
    await this.assertCanWritePdf(record, principal);

    const parsed = await this.deps.pdfParser.parse(input.buffer, input.filename);
    const mergedMeta = {
      ...parsed.metadataCard,
      ...(record.metadataCard ?? {}),
      pageCount: parsed.pageCount,
      isScanned: parsed.isScanned,
    };

    await this.deps.fileStorage.writeBuffer(record.storagePath, input.buffer);
    const updated = await this.deps.pdfsRepo.update(id, {
      sizeBytes: input.buffer.length,
      pageCount: parsed.pageCount,
      isScanned: parsed.isScanned,
      metadataCard: mergedMeta,
    });
    await writePdfTextArtifact(this.deps.fileStorage, record.textArtifactPath, {
      id: updated.id,
      shortCode: updated.shortCode,
      originalName: updated.originalName,
      pageCount: updated.pageCount,
      isScanned: updated.isScanned,
      metadataCard: updated.metadataCard,
      pages: parsed.pages,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
    });

    this.deps.eventBus.emit('pdf.mutated', { pdfId: id, folderId: record.folderId });
    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'PDF_REPLACE',
      resourceType: 'PDF',
      resourceId: id,
      folderId: record.folderId,
      ipAddress,
    });
    return formatPdfView(updated, this.deps.baseUrl);
  }

  public async deletePdf(
    id: string,
    principal: Principal,
    ipAddress?: string
  ): Promise<{ deleted: boolean }> {
    const record = await this.deps.pdfsRepo.findById(id);
    if (!record) throw AppError.notFound('PDF no encontrado.', 'PDF_NOT_FOUND');
    await this.assertCanWritePdf(record, principal);

    await this.deps.pdfsRepo.deleteById(id);
    await this.deps.fileStorage.deleteFile(record.storagePath).catch(() => {});
    await this.deps.fileStorage.deleteFile(record.textArtifactPath).catch(() => {});
    this.deps.eventBus.emit('pdf.mutated', { pdfId: id, folderId: record.folderId });

    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'PDF_DELETE',
      resourceType: 'PDF',
      resourceId: id,
      folderId: record.folderId,
      ipAddress,
    });
    return { deleted: true };
  }

  public bulkDelete(ids: string[], principal: Principal, ipAddress?: string) {
    return bulkDeletePdfs(this.deps, ids, principal, ipAddress);
  }

  public bulkMove(ids: string[], targetFolderId: string, principal: Principal, ipAddress?: string) {
    return bulkMovePdfs(this.deps, ids, targetFolderId, principal, ipAddress);
  }
}
