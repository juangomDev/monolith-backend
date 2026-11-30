import type { Prisma, PrismaClient } from '@prisma/client';
import type { VisibilityScope } from '../../../core/domain/authorization/principal.js';
import type { TransactionContext } from '../../../core/ports/transaction-manager.port.js';
import { resolvePrismaClient } from '../../../infrastructure/database/prisma-tx.js';
import type { FolderWithContext } from '../domain/folder.entity.js';
import type {
  CreateFolderRepoInput,
  FoldersRepositoryPort,
  ListFoldersFilter,
  UpdateFolderRepoInput,
} from '../domain/folders.ports.js';
import {
  buildPrismaFolderScopeWhere,
  FOLDER_CONTEXT_INCLUDE,
  mapPrismaFolderToContext,
} from './prisma-folder-scope.js';

export class PrismaFoldersRepository implements FoldersRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  private buildWhere(filter: ListFoldersFilter): Prisma.FolderWhereInput {
    const scopeWhere = buildPrismaFolderScopeWhere(filter.scope);
    const clauses: Prisma.FolderWhereInput[] = [];
    if (Object.keys(scopeWhere).length > 0) clauses.push(scopeWhere);
    if (filter.type) clauses.push({ type: filter.type });
    if (filter.parentId !== undefined) clauses.push({ parentId: filter.parentId });
    if (filter.search) {
      clauses.push({ name: { contains: filter.search, mode: 'insensitive' } });
    }
    return clauses.length > 0 ? { AND: clauses } : {};
  }

  public async findByIdWithContext(
    id: string,
    tx?: TransactionContext
  ): Promise<FolderWithContext | null> {
    const db = resolvePrismaClient(this.prisma, tx);
    const row = await db.folder.findUnique({ where: { id }, include: FOLDER_CONTEXT_INCLUDE });
    return row ? mapPrismaFolderToContext(row) : null;
  }

  public async listVisible(filter: ListFoldersFilter): Promise<FolderWithContext[]> {
    const skip =
      filter.page !== undefined && filter.limit !== undefined
        ? (filter.page - 1) * filter.limit
        : undefined;
    const rows = await this.prisma.folder.findMany({
      where: this.buildWhere(filter),
      include: FOLDER_CONTEXT_INCLUDE,
      orderBy: { createdAt: 'asc' },
      ...(skip !== undefined ? { skip } : {}),
      ...(filter.limit !== undefined ? { take: filter.limit } : {}),
    });
    return rows.map(mapPrismaFolderToContext);
  }

  public async countVisible(filter: ListFoldersFilter): Promise<number> {
    return this.prisma.folder.count({ where: this.buildWhere(filter) });
  }

  public async findAllVisibleForTree(scope: VisibilityScope): Promise<FolderWithContext[]> {
    const rows = await this.prisma.folder.findMany({
      where: buildPrismaFolderScopeWhere(scope),
      include: FOLDER_CONTEXT_INCLUDE,
      orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }],
    });
    return rows.map(mapPrismaFolderToContext);
  }

  public async findSystemVault(tx?: TransactionContext): Promise<FolderWithContext | null> {
    const db = resolvePrismaClient(this.prisma, tx);
    const row = await db.folder.findFirst({
      where: { isSystem: true, parentId: null },
      include: FOLDER_CONTEXT_INCLUDE,
    });
    return row ? mapPrismaFolderToContext(row) : null;
  }

  public async findDefaultAdminUserId(tx?: TransactionContext): Promise<string> {
    const db = resolvePrismaClient(this.prisma, tx);
    const admin = await db.user.findFirst({
      where: { role: 'ADMIN', isActive: true },
      select: { id: true },
    });
    if (!admin) throw new Error('Usuario administrador por defecto no encontrado.');
    return admin.id;
  }

  public async findOrCreateDefaultFolder(
    userId: string,
    type: 'IMAGE' | 'TABLE' | 'PDF',
    tx?: TransactionContext
  ): Promise<FolderWithContext> {
    const db = resolvePrismaClient(this.prisma, tx);
    const existing = await db.folder.findFirst({
      where: { userId, type, name: 'General', parentId: null },
      include: FOLDER_CONTEXT_INCLUDE,
    });
    if (existing) return mapPrismaFolderToContext(existing);
    const created = await db.folder.create({
      data: { name: 'General', type, isPrivate: true, isSystem: false, parentId: null, userId },
      include: FOLDER_CONTEXT_INCLUDE,
    });
    return mapPrismaFolderToContext(created);
  }

  public async getMaxSubtreeDepth(folderId: string, tx?: TransactionContext): Promise<number> {
    const db = resolvePrismaClient(this.prisma, tx);
    const children = await db.folder.findMany({
      where: { parentId: folderId },
      select: { id: true, children: { select: { id: true } } },
    });
    if (children.length === 0) return 1;
    const hasGrandchildren = children.some((c) => c.children.length > 0);
    return hasGrandchildren ? 3 : 2;
  }

  public async isDescendant(
    folderId: string,
    possibleAncestorId: string,
    tx?: TransactionContext
  ): Promise<boolean> {
    const db = resolvePrismaClient(this.prisma, tx);
    const visited = new Set<string>();
    let currentId: string | null = folderId;

    while (currentId && !visited.has(currentId)) {
      visited.add(currentId);
      const node: { parentId: string | null } | null = await db.folder.findUnique({
        where: { id: currentId },
        select: { parentId: true },
      });
      if (!node) return false;
      if (node.parentId === possibleAncestorId) return true;
      currentId = node.parentId;
    }

    return false;
  }

  public async collectSubtreeFolderIds(
    folderId: string,
    tx?: TransactionContext
  ): Promise<string[]> {
    const db = resolvePrismaClient(this.prisma, tx);
    const level2 = await db.folder.findMany({
      where: { parentId: folderId },
      select: { id: true, children: { select: { id: true } } },
    });

    const ids = [folderId];
    for (const child of level2) {
      ids.push(child.id);
      for (const grand of child.children) {
        ids.push(grand.id);
      }
    }
    return ids;
  }

  public async collectSubtreeStoragePaths(
    folderIds: string[],
    tx?: TransactionContext
  ): Promise<string[]> {
    if (folderIds.length === 0) return [];
    const db = resolvePrismaClient(this.prisma, tx);
    const [images, tables, pdfs] = await Promise.all([
      db.imageRegistry.findMany({
        where: { folderId: { in: folderIds } },
        select: { storagePath: true },
      }),
      db.tableRegistry.findMany({
        where: { folderId: { in: folderIds } },
        select: { storagePath: true },
      }),
      db.pdfRegistry.findMany({
        where: { folderId: { in: folderIds } },
        select: { storagePath: true, textArtifactPath: true },
      }),
    ]);

    const paths: string[] = [];
    for (const img of images) paths.push(img.storagePath);
    for (const tbl of tables) paths.push(tbl.storagePath);
    for (const pdf of pdfs) paths.push(pdf.storagePath, pdf.textArtifactPath);
    return paths;
  }

  public async create(
    input: CreateFolderRepoInput,
    tx?: TransactionContext
  ): Promise<FolderWithContext> {
    const db = resolvePrismaClient(this.prisma, tx);
    const row = await db.folder.create({
      data: {
        id: input.id,
        name: input.name,
        type: input.type,
        color: input.color,
        isPrivate: input.isPrivate,
        parentId: input.parentId,
        userId: input.userId,
      },
      include: FOLDER_CONTEXT_INCLUDE,
    });
    return mapPrismaFolderToContext(row);
  }

  public async update(
    id: string,
    input: UpdateFolderRepoInput,
    tx?: TransactionContext
  ): Promise<FolderWithContext> {
    const db = resolvePrismaClient(this.prisma, tx);
    const row = await db.folder.update({
      where: { id },
      data: input,
      include: FOLDER_CONTEXT_INCLUDE,
    });
    return mapPrismaFolderToContext(row);
  }

  public async updateOwnerForFolders(
    folderIds: string[],
    newOwnerId: string,
    tx?: TransactionContext
  ): Promise<void> {
    const db = resolvePrismaClient(this.prisma, tx);
    await db.folder.updateMany({
      where: { id: { in: folderIds } },
      data: { userId: newOwnerId },
    });
  }

  public async deleteSharesForFolders(
    folderIds: string[],
    tx?: TransactionContext
  ): Promise<void> {
    const db = resolvePrismaClient(this.prisma, tx);
    await db.folderMember.deleteMany({
      where: { folderId: { in: folderIds } },
    });
  }

  public async deleteById(id: string, tx?: TransactionContext): Promise<void> {
    const db = resolvePrismaClient(this.prisma, tx);
    await db.folder.delete({ where: { id } });
  }
}
