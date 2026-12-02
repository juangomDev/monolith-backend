import type { UserRole } from '../../../core/domain/authorization/principal.js';
import type { TransactionContext } from '../../../core/ports/transaction-manager.port.js';
import type {
  ListUsersFilter,
  RefreshTokenEntity,
  SafeUser,
  UserEntity,
} from './user.entity.js';

export interface CreateUserRepoInput {
  id?: string;
  username: string;
  passwordHash: string;
  role: UserRole;
  isActive: boolean;
  createdById: string | null;
}

export interface UpdateUserRepoInput {
  passwordHash?: string;
  isActive?: boolean;
  role?: UserRole;
  profile?: Record<string, unknown> | null;
}

export interface UsersRepositoryPort {
  findById(id: string, tx?: TransactionContext): Promise<UserEntity | null>;
  findByUsername(username: string, tx?: TransactionContext): Promise<UserEntity | null>;
  create(input: CreateUserRepoInput, tx?: TransactionContext): Promise<UserEntity>;
  createManagerRootFolder(userId: string, username: string, tx?: TransactionContext): Promise<void>;
  update(id: string, input: UpdateUserRepoInput, tx?: TransactionContext): Promise<UserEntity>;
  incrementTokenVersion(id: string, tx?: TransactionContext): Promise<number>;
  list(filter?: ListUsersFilter): Promise<SafeUser[]>;
  count(filter?: ListUsersFilter): Promise<number>;
  collectUserStoragePaths(userId: string): Promise<string[]>;
  deleteById(id: string, tx?: TransactionContext): Promise<void>;
}

export interface CreateRefreshTokenInput {
  id: string;
  userId: string;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
}

export interface RefreshTokensRepositoryPort {
  create(input: CreateRefreshTokenInput, tx?: TransactionContext): Promise<RefreshTokenEntity>;
  findById(id: string, tx?: TransactionContext): Promise<RefreshTokenEntity | null>;
  findByTokenHash(tokenHash: string, tx?: TransactionContext): Promise<RefreshTokenEntity | null>;
  markRotated(
    id: string,
    revokedAt: Date,
    replacedById: string,
    tx?: TransactionContext
  ): Promise<void>;
  revokeFamily(familyId: string, revokedAt: Date, tx?: TransactionContext): Promise<void>;
  revokeAllForUser(userId: string, revokedAt: Date, tx?: TransactionContext): Promise<void>;
  deleteExpired(before: Date): Promise<number>;
}
