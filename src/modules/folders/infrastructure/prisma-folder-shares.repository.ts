import type { PrismaClient } from '@prisma/client';
import type { FolderPermission } from '../../../core/domain/authorization/principal.js';
import type { FolderShareEntity, FolderShareWithUser } from '../domain/folder.entity.js';
import type {
  FolderSharesRepositoryPort,
  PublishTargetRef,
  ShareTargetUser,
} from '../domain/folders.ports.js';

export class PrismaFolderSharesRepository implements FolderSharesRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  public async findActiveUserByUsername(username: string): Promise<PublishTargetRef | null> {
    return this.prisma.user.findFirst({
      where: { username, isActive: true },
      select: { id: true, username: true },
    });
  }

  public async findTargetUser(userId: string): Promise<ShareTargetUser | null> {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, username: true, role: true, isActive: true, createdById: true },
    });
  }

  public async findShare(folderId: string, userId: string): Promise<FolderShareEntity | null> {
    return this.prisma.folderMember.findUnique({
      where: { folderId_userId: { folderId, userId } },
    });
  }

  public async upsertShare(input: {
    id: string;
    folderId: string;
    userId: string;
    permission: FolderPermission;
  }): Promise<FolderShareEntity> {
    return this.prisma.folderMember.upsert({
      where: { folderId_userId: { folderId: input.folderId, userId: input.userId } },
      create: {
        id: input.id,
        folderId: input.folderId,
        userId: input.userId,
        permission: input.permission,
      },
      update: { permission: input.permission },
    });
  }

  public async updateShare(
    folderId: string,
    userId: string,
    permission: FolderPermission
  ): Promise<FolderShareEntity> {
    return this.prisma.folderMember.update({
      where: { folderId_userId: { folderId, userId } },
      data: { permission },
    });
  }

  public async listShares(folderId: string): Promise<FolderShareWithUser[]> {
    return this.prisma.folderMember.findMany({
      where: { folderId },
      include: { user: { select: { id: true, username: true, role: true } } },
      orderBy: { createdAt: 'asc' },
    });
  }

  public async deleteShare(folderId: string, userId: string): Promise<boolean> {
    const res = await this.prisma.folderMember.deleteMany({
      where: { folderId, userId },
    });
    return res.count > 0;
  }
}
