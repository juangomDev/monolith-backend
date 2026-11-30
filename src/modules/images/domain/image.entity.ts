import type { VisibilityScope } from '../../../core/domain/authorization/principal.js';

export interface ImageEntity {
  id: string;
  shortCode: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  metadataCard: Record<string, unknown> | null;
  storagePath: string;
  folderId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ListImagesFilter {
  scope: VisibilityScope;
  folderId?: string;
  search?: string;
  page: number;
  limit: number;
}

export interface CreateImageRepoInput {
  id: string;
  shortCode: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  storagePath: string;
  folderId: string | null;
}

export interface UpdateImageRepoInput {
  originalName?: string;
  mimeType?: string;
  sizeBytes?: number;
  width?: number | null;
  height?: number | null;
  storagePath?: string;
  metadataCard?: Record<string, unknown> | null;
  folderId?: string | null;
}

export interface ImagesRepositoryPort {
  create(input: CreateImageRepoInput): Promise<ImageEntity>;
  findById(id: string): Promise<ImageEntity | null>;
  findByIds(ids: string[]): Promise<ImageEntity[]>;
  findByShortCode(shortCode: string): Promise<ImageEntity | null>;
  listVisible(filter: ListImagesFilter): Promise<{ items: ImageEntity[]; total: number }>;
  update(id: string, input: UpdateImageRepoInput): Promise<ImageEntity>;
  updateFolderMany(ids: string[], folderId: string): Promise<number>;
  deleteById(id: string): Promise<void>;
  deleteMany(ids: string[]): Promise<number>;
}

export interface ImageProcessorPort {
  validate(buffer: Buffer): Promise<{ mime: string; ext: string }>;
  extractDimensions(buffer: Buffer, mimeType: string): Promise<{ width: number | null; height: number | null }>;
  createWebpThumbnail(buffer: Buffer, mimeType: string): Promise<Buffer | null>;
}

export function formatImageView(record: ImageEntity, baseUrl: string) {
  const cleanBase = baseUrl.replace(/\/$/, '');
  const version = record.updatedAt.getTime();
  return {
    id: record.id,
    shortCode: record.shortCode,
    url: `${cleanBase}/i/${record.shortCode}`,
    urlWithVersion: `${cleanBase}/i/${record.shortCode}?v=${version}`,
    originalName: record.originalName,
    mimeType: record.mimeType,
    sizeBytes: record.sizeBytes,
    width: record.width,
    height: record.height,
    metadataCard: record.metadataCard,
    folderId: record.folderId,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}
