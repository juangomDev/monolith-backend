import type { FolderPermission } from '../../../core/domain/authorization/principal.js';
import type { InMemoryDatabase } from '../../../infrastructure/database/in-memory-store.js';
import type { FolderShareEntity, FolderShareWithUser } from '../domain/folder.entity.js';
import type {
  FolderSharesRepositoryPort,
  PublishTargetRef,
  ShareTargetUser,
} from '../domain/folders.ports.js';

export class InMemoryFolderSharesRepository implements FolderSharesRepositoryPort {
  constructor(private readonly db: InMemoryDatabase) {}

  public async findActiveUserByUsername(username: string): Promise<PublishTargetRef | null> {
    for (const u of this.db.users.values()) {
      if (u.username === username && u.isActive) {
        return { id: u.id, username: u.username };
      }
    }
    return null;
  }

  public async findTargetUser(userId: string): Promise<ShareTargetUser | null> {
    const u = this.db.users.get(userId);
    if (!u) return null;
    return {
      id: u.id,
      username: u.username,
      role: u.role,
      isActive: u.isActive,
      createdById: u.createdById,
    };
  }

  public async findShare(folderId: string, userId: string): Promise<FolderShareEntity | null> {
    for (const mem of this.db.folderMembers.values()) {
      if (mem.folderId === folderId && mem.userId === userId) {
        return { ...mem };
      }
    }
    return null;
  }

  public async upsertShare(input: {
    id: string;
    folderId: string;
    userId: string;
    permission: FolderPermission;
  }): Promise<FolderShareEntity> {
    for (const mem of this.db.folderMembers.values()) {
      if (mem.folderId === input.folderId && mem.userId === input.userId) {
        mem.permission = input.permission;
        return { ...mem };
      }
    }
    const created: FolderShareEntity = {
      id: input.id,
      folderId: input.folderId,
      userId: input.userId,
      permission: input.permission,
      createdAt: new Date(),
    };
    this.db.folderMembers.set(created.id, created);
    return { ...created };
  }

  public async updateShare(
    folderId: string,
    userId: string,
    permission: FolderPermission
  ): Promise<FolderShareEntity> {
    for (const mem of this.db.folderMembers.values()) {
      if (mem.folderId === folderId && mem.userId === userId) {
        mem.permission = permission;
        return { ...mem };
      }
    }
    throw new Error('Share no encontrado');
  }

  public async listShares(folderId: string): Promise<FolderShareWithUser[]> {
    const result: FolderShareWithUser[] = [];
    for (const mem of this.db.folderMembers.values()) {
      if (mem.folderId !== folderId) continue;
      const user = this.db.users.get(mem.userId);
      if (!user) continue;
      result.push({
        ...mem,
        user: { id: user.id, username: user.username, role: user.role },
      });
    }
    return result.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  public async deleteShare(folderId: string, userId: string): Promise<boolean> {
    for (const [id, mem] of this.db.folderMembers) {
      if (mem.folderId === folderId && mem.userId === userId) {
        this.db.folderMembers.delete(id);
        return true;
      }
    }
    return false;
  }
}
