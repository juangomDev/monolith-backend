import type { InMemoryDatabase } from '../../../infrastructure/database/in-memory-store.js';
import type {
  DatabaseStatsSnapshot,
  StatsRepositoryPort,
  TopFolderStat,
} from '../domain/stats.entity.js';

export class InMemoryStatsRepository implements StatsRepositoryPort {
  constructor(private readonly db: InMemoryDatabase) {}

  private computeForFolderSet(
    allowedFolderIds: Set<string> | null,
    includeActiveUsers: boolean
  ): DatabaseStatsSnapshot {
    const matchFolder = (fid: string | null) =>
      allowedFolderIds === null ? true : fid !== null && allowedFolderIds.has(fid);

    const folderTotals = new Map<string, TopFolderStat>();
    for (const f of this.db.folders.values()) {
      if (allowedFolderIds !== null && !allowedFolderIds.has(f.id)) continue;
      folderTotals.set(f.id, { id: f.id, name: f.name, type: f.type, totalBytes: 0, itemsCount: 0 });
    }

    let imgCount = 0;
    let imgBytes = 0;
    for (const i of this.db.images.values()) {
      if (!matchFolder(i.folderId)) continue;
      imgCount += 1;
      imgBytes += i.sizeBytes;
      if (i.folderId && folderTotals.has(i.folderId)) {
        const st = folderTotals.get(i.folderId)!;
        st.totalBytes += i.sizeBytes;
        st.itemsCount += 1;
      }
    }

    let tblCount = 0;
    let tblBytes = 0;
    for (const t of this.db.tables.values()) {
      if (!matchFolder(t.folderId)) continue;
      tblCount += 1;
      tblBytes += t.sizeBytes;
      if (t.folderId && folderTotals.has(t.folderId)) {
        const st = folderTotals.get(t.folderId)!;
        st.totalBytes += t.sizeBytes;
        st.itemsCount += 1;
      }
    }

    let pdfCount = 0;
    let pdfBytes = 0;
    for (const p of this.db.pdfs.values()) {
      if (!matchFolder(p.folderId)) continue;
      pdfCount += 1;
      pdfBytes += p.sizeBytes;
      if (p.folderId && folderTotals.has(p.folderId)) {
        const st = folderTotals.get(p.folderId)!;
        st.totalBytes += p.sizeBytes;
        st.itemsCount += 1;
      }
    }

    const forms = Array.from(this.db.formDefinitions.values()).filter((f) =>
      matchFolder(f.folderId)
    );
    const formIds = new Set(forms.map((f) => f.id));
    let pendingEntriesCount = 0;
    let resolvedEntriesCount = 0;
    for (const e of this.db.formEntries.values()) {
      if (!formIds.has(e.formId)) continue;
      if (e.status === 'NEW') pendingEntriesCount += 1;
      else resolvedEntriesCount += 1;
    }

    const topFolders = Array.from(folderTotals.values())
      .sort((a, b) => b.totalBytes - a.totalBytes)
      .slice(0, 5);

    const activeUsersCount = includeActiveUsers
      ? Array.from(this.db.users.values()).filter((u) => u.isActive).length
      : undefined;

    return {
      images: { count: imgCount, sizeBytes: imgBytes },
      tables: { count: tblCount, sizeBytes: tblBytes },
      pdfs: { count: pdfCount, sizeBytes: pdfBytes },
      topFolders,
      activeUsersCount,
      formsCount: forms.length,
      pendingEntriesCount,
      resolvedEntriesCount,
    };
  }

  public async getGlobalStats(): Promise<DatabaseStatsSnapshot> {
    return this.computeForFolderSet(null, true);
  }

  public async getManagerStats(managerId: string): Promise<DatabaseStatsSnapshot> {
    const owned = new Set<string>();
    for (const f of this.db.folders.values()) {
      if (f.userId === managerId && !f.isSystem) {
        for (const id of this.db.collectDescendantFolderIds(f.id)) owned.add(id);
      }
    }
    return this.computeForFolderSet(owned, false);
  }
}
