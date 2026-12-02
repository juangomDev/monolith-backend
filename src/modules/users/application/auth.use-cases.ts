import { AppError } from '../../../core/domain/errors/app-error.js';
import type { AuditLoggerPort } from '../../../core/ports/audit-logger.port.js';
import type { PasswordHasherPort, TokenServicePort } from '../../../core/ports/security.ports.js';
import type { ClockPort, IdGeneratorPort } from '../../../core/ports/system.ports.js';
import type { TransactionManagerPort } from '../../../core/ports/transaction-manager.port.js';
import { toSafeUser, type SafeUser, type UserEntity } from '../domain/user.entity.js';
import type { RefreshTokensRepositoryPort, UsersRepositoryPort } from '../domain/users.ports.js';

const MULTI_TAB_GRACE_WINDOW_MS = 10_000;

export interface AuthUseCasesDeps {
  usersRepo: UsersRepositoryPort;
  refreshTokensRepo: RefreshTokensRepositoryPort;
  passwordHasher: PasswordHasherPort;
  tokenService: TokenServicePort;
  txManager: TransactionManagerPort;
  auditLogger: AuditLoggerPort;
  clock: ClockPort;
  idGenerator: IdGeneratorPort;
}

export interface AuthSessionResult {
  token: string;
  refreshToken?: string;
  user: {
    id: string;
    username: string;
    role: 'ADMIN' | 'MANAGER' | 'COLLABORATOR';
    tokenVersion: number;
    profile: Record<string, unknown> | null;
  };
}

export class AuthUseCases {
  constructor(private readonly deps: AuthUseCasesDeps) {}

