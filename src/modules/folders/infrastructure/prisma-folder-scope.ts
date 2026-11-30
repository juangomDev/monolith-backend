import type { Prisma } from '@prisma/client';
import type { VisibilityScope } from '../../../core/domain/authorization/principal.js';
import type { FolderWithContext } from '../domain/folder.entity.js';

export const FOLDER_CONTEXT_INCLUDE = {
  user: { select: { id: true, username: true, role: true } },
  members: { select: { userId: true, permission: true } },
  _count: {
    select: { images: true, tables: true, pdfs: true, forms: true, children: true, members: true },
  },
  parent: {
    include: {
      members: { select: { userId: true, permission: true } },
      parent: {
        include: {
          members: { select: { userId: true, permission: true } },
        },
      },
    },
  },
} as const;

export function buildPrismaFolderScopeWhere(scope: VisibilityScope): Prisma.FolderWhereInput {
  if (scope.kind === 'ALL') {
    return {};
  }

  const systemClauses: Prisma.FolderWhereInput[] = [
    { isSystem: true },
    { parent: { isSystem: true } },
    { parent: { parent: { isSystem: true } } },
  ];

  const memberClauses: Prisma.FolderWhereInput[] = [
    { members: { some: { userId: scope.userId } } },
    { parent: { members: { some: { userId: scope.userId } } } },
    { parent: { parent: { members: { some: { userId: scope.userId } } } } },
  ];

  if (scope.kind === 'MANAGER') {
    return {
      OR: [
        ...systemClauses,
        { userId: scope.userId },
        { parent: { userId: scope.userId } },
        { parent: { parent: { userId: scope.userId } } },
        ...memberClauses,
      ],
    };
  }

  return {
    OR: [...systemClauses, ...memberClauses],
  };
}

export function buildPrismaAssetFolderWhere(
  scope: VisibilityScope
): { folder?: Prisma.FolderWhereInput } {
  if (scope.kind === 'ALL') {
    return {};
  }
  return {
    folder: buildPrismaFolderScopeWhere(scope),
  };
}

export function mapPrismaFolderToContext(row: any): FolderWithContext {
  const mapParent = (node: any): FolderWithContext['parent'] => {
    if (!node) return null;
    return {
      id: node.id,
      userId: node.userId,
      type: node.type,
      isPrivate: node.isPrivate,
      isSystem: node.isSystem,
      name: node.name,
      parentId: node.parentId,
      members: (node.members ?? []).map((m: any) => ({
        userId: m.userId,
        permission: m.permission,
      })),
      parent: mapParent(node.parent),
    };
  };

  return {
    id: row.id,
    userId: row.userId,
    type: row.type,
    color: row.color ?? null,
    isPrivate: row.isPrivate,
    isSystem: row.isSystem,
    name: row.name,
    parentId: row.parentId,
    createdAt: row.createdAt,
    members: (row.members ?? []).map((m: any) => ({
      userId: m.userId,
      permission: m.permission,
    })),
    parent: mapParent(row.parent),
    owner: row.user
      ? { id: row.user.id, username: row.user.username, role: row.user.role }
      : undefined,
    counts: {
      images: row._count?.images ?? 0,
      tables: row._count?.tables ?? 0,
      pdfs: row._count?.pdfs ?? 0,
      forms: row._count?.forms ?? 0,
      children: row._count?.children ?? 0,
    },
    shareCount: row._count?.members ?? row.members?.length ?? 0,
  };
}
