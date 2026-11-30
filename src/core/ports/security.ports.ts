import type { UserRole } from '../domain/authorization/principal.js';

export interface PasswordHasherPort {
  hash(password: string): Promise<string>;
  verify(password: string, storedHash: string): Promise<boolean>;
}

export interface AccessTokenPayload {
  sub: string;
  username: string;
  role: UserRole;
  tokenVersion: number;
  type: 'access';
}

export interface RefreshTokenPayload {
  sub: string;
  tokenVersion: number;
  familyId: string;
  jti: string;
  type: 'refresh';
}

export interface TokenServicePort {
  signAccessToken(payload: Omit<AccessTokenPayload, 'type'>): string;
  signRefreshToken(payload: Omit<RefreshTokenPayload, 'type'>): string;
  verifyAccessToken(token: string): AccessTokenPayload;
  verifyRefreshToken(token: string): RefreshTokenPayload;
  hashOpaqueToken(rawToken: string): string;
  getRefreshExpiresAt(now?: Date): Date;
}

export interface SsrfGuardPort {
  assertSafeUrl(rawUrl: string): Promise<URL>;
}
