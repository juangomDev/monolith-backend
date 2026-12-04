import path from 'node:path';
import type { Readable } from 'node:stream';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import type { Principal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import type { FileStoragePort } from '../../../core/ports/file-storage.port.js';
import type { FoldersRepositoryPort } from '../../folders/domain/folders.ports.js';
import { applyDynamicTableFilters } from '../domain/table-filter.js';
import type {
  TableEntity,
  TableParserPort,
  TablesRepositoryPort,
} from '../domain/table.entity.js';

const gzipAsync = promisify(zlib.gzip);
const gunzipAsync = promisify(zlib.gunzip);

export function resolveTableExtension(filename: string, mimetype?: string): '.csv' | '.xlsx' | '.json' {
  const ext = path.extname(filename || '').toLowerCase();
  if (ext === '.csv' || ext === '.xlsx' || ext === '.json') return ext;
  if (mimetype === 'text/csv' || mimetype === 'application/csv') return '.csv';
  if (mimetype?.includes('spreadsheetml') || mimetype === 'application/vnd.ms-excel') return '.xlsx';
  if (mimetype === 'application/json') return '.json';
  throw new AppError(
    415,
    'Formato no permitido. Solo se aceptan archivos .csv, .xlsx y .json.',
    'UNSUPPORTED_MEDIA_TYPE'
  );
}

export async function writeCleanTableGzip(
  fileStorage: FileStoragePort,
  shortCode: string,
  payload: {
    id: string;
    shortCode: string;
    tableName: string;
    rowCount: number;
    columns: string[];
    data: Record<string, unknown>[];
    metadataCard: Record<string, unknown> | null;
  }
): Promise<void> {
  const gz = await gzipAsync(Buffer.from(JSON.stringify(payload), 'utf8'));
  await fileStorage.writeBuffer(`tables/${shortCode}.data.json.gz`, gz);
}

export interface TablePublicDeps {
  tablesRepo: TablesRepositoryPort;
  foldersRepo: FoldersRepositoryPort;
  fileStorage: FileStoragePort;
  tableParser: TableParserPort;
}

async function loadTableAndPrivacy(deps: TablePublicDeps, shortCode: string, principal?: Principal) {
  const record = await deps.tablesRepo.findByShortCode(shortCode);
  if (!record) throw AppError.notFound('Tabla no encontrada.', 'TABLE_NOT_FOUND');
  const folder = record.folderId
    ? await deps.foldersRepo.findByIdWithContext(record.folderId)
    : null;
  const requireAuth = record.metadataCard?.requireAuth === true;
  if (requireAuth) {
    if (!principal) {
      throw AppError.unauthorized(
        'Esta tabla requiere autenticación para consultarse.',
        'TABLE_AUTH_REQUIRED'
      );
    }
    if (!FolderAccessPolicy.canReadResource(principal, folder)) {
      throw AppError.forbidden(
        'No tienes permisos para consultar esta tabla restringida.',
        'FORBIDDEN'
      );
    }
  }
  const isPrivate = requireAuth || (folder ? FolderAccessPolicy.isEffectivelyPrivate(folder) : false);
  return { record, isPrivate };
}

export async function getPublicTableDownload(
  deps: TablePublicDeps,
  shortCode: string,
  principal?: Principal
): Promise<{ record: TableEntity; stream: Readable; isPrivate: boolean }> {
  const { record, isPrivate } = await loadTableAndPrivacy(deps, shortCode, principal);
  if (!(await deps.fileStorage.exists(record.storagePath))) {
    throw AppError.notFound('El archivo físico de la tabla no existe.', 'FILE_NOT_FOUND');
  }
  return { record, stream: deps.fileStorage.createReadStream(record.storagePath), isPrivate };
}

export async function getPublicTableGzip(
  deps: TablePublicDeps,
  shortCode: string,
  principal?: Principal
): Promise<{ record: TableEntity; stream: Readable; isPrivate: boolean } | null> {
  const { record, isPrivate } = await loadTableAndPrivacy(deps, shortCode, principal);
  const gzPath = `tables/${record.shortCode}.data.json.gz`;
  if (!(await deps.fileStorage.exists(gzPath))) return null;
  return { record, stream: deps.fileStorage.createReadStream(gzPath), isPrivate };
}

export async function getPublicTablePaginated(
  deps: TablePublicDeps,
  shortCode: string,
  page: number,
  limit: number,
  query?: Record<string, unknown>,
  principal?: Principal
) {
  const { record, isPrivate } = await loadTableAndPrivacy(deps, shortCode, principal);
  const gzPath = `tables/${record.shortCode}.data.json.gz`;

  let columns = record.columnsSchema;
  let rows: Record<string, unknown>[] = [];
  if (await deps.fileStorage.exists(gzPath)) {
    const gzBuf = await deps.fileStorage.readBuffer(gzPath);
    const cached = JSON.parse((await gunzipAsync(gzBuf)).toString('utf8')) as {
      columns?: string[];
      data?: Record<string, unknown>[];
    };
    columns = cached.columns ?? columns;
    rows = cached.data ?? [];
  } else if (await deps.fileStorage.exists(record.storagePath)) {
    const rawBuf = await deps.fileStorage.readBuffer(record.storagePath);
    const parsed = await deps.tableParser.parse(rawBuf, resolveTableExtension(record.storagePath));
    columns = parsed.columns;
    rows = parsed.rows;
  }

  const filtered = applyDynamicTableFilters(columns, rows, query, record.metadataCard);
  const total = filtered.rows.length;
  const start = (page - 1) * limit;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  return {
    isPrivate,
    payload: {
      id: record.id,
      shortCode: record.shortCode,
      tableName: record.tableName,
      rowCount: total,
      columns: filtered.columns,
      data: filtered.rows.slice(start, start + limit),
      meta: { page, limit, total, totalPages, hasNext: page < totalPages },
    },
  };
}
