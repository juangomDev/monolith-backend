import type { VisibilityScope } from '../../../core/domain/authorization/principal.js';

export interface TableEntity {
  id: string;
  shortCode: string;
  tableName: string;
  rowCount: number;
  columnsSchema: string[];
  metadataCard: Record<string, unknown> | null;
  sizeBytes: number;
  storagePath: string;
  folderId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ParsedTableData {
  columns: string[];
  rows: Record<string, unknown>[];
  headers?: string[][];
  merges?: string[];
  cellStyles?: Record<string, unknown>;
}

export interface ListTablesFilter {
  scope: VisibilityScope;
  folderId?: string;
  search?: string;
  page: number;
  limit: number;
}

export interface CreateTableRepoInput {
  id: string;
  shortCode: string;
  tableName: string;
  rowCount: number;
  columnsSchema: string[];
  metadataCard: Record<string, unknown> | null;
  sizeBytes: number;
  storagePath: string;
  folderId: string | null;
}

export interface UpdateTableRepoInput {
  tableName?: string;
  rowCount?: number;
  columnsSchema?: string[];
  metadataCard?: Record<string, unknown> | null;
  sizeBytes?: number;
  storagePath?: string;
  folderId?: string | null;
}

export interface TablesRepositoryPort {
  create(input: CreateTableRepoInput): Promise<TableEntity>;
  findById(id: string): Promise<TableEntity | null>;
  findByIds(ids: string[]): Promise<TableEntity[]>;
  findByShortCode(shortCode: string): Promise<TableEntity | null>;
  listVisible(filter: ListTablesFilter): Promise<{ items: TableEntity[]; total: number }>;
  update(id: string, input: UpdateTableRepoInput): Promise<TableEntity>;
  updateFolderMany(ids: string[], folderId: string): Promise<number>;
  deleteById(id: string): Promise<void>;
  deleteMany(ids: string[]): Promise<number>;
}

export interface TableParserPort {
  parse(buffer: Buffer, ext: '.csv' | '.xlsx' | '.json'): Promise<ParsedTableData>;
}

export function formatTableView(record: TableEntity, baseUrl: string) {
  const cleanBase = baseUrl.replace(/\/$/, '');
  const version = record.updatedAt.getTime();
  return {
    id: record.id,
    shortCode: record.shortCode,
    url: `${cleanBase}/t/${record.shortCode}`,
    urlWithVersion: `${cleanBase}/t/${record.shortCode}?v=${version}`,
    tableName: record.tableName,
    rowCount: record.rowCount,
    columns: record.columnsSchema,
    sizeBytes: record.sizeBytes,
    metadataCard: record.metadataCard,
    folderId: record.folderId,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function buildInitialTableMetadata(
  tableName: string,
  columns: string[],
  rowCount: number
): Record<string, unknown> {
  return {
    title: tableName.replace(/\.(csv|xlsx|json)$/i, ''),
    description: '',
    tags: [],
    columnsMeta: Object.fromEntries(columns.map((c) => [c, { label: c }])),
    rowCount,
  };
}
