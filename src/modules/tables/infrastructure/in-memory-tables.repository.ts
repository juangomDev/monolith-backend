import type { InMemoryDatabase } from '../../../infrastructure/database/in-memory-store.js';
import type {
  CreateTableRepoInput,
  ListTablesFilter,
  TableEntity,
  TablesRepositoryPort,
  UpdateTableRepoInput,
} from '../domain/table.entity.js';

export class InMemoryTablesRepository implements TablesRepositoryPort {
  constructor(private readonly db: InMemoryDatabase) {}

  private clone(rec: any): TableEntity {
    return {
      ...rec,
      columnsSchema: Array.isArray(rec.columnsSchema) ? [...rec.columnsSchema] : [],
      metadataCard: rec.metadataCard ? structuredClone(rec.metadataCard) : null,
    };
  }

  public async create(input: CreateTableRepoInput): Promise<TableEntity> {
    const now = new Date();
    const record = {
      id: input.id,
      shortCode: input.shortCode,
      tableName: input.tableName,
      rowCount: input.rowCount,
      columnsSchema: [...input.columnsSchema],
      metadataCard: input.metadataCard ? structuredClone(input.metadataCard) : null,
      sizeBytes: input.sizeBytes,
      storagePath: input.storagePath,
      folderId: input.folderId,
      createdAt: now,
      updatedAt: now,
    };
    this.db.tables.set(record.id, record);
    return this.clone(record);
  }

  public async findById(id: string): Promise<TableEntity | null> {
    const rec = this.db.tables.get(id);
    return rec ? this.clone(rec) : null;
  }

  public async findByIds(ids: string[]): Promise<TableEntity[]> {
    return ids
      .map((id) => this.db.tables.get(id))
      .filter((r): r is NonNullable<typeof r> => Boolean(r))
      .map((r) => this.clone(r));
  }

  public async findByShortCode(shortCode: string): Promise<TableEntity | null> {
    for (const tbl of this.db.tables.values()) {
      if (tbl.shortCode === shortCode) return this.clone(tbl);
    }
    return null;
  }

  public async listVisible(filter: ListTablesFilter): Promise<{ items: TableEntity[]; total: number }> {
    const all = Array.from(this.db.tables.values())
      .filter((t) => this.db.isFolderVisibleToScope(t.folderId, filter.scope))
      .filter((t) => (filter.folderId ? t.folderId === filter.folderId : true))
      .filter((t) =>
        filter.search ? t.tableName.toLowerCase().includes(filter.search.toLowerCase()) : true
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const start = (filter.page - 1) * filter.limit;
    return {
      items: all.slice(start, start + filter.limit).map((r) => this.clone(r)),
      total: all.length,
    };
  }

  public async update(id: string, input: UpdateTableRepoInput): Promise<TableEntity> {
    const rec = this.db.tables.get(id);
    if (!rec) throw new Error('Tabla no encontrada');
    Object.assign(rec, input, { updatedAt: new Date() });
    return this.clone(rec);
  }

  public async updateFolderMany(ids: string[], folderId: string): Promise<number> {
    let count = 0;
    const now = new Date();
    for (const id of ids) {
      const rec = this.db.tables.get(id);
      if (rec) {
        rec.folderId = folderId;
        rec.updatedAt = now;
        count += 1;
      }
    }
    return count;
  }

  public async deleteById(id: string): Promise<void> {
    this.db.deleteTableCascade(id);
  }

  public async deleteMany(ids: string[]): Promise<number> {
    let count = 0;
    for (const id of ids) {
      if (this.db.tables.has(id)) {
        this.db.deleteTableCascade(id);
        count += 1;
      }
    }
    return count;
  }
}
