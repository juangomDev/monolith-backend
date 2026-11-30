import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import {
  getPrincipalActorInfo,
  type FolderType,
  type Principal,
} from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import { isValidUuid } from '../../../core/domain/validation/uuid.js';
import type { AuditLoggerPort } from '../../../core/ports/audit-logger.port.js';
import type {
  FolderAssetsPort,
  FoldersRepositoryPort,
  MovableAssetRef,
} from '../domain/folders.ports.js';

export interface MoveResourceUseCaseDeps {
  foldersRepo: FoldersRepositoryPort;
  assetsPort: FolderAssetsPort;
  auditLogger: AuditLoggerPort;
}

export class MoveResourceUseCase {
  constructor(private readonly deps: MoveResourceUseCaseDeps) {}

  private async validateMove(
    resourceId: string,
    targetFolderId: string,
    expectedType: Exclude<FolderType, 'CONTAINER'>,
    principal: Principal,
    loadAsset: (id: string) => Promise<MovableAssetRef | null>
  ): Promise<{ asset: MovableAssetRef; targetFolderName: string }> {
    if (!isValidUuid(resourceId)) {
      throw AppError.badRequest('El ID del recurso debe ser un UUID válido.', 'INVALID_ID');
    }
    if (!isValidUuid(targetFolderId)) {
      throw AppError.badRequest('El folderId destino debe ser un UUID válido.', 'INVALID_ID');
    }

    const asset = await loadAsset(resourceId);
    if (!asset) {
      throw AppError.notFound('Recurso no encontrado.', 'RESOURCE_NOT_FOUND');
    }

    // P-03: Validar permiso EDIT en la carpeta ORIGEN (fail-closed si folderId es null)
    const sourceFolder = asset.folderId
      ? await this.deps.foldersRepo.findByIdWithContext(asset.folderId)
      : null;
    if (!FolderAccessPolicy.canWriteResource(principal, sourceFolder)) {
      throw AppError.forbidden(
        'No tienes permisos de edición sobre la carpeta origen del recurso.',
        'FORBIDDEN'
      );
    }

    // Validar permiso EDIT y tipo en la carpeta DESTINO
    const targetFolder = await this.deps.foldersRepo.findByIdWithContext(targetFolderId);
    if (!targetFolder) {
      throw AppError.notFound('Carpeta destino no encontrada.', 'FOLDER_NOT_FOUND');
    }
    if (targetFolder.type !== expectedType) {
      throw AppError.badRequest(
        `La carpeta destino debe ser de tipo ${expectedType}.`,
        'FOLDER_TYPE_MISMATCH'
      );
    }
    if (!FolderAccessPolicy.canWriteAssets(principal, targetFolder)) {
      throw AppError.forbidden(
        'No tienes permisos de edición sobre la carpeta destino.',
        'FORBIDDEN'
      );
    }

    return { asset, targetFolderName: targetFolder.name };
  }

  public async moveImageToFolder(
    imageId: string,
    targetFolderId: string,
    principal: Principal,
    ipAddress?: string
  ) {
    const { asset, targetFolderName } = await this.validateMove(
      imageId,
      targetFolderId,
      'IMAGE',
      principal,
      (id) => this.deps.assetsPort.findImageRef(id)
    );

    const moved = await this.deps.assetsPort.moveImage(imageId, targetFolderId);
    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'IMAGE_MOVE',
      resourceType: 'IMAGE',
      resourceId: imageId,
      folderId: targetFolderId,
      metadata: { fromFolderId: asset.folderId, toFolderId: targetFolderId, targetFolderName },
      ipAddress,
    });
    return moved;
  }

  public async moveTableToFolder(
    tableId: string,
    targetFolderId: string,
    principal: Principal,
    ipAddress?: string
  ) {
    const { asset, targetFolderName } = await this.validateMove(
      tableId,
      targetFolderId,
      'TABLE',
      principal,
      (id) => this.deps.assetsPort.findTableRef(id)
    );

    const moved = await this.deps.assetsPort.moveTable(tableId, targetFolderId);
    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'TABLE_MOVE',
      resourceType: 'TABLE',
      resourceId: tableId,
      folderId: targetFolderId,
      metadata: { fromFolderId: asset.folderId, toFolderId: targetFolderId, targetFolderName },
      ipAddress,
    });
    return moved;
  }

  public async movePdfToFolder(
    pdfId: string,
    targetFolderId: string,
    principal: Principal,
    ipAddress?: string
  ) {
    const { asset, targetFolderName } = await this.validateMove(
      pdfId,
      targetFolderId,
      'PDF',
      principal,
      (id) => this.deps.assetsPort.findPdfRef(id)
    );

    const moved = await this.deps.assetsPort.movePdf(pdfId, targetFolderId);
    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'PDF_MOVE',
      resourceType: 'PDF',
      resourceId: pdfId,
      folderId: targetFolderId,
      metadata: { fromFolderId: asset.folderId, toFolderId: targetFolderId, targetFolderName },
      ipAddress,
    });
    return moved;
  }
}