  private buildSession(user: UserEntity, refreshToken?: string): AuthSessionResult {
    const token = this.deps.tokenService.signAccessToken({
      sub: user.id,
      username: user.username,
      role: user.role,
      tokenVersion: user.tokenVersion,
    });
    return {
      token,
      ...(refreshToken ? { refreshToken } : {}),
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        tokenVersion: user.tokenVersion,
        profile: user.profile,
      },
    };
  }

  public async login(
    input: { username: string; password: string },
    ipAddress?: string
  ): Promise<AuthSessionResult> {
    const username = input.username.trim();
    const user = await this.deps.usersRepo.findByUsername(username);
    const logFailure = (reason: string, actorId: string | null, actorUsername: string) =>
      this.deps.auditLogger.log({
        actorId,
        actorUsername: actorUsername.slice(0, 50) || 'unknown',
        action: 'AUTH_LOGIN_FAILURE',
        resourceType: 'AUTH',
        metadata: { reason },
        ipAddress,
      });

    if (!user) {
      await logFailure('USER_NOT_FOUND', null, username);
      throw AppError.unauthorized('Credenciales inválidas.', 'INVALID_CREDENTIALS');
    }
    if (!user.isActive) {
      await logFailure('ACCOUNT_INACTIVE', user.id, user.username);
      throw AppError.unauthorized('Usuario inactivo o suspendido.', 'ACCOUNT_INACTIVE');
    }
    if (!(await this.deps.passwordHasher.verify(input.password, user.passwordHash))) {
      await logFailure('INVALID_PASSWORD', user.id, user.username);
      throw AppError.unauthorized('Credenciales inválidas.', 'INVALID_CREDENTIALS');
    }

    const now = this.deps.clock.now();
    const familyId = this.deps.idGenerator.uuid();
    const tokenId = this.deps.idGenerator.uuid();
    const refreshToken = this.deps.tokenService.signRefreshToken({
      sub: user.id,
      tokenVersion: user.tokenVersion,
      familyId,
      jti: tokenId,
    });

    await this.deps.refreshTokensRepo.create({
      id: tokenId,
      userId: user.id,
      tokenHash: this.deps.tokenService.hashOpaqueToken(refreshToken),
      familyId,
      expiresAt: this.deps.tokenService.getRefreshExpiresAt(now),
    });

    await this.deps.auditLogger.log({
      actorId: user.id,
      actorUsername: user.username,
      action: 'AUTH_LOGIN_SUCCESS',
      resourceType: 'AUTH',
      resourceId: user.id,
      ipAddress,
    });

    return this.buildSession(user, refreshToken);
  }

  public async refresh(rawRefreshToken: string, ipAddress?: string): Promise<AuthSessionResult> {
    const decoded = this.deps.tokenService.verifyRefreshToken(rawRefreshToken);
    const tokenHash = this.deps.tokenService.hashOpaqueToken(rawRefreshToken);
    const now = this.deps.clock.now();

    let reuseInfo: { id: string; username: string; familyId: string } | null = null;

    const result = await this.deps.txManager.withTransaction<AuthSessionResult | null>(async (tx) => {
      const user = await this.deps.usersRepo.findById(decoded.sub, tx);
      if (!user || !user.isActive) {
        throw AppError.unauthorized('Usuario no encontrado o inactivo.', 'UNAUTHORIZED');
      }
      if (decoded.tokenVersion !== user.tokenVersion) {
        throw AppError.unauthorized('Sesión revocada o cerrada.', 'SESSION_REVOKED');
      }

      const stored = await this.deps.refreshTokensRepo.findByTokenHash(tokenHash, tx);
      if (!stored || stored.userId !== user.id) {
        throw AppError.unauthorized('Refresh token desconocido o revocado.', 'SESSION_REVOKED');
      }
      if (stored.expiresAt.getTime() <= now.getTime()) {
        throw AppError.unauthorized('Refresh token expirado.', 'TOKEN_EXPIRED');
      }

      if (stored.revokedAt !== null) {
        const elapsedMs = now.getTime() - stored.revokedAt.getTime();
        if (stored.replacedById && elapsedMs >= 0 && elapsedMs <= MULTI_TAB_GRACE_WINDOW_MS) {
          const replacement = await this.deps.refreshTokensRepo.findById(stored.replacedById, tx);
          if (replacement && replacement.revokedAt === null && replacement.expiresAt.getTime() > now.getTime()) {
            return this.buildSession(user);
          }
        }
        await this.deps.refreshTokensRepo.revokeFamily(stored.familyId, now, tx);
        reuseInfo = { id: user.id, username: user.username, familyId: stored.familyId };
        return null;
      }

      const newTokenId = this.deps.idGenerator.uuid();
      const nextRefreshToken = this.deps.tokenService.signRefreshToken({
        sub: user.id,
        tokenVersion: user.tokenVersion,
        familyId: stored.familyId,
        jti: newTokenId,
      });

      await this.deps.refreshTokensRepo.create(
        {
          id: newTokenId,
          userId: user.id,
          tokenHash: this.deps.tokenService.hashOpaqueToken(nextRefreshToken),
          familyId: stored.familyId,
          expiresAt: this.deps.tokenService.getRefreshExpiresAt(now),
        },
        tx
      );
      await this.deps.refreshTokensRepo.markRotated(stored.id, now, newTokenId, tx);
      return this.buildSession(user, nextRefreshToken);
    });

    if (reuseInfo !== null || result === null) {
      const info = reuseInfo as { id: string; username: string; familyId: string } | null;
      if (info) {
        await this.deps.auditLogger.log({
          actorId: info.id,
          actorUsername: info.username,
          action: 'AUTH_REFRESH_REUSE_DETECTED',
          resourceType: 'AUTH',
          resourceId: info.id,
          metadata: { familyId: info.familyId },
          ipAddress,
        });
      }
      throw AppError.unauthorized(
        'Reutilización de sesión detectada. La familia de tokens fue revocada.',
        'SESSION_REVOKED'
      );
    }

    return result;
  }

  public async logout(input: {
    bearerToken?: string;
    refreshToken?: string;
    logoutAll?: boolean;
    ipAddress?: string;
  }): Promise<void> {
    const now = this.deps.clock.now();

    if (input.refreshToken) {
      const decoded = this.deps.tokenService.verifyRefreshToken(input.refreshToken);
      const tokenHash = this.deps.tokenService.hashOpaqueToken(input.refreshToken);
      await this.deps.txManager.withTransaction(async (tx) => {
        const user = await this.deps.usersRepo.findById(decoded.sub, tx);
        if (!user || !user.isActive || decoded.tokenVersion !== user.tokenVersion) {
          throw AppError.unauthorized('Sesión inválida o ya revocada.', 'SESSION_REVOKED');
        }
        const stored = await this.deps.refreshTokensRepo.findByTokenHash(tokenHash, tx);
        if (!stored || stored.revokedAt !== null) {
          throw AppError.unauthorized('Refresh token ya revocado.', 'SESSION_REVOKED');
        }
        await this.deps.refreshTokensRepo.revokeFamily(stored.familyId, now, tx);
        if (input.logoutAll) {
          await this.deps.refreshTokensRepo.revokeAllForUser(user.id, now, tx);
          await this.deps.usersRepo.incrementTokenVersion(user.id, tx);
        }
        await this.deps.auditLogger.log({
          actorId: user.id,
          actorUsername: user.username,
          action: 'AUTH_LOGOUT',
          resourceType: 'AUTH',
          resourceId: user.id,
          ipAddress: input.ipAddress,
        });
      });
      return;
    }

    if (input.bearerToken) {
      const decoded = this.deps.tokenService.verifyAccessToken(input.bearerToken);
      await this.deps.txManager.withTransaction(async (tx) => {
        const user = await this.deps.usersRepo.findById(decoded.sub, tx);
        if (!user || !user.isActive || decoded.tokenVersion !== user.tokenVersion) {
          throw AppError.unauthorized('Sesión inválida o ya revocada.', 'SESSION_REVOKED');
        }
        await this.deps.refreshTokensRepo.revokeAllForUser(user.id, now, tx);
        await this.deps.usersRepo.incrementTokenVersion(user.id, tx);
        await this.deps.auditLogger.log({
          actorId: user.id,
          actorUsername: user.username,
          action: 'AUTH_LOGOUT',
          resourceType: 'AUTH',
          resourceId: user.id,
          ipAddress: input.ipAddress,
        });
      });
      return;
    }

    throw AppError.unauthorized('Se requiere un token activo para cerrar sesión.', 'UNAUTHORIZED');
  }

  public async getProfile(userId: string): Promise<SafeUser> {
    const user = await this.deps.usersRepo.findById(userId);
    if (!user) throw AppError.notFound('Usuario no encontrado.', 'NOT_FOUND');
    return toSafeUser(user);
  }

  public async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    ipAddress?: string
  ): Promise<void> {
    const user = await this.deps.usersRepo.findById(userId);
    if (!user) throw AppError.notFound('Usuario no encontrado.', 'NOT_FOUND');
    if (!(await this.deps.passwordHasher.verify(currentPassword, user.passwordHash))) {
      throw AppError.badRequest('La contraseña actual no coincide.', 'INVALID_CREDENTIALS');
    }

    const passwordHash = await this.deps.passwordHasher.hash(newPassword);
    const now = this.deps.clock.now();
    await this.deps.txManager.withTransaction(async (tx) => {
      await this.deps.usersRepo.update(userId, { passwordHash }, tx);
      await this.deps.usersRepo.incrementTokenVersion(userId, tx);
      await this.deps.refreshTokensRepo.revokeAllForUser(userId, now, tx);
    });

    await this.deps.auditLogger.log({
      actorId: user.id,
      actorUsername: user.username,
      action: 'USER_PASSWORD_CHANGE',
      resourceType: 'USER',
      resourceId: user.id,
      ipAddress,
    });
  }
}
