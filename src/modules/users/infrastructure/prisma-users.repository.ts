import type { PrismaClient } from '@prisma/client';
import type { TransactionContext } from '../../../core/ports/transaction-manager.port.js';
import { resolvePrismaClient } from '../../../infrastructure/database/prisma-tx.js';
import { toSafeUser, type ListUsersFilter, type SafeUser, type UserEntity } from '../domain/user.entity.js';
import type {
  CreateUserRepoInput,
  UpdateUserRepoInput,
  UsersRepositoryPort,
} from '../domain/users.ports.js';

export class PrismaUsersRepository implements UsersRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  private buildWhere(filter?: ListUsersFilter) {
    return {
      ...(filter?.createdById ? { createdById: filter.createdById } : {}),
      ...(filter?.role ? { role: filter.role } : {}),
      ...(filter?.isActive !== undefined ? { isActive: filter.isActive } : {}),
      ...(filter?.search
        ? { username: { contains: filter.search, mode: 'insensitive' as const } }
        : {}),
    };
  }

  public async findById(id: string, tx?: TransactionContext): Promise<UserEntity | null> {
    const db = resolvePrismaClient(this.prisma, tx);
    return db.user.findUnique({ where: { id } });
  }

  public async findByUsername(username: string, tx?: TransactionContext): Promise<UserEntity | null> {
    const db = resolvePrismaClient(this.prisma, tx);
    return db.user.findUnique({ where: { username } });
  }

  public async create(input: CreateUserRepoInput, tx?: TransactionContext): Promise<UserEntity> {
    const db = resolvePrismaClient(this.prisma, tx);
    return db.user.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        username: input.username,
        passwordHash: input.passwordHash,
        role: input.role,
        isActive: input.isActive,
        createdById: input.createdById,
      },
    });
  }

  public async createManagerRootFolder(
    userId: string,
    username: string,
    tx?: TransactionContext
  ): Promise<void> {
    const db = resolvePrismaClient(this.prisma, tx);
    await db.folder.create({
      data: {
        name: username.slice(0, 60),
        type: 'CONTAINER',
        userId,
        parentId: null,
        isPrivate: true,
        isSystem: false,
      },
    });
  }

  public async update(
    id: string,
    input: UpdateUserRepoInput,
    tx?: TransactionContext
  ): Promise<UserEntity> {
    const db = resolvePrismaClient(this.prisma, tx);
    return db.user.update({ where: { id }, data: input });
  }

  public async incrementTokenVersion(id: string, tx?: TransactionContext): Promise<number> {
    const db = resolvePrismaClient(this.prisma, tx);
    const updated = await db.user.update({
      where: { id },
      data: { tokenVersion: { increment: 1 } },
      select: { tokenVersion: true },
    });
    return updated.tokenVersion;
  }

  public async list(filter?: ListUsersFilter): Promise<SafeUser[]> {
    const where = this.buildWhere(filter);
    const skip =
      filter?.page !== undefined && filter?.limit !== undefined
        ? (filter.page - 1) * filter.limit
        : undefined;
    const take = filter?.limit;

    const users = await this.prisma.user.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      ...(skip !== undefined ? { skip } : {}),
      ...(take !== undefined ? { take } : {}),
    });

    return users.map(toSafeUser);
  }

  public async count(filter?: ListUsersFilter): Promise<number> {
    return this.prisma.user.count({ where: this.buildWhere(filter) });
  }

  public async collectUserStoragePaths(userId: string): Promise<string[]> {
    const folders = await this.prisma.folder.findMany({
      where: {
        OR: [{ userId }, { parent: { userId } }, { parent: { parent: { userId } } }],
      },
      select: {
        images: { select: { storagePath: true } },
        tables: { select: { storagePath: true } },
        pdfs: { select: { storagePath: true, textArtifactPath: true } },
      },
    });

    const paths: string[] = [];
    for (const f of folders) {
      for (const img of f.images) paths.push(img.storagePath);
      for (const tbl of f.tables) paths.push(tbl.storagePath);
      for (const pdf of f.pdfs) paths.push(pdf.storagePath, pdf.textArtifactPath);
    }
    return paths;
  }

  public async deleteById(id: string, tx?: TransactionContext): Promise<void> {
    const db = resolvePrismaClient(this.prisma, tx);
    await db.user.delete({ where: { id } });
  }
}
