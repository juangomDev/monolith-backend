import crypto from 'node:crypto';
import { AppError } from '../../core/domain/errors/app-error.js';
import type {
  AccessTokenPayload,
  RefreshTokenPayload,
  TokenServicePort,
} from '../../core/ports/security.ports.js';

export interface JwtTokenServiceConfig {
  secret: string;
  accessExpiresIn: string;
  refreshExpiresIn: string;
  pepper: string;
}

const HEADER_B64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');

export function parseDurationMs(raw: string): number {
  const match = raw.trim().match(/^(\d+)(ms|s|m|h|d)$/i);
  if (!match) {
    const asNumber = Number(raw);
    if (Number.isFinite(asNumber) && asNumber > 0) return asNumber * 1000;
    return 15 * 60 * 1000;
  }

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multipliers: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
  };
  return amount * (multipliers[unit] ?? 60_000);
}

export class JwtTokenService implements TokenServicePort {
  private readonly accessTtlSec: number;
  private readonly refreshTtlMs: number;

  constructor(private readonly config: JwtTokenServiceConfig) {
    this.accessTtlSec = Math.max(1, Math.floor(parseDurationMs(config.accessExpiresIn) / 1000));
    this.refreshTtlMs = Math.max(1000, parseDurationMs(config.refreshExpiresIn));
  }

  private signRaw(claims: Record<string, unknown>, ttlSec: number): string {
    const nowSec = Math.floor(Date.now() / 1000);
    const body = Buffer.from(
      JSON.stringify({ ...claims, iat: nowSec, exp: nowSec + ttlSec })
    ).toString('base64url');

    const signingInput = `${HEADER_B64}.${body}`;
    const signature = crypto
      .createHmac('sha256', this.config.secret)
      .update(signingInput)
      .digest('base64url');

    return `${signingInput}.${signature}`;
  }

  private verifyRaw(token: string): Record<string, unknown> {
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw AppError.unauthorized('Token JWT inválido o malformado.', 'INVALID_TOKEN');
    }

    const [headerB64, payloadB64, sigB64] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.config.secret)
      .update(`${headerB64}.${payloadB64}`)
      .digest();

    let providedSig: Buffer;
    try {
      providedSig = Buffer.from(sigB64, 'base64url');
    } catch {
      throw AppError.unauthorized('Firma de token JWT inválida.', 'INVALID_TOKEN');
    }

    if (providedSig.length !== expectedSig.length || !crypto.timingSafeEqual(providedSig, expectedSig)) {
      throw AppError.unauthorized('Firma de token JWT inválida.', 'INVALID_TOKEN');
    }

    let decoded: Record<string, unknown>;
    try {
      decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Record<
        string,
        unknown
      >;
    } catch {
      throw AppError.unauthorized('Payload de token JWT malformado.', 'INVALID_TOKEN');
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof decoded.exp !== 'number' || decoded.exp <= nowSec) {
      throw AppError.unauthorized('Token JWT expirado.', 'TOKEN_EXPIRED');
    }

    return decoded;
  }

  public signAccessToken(payload: Omit<AccessTokenPayload, 'type'>): string {
    return this.signRaw(
      {
        sub: payload.sub,
        id: payload.sub,
        username: payload.username,
        role: payload.role,
        tokenVersion: payload.tokenVersion,
        type: 'access',
      },
      this.accessTtlSec
    );
  }

  public signRefreshToken(payload: Omit<RefreshTokenPayload, 'type'>): string {
    return this.signRaw(
      {
        sub: payload.sub,
        id: payload.sub,
        tokenVersion: payload.tokenVersion,
        familyId: payload.familyId,
        jti: payload.jti,
        type: 'refresh',
      },
      Math.floor(this.refreshTtlMs / 1000)
    );
  }

  public verifyAccessToken(token: string): AccessTokenPayload {
    const decoded = this.verifyRaw(token);
    if (decoded.type !== 'access') {
      throw AppError.unauthorized(
        'Tipo de token inválido: se requiere un access token.',
        'INVALID_TOKEN_TYPE'
      );
    }
    const sub = typeof decoded.sub === 'string' ? decoded.sub : '';
    const username = typeof decoded.username === 'string' ? decoded.username : '';
    const role = decoded.role;
    const tokenVersion = decoded.tokenVersion;

    if (
      !sub ||
      !username ||
      (role !== 'ADMIN' && role !== 'MANAGER' && role !== 'COLLABORATOR') ||
      typeof tokenVersion !== 'number'
    ) {
      throw AppError.unauthorized('Claims de access token incompletos.', 'INVALID_TOKEN');
    }

    return { sub, username, role, tokenVersion, type: 'access' };
  }

  public verifyRefreshToken(token: string): RefreshTokenPayload {
    const decoded = this.verifyRaw(token);
    if (decoded.type !== 'refresh') {
      throw AppError.unauthorized(
        'Tipo de token inválido: se requiere un refresh token.',
        'INVALID_TOKEN_TYPE'
      );
    }

    const sub = typeof decoded.sub === 'string' ? decoded.sub : '';
    const familyId = typeof decoded.familyId === 'string' ? decoded.familyId : '';
    const jti = typeof decoded.jti === 'string' ? decoded.jti : '';
    const tokenVersion = decoded.tokenVersion;

    if (!sub || !familyId || !jti || typeof tokenVersion !== 'number') {
      throw AppError.unauthorized('Claims de refresh token incompletos.', 'INVALID_TOKEN');
    }

    return { sub, familyId, jti, tokenVersion, type: 'refresh' };
  }

  public hashOpaqueToken(rawToken: string): string {
    return crypto.createHmac('sha256', this.config.pepper).update(rawToken).digest('hex');
  }

  public getRefreshExpiresAt(now = new Date()): Date {
    return new Date(now.getTime() + this.refreshTtlMs);
  }
}
