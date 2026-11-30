import type { Prisma, PrismaClient } from '@prisma/client';
import type {
  AuditListFilter,
  AuditLogEntity,
  AuditRepositoryPort,
} from '../domain/audit.entity.js';

function mapRecord(row: any): AuditLogEntity {
  return {
    id: row.id,
    actorId: row.actorId ?? null,
    actorUsername: row.actorUsername,
    action: row.action,
    resourceType: row.resourceType,
    resourceId: row.resourceId ?? null,
    folderId: row.folderId ?? null,
    metadata: (row.metadata as Record<string, unknown> | null) ?? null,
    ipAddress: row.ipAddress ?? null,
    createdAt: row.createdAt,
  };
}

export class PrismaAuditRepository implements AuditRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  public async create(entry: Omit<AuditLogEntity, 'createdAt'>): Promise<AuditLogEntity> {
    const row = await this.prisma.auditLog.create({
      data: {
        id: entry.id,
        actorId: entry.actorId,
        actorUsername: entry.actorUsername,
        action: entry.action,
        resourceType: entry.resourceType,
        resourceId: entry.resourceId,
        folderId: entry.folderId,
        metadata: (entry.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
        ipAddress: entry.ipAddress,
      },
    });
    return mapRecord(row);
  }

  public async findOwnedFolderIdsForManager(managerId: string): Promise<string[]> {
    const rows = await this.prisma.folder.findMany({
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
    return rows.map((r) => r.id);
  }

  public async list(filter: AuditListFilter): Promise<{ items: AuditLogEntity[]; total: number }> {
    const andClauses: Prisma.AuditLogWhereInput[] = [];

    if (filter.managerScope) {
      const { managerId, ownedFolderIds } = filter.managerScope;
      andClauses.push({
        OR: [
          ...(ownedFolderIds.length > 0 ? [{ folderId: { in: ownedFolderIds } }] : []),
          { actorId: managerId, folderId: null },
        ],
      });
    }

    if (filter.action) andClauses.push({ action: filter.action });
    if (filter.resourceType) andClauses.push({ resourceType: filter.resourceType });
    if (filter.folderId) andClauses.push({ folderId: filter.folderId });
    if (filter.actorId) andClauses.push({ actorId: filter.actorId });
    if (filter.from || filter.to) {
      andClauses.push({
        createdAt: {
          ...(filter.from ? { gte: filter.from } : {}),
          ...(filter.to ? { lte: filter.to } : {}),
        },
      });
    }
    if (filter.search) {
      andClauses.push({
        OR: [
          { actorUsername: { contains: filter.search, mode: 'insensitive' } },
          { action: { contains: filter.search, mode: 'insensitive' } },
          { resourceType: { contains: filter.search, mode: 'insensitive' } },
          { resourceId: { contains: filter.search, mode: 'insensitive' } },
        ],
      });
    }

    const where: Prisma.AuditLogWhereInput = andClauses.length > 0 ? { AND: andClauses } : {};
    const skip =
      filter.page !== undefined && filter.limit !== undefined
        ? (filter.page - 1) * filter.limit
        : undefined;

    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...(skip !== undefined ? { skip } : {}),
        ...(filter.limit !== undefined ? { take: filter.limit } : {}),
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return { items: rows.map(mapRecord), total };
  }
}
