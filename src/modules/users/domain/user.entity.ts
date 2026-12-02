import type { UserRole } from '../../../core/domain/authorization/principal.js';

export interface UserEntity {
  id: string;
  username: string;
  passwordHash: string;
  role: UserRole;
  tokenVersion: number;
  isActive: boolean;
  profile: Record<string, unknown> | null;
  createdById: string | null;
  createdAt: Date;
}

export type SafeUser = Omit<UserEntity, 'passwordHash'>;

export interface RefreshTokenEntity {
  id: string;
  userId: string;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedById: string | null;
  createdAt: Date;
}

export interface ListUsersFilter {
  createdById?: string;
  search?: string;
  role?: UserRole;
  isActive?: boolean;
  page?: number;
  limit?: number;
}

export function toSafeUser(user: UserEntity): SafeUser {
  const { passwordHash: _ignored, ...safe } = user;
  return safe;
}
