import crypto from 'node:crypto';
import type { InMemoryDatabase } from '../../../infrastructure/database/in-memory-store.js';
import { toSafeUser, type ListUsersFilter, type SafeUser, type UserEntity } from '../domain/user.entity.js';
import type {
  CreateUserRepoInput,
  UpdateUserRepoInput,
  UsersRepositoryPort,
} from '../domain/users.ports.js';

export class InMemoryUsersRepository implements UsersRepositoryPort {
  constructor(private readonly db: InMemoryDatabase) {}

  public async findById(id: string): Promise<UserEntity | null> {
    const rec = this.db.users.get(id);
    return rec ? { ...rec } : null;
  }

  public async findByUsername(username: string): Promise<UserEntity | null> {
    for (const user of this.db.users.values()) {
      if (user.username === username) return { ...user };
    }
    return null;
  }

  public async create(input: CreateUserRepoInput): Promise<UserEntity> {
    const record: UserEntity = {
      id: input.id ?? crypto.randomUUID(),
      username: input.username,
      passwordHash: input.passwordHash,
      role: input.role,
      tokenVersion: 0,
      isActive: input.isActive,
      profile: null,
      createdById: input.createdById,
      createdAt: new Date(),
    };
    this.db.users.set(record.id, record);
    return { ...record };
  }

  public async createManagerRootFolder(userId: string, username: string): Promise<void> {
    const id = crypto.randomUUID();
    this.db.folders.set(id, {
      id,
      name: username.slice(0, 60),
      type: 'CONTAINER',
      color: null,
      isPrivate: true,
      isSystem: false,
      parentId: null,
      userId,
      createdAt: new Date(),
    });
  }

  public async update(id: string, input: UpdateUserRepoInput): Promise<UserEntity> {
    const existing = this.db.users.get(id);
    if (!existing) throw new Error('Usuario no encontrado');
    if (input.passwordHash !== undefined) existing.passwordHash = input.passwordHash;
    if (input.isActive !== undefined) existing.isActive = input.isActive;
    if (input.role !== undefined) existing.role = input.role;
    if (input.profile !== undefined) {
      existing.profile = input.profile ? structuredClone(input.profile) : null;
    }
    return { ...existing, profile: existing.profile ? structuredClone(existing.profile) : null };
  }

  public async incrementTokenVersion(id: string): Promise<number> {
    const existing = this.db.users.get(id);
    if (!existing) throw new Error('Usuario no encontrado');
    existing.tokenVersion += 1;
    return existing.tokenVersion;
  }

  private applyFilter(filter?: ListUsersFilter): UserEntity[] {
    let items = Array.from(this.db.users.values());
    if (filter?.createdById) {
      items = items.filter((u) => u.createdById === filter.createdById);
    }
    if (filter?.role) {
      items = items.filter((u) => u.role === filter.role);
    }
    if (filter?.isActive !== undefined) {
      items = items.filter((u) => u.isActive === filter.isActive);
    }
    if (filter?.search) {
      const q = filter.search.toLowerCase();
      items = items.filter((u) => u.username.toLowerCase().includes(q));
    }
    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return items;
  }

  public async list(filter?: ListUsersFilter): Promise<SafeUser[]> {
    let items = this.applyFilter(filter);
    if (filter?.page !== undefined || filter?.limit !== undefined) {
      const page = filter.page ?? 1;
      const limit = filter.limit ?? 50;
      const start = (page - 1) * limit;
      items = items.slice(start, start + limit);
    }
    return items.map((u) => toSafeUser({ ...u }));
  }

  public async count(filter?: ListUsersFilter): Promise<number> {
    return this.applyFilter(filter).length;
  }

  public async collectUserStoragePaths(userId: string): Promise<string[]> {
    const ownedFolderIds = new Set<string>();
    for (const folder of this.db.folders.values()) {
      if (folder.userId === userId) {
        for (const id of this.db.collectDescendantFolderIds(folder.id)) {
          ownedFolderIds.add(id);
        }
      }
    }

    const paths: string[] = [];
    for (const img of this.db.images.values()) {
      if (img.folderId && ownedFolderIds.has(img.folderId)) paths.push(img.storagePath);
    }
    for (const tbl of this.db.tables.values()) {
      if (tbl.folderId && ownedFolderIds.has(tbl.folderId)) paths.push(tbl.storagePath);
    }
    for (const pdf of this.db.pdfs.values()) {
      if (pdf.folderId && ownedFolderIds.has(pdf.folderId)) {
        paths.push(pdf.storagePath, pdf.textArtifactPath);
      }
    }
    return paths;
  }

  public async deleteById(id: string): Promise<void> {
    this.db.deleteUserCascade(id);
  }
}
