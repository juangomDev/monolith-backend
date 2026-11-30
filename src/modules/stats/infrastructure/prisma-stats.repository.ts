import type { PrismaClient } from '@prisma/client';
import type {
  DatabaseStatsSnapshot,
  StatsRepositoryPort,
  TopFolderStat,
} from '../domain/stats.entity.js';

export class PrismaStatsRepository implements StatsRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  private async aggregateStats(
    folderIds: string[] | null,
    includeActiveUsers: boolean
  ): Promise<DatabaseStatsSnapshot> {
    const folderFilter = folderIds !== null ? { folderId: { in: folderIds } } : {};

    const [imgAgg, tblAgg, pdfAgg, imgByFolder, tblByFolder, pdfByFolder, formsCount, pendingCount, resolvedCount, activeUsersCount] =
      await Promise.all([
        this.prisma.imageRegistry.aggregate({
          where: folderFilter,
          _count: { id: true },
          _sum: { sizeBytes: true },
        }),
        this.prisma.tableRegistry.aggregate({
          where: folderFilter,
          _count: { id: true },
          _sum: { sizeBytes: true },
        }),
        this.prisma.pdfRegistry.aggregate({
          where: folderFilter,
          _count: { id: true },
          _sum: { sizeBytes: true },
        }),
        this.prisma.imageRegistry.groupBy({
          by: ['folderId'],
          where: { ...folderFilter, folderId: folderIds !== null ? { in: folderIds } : { not: null } },
          _count: { id: true },
          _sum: { sizeBytes: true },
        }),
        this.prisma.tableRegistry.groupBy({
          by: ['folderId'],
          where: { ...folderFilter, folderId: folderIds !== null ? { in: folderIds } : { not: null } },
          _count: { id: true },
          _sum: { sizeBytes: true },
        }),
        this.prisma.pdfRegistry.groupBy({
          by: ['folderId'],
          where: { ...folderFilter, folderId: folderIds !== null ? { in: folderIds } : { not: null } },
          _count: { id: true },
          _sum: { sizeBytes: true },
        }),
        this.prisma.formDefinition.count({ where: folderFilter }),
        this.prisma.formEntry.count({
          where: {
            status: 'NEW',
            ...(folderIds !== null ? { form: { folderId: { in: folderIds } } } : {}),
          },
        }),
        this.prisma.formEntry.count({
          where: {
            status: { not: 'NEW' },
            ...(folderIds !== null ? { form: { folderId: { in: folderIds } } } : {}),
          },
        }),
        includeActiveUsers
          ? this.prisma.user.count({ where: { isActive: true } })
          : Promise.resolve(undefined),
      ]);

    const totalsByFolder = new Map<string, { bytes: number; count: number }>();
    const addGroup = (rows: Array<{ folderId: string | null; _count: { id: number }; _sum: { sizeBytes: number | null } }>) => {
      for (const r of rows) {
        if (!r.folderId) continue;
        const curr = totalsByFolder.get(r.folderId) ?? { bytes: 0, count: 0 };
        curr.bytes += r._sum.sizeBytes ?? 0;
        curr.count += r._count.id;
        totalsByFolder.set(r.folderId, curr);
      }
    };
    addGroup(imgByFolder);
    addGroup(tblByFolder);
    addGroup(pdfByFolder);

    const topIds = Array.from(totalsByFolder.entries())
      .sort((a, b) => b[1].bytes - a[1].bytes)
      .slice(0, 5)
      .map(([id]) => id);

    const folderRows =
      topIds.length > 0
        ? await this.prisma.folder.findMany({
            where: { id: { in: topIds } },
            select: { id: true, name: true, type: true },
          })
        : [];
    const folderMeta = new Map(folderRows.map((f) => [f.id, f]));

    const topFolders: TopFolderStat[] = [];
    for (const id of topIds) {
      const meta = folderMeta.get(id);
      const tot = totalsByFolder.get(id);
      if (!meta || !tot) continue;
      topFolders.push({
        id,
        name: meta.name,
        type: String(meta.type),
        totalBytes: tot.bytes,
        itemsCount: tot.count,
      });
    }

    return {
      images: { count: imgAgg._count.id, sizeBytes: imgAgg._sum.sizeBytes ?? 0 },
      tables: { count: tblAgg._count.id, sizeBytes: tblAgg._sum.sizeBytes ?? 0 },
      pdfs: { count: pdfAgg._count.id, sizeBytes: pdfAgg._sum.sizeBytes ?? 0 },
      topFolders,
      activeUsersCount,
      formsCount,
      pendingEntriesCount: pendingCount,
      resolvedEntriesCount: resolvedCount,
    };
  }

  public async getGlobalStats(): Promise<DatabaseStatsSnapshot> {
    return this.aggregateStats(null, true);
  }

  public async getManagerStats(managerId: string): Promise<DatabaseStatsSnapshot> {
    const owned = await this.prisma.folder.findMany({
      where: {
        isSystem: false,
        OR: [
          { userId: managerId },
          { parent: { userId: managerId } },
          { parent: { parent: { userId: managerId } } },
        ],
      },
      select: { id: true },
    });
    return this.aggregateStats(
      owned.map((f) => f.id),
      false
    );
  }
}
