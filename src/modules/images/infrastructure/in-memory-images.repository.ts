import type { InMemoryDatabase } from '../../../infrastructure/database/in-memory-store.js';
import type {
  CreateImageRepoInput,
  ImageEntity,
  ImagesRepositoryPort,
  ListImagesFilter,
  UpdateImageRepoInput,
} from '../domain/image.entity.js';

export class InMemoryImagesRepository implements ImagesRepositoryPort {
  constructor(private readonly db: InMemoryDatabase) {}

  public async create(input: CreateImageRepoInput): Promise<ImageEntity> {
    const now = new Date();
    const record: ImageEntity = {
      id: input.id,
      shortCode: input.shortCode,
      originalName: input.originalName,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      width: input.width,
      height: input.height,
      metadataCard: null,
      storagePath: input.storagePath,
      folderId: input.folderId,
      createdAt: now,
      updatedAt: now,
    };
    this.db.images.set(record.id, record);
    return { ...record };
  }

  public async findById(id: string): Promise<ImageEntity | null> {
    const rec = this.db.images.get(id);
    return rec ? { ...rec } : null;
  }

  public async findByIds(ids: string[]): Promise<ImageEntity[]> {
    return ids.map((id) => this.db.images.get(id)).filter((r): r is ImageEntity => Boolean(r)).map((r) => ({ ...r }));
  }

  public async findByShortCode(shortCode: string): Promise<ImageEntity | null> {
    for (const img of this.db.images.values()) {
      if (img.shortCode === shortCode) return { ...img };
    }
    return null;
  }

  public async listVisible(filter: ListImagesFilter): Promise<{ items: ImageEntity[]; total: number }> {
    const all = Array.from(this.db.images.values())
      .filter((img) => this.db.isFolderVisibleToScope(img.folderId, filter.scope))
      .filter((img) => (filter.folderId ? img.folderId === filter.folderId : true))
      .filter((img) =>
        filter.search ? img.originalName.toLowerCase().includes(filter.search.toLowerCase()) : true
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const start = (filter.page - 1) * filter.limit;
    return {
      items: all.slice(start, start + filter.limit).map((r) => ({ ...r })),
      total: all.length,
    };
  }

  public async update(id: string, input: UpdateImageRepoInput): Promise<ImageEntity> {
    const rec = this.db.images.get(id);
    if (!rec) throw new Error('Imagen no encontrada');
    Object.assign(rec, input, { updatedAt: new Date() });
    return { ...rec };
  }

  public async updateFolderMany(ids: string[], folderId: string): Promise<number> {
    let count = 0;
    const now = new Date();
    for (const id of ids) {
      const rec = this.db.images.get(id);
      if (rec) {
        rec.folderId = folderId;
        rec.updatedAt = now;
        count += 1;
      }
    }
    return count;
  }

  public async deleteById(id: string): Promise<void> {
    this.db.images.delete(id);
  }

  public async deleteMany(ids: string[]): Promise<number> {
    let count = 0;
    for (const id of ids) {
      if (this.db.images.delete(id)) count += 1;
    }
    return count;
  }
}
