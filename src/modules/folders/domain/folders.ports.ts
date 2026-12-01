import type {
  FolderPermission,
  FolderType,
  UserRole,
  VisibilityScope,
} from '../../../core/domain/authorization/principal.js';
import type { TransactionContext } from '../../../core/ports/transaction-manager.port.js';
import type {
  FolderShareEntity,
  FolderShareWithUser,
  FolderWithContext,
} from './folder.entity.js';

export interface ListFoldersFilter {
  scope: VisibilityScope;
  type?: FolderType;
  search?: string;
  parentId?: string | null;
  page?: number;
  limit?: number;
}

export interface CreateFolderRepoInput {
  id: string;
  name: string;
  type: FolderType;
  color: string | null;
  isPrivate: boolean;
  parentId: string | null;
  userId: string;
}

export interface UpdateFolderRepoInput {
  name?: string;
  color?: string | null;
  isPrivate?: boolean;
  parentId?: string | null;
  userId?: string;
}

export interface FoldersRepositoryPort {
  findByIdWithContext(id: string, tx?: TransactionContext): Promise<FolderWithContext | null>;
  listVisible(filter: ListFoldersFilter): Promise<FolderWithContext[]>;
  countVisible(filter: ListFoldersFilter): Promise<number>;
  findAllVisibleForTree(scope: VisibilityScope): Promise<FolderWithContext[]>;
  findSystemVault(tx?: TransactionContext): Promise<FolderWithContext | null>;
  findDefaultAdminUserId(tx?: TransactionContext): Promise<string>;
  findOrCreateDefaultFolder(
    userId: string,
    type: Exclude<FolderType, 'CONTAINER'>,
    tx?: TransactionContext
  ): Promise<FolderWithContext>;
  getMaxSubtreeDepth(folderId: string, tx?: TransactionContext): Promise<number>;
  isDescendant(folderId: string, possibleAncestorId: string, tx?: TransactionContext): Promise<boolean>;
  collectSubtreeFolderIds(folderId: string, tx?: TransactionContext): Promise<string[]>;
  collectSubtreeStoragePaths(folderIds: string[], tx?: TransactionContext): Promise<string[]>;
  create(input: CreateFolderRepoInput, tx?: TransactionContext): Promise<FolderWithContext>;
  update(id: string, input: UpdateFolderRepoInput, tx?: TransactionContext): Promise<FolderWithContext>;
  updateOwnerForFolders(folderIds: string[], newOwnerId: string, tx?: TransactionContext): Promise<void>;
  deleteSharesForFolders(folderIds: string[], tx?: TransactionContext): Promise<void>;
  deleteById(id: string, tx?: TransactionContext): Promise<void>;
}

export interface ShareTargetUser {
  id: string;
  username: string;
  role: UserRole;
  isActive: boolean;
  createdById: string | null;
}

/** Destino mínimo publicable (sin rol ni jerarquía) para el Widget de Chat Público. */
export interface PublishTargetRef {
  id: string;
  username: string;
}

export interface FolderSharesRepositoryPort {
  findTargetUser(userId: string): Promise<ShareTargetUser | null>;
  /** Resuelve un usuario ACTIVO por username exacto (usado para `AI_MANAGER_USERNAME`). */
  findActiveUserByUsername(username: string): Promise<PublishTargetRef | null>;
  findShare(folderId: string, userId: string): Promise<FolderShareEntity | null>;
  upsertShare(input: {
    id: string;
    folderId: string;
    userId: string;
    permission: FolderPermission;
  }): Promise<FolderShareEntity>;
  updateShare(folderId: string, userId: string, permission: FolderPermission): Promise<FolderShareEntity>;
  listShares(folderId: string): Promise<FolderShareWithUser[]>;
  deleteShare(folderId: string, userId: string): Promise<boolean>;
}

export interface MovableAssetRef {
  id: string;
  folderId: string | null;
  shortCode: string;
}

export interface FolderAssetsPort {
  findImageRef(id: string): Promise<MovableAssetRef | null>;
  moveImage(id: string, folderId: string): Promise<Record<string, unknown>>;
  findTableRef(id: string): Promise<MovableAssetRef | null>;
  moveTable(id: string, folderId: string): Promise<Record<string, unknown>>;
  findPdfRef(id: string): Promise<MovableAssetRef | null>;
  movePdf(id: string, folderId: string): Promise<Record<string, unknown>>;
}
