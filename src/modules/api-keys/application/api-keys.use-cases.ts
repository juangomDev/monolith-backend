import crypto from 'node:crypto';
import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import type { Principal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import { isValidUuid } from '../../../core/domain/validation/uuid.js';
import type { AuditLoggerPort } from '../../../core/ports/audit-logger.port.js';
import type { TokenServicePort } from '../../../core/ports/security.ports.js';
import type { IdGeneratorPort } from '../../../core/ports/system.ports.js';
import type {
  ApiKeysRepositoryPort,
  SafeApiKey,
  UpdateApiKeyRepoInput,
} from '../domain/api-key.entity.js';

export interface ApiKeysUseCasesDeps {
  repo: ApiKeysRepositoryPort;
  tokenService: TokenServicePort;
  auditLogger: AuditLoggerPort;
  idGenerator: IdGeneratorPort;
}

export class ApiKeysUseCases {
  constructor(private readonly deps: ApiKeysUseCasesDeps) {}

  private assertHumanAdmin(principal: Principal): { id: string; username: string } {
    if (!FolderAccessPolicy.canAccessGovernance(principal) || principal.kind !== 'USER') {
      throw AppError.forbidden(
        'Solo el Administrador General humano puede gestionar API Keys.',
        'FORBIDDEN'
      );
    }
    return { id: principal.id, username: principal.username };
  }

  public async createApiKey(
    principal: Principal,
    input: { name: string; description?: string; rateLimit?: number },
    ipAddress?: string
  ) {
    const actor = this.assertHumanAdmin(principal);

    const randomSuffix = crypto.randomBytes(24).toString('base64url');
    const fullKey = `mk_live_${randomSuffix}`;
    const keyPrefix = fullKey.slice(0, 16);
    const keyHash = this.deps.tokenService.hashOpaqueToken(fullKey);

    const created = await this.deps.repo.create({
      id: this.deps.idGenerator.uuid(),
      name: input.name.trim(),
      description: input.description?.trim() || null,
      keyPrefix,
      keyHash,
      rateLimit: input.rateLimit ?? 100,
    });

    await this.deps.auditLogger.log({
      actorId: actor.id,
      actorUsername: actor.username,
      action: 'API_KEY_CREATE',
      resourceType: 'API_KEY',
      resourceId: created.id,
      metadata: { name: created.name, keyPrefix: created.keyPrefix, rateLimit: created.rateLimit },
      ipAddress,
    });

    return {
      id: created.id,
      name: created.name,
      description: created.description,
      keyPrefix: created.keyPrefix,
      key: fullKey,
      rateLimit: created.rateLimit,
      isActive: created.isActive,
      createdAt: created.createdAt,
    };
  }

  public async listApiKeys(
    principal: Principal,
    options?: { page?: number; limit?: number }
  ): Promise<{
    keys: SafeApiKey[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    meta: { page: number; limit: number; total: number; totalPages: number; hasNext: boolean };
  }> {
    this.assertHumanAdmin(principal);

    const hasPagination = options?.page !== undefined || options?.limit !== undefined;
    const page = options?.page ?? 1;
    const limit = Math.min(options?.limit ?? 50, 100);

    const [keys, total] = await Promise.all([
      this.deps.repo.findAll(hasPagination ? { page, limit } : undefined),
      this.deps.repo.count(),
    ]);

    const effectiveLimit = hasPagination ? limit : total > 0 ? total : 50;
    const totalPages = Math.max(1, Math.ceil(total / Math.max(1, effectiveLimit)));

    return {
      keys,
      total,
      page,
      limit: effectiveLimit,
      totalPages,
      meta: { page, limit: effectiveLimit, total, totalPages, hasNext: page < totalPages },
    };
  }

  public async updateApiKey(
    principal: Principal,
    id: string,
    input: UpdateApiKeyRepoInput,
    ipAddress?: string
  ): Promise<SafeApiKey> {
    const actor = this.assertHumanAdmin(principal);
    if (!isValidUuid(id)) {
      throw AppError.badRequest('El ID de la API Key debe ser un UUID válido.', 'INVALID_ID');
    }

    const existing = await this.deps.repo.findById(id);
    if (!existing) {
      throw AppError.notFound('API Key no encontrada.', 'NOT_FOUND');
    }

    const updated = await this.deps.repo.update(id, input);

    await this.deps.auditLogger.log({
      actorId: actor.id,
      actorUsername: actor.username,
      action: 'API_KEY_UPDATE',
      resourceType: 'API_KEY',
      resourceId: id,
      metadata: { ...input, keyPrefix: existing.keyPrefix },
      ipAddress,
    });

    return updated;
  }

  public async revokeApiKey(
    principal: Principal,
    id: string,
    ipAddress?: string
  ): Promise<{ revoked: boolean }> {
    const actor = this.assertHumanAdmin(principal);
    if (!isValidUuid(id)) {
      throw AppError.badRequest('El ID de la API Key debe ser un UUID válido.', 'INVALID_ID');
    }

    const existing = await this.deps.repo.findById(id);
    if (!existing) {
      throw AppError.notFound('API Key no encontrada.', 'NOT_FOUND');
    }

    await this.deps.repo.deleteById(id);

    await this.deps.auditLogger.log({
      actorId: actor.id,
      actorUsername: actor.username,
      action: 'API_KEY_REVOKE',
      resourceType: 'API_KEY',
      resourceId: id,
      metadata: { name: existing.name, keyPrefix: existing.keyPrefix },
      ipAddress,
    });

    return { revoked: true };
  }
}
