import type { Readable } from 'node:stream';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import type { FileStoragePort } from '../../../core/ports/file-storage.port.js';
import type { FoldersRepositoryPort } from '../../folders/domain/folders.ports.js';
import type {
  PdfEntity,
  PdfsRepositoryPort,
  PdfTextArtifact,
} from '../domain/pdf.entity.js';

const gzipAsync = promisify(zlib.gzip);
const gunzipAsync = promisify(zlib.gunzip);

export interface PdfPublicDeps {
  pdfsRepo: PdfsRepositoryPort;
  foldersRepo: FoldersRepositoryPort;
  fileStorage: FileStoragePort;
}

export async function writePdfTextArtifact(
  fileStorage: FileStoragePort,
  pathRel: string,
  artifact: PdfTextArtifact
): Promise<void> {
  const gz = await gzipAsync(Buffer.from(JSON.stringify(artifact), 'utf8'));
  await fileStorage.writeBuffer(pathRel, gz);
}

export async function getPublicPdfDownload(
  deps: PdfPublicDeps,
  shortCode: string
): Promise<{ record: PdfEntity; stream: Readable; isPrivate: boolean }> {
  const record = await deps.pdfsRepo.findByShortCode(shortCode);
  if (!record) throw AppError.notFound('PDF no encontrado.', 'PDF_NOT_FOUND');
  if (!(await deps.fileStorage.exists(record.storagePath))) {
    throw AppError.notFound('Archivo físico PDF no encontrado.', 'FILE_NOT_FOUND');
  }
  const folder = record.folderId
    ? await deps.foldersRepo.findByIdWithContext(record.folderId)
    : null;
  const isPrivate = folder ? FolderAccessPolicy.isEffectivelyPrivate(folder) : false;
  return { record, stream: deps.fileStorage.createReadStream(record.storagePath), isPrivate };
}

export async function getPublicPdfTextArtifact(
  deps: PdfPublicDeps,
  shortCode: string
): Promise<{ artifact: PdfTextArtifact; isPrivate: boolean }> {
  const record = await deps.pdfsRepo.findByShortCode(shortCode);
  if (!record) throw AppError.notFound('PDF no encontrado.', 'PDF_NOT_FOUND');
  if (!(await deps.fileStorage.exists(record.textArtifactPath))) {
    throw AppError.notFound('Artefacto de texto no disponible.', 'ARTIFACT_NOT_FOUND');
  }
  const folder = record.folderId
    ? await deps.foldersRepo.findByIdWithContext(record.folderId)
    : null;
  const isPrivate = folder ? FolderAccessPolicy.isEffectivelyPrivate(folder) : false;

  const gz = await deps.fileStorage.readBuffer(record.textArtifactPath);
  const artifact = JSON.parse((await gunzipAsync(gz)).toString('utf8')) as PdfTextArtifact;
  return { artifact, isPrivate };
}
