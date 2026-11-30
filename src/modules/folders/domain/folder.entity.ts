import {
  FolderAccessPolicy,
  type FolderHierarchyNode,
} from '../../../core/domain/authorization/folder-access.policy.js';
import type {
  EffectivePermission,
  FolderPermission,
  FolderType,
  Principal,
  UserRole,
} from '../../../core/domain/authorization/principal.js';

export interface FolderOwnerSummary {
  id: string;
  username: string;
  role: UserRole;
}

export interface FolderCounts {
  images: number;
  tables: number;
  pdfs: number;
  forms: number;
  children: number;
}

export interface FolderWithContext extends FolderHierarchyNode {
  color: string | null;
  createdAt: Date;
  owner?: FolderOwnerSummary;
  counts: FolderCounts;
  shareCount: number;
}

export interface FolderView {
  id: string;
  name: string;
  type: FolderType;
  color: string | null;
  isPrivate: boolean;
  isSystem: boolean;
  parentId: string | null;
  userId: string;
  owner?: FolderOwnerSummary;
  myPermission: EffectivePermission;
  isShared: boolean;
  itemCount: number;
  _count: FolderCounts;
  createdAt: Date;
}

export interface FolderTreeNode extends FolderView {
  children: FolderTreeNode[];
}

export interface FolderShareEntity {
  id: string;
  folderId: string;
  userId: string;
  permission: FolderPermission;
  createdAt: Date;
}

export interface FolderShareWithUser extends FolderShareEntity {
  user: {
    id: string;
    username: string;
    role: UserRole;
  };
}

export function computeItemCount(type: FolderType, counts: FolderCounts): number {
  if (type === 'IMAGE') return counts.images;
  if (type === 'TABLE') return counts.tables;
  if (type === 'PDF') return counts.pdfs;
  return counts.children;
}

export function toFolderView(folder: FolderWithContext, principal: Principal): FolderView {
  const myPermission = FolderAccessPolicy.resolveEffectivePermission(principal, folder) ?? 'READ';
  const isOwner = FolderAccessPolicy.isTreeOwner(principal, folder);
  const inVault = FolderAccessPolicy.isInSystemVault(folder);
  const isShared = folder.shareCount > 0 || (!inVault && principal.kind === 'USER' && principal.role !== 'ADMIN' && !isOwner);

  return {
    id: folder.id,
    name: folder.name,
    type: folder.type,
    color: folder.color,
    isPrivate: folder.isPrivate,
    isSystem: folder.isSystem,
    parentId: folder.parentId,
    userId: folder.userId,
    ...(folder.owner ? { owner: folder.owner } : {}),
    myPermission,
    isShared,
    itemCount: computeItemCount(folder.type, folder.counts),
    _count: folder.counts,
    createdAt: folder.createdAt,
  };
}
