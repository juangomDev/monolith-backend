import crypto from 'node:crypto';
import type { VisibilityScope } from '../../../core/domain/authorization/principal.js';
import type { InMemoryDatabase } from '../../../infrastructure/database/in-memory-store.js';
import type { FolderWithContext } from '../domain/folder.entity.js';
import type {
  CreateFolderRepoInput,
  FoldersRepositoryPort,
  ListFoldersFilter,
  UpdateFolderRepoInput,
} from '../domain/folders.ports.js';

export class InMemoryFoldersRepository implements FoldersRepositoryPort {
  constructor(private readonly db: InMemoryDatabase) {}

  private buildContext(id: string): FolderWithContext | null {
    const rec = this.db.folders.get(id);
    if (!rec) return null;
    const node = this.db.buildFolderNode(id);
    if (!node) return null;

    const ownerUser = this.db.users.get(rec.userId);
    const images = Array.from(this.db.images.values()).filter((i) => i.folderId === id).length;
    const tables = Array.from(this.db.tables.values()).filter((t) => t.folderId === id).length;
    const pdfs = Array.from(this.db.pdfs.values()).filter((p) => p.folderId === id).length;
    const forms = Array.from(this.db.formDefinitions.values()).filter((f) => f.folderId === id).length;
    const children = Array.from(this.db.folders.values()).filter((f) => f.parentId === id).length;
    const shareCount = Array.from(this.db.folderMembers.values()).filter((m) => m.folderId === id).length;

    return {
      ...node,
      color: rec.color,
      createdAt: rec.createdAt,
      owner: ownerUser
        ? { id: ownerUser.id, username: ownerUser.username, role: ownerUser.role }
        : undefined,
      counts: { images, tables, pdfs, forms, children },
      shareCount,
    };
  }

  private filterVisible(filter: ListFoldersFilter): FolderWithContext[] {
    const all = Array.from(this.db.folders.values())
      .filter((f) => this.db.isFolderVisibleToScope(f.id, filter.scope))
      .filter((f) => (filter.type ? f.type === filter.type : true))
      .filter((f) => (filter.parentId !== undefined ? f.parentId === filter.parentId : true))
      .filter((f) =>
        filter.search ? f.name.toLowerCase().includes(filter.search.toLowerCase()) : true
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

    return all.map((f) => this.buildContext(f.id)!).filter(Boolean);
  }

  public async findByIdWithContext(id: string): Promise<FolderWithContext | null> {
    return this.buildContext(id);
  }

  public async listVisible(filter: ListFoldersFilter): Promise<FolderWithContext[]> {
    const items = this.filterVisible(filter);
    if (filter.page !== undefined || filter.limit !== undefined) {
      const page = filter.page ?? 1;
      const limit = filter.limit ?? 50;
      return items.slice((page - 1) * limit, page * limit);
    }
    return items;
  }

  public async countVisible(filter: ListFoldersFilter): Promise<number> {
    return this.filterVisible(filter).length;
  }

  public async findAllVisibleForTree(scope: VisibilityScope): Promise<FolderWithContext[]> {
    return this.filterVisible({ scope });
  }

  public async findSystemVault(): Promise<FolderWithContext | null> {
    const vault = Array.from(this.db.folders.values()).find((f) => f.isSystem && f.parentId === null);
    return vault ? this.buildContext(vault.id) : null;
  }

  public async findDefaultAdminUserId(): Promise<string> {
    const admin = Array.from(this.db.users.values()).find((u) => u.role === 'ADMIN');
    if (!admin) throw new Error('Usuario administrador por defecto no encontrado.');
    return admin.id;
  }

  public async findOrCreateDefaultFolder(
    userId: string,
    type: 'IMAGE' | 'TABLE' | 'PDF'
  ): Promise<FolderWithContext> {
    const existing = Array.from(this.db.folders.values()).find(
      (f) => f.userId === userId && f.type === type && f.name === 'General' && f.parentId === null
    );
    if (existing) return this.buildContext(existing.id)!;
    const id = crypto.randomUUID();
    this.db.folders.set(id, {
      id,
      name: 'General',
      type,
      color: null,
      isPrivate: true,
      isSystem: false,
      parentId: null,
      userId,
      createdAt: new Date(),
    });
    return this.buildContext(id)!;
  }

  public async getMaxSubtreeDepth(folderId: string): Promise<number> {
    const walk = (id: string, visited: Set<string>): number => {
      if (visited.has(id)) return 0;
      visited.add(id);
      const children = Array.from(this.db.folders.values()).filter((f) => f.parentId === id);
      if (children.length === 0) return 1;
      return 1 + Math.max(...children.map((c) => walk(c.id, visited)));
    };
    return walk(folderId, new Set());
  }

  public async isDescendant(folderId: string, possibleAncestorId: string): Promise<boolean> {
    const visited = new Set<string>();
    let current = this.db.folders.get(folderId);
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      if (current.parentId === possibleAncestorId) return true;
      current = current.parentId ? this.db.folders.get(current.parentId) : undefined;
    }
    return false;
  }

  public async collectSubtreeFolderIds(folderId: string): Promise<string[]> {
    return this.db.collectDescendantFolderIds(folderId);
  }

  public async collectSubtreeStoragePaths(folderIds: string[]): Promise<string[]> {
    const set = new Set(folderIds);
    const paths: string[] = [];
    for (const img of this.db.images.values()) {
      if (img.folderId && set.has(img.folderId)) paths.push(img.storagePath);
    }
    for (const tbl of this.db.tables.values()) {
      if (tbl.folderId && set.has(tbl.folderId)) paths.push(tbl.storagePath);
    }
    for (const pdf of this.db.pdfs.values()) {
      if (pdf.folderId && set.has(pdf.folderId)) {
        paths.push(pdf.storagePath, pdf.textArtifactPath);
      }
    }
    return paths;
  }

  public async create(input: CreateFolderRepoInput): Promise<FolderWithContext> {
    this.db.folders.set(input.id, {
      id: input.id,
      name: input.name,
      type: input.type,
      color: input.color,
      isPrivate: input.isPrivate,
      isSystem: false,
      parentId: input.parentId,
      userId: input.userId,
      createdAt: new Date(),
    });
    return this.buildContext(input.id)!;
  }

  public async update(id: string, input: UpdateFolderRepoInput): Promise<FolderWithContext> {
    const existing = this.db.folders.get(id);
    if (!existing) throw new Error('Carpeta no encontrada');
    if (input.name !== undefined) existing.name = input.name;
    if (input.color !== undefined) existing.color = input.color;
    if (input.isPrivate !== undefined) existing.isPrivate = input.isPrivate;
    if (input.parentId !== undefined) existing.parentId = input.parentId;
    if (input.userId !== undefined) existing.userId = input.userId;
    return this.buildContext(id)!;
  }

  public async updateOwnerForFolders(folderIds: string[], newOwnerId: string): Promise<void> {
    for (const fid of folderIds) {
      const f = this.db.folders.get(fid);
      if (f) f.userId = newOwnerId;
    }
  }

  public async deleteSharesForFolders(folderIds: string[]): Promise<void> {
    const set = new Set(folderIds);
    for (const [id, mem] of this.db.folderMembers) {
      if (set.has(mem.folderId)) this.db.folderMembers.delete(id);
    }
  }

  public async deleteById(id: string): Promise<void> {
    this.db.deleteFolderCascade(id);
  }
}
