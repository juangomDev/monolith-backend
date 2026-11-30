import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import type { Principal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import { isValidUuid } from '../../../core/domain/validation/uuid.js';
import type { FolderWithContext } from '../domain/folder.entity.js';
import type { FoldersRepositoryPort } from '../domain/folders.ports.js';

export async function resolveUploadTargetFolder(
  foldersRepo: FoldersRepositoryPort,
  folderId: string | undefined,
  expectedType: 'IMAGE' | 'TABLE' | 'PDF',
  principal: Principal
): Promise<FolderWithContext> {
  if (!folderId) {
    if (principal.kind === 'USER' && principal.role === 'COLLABORATOR') {
      throw AppError.forbidden(
        'Los colaboradores solo pueden subir archivos a carpetas compartidas con permiso EDIT.',
        'FORBIDDEN'
      );
    }
    const ownerUserId =
      principal.kind === 'USER' ? principal.id : await foldersRepo.findDefaultAdminUserId();
    return foldersRepo.findOrCreateDefaultFolder(ownerUserId, expectedType);
  }

  if (!isValidUuid(folderId)) {
    throw AppError.badRequest('folderId debe ser un UUID válido.', 'INVALID_ID');
  }

  const folder = await foldersRepo.findByIdWithContext(folderId);
  if (!folder) {
    throw AppError.notFound('Carpeta destino no encontrada.', 'FOLDER_NOT_FOUND');
  }

  if (!FolderAccessPolicy.canWriteAssets(principal, folder)) {
    throw AppError.forbidden(
      'No tienes permisos de edición sobre la carpeta destino.',
      'FORBIDDEN'
    );
  }

  if (folder.type === 'CONTAINER') {
    throw AppError.badRequest(
      'No se permite subir archivos a una carpeta contenedora. Selecciona una subcarpeta especializada.',
      'CANNOT_UPLOAD_TO_CONTAINER_FOLDER'
    );
  }

  if (folder.type !== expectedType) {
    throw AppError.badRequest(
      `Incompatibilidad: este archivo solo puede subirse a carpetas de tipo '${expectedType}'.`,
      'INVALID_FOLDER_TYPE'
    );
  }

  return folder;
}
