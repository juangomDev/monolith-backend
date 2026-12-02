import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import { getPrincipalActorInfo, type Principal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import type { AuditLoggerPort } from '../../../core/ports/audit-logger.port.js';
import type { EventBusPort } from '../../../core/ports/event-bus.port.js';
import type { IdGeneratorPort } from '../../../core/ports/system.ports.js';
import type { TransactionManagerPort } from '../../../core/ports/transaction-manager.port.js';
import type { FoldersRepositoryPort } from '../../folders/domain/folders.ports.js';
import type {
  FormEntriesExporterPort,
  FormsRepositoryPort,
  FormTableSyncPort,
  WebhookDispatcherPort,
} from '../domain/form.entity.js';
import {
  buildEffectiveResolutionSchema,
  mergeEntryAndResolutionPayload,
  validatePayloadAgainstSchema,
} from '../domain/form-payload.validator.js';

export interface FormsEntriesUseCasesDeps {
  formsRepo: FormsRepositoryPort;
  foldersRepo: FoldersRepositoryPort;
  txManager: TransactionManagerPort;
  tableSync: FormTableSyncPort;
  exporter: FormEntriesExporterPort;
  webhookDispatcher: WebhookDispatcherPort;
  eventBus: EventBusPort;
  auditLogger: AuditLoggerPort;
  idGenerator: IdGeneratorPort;
}

export class FormsEntriesUseCases {
  constructor(private readonly deps: FormsEntriesUseCasesDeps) {}

  private logEntryAudit(
    principal: Principal | null,
    action: string,
    resourceId: string,
    folderId: string,
    metadata?: Record<string, unknown>,
    ipAddress?: string
  ) {
    const actor = principal
      ? getPrincipalActorInfo(principal)
      : { actorId: null, actorUsername: 'public' };
    return this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action,
      resourceType: 'FORM_ENTRY',
      resourceId,
      folderId,
      metadata,
      ipAddress,
    });
  }

  public async submitPublicEntry(
    slug: string,
    rawPayload: unknown,
    ipAddress?: string
  ): Promise<{ id: string; status: string; createdAt: Date }> {
    const form = await this.deps.formsRepo.findFormBySlug(slug);
    if (!form) throw AppError.notFound('Formulario no encontrado.', 'FORM_NOT_FOUND');

    const sanitizedPayload = validatePayloadAgainstSchema(
      rawPayload,
      form.entryFieldsSchema,
      'entryPayload'
    );
    const entry = await this.deps.formsRepo.createEntry({
      id: this.deps.idGenerator.uuid(),
      formId: form.id,
      entryPayload: sanitizedPayload,
      status: 'NEW',
    });

    await this.deps.tableSync.rebuildOpenTable(form.id);
    this.deps.eventBus.emit('form.entry.created', {
      formId: form.id,
      formTitle: form.title,
      formSlug: form.slug,
      folderId: form.folderId,
      entryId: entry.id,
      entryPayload: entry.entryPayload,
      createdAt: entry.createdAt.toISOString(),
    });
    await this.logEntryAudit(null, 'FORM_ENTRY_SUBMIT', entry.id, form.folderId, {
      formId: form.id,
      slug: form.slug,
    }, ipAddress);

    return { id: entry.id, status: entry.status, createdAt: entry.createdAt };
  }

  public async getEntry(id: string, principal: Principal) {
    const entry = await this.deps.formsRepo.findEntryById(id);
    if (!entry) throw AppError.notFound('Entrada de formulario no encontrada.', 'ENTRY_NOT_FOUND');

    const folder = await this.deps.foldersRepo.findByIdWithContext(entry.form.folderId);
    if (!FolderAccessPolicy.canReadResource(principal, folder)) {
      throw AppError.forbidden('No tienes permisos para ver esta entrada.', 'FORBIDDEN');
    }

    return {
      ...entry,
      mergedPayload: mergeEntryAndResolutionPayload(entry.entryPayload, entry.resolutionPayload),
    };
  }

  public async listEntries(
    formId: string,
    options: { month?: string; status?: string; page?: number; limit?: number },
    principal: Principal
  ) {
    const form = await this.deps.formsRepo.findFormById(formId);
    if (!form) throw AppError.notFound('Formulario no encontrado.', 'FORM_NOT_FOUND');

    const folder = await this.deps.foldersRepo.findByIdWithContext(form.folderId);
    if (!FolderAccessPolicy.canReadResource(principal, folder)) {
      throw AppError.forbidden('No tienes permisos para ver las entradas de este formulario.', 'FORBIDDEN');
    }

    const page = options.page ?? 1;
    const limit = Math.min(options.limit ?? 50, 200);
    const { items, total } = await this.deps.formsRepo.listEntries({
      formId,
      month: options.month,
      status: options.status,
      page,
      limit,
    });
    const totalPages = Math.max(1, Math.ceil(total / limit));

    return {
      entries: items,
      total,
      page,
      limit,
      totalPages,
      meta: { page, limit, total, totalPages, hasNext: page < totalPages },
    };
  }

  public async resolveEntry(
    entryId: string,
    input: { status: string; resolutionPayload?: unknown },
    principal: Principal,
    ipAddress?: string
  ) {
    const resolved = await this.deps.txManager.withTransaction(async (tx) => {
      const existing = await this.deps.formsRepo.findEntryById(entryId, tx);
      if (!existing) throw AppError.notFound('Entrada de formulario no encontrada.', 'ENTRY_NOT_FOUND');

      const folder = await this.deps.foldersRepo.findByIdWithContext(existing.form.folderId, tx);
      if (!FolderAccessPolicy.canWriteResource(principal, folder)) {
        throw AppError.forbidden('No tienes permisos de edición para resolver esta entrada.', 'FORBIDDEN');
      }
      if (!existing.form.allowedResolutionStates.includes(input.status)) {
        throw AppError.badRequest(
          `Estado '${input.status}' no permitido. Válidos: ${existing.form.allowedResolutionStates.join(', ')}.`,
          'INVALID_RESOLUTION_STATUS'
        );
      }

      const effectiveResolutionSchema = buildEffectiveResolutionSchema(
        existing.form.entryFieldsSchema,
        existing.form.resolutionFieldsSchema
      );
      const sanitizedResolution = validatePayloadAgainstSchema(
        input.resolutionPayload ?? {},
        effectiveResolutionSchema,
        'resolutionPayload'
      );
      const updated = await this.deps.formsRepo.resolveEntryAtomic(
        entryId,
        {
          status: input.status,
          resolutionPayload: sanitizedResolution,
          resolvedById: principal.kind === 'USER' ? principal.id : null,
          resolvedAt: new Date(),
        },
        tx
      );
      if (!updated) {
        throw AppError.conflict(
          'Esta entrada ya fue resuelta previamente (política Write-Once).',
          'ENTRY_ALREADY_RESOLVED'
        );
      }
      return { updated, form: existing.form };
    });

    await this.deps.tableSync.rebuildOpenTable(resolved.form.id);
    const actor = getPrincipalActorInfo(principal);
    this.deps.eventBus.emit('form.entry.resolved', {
      formId: resolved.form.id,
      formTitle: resolved.form.title,
      formSlug: resolved.form.slug,
      folderId: resolved.form.folderId,
      entryId: resolved.updated.id,
      status: resolved.updated.status,
      resolvedById: actor.actorId,
      resolvedByUsername: actor.actorUsername,
      resolvedAt: (resolved.updated.resolvedAt ?? new Date()).toISOString(),
    });
    await this.logEntryAudit(
      principal,
      'FORM_ENTRY_RESOLVE',
      resolved.updated.id,
      resolved.form.folderId,
      { formId: resolved.form.id, status: resolved.updated.status },
      ipAddress
    );

    return {
      ...resolved.updated,
      mergedPayload: mergeEntryAndResolutionPayload(
        resolved.updated.entryPayload,
        resolved.updated.resolutionPayload
      ),
    };
  }

  public async dispatchEntry(entryId: string, principal: Principal, ipAddress?: string) {
    const entry = await this.deps.formsRepo.findEntryById(entryId);
    if (!entry) throw AppError.notFound('Entrada de formulario no encontrada.', 'ENTRY_NOT_FOUND');

    const folder = await this.deps.foldersRepo.findByIdWithContext(entry.form.folderId);
    if (!FolderAccessPolicy.canWriteResource(principal, folder)) {
      throw AppError.forbidden('Se requiere permiso EDIT para despachar webhooks externos.', 'FORBIDDEN');
    }
    if (!entry.form.externalTargetUrl) {
      throw AppError.badRequest('Este formulario no tiene una URL externa configurada.', 'NO_EXTERNAL_TARGET');
    }

    const result = await this.deps.webhookDispatcher.dispatch(entry.form.externalTargetUrl, {
      entryId: entry.id,
      formId: entry.form.id,
      slug: entry.form.slug,
      status: entry.status,
      entryPayload: entry.entryPayload,
      resolutionPayload: entry.resolutionPayload,
      resolvedAt: entry.resolvedAt,
    });
    await this.logEntryAudit(
      principal,
      'FORM_ENTRY_DISPATCH',
      entry.id,
      entry.form.folderId,
      { dispatched: result.dispatched, statusCode: result.statusCode },
      ipAddress
    );
    return result;
  }

  public async deleteEntry(
    entryId: string,
    principal: Principal,
    ipAddress?: string
  ): Promise<{ deleted: boolean }> {
    const entry = await this.deps.formsRepo.findEntryById(entryId);
    if (!entry) throw AppError.notFound('Entrada de formulario no encontrada.', 'ENTRY_NOT_FOUND');

    const folder = await this.deps.foldersRepo.findByIdWithContext(entry.form.folderId);
    if (!folder || !FolderAccessPolicy.canDeleteFormOrEntry(principal, folder)) {
      throw AppError.forbidden(
        'Solo el propietario del espacio de trabajo o el administrador puede eliminar entradas.',
        'FORBIDDEN'
      );
    }

    await this.deps.formsRepo.deleteEntry(entryId);
    await this.deps.tableSync.rebuildOpenTable(entry.form.id);
    await this.logEntryAudit(principal, 'FORM_ENTRY_DELETE', entryId, entry.form.folderId, undefined, ipAddress);
    return { deleted: true };
  }

  public async exportEntries(
    formId: string,
    options: { month?: string; status?: string; format?: 'csv' | 'xlsx' },
    principal: Principal
  ) {
    const form = await this.deps.formsRepo.findFormById(formId);
    if (!form) throw AppError.notFound('Formulario no encontrado.', 'FORM_NOT_FOUND');

    const folder = await this.deps.foldersRepo.findByIdWithContext(form.folderId);
    if (!FolderAccessPolicy.canReadResource(principal, folder)) {
      throw AppError.forbidden('No tienes permisos para exportar este formulario.', 'FORBIDDEN');
    }

    const { items } = await this.deps.formsRepo.listEntries({
      formId,
      month: options.month,
      status: options.status,
    });
    return this.deps.exporter.exportEntries(form, items, options.format === 'csv' ? 'csv' : 'xlsx');
  }
}
