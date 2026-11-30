import type { Prisma, PrismaClient } from '@prisma/client';
import { buildPrismaAssetFolderWhere } from '../../folders/infrastructure/prisma-folder-scope.js';
import type {
  CreateImageRepoInput,
  ImageEntity,
  ImagesRepositoryPort,
  ListImagesFilter,
  UpdateImageRepoInput,
} from '../domain/image.entity.js';

function mapRecord(row: any): ImageEntity {
  return {
    id: row.id,
    shortCode: row.shortCode,
    originalName: row.originalName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    width: row.width ?? null,
    height: row.height ?? null,
    metadataCard: (row.metadataCard as Record<string, unknown> | null) ?? null,
    storagePath: row.storagePath,
    folderId: row.folderId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PrismaImagesRepository implements ImagesRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  public async create(input: CreateImageRepoInput): Promise<ImageEntity> {
    const row = await this.prisma.imageRegistry.create({ data: input });
    return mapRecord(row);
  }

  public async findById(id: string): Promise<ImageEntity | null> {
    const row = await this.prisma.imageRegistry.findUnique({ where: { id } });
    return row ? mapRecord(row) : null;
  }

  public async findByIds(ids: string[]): Promise<ImageEntity[]> {
    const rows = await this.prisma.imageRegistry.findMany({ where: { id: { in: ids } } });
    return rows.map(mapRecord);
  }

  public async findByShortCode(shortCode: string): Promise<ImageEntity | null> {
    const row = await this.prisma.imageRegistry.findUnique({ where: { shortCode } });
    return row ? mapRecord(row) : null;
  }

  public async listVisible(filter: ListImagesFilter): Promise<{ items: ImageEntity[]; total: number }> {
    const where: Prisma.ImageRegistryWhereInput = {
      ...buildPrismaAssetFolderWhere(filter.scope),
      ...(filter.folderId ? { folderId: filter.folderId } : {}),
      ...(filter.search
        ? { originalName: { contains: filter.search, mode: 'insensitive' } }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.imageRegistry.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (filter.page - 1) * filter.limit,
        take: filter.limit,
      }),
      this.prisma.imageRegistry.count({ where }),
    ]);

    return { items: rows.map(mapRecord), total };
  }

  public async update(id: string, input: UpdateImageRepoInput): Promise<ImageEntity> {
    const row = await this.prisma.imageRegistry.update({
      where: { id },
      data: input as Prisma.ImageRegistryUpdateInput,
    });
    return mapRecord(row);
  }

  public async updateFolderMany(ids: string[], folderId: string): Promise<number> {
    const res = await this.prisma.imageRegistry.updateMany({
      where: { id: { in: ids } },
      data: { folderId },
    });
    return res.count;
  }

  public async deleteById(id: string): Promise<void> {
    await this.prisma.imageRegistry.delete({ where: { id } });
  }

  public async deleteMany(ids: string[]): Promise<number> {
    const res = await this.prisma.imageRegistry.deleteMany({ where: { id: { in: ids } } });
    return res.count;
  }
}
