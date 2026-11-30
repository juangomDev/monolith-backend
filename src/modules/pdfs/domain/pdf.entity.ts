import type { VisibilityScope } from '../../../core/domain/authorization/principal.js';

export interface PdfEntity {
  id: string;
  shortCode: string;
  originalName: string;
  storagePath: string;
  textArtifactPath: string;
  sizeBytes: number;
  pageCount: number;
  isScanned: boolean;
  metadataCard: Record<string, unknown> | null;
  folderId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PdfPageText {
  pageNumber: number;
  text: string;
}

export interface ParsedPdfResult {
  pageCount: number;
  isScanned: boolean;
  pages: PdfPageText[];
  metadataCard: Record<string, unknown>;
}

export interface PdfTextArtifact {
  id: string;
  shortCode: string;
  originalName: string;
  pageCount: number;
  isScanned: boolean;
  metadataCard: Record<string, unknown> | null;
  pages: PdfPageText[];
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface ListPdfsFilter {
  scope: VisibilityScope;
  folderId?: string;
  search?: string;
  page: number;
  limit: number;
}

export interface CreatePdfRepoInput {
  id: string;
  shortCode: string;
  originalName: string;
  storagePath: string;
  textArtifactPath: string;
  sizeBytes: number;
  pageCount: number;
  isScanned: boolean;
  metadataCard: Record<string, unknown> | null;
  folderId: string | null;
}

export interface UpdatePdfRepoInput {
  originalName?: string;
  storagePath?: string;
  textArtifactPath?: string;
  sizeBytes?: number;
  pageCount?: number;
  isScanned?: boolean;
  metadataCard?: Record<string, unknown> | null;
  folderId?: string | null;
}

export interface PdfsRepositoryPort {
  create(input: CreatePdfRepoInput): Promise<PdfEntity>;
  findById(id: string): Promise<PdfEntity | null>;
  findByIds(ids: string[]): Promise<PdfEntity[]>;
  findByShortCode(shortCode: string): Promise<PdfEntity | null>;
  listVisible(filter: ListPdfsFilter): Promise<{ items: PdfEntity[]; total: number }>;
  update(id: string, input: UpdatePdfRepoInput): Promise<PdfEntity>;
  updateFolderMany(ids: string[], folderId: string): Promise<number>;
  deleteById(id: string): Promise<void>;
  deleteMany(ids: string[]): Promise<number>;
}

export interface PdfParserPort {
  parse(buffer: Buffer, filename: string): Promise<ParsedPdfResult>;
}

export function formatPdfView(record: PdfEntity, baseUrl: string) {
  const cleanBase = baseUrl.replace(/\/$/, '');
  const version = record.updatedAt.getTime();
  return {
    id: record.id,
    shortCode: record.shortCode,
    originalName: record.originalName,
    sizeBytes: record.sizeBytes,
    pageCount: record.pageCount,
    isScanned: record.isScanned,
    metadataCard: record.metadataCard,
    folderId: record.folderId,
    url: `${cleanBase}/p/${record.shortCode}`,
    urlWithVersion: `${cleanBase}/p/${record.shortCode}?v=${version}`,
    downloadUrl: `${cleanBase}/p/${record.shortCode}?download=true`,
    textUrl: `${cleanBase}/p/${record.shortCode}?format=text`,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}
