import type { InMemoryDatabase } from '../../../infrastructure/database/in-memory-store.js';
import type {
  AuditListFilter,
  AuditLogEntity,
  AuditRepositoryPort,
} from '../domain/audit.entity.js';

export class InMemoryAuditRepository implements AuditRepositoryPort {
  constructor(private readonly db: InMemoryDatabase) {}

  public async create(entry: Omit<AuditLogEntity, 'createdAt'>): Promise<AuditLogEntity> {
    const rec: AuditLogEntity = {
      ...entry,
      metadata: entry.metadata ? structuredClone(entry.metadata) : null,
      createdAt: new Date(),
    };
    this.db.auditLogs.set(rec.id, rec);
    return { ...rec };
  }

  public async findOwnedFolderIdsForManager(managerId: string): Promise<string[]> {
    const owned = new Set<string>();
    for (const folder of this.db.folders.values()) {
      if (folder.userId === managerId && !folder.isSystem) {
        for (const id of this.db.collectDescendantFolderIds(folder.id)) {
          owned.add(id);
        }
      }
    }
    return Array.from(owned);
  }

  public async list(filter: AuditListFilter): Promise<{ items: AuditLogEntity[]; total: number }> {
    const ownedSet = filter.managerScope ? new Set(filter.managerScope.ownedFolderIds) : null;

    let items = Array.from(this.db.auditLogs.values());

    if (filter.managerScope && ownedSet) {
      const mgrId = filter.managerScope.managerId;
      // P-08: Un MANAGER ve únicamente logs de sus carpetas propias o acciones propias (sin fuga cross-tenant por colaboradores compartidos)
      items = items.filter(
        (log) =>
          (log.folderId !== null && ownedSet.has(log.folderId)) ||
          (log.actorId === mgrId && (log.folderId === null || ownedSet.has(log.folderId)))
      );
    }

    if (filter.action) items = items.filter((l) => l.action === filter.action);
    if (filter.resourceType) items = items.filter((l) => l.resourceType === filter.resourceType);
    if (filter.folderId) items = items.filter((l) => l.folderId === filter.folderId);
    if (filter.actorId) items = items.filter((l) => l.actorId === filter.actorId);
    if (filter.from) items = items.filter((l) => l.createdAt >= filter.from!);
    if (filter.to) items = items.filter((l) => l.createdAt <= filter.to!);
    if (filter.search) {
      const q = filter.search.toLowerCase();
      items = items.filter(
        (l) =>
          l.actorUsername.toLowerCase().includes(q) ||
          l.action.toLowerCase().includes(q) ||
          l.resourceType.toLowerCase().includes(q) ||
          (l.resourceId ?? '').toLowerCase().includes(q)
      );
    }

    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const total = items.length;
    if (filter.page !== undefined && filter.limit !== undefined) {
      const start = (filter.page - 1) * filter.limit;
      items = items.slice(start, start + filter.limit);
    }
    return { items: items.map((l) => ({ ...l })), total };
  }
}
