import type { Principal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import type { AuditLoggerPort, AuditLogInput } from '../../../core/ports/audit-logger.port.js';
import type { IdGeneratorPort, LoggerPort } from '../../../core/ports/system.ports.js';
import type {
  AuditExporterPort,
  AuditListFilter,
  AuditRepositoryPort,
} from '../domain/audit.entity.js';

export interface AuditUseCasesDeps {
  auditRepo: AuditRepositoryPort;
  exporter: AuditExporterPort;
  idGenerator: IdGeneratorPort;
  logger?: LoggerPort;
}

export class AuditUseCases implements AuditLoggerPort {
  constructor(private readonly deps: AuditUseCasesDeps) {}

  public async log(input: AuditLogInput): Promise<void> {
    try {
      await this.deps.auditRepo.create({
        id: this.deps.idGenerator.uuid(),
        actorId: input.actorId ?? null,
        actorUsername: (input.actorUsername || 'system').slice(0, 50),
        action: input.action.slice(0, 60),
        resourceType: input.resourceType.slice(0, 40),
        resourceId: input.resourceId ? input.resourceId.slice(0, 80) : null,
        folderId: input.folderId ?? null,
        metadata: input.metadata ?? null,
        ipAddress: input.ipAddress ? input.ipAddress.slice(0, 60) : null,
      });
    } catch (err) {
      this.deps.logger?.error({ err, action: input.action }, 'Error registrando auditoría');
    }
  }

  private async resolveScopedFilter(
    principal: Principal,
    raw: {
      action?: string;
      resourceType?: string;
      folderId?: string;
      actorId?: string;
      from?: string;
      to?: string;
      search?: string;
      page?: number;
      limit?: number;
    }
  ): Promise<AuditListFilter> {
    if (principal.kind !== 'USER' || (principal.role !== 'ADMIN' && principal.role !== 'MANAGER')) {
      throw AppError.forbidden(
        'Solo administradores o gestores autenticados pueden consultar los registros de auditoría.',
        'FORBIDDEN'
      );
    }

    let managerScope: AuditListFilter['managerScope'];
    if (principal.role === 'MANAGER') {
      const ownedFolderIds = await this.deps.auditRepo.findOwnedFolderIdsForManager(principal.id);
      managerScope = { managerId: principal.id, ownedFolderIds };
    }

    const from = raw.from ? new Date(raw.from) : undefined;
    const to = raw.to ? new Date(raw.to) : undefined;
    if (from && Number.isNaN(from.getTime())) {
      throw AppError.badRequest('Fecha "from" inválida.', 'INVALID_DATE');
    }
    if (to && Number.isNaN(to.getTime())) {
      throw AppError.badRequest('Fecha "to" inválida.', 'INVALID_DATE');
    }

    return {
      managerScope,
      action: raw.action,
      resourceType: raw.resourceType,
      folderId: raw.folderId,
      actorId: raw.actorId,
      from,
      to,
      search: raw.search,
      page: raw.page,
      limit: raw.limit,
    };
  }

  public async listLogs(
    principal: Principal,
    options: {
      action?: string;
      resourceType?: string;
      folderId?: string;
      actorId?: string;
      from?: string;
      to?: string;
      search?: string;
      page?: number;
      limit?: number;
    }
  ) {
    const page = options.page ?? 1;
    const limit = Math.min(options.limit ?? 50, 100);
    const filter = await this.resolveScopedFilter(principal, { ...options, page, limit });
    const { items, total } = await this.deps.auditRepo.list(filter);
    const totalPages = Math.max(1, Math.ceil(total / limit));

    return {
      logs: items,
      total,
      page,
      limit,
      totalPages,
      meta: { page, limit, total, totalPages, hasNext: page < totalPages },
    };
  }

  public async exportLogs(
    principal: Principal,
    options: {
      action?: string;
      resourceType?: string;
      folderId?: string;
      actorId?: string;
      from?: string;
      to?: string;
      search?: string;
    },
    format: 'csv' | 'xlsx'
  ): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
    const filter = await this.resolveScopedFilter(principal, { ...options, page: 1, limit: 5000 });
    const { items } = await this.deps.auditRepo.list(filter);
    return this.deps.exporter.exportLogs(items, format);
  }
}
