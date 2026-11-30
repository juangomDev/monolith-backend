import type { Readable } from 'node:stream';
import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import { getPrincipalActorInfo, type Principal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import { isValidUuid } from '../../../core/domain/validation/uuid.js';
import type { AuditLoggerPort } from '../../../core/ports/audit-logger.port.js';
import type { FileStoragePort } from '../../../core/ports/file-storage.port.js';
import type { IdGeneratorPort } from '../../../core/ports/system.ports.js';
import { resolveUploadTargetFolder } from '../../folders/application/folder-target.helper.js';
import type { FoldersRepositoryPort } from '../../folders/domain/folders.ports.js';
import {
  formatImageView,
  type ImageEntity,
  type ImageProcessorPort,
  type ImagesRepositoryPort,
} from '../domain/image.entity.js';
import { bulkDeleteImages, bulkMoveImages } from './images-bulk.helper.js';

export interface ImagesUseCasesDeps {
  imagesRepo: ImagesRepositoryPort;
  foldersRepo: FoldersRepositoryPort;
  fileStorage: FileStoragePort;
  imageProcessor: ImageProcessorPort;
  auditLogger: AuditLoggerPort;
  idGenerator: IdGeneratorPort;
  baseUrl: string;
}

export class ImagesUseCases {
  constructor(private readonly deps: ImagesUseCasesDeps) {}

  private async assertCanWriteImage(image: ImageEntity, principal: Principal): Promise<void> {
    const folder = image.folderId
      ? await this.deps.foldersRepo.findByIdWithContext(image.folderId)
      : null;
    if (!FolderAccessPolicy.canWriteResource(principal, folder)) {
      throw AppError.forbidden('No tienes permisos de edición sobre esta imagen.', 'FORBIDDEN');
    }
  }

  public async saveImage(
    input: { buffer: Buffer; originalName: string; folderId?: string },
    principal: Principal,
    ipAddress?: string
  ) {
    const folder = await resolveUploadTargetFolder(
      this.deps.foldersRepo,
      input.folderId,
      'IMAGE',
      principal
    );
    const detected = await this.deps.imageProcessor.validate(input.buffer);
    const shortCode = this.deps.idGenerator.shortCode();
    const storagePath = `images/${shortCode}.${detected.ext}`;
    const thumbPath = `images/thumbs/${shortCode}.webp`;

    const [{ width, height }, thumbBuf] = await Promise.all([
      this.deps.imageProcessor.extractDimensions(input.buffer, detected.mime),
      this.deps.imageProcessor.createWebpThumbnail(input.buffer, detected.mime),
    ]);

    await this.deps.fileStorage.writeBuffer(storagePath, input.buffer);
    if (thumbBuf) await this.deps.fileStorage.writeBuffer(thumbPath, thumbBuf);

    try {
      const record = await this.deps.imagesRepo.create({
        id: this.deps.idGenerator.uuid(),
        shortCode,
        originalName: input.originalName || `image.${detected.ext}`,
        mimeType: detected.mime,
        sizeBytes: input.buffer.length,
        width,
        height,
        storagePath,
        folderId: folder.id,
      });

      const actor = getPrincipalActorInfo(principal);
      await this.deps.auditLogger.log({
        actorId: actor.actorId,
        actorUsername: actor.actorUsername,
        action: 'IMAGE_UPLOAD',
        resourceType: 'IMAGE',
        resourceId: record.id,
        folderId: folder.id,
        ipAddress,
      });

      return formatImageView(record, this.deps.baseUrl);
    } catch (err) {
      await this.deps.fileStorage.deleteFile(storagePath).catch(() => {});
      await this.deps.fileStorage.deleteFile(thumbPath).catch(() => {});
      throw err;
    }
  }

  public async listImages(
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
    const { items, total } = await this.deps.imagesRepo.listVisible({
      scope,
      folderId: options.folderId,
      search: options.search,
      page,
      limit,
    });

    const totalPages = Math.max(1, Math.ceil(total / limit));
    return {
      images: items.map((r) => formatImageView(r, this.deps.baseUrl)),
      total,
      page,
      limit,
      totalPages,
      meta: { page, limit, total, totalPages, hasNext: page < totalPages },
    };
  }

  public async getPublicImage(
    shortCode: string,
    variant?: 'thumb' | 'original'
  ): Promise<{ record: ImageEntity; stream: Readable; mimeType: string; isPrivate: boolean }> {
    const record = await this.deps.imagesRepo.findByShortCode(shortCode);
    if (!record) throw AppError.notFound('Imagen no encontrada.', 'IMAGE_NOT_FOUND');

    const folder = record.folderId
      ? await this.deps.foldersRepo.findByIdWithContext(record.folderId)
      : null;
    const isPrivate = folder ? FolderAccessPolicy.isEffectivelyPrivate(folder) : false;

    const thumbPath = `images/thumbs/${record.shortCode}.webp`;
    if (variant === 'thumb' && (await this.deps.fileStorage.exists(thumbPath))) {
      return {
        record,
        stream: this.deps.fileStorage.createReadStream(thumbPath),
        mimeType: 'image/webp',
        isPrivate,
      };
    }

    if (!(await this.deps.fileStorage.exists(record.storagePath))) {
      throw AppError.notFound('Archivo físico de imagen no encontrado.', 'FILE_NOT_FOUND');
    }

    return {
      record,
      stream: this.deps.fileStorage.createReadStream(record.storagePath),
      mimeType: record.mimeType,
      isPrivate,
    };
  }

  public async renameImage(id: string, originalName: string, principal: Principal, ipAddress?: string) {
    const record = await this.deps.imagesRepo.findById(id);
    if (!record) throw AppError.notFound('Imagen no encontrada.', 'IMAGE_NOT_FOUND');
    await this.assertCanWriteImage(record, principal);

    const updated = await this.deps.imagesRepo.update(id, { originalName: originalName.trim() });
    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'IMAGE_RENAME',
      resourceType: 'IMAGE',
      resourceId: id,
      folderId: record.folderId,
      metadata: { originalName: updated.originalName },
      ipAddress,
    });
    return formatImageView(updated, this.deps.baseUrl);
  }

  public async updateMetadata(
    id: string,
    metadataPatch: Record<string, unknown>,
    principal: Principal,
    ipAddress?: string
  ) {
    const record = await this.deps.imagesRepo.findById(id);
    if (!record) throw AppError.notFound('Imagen no encontrada.', 'IMAGE_NOT_FOUND');
    await this.assertCanWriteImage(record, principal);

    const updated = await this.deps.imagesRepo.update(id, {
      metadataCard: { ...(record.metadataCard ?? {}), ...metadataPatch },
    });
    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'IMAGE_METADATA_UPDATE',
      resourceType: 'IMAGE',
      resourceId: id,
      folderId: record.folderId,
      ipAddress,
    });
    return formatImageView(updated, this.deps.baseUrl);
  }

  public async replaceImage(
    id: string,
    input: { buffer: Buffer; originalName: string },
    principal: Principal,
    ipAddress?: string
  ) {
    const record = await this.deps.imagesRepo.findById(id);
    if (!record) throw AppError.notFound('Imagen no encontrada.', 'IMAGE_NOT_FOUND');
    await this.assertCanWriteImage(record, principal);

    const detected = await this.deps.imageProcessor.validate(input.buffer);
    const newPath = `images/${record.shortCode}.${detected.ext}`;
    const thumbPath = `images/thumbs/${record.shortCode}.webp`;
    const [{ width, height }, thumbBuf] = await Promise.all([
      this.deps.imageProcessor.extractDimensions(input.buffer, detected.mime),
      this.deps.imageProcessor.createWebpThumbnail(input.buffer, detected.mime),
    ]);

    const oldPath = record.storagePath;
    await this.deps.fileStorage.writeBuffer(newPath, input.buffer);
    if (thumbBuf) {
      await this.deps.fileStorage.writeBuffer(thumbPath, thumbBuf);
    } else {
      await this.deps.fileStorage.deleteFile(thumbPath).catch(() => {});
    }

    const updated = await this.deps.imagesRepo.update(id, {
      originalName: input.originalName || record.originalName,
      mimeType: detected.mime,
      sizeBytes: input.buffer.length,
      width,
      height,
      storagePath: newPath,
    });

    if (oldPath !== newPath) {
      await this.deps.fileStorage.deleteFile(oldPath).catch(() => {});
    }

    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'IMAGE_REPLACE',
      resourceType: 'IMAGE',
      resourceId: id,
      folderId: record.folderId,
      ipAddress,
    });

    return formatImageView(updated, this.deps.baseUrl);
  }

  public async deleteImage(id: string, principal: Principal, ipAddress?: string): Promise<void> {
    const record = await this.deps.imagesRepo.findById(id);
    if (!record) throw AppError.notFound('Imagen no encontrada.', 'IMAGE_NOT_FOUND');
    await this.assertCanWriteImage(record, principal);

    await this.deps.imagesRepo.deleteById(id);
    await this.deps.fileStorage.deleteFile(record.storagePath).catch(() => {});
    await this.deps.fileStorage.deleteFile(`images/thumbs/${record.shortCode}.webp`).catch(() => {});

    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'IMAGE_DELETE',
      resourceType: 'IMAGE',
      resourceId: id,
      folderId: record.folderId,
      ipAddress,
    });
  }

  public bulkDelete(ids: string[], principal: Principal, ipAddress?: string) {
    return bulkDeleteImages(this.deps, ids, principal, ipAddress);
  }

  public bulkMove(ids: string[], targetFolderId: string, principal: Principal, ipAddress?: string) {
    return bulkMoveImages(this.deps, ids, targetFolderId, principal, ipAddress);
  }
}
