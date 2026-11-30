import type { InMemoryDatabase } from '../../../infrastructure/database/in-memory-store.js';
import type { FolderAssetsPort, MovableAssetRef } from '../domain/folders.ports.js';

export class InMemoryFolderAssetsAdapter implements FolderAssetsPort {
  constructor(private readonly db: InMemoryDatabase) {}

  public async findImageRef(id: string): Promise<MovableAssetRef | null> {
    const img = this.db.images.get(id);
    return img ? { id: img.id, folderId: img.folderId, shortCode: img.shortCode } : null;
  }

  public async moveImage(id: string, folderId: string): Promise<Record<string, unknown>> {
    const img = this.db.images.get(id)!;
    img.folderId = folderId;
    img.updatedAt = new Date();
    return { ...img };
  }

  public async findTableRef(id: string): Promise<MovableAssetRef | null> {
    const tbl = this.db.tables.get(id);
    return tbl ? { id: tbl.id, folderId: tbl.folderId, shortCode: tbl.shortCode } : null;
  }

  public async moveTable(id: string, folderId: string): Promise<Record<string, unknown>> {
    const tbl = this.db.tables.get(id)!;
    tbl.folderId = folderId;
    tbl.updatedAt = new Date();
    return { ...tbl };
  }

  public async findPdfRef(id: string): Promise<MovableAssetRef | null> {
    const pdf = this.db.pdfs.get(id);
    return pdf ? { id: pdf.id, folderId: pdf.folderId, shortCode: pdf.shortCode } : null;
  }

  public async movePdf(id: string, folderId: string): Promise<Record<string, unknown>> {
    const pdf = this.db.pdfs.get(id)!;
    pdf.folderId = folderId;
    pdf.updatedAt = new Date();
    return { ...pdf };
  }
}
