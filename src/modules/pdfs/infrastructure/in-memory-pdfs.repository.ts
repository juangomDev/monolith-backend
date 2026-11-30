import type { InMemoryDatabase } from '../../../infrastructure/database/in-memory-store.js';
import type {
  CreatePdfRepoInput,
  ListPdfsFilter,
  PdfEntity,
  PdfsRepositoryPort,
  UpdatePdfRepoInput,
} from '../domain/pdf.entity.js';

export class InMemoryPdfsRepository implements PdfsRepositoryPort {
  constructor(private readonly db: InMemoryDatabase) {}

  private clone(rec: PdfEntity): PdfEntity {
    return { ...rec, metadataCard: rec.metadataCard ? structuredClone(rec.metadataCard) : null };
  }

  public async create(input: CreatePdfRepoInput): Promise<PdfEntity> {
    const now = new Date();
    const record: PdfEntity = { ...input, createdAt: now, updatedAt: now };
    this.db.pdfs.set(record.id, record);
    return this.clone(record);
  }

  public async findById(id: string): Promise<PdfEntity | null> {
    const rec = this.db.pdfs.get(id);
    return rec ? this.clone(rec) : null;
  }

  public async findByIds(ids: string[]): Promise<PdfEntity[]> {
    return ids
      .map((id) => this.db.pdfs.get(id))
      .filter((r): r is PdfEntity => Boolean(r))
      .map((r) => this.clone(r));
  }

  public async findByShortCode(shortCode: string): Promise<PdfEntity | null> {
    for (const pdf of this.db.pdfs.values()) {
      if (pdf.shortCode === shortCode) return this.clone(pdf);
    }
    return null;
  }

  public async listVisible(filter: ListPdfsFilter): Promise<{ items: PdfEntity[]; total: number }> {
    const all = Array.from(this.db.pdfs.values())
      .filter((p) => this.db.isFolderVisibleToScope(p.folderId, filter.scope))
      .filter((p) => (filter.folderId ? p.folderId === filter.folderId : true))
      .filter((p) =>
        filter.search ? p.originalName.toLowerCase().includes(filter.search.toLowerCase()) : true
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const start = (filter.page - 1) * filter.limit;
    return {
      items: all.slice(start, start + filter.limit).map((r) => this.clone(r)),
      total: all.length,
    };
  }

  public async update(id: string, input: UpdatePdfRepoInput): Promise<PdfEntity> {
    const rec = this.db.pdfs.get(id);
    if (!rec) throw new Error('PDF no encontrado');
    Object.assign(rec, input, { updatedAt: new Date() });
    return this.clone(rec);
  }

  public async updateFolderMany(ids: string[], folderId: string): Promise<number> {
    let count = 0;
    const now = new Date();
    for (const id of ids) {
      const rec = this.db.pdfs.get(id);
      if (rec) {
        rec.folderId = folderId;
        rec.updatedAt = now;
        count += 1;
      }
    }
    return count;
  }

  public async deleteById(id: string): Promise<void> {
    this.db.pdfs.delete(id);
  }

  public async deleteMany(ids: string[]): Promise<number> {
    let count = 0;
    for (const id of ids) {
      if (this.db.pdfs.delete(id)) count += 1;
    }
    return count;
  }
}
