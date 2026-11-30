import type { Prisma, PrismaClient } from '@prisma/client';
import { buildPrismaAssetFolderWhere } from '../../folders/infrastructure/prisma-folder-scope.js';
import type {
  CreateTableRepoInput,
  ListTablesFilter,
  TableEntity,
  TablesRepositoryPort,
  UpdateTableRepoInput,
} from '../domain/table.entity.js';

function mapRecord(row: any): TableEntity {
  return {
    id: row.id,
    shortCode: row.shortCode,
    tableName: row.tableName,
    rowCount: row.rowCount,
    columnsSchema: Array.isArray(row.columnsSchema) ? (row.columnsSchema as string[]) : [],
    metadataCard: (row.metadataCard as Record<string, unknown> | null) ?? null,
    sizeBytes: row.sizeBytes,
    storagePath: row.storagePath,
    folderId: row.folderId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PrismaTablesRepository implements TablesRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  public async create(input: CreateTableRepoInput): Promise<TableEntity> {
    const row = await this.prisma.tableRegistry.create({
      data: {
        id: input.id,
        shortCode: input.shortCode,
        tableName: input.tableName,
        rowCount: input.rowCount,
        columnsSchema: input.columnsSchema as Prisma.InputJsonValue,
        metadataCard: (input.metadataCard ?? undefined) as Prisma.InputJsonValue | undefined,
        sizeBytes: input.sizeBytes,
        storagePath: input.storagePath,
        folderId: input.folderId,
      },
    });
    return mapRecord(row);
  }

  public async findById(id: string): Promise<TableEntity | null> {
    const row = await this.prisma.tableRegistry.findUnique({ where: { id } });
    return row ? mapRecord(row) : null;
  }

  public async findByIds(ids: string[]): Promise<TableEntity[]> {
    const rows = await this.prisma.tableRegistry.findMany({ where: { id: { in: ids } } });
    return rows.map(mapRecord);
  }

  public async findByShortCode(shortCode: string): Promise<TableEntity | null> {
    const row = await this.prisma.tableRegistry.findUnique({ where: { shortCode } });
    return row ? mapRecord(row) : null;
  }

  public async listVisible(filter: ListTablesFilter): Promise<{ items: TableEntity[]; total: number }> {
    const where: Prisma.TableRegistryWhereInput = {
      ...buildPrismaAssetFolderWhere(filter.scope),
      ...(filter.folderId ? { folderId: filter.folderId } : {}),
      ...(filter.search ? { tableName: { contains: filter.search, mode: 'insensitive' } } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.tableRegistry.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (filter.page - 1) * filter.limit,
        take: filter.limit,
      }),
      this.prisma.tableRegistry.count({ where }),
    ]);

    return { items: rows.map(mapRecord), total };
  }

  public async update(id: string, input: UpdateTableRepoInput): Promise<TableEntity> {
    const row = await this.prisma.tableRegistry.update({
      where: { id },
      data: input as Prisma.TableRegistryUpdateInput,
    });
    return mapRecord(row);
  }

  public async updateFolderMany(ids: string[], folderId: string): Promise<number> {
    const res = await this.prisma.tableRegistry.updateMany({
      where: { id: { in: ids } },
      data: { folderId },
    });
    return res.count;
  }

  public async deleteById(id: string): Promise<void> {
    await this.prisma.tableRegistry.delete({ where: { id } });
  }

  public async deleteMany(ids: string[]): Promise<number> {
    const res = await this.prisma.tableRegistry.deleteMany({ where: { id: { in: ids } } });
    return res.count;
  }
}
