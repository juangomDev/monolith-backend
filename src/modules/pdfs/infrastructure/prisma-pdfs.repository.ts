import type { Prisma, PrismaClient } from '@prisma/client';
import { buildPrismaAssetFolderWhere } from '../../folders/infrastructure/prisma-folder-scope.js';
import type {
  CreatePdfRepoInput,
  ListPdfsFilter,
  PdfEntity,
  PdfsRepositoryPort,
  UpdatePdfRepoInput,
} from '../domain/pdf.entity.js';

function mapRecord(row: any): PdfEntity {
  return {
    id: row.id,
    shortCode: row.shortCode,
    originalName: row.originalName,
    storagePath: row.storagePath,
    textArtifactPath: row.textArtifactPath,
    sizeBytes: row.sizeBytes,
    pageCount: row.pageCount,
    isScanned: row.isScanned,
    metadataCard: (row.metadataCard as Record<string, unknown> | null) ?? null,
    folderId: row.folderId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PrismaPdfsRepository implements PdfsRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  public async create(input: CreatePdfRepoInput): Promise<PdfEntity> {
    const row = await this.prisma.pdfRegistry.create({
      data: {
        ...input,
        metadataCard: (input.metadataCard ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
    return mapRecord(row);
  }

  public async findById(id: string): Promise<PdfEntity | null> {
    const row = await this.prisma.pdfRegistry.findUnique({ where: { id } });
    return row ? mapRecord(row) : null;
  }

  public async findByIds(ids: string[]): Promise<PdfEntity[]> {
    const rows = await this.prisma.pdfRegistry.findMany({ where: { id: { in: ids } } });
    return rows.map(mapRecord);
  }

  public async findByShortCode(shortCode: string): Promise<PdfEntity | null> {
    const row = await this.prisma.pdfRegistry.findUnique({ where: { shortCode } });
    return row ? mapRecord(row) : null;
  }

  public async listVisible(filter: ListPdfsFilter): Promise<{ items: PdfEntity[]; total: number }> {
    const where: Prisma.PdfRegistryWhereInput = {
      ...buildPrismaAssetFolderWhere(filter.scope),
      ...(filter.folderId ? { folderId: filter.folderId } : {}),
      ...(filter.search ? { originalName: { contains: filter.search, mode: 'insensitive' } } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.pdfRegistry.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (filter.page - 1) * filter.limit,
        take: filter.limit,
      }),
      this.prisma.pdfRegistry.count({ where }),
    ]);

    return { items: rows.map(mapRecord), total };
  }

  public async update(id: string, input: UpdatePdfRepoInput): Promise<PdfEntity> {
    const row = await this.prisma.pdfRegistry.update({
      where: { id },
      data: input as Prisma.PdfRegistryUpdateInput,
    });
    return mapRecord(row);
  }

  public async updateFolderMany(ids: string[], folderId: string): Promise<number> {
    const res = await this.prisma.pdfRegistry.updateMany({
      where: { id: { in: ids } },
      data: { folderId },
    });
    return res.count;
  }

  public async deleteById(id: string): Promise<void> {
    await this.prisma.pdfRegistry.delete({ where: { id } });
  }

  public async deleteMany(ids: string[]): Promise<number> {
    const res = await this.prisma.pdfRegistry.deleteMany({ where: { id: { in: ids } } });
    return res.count;
  }
}
