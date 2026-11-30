import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import { getPrincipalActorInfo, type Principal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import { isValidUuid } from '../../../core/domain/validation/uuid.js';
import type { AuditLoggerPort } from '../../../core/ports/audit-logger.port.js';
import type { FileStoragePort } from '../../../core/ports/file-storage.port.js';
import type { SsrfGuardPort } from '../../../core/ports/security.ports.js';
import type { IdGeneratorPort } from '../../../core/ports/system.ports.js';
import { resolveUploadTargetFolder } from '../../folders/application/folder-target.helper.js';
import type { FoldersRepositoryPort } from '../../folders/domain/folders.ports.js';
import type { TablesRepositoryPort } from '../../tables/domain/table.entity.js';
import type {
  FormDefinitionEntity,
  FormsRepositoryPort,
  FormTableSyncPort,
} from '../domain/form.entity.js';
import { normalizeFieldsSchema } from '../domain/form-payload.validator.js';

export interface FormsUseCasesDeps {
  formsRepo: FormsRepositoryPort;
  foldersRepo: FoldersRepositoryPort;
  tablesRepo: TablesRepositoryPort;
  fileStorage: FileStoragePort;
  tableSync: FormTableSyncPort;
  ssrfGuard: SsrfGuardPort;
  auditLogger: AuditLoggerPort;
  idGenerator: IdGeneratorPort;
}

export class FormsUseCases {
  constructor(private readonly deps: FormsUseCasesDeps) {}

  public async createForm(
    input: {
      slug: string;
      title: string;
      folderId: string;
      entryFieldsSchema: unknown;
      resolutionFieldsSchema?: unknown;
      allowedResolutionStates?: string[];
      autoResolveWithAi?: boolean;
      externalTargetUrl?: string | null;
    },
    principal: Principal,
    ipAddress?: string
  ): Promise<FormDefinitionEntity> {
    const folder = await resolveUploadTargetFolder(
      this.deps.foldersRepo,
      input.folderId,
      'TABLE',
      principal
    );

    const cleanSlug = input.slug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
    if (!cleanSlug) throw AppError.badRequest('El slug del formulario no es válido.', 'INVALID_SLUG');

    const existing = await this.deps.formsRepo.findFormBySlug(cleanSlug);
    if (existing) {
      throw AppError.conflict(`Ya existe un formulario con el slug '${cleanSlug}'.`, 'SLUG_ALREADY_EXISTS');
    }

    const entryFields = normalizeFieldsSchema(input.entryFieldsSchema);
    const resFields = normalizeFieldsSchema(input.resolutionFieldsSchema ?? []);
    if (entryFields.length === 0) {
      throw AppError.badRequest(
        'El formulario debe contener al menos un campo en entryFieldsSchema.',
        'INVALID_SCHEMA'
      );
    }

    let safeExternalUrl: string | null = null;
    if (input.externalTargetUrl && input.externalTargetUrl.trim().length > 0) {
      const parsed = await this.deps.ssrfGuard.assertSafeUrl(input.externalTargetUrl.trim());
      safeExternalUrl = parsed.toString();
    }

    const created = await this.deps.formsRepo.createForm({
      id: this.deps.idGenerator.uuid(),
      slug: cleanSlug,
      title: input.title.trim(),
      folderId: folder.id,
      entryFieldsSchema: entryFields,
      resolutionFieldsSchema: resFields,
      allowedResolutionStates:
        input.allowedResolutionStates && input.allowedResolutionStates.length > 0
          ? input.allowedResolutionStates
          : ['VALID', 'INVALID'],
      autoResolveWithAi: Boolean(input.autoResolveWithAi),
      externalTargetUrl: safeExternalUrl,
    });

    await this.deps.tableSync.initializeLinkedTable(created);

    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'FORM_CREATE',
      resourceType: 'FORM',
      resourceId: created.id,
      folderId: created.folderId,
      ipAddress,
    });

    return (await this.deps.formsRepo.findFormById(created.id)) ?? created;
  }

  public async listForms(
    options: { folderId?: string; search?: string; page?: number; limit?: number },
    principal: Principal
  ) {
    if (options.folderId) {
      if (!isValidUuid(options.folderId)) {
        throw AppError.badRequest('folderId debe ser un UUID válido.', 'INVALID_ID');
      }
      const folder = await this.deps.foldersRepo.findByIdWithContext(options.folderId);
      if (!folder) throw AppError.notFound('Carpeta no encontrada.', 'FOLDER_NOT_FOUND');
      if (!FolderAccessPolicy.canRead(principal, folder)) {
        throw AppError.forbidden('No tienes permisos para ver esta carpeta.', 'FORBIDDEN');
      }
    }

    const page = options.page ?? 1;
    const limit = Math.min(options.limit ?? 50, 100);
    const scope = FolderAccessPolicy.buildVisibilityScope(principal);
    const { items, total } = await this.deps.formsRepo.listVisibleForms({
      scope,
      folderId: options.folderId,
      search: options.search,
      page,
      limit,
    });
    const totalPages = Math.max(1, Math.ceil(total / limit));

    return {
      forms: items,
      total,
      page,
      limit,
      totalPages,
      meta: { page, limit, total, totalPages, hasNext: page < totalPages },
    };
  }

  public async getForm(idOrSlug: string, principal: Principal): Promise<FormDefinitionEntity> {
    let form = await this.deps.formsRepo.findFormBySlug(idOrSlug);
    if (!form && isValidUuid(idOrSlug)) {
      form = await this.deps.formsRepo.findFormById(idOrSlug);
    }
    if (!form) throw AppError.notFound('Formulario no encontrado.', 'FORM_NOT_FOUND');

    const folder = await this.deps.foldersRepo.findByIdWithContext(form.folderId);
    if (!FolderAccessPolicy.canReadResource(principal, folder)) {
      throw AppError.forbidden('No tienes permisos para acceder a este formulario.', 'FORBIDDEN');
    }
    return form;
  }

  public async updateForm(
    id: string,
    input: {
      title?: string;
      entryFieldsSchema?: unknown;
      resolutionFieldsSchema?: unknown;
      allowedResolutionStates?: string[];
      autoResolveWithAi?: boolean;
      externalTargetUrl?: string | null;
    },
    principal: Principal,
    ipAddress?: string
  ): Promise<FormDefinitionEntity> {
    const form = await this.deps.formsRepo.findFormById(id);
    if (!form) throw AppError.notFound('Formulario no encontrado.', 'FORM_NOT_FOUND');

    const folder = await this.deps.foldersRepo.findByIdWithContext(form.folderId);
    if (!FolderAccessPolicy.canWriteResource(principal, folder)) {
      throw AppError.forbidden('No tienes permisos de edición sobre este formulario.', 'FORBIDDEN');
    }

    let externalTargetUrl: string | null | undefined;
    if (input.externalTargetUrl !== undefined) {
      if (input.externalTargetUrl === null || input.externalTargetUrl.trim() === '') {
        externalTargetUrl = null;
      } else {
        externalTargetUrl = (await this.deps.ssrfGuard.assertSafeUrl(input.externalTargetUrl.trim())).toString();
      }
    }

    const updated = await this.deps.formsRepo.updateForm(id, {
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      ...(input.entryFieldsSchema !== undefined
        ? { entryFieldsSchema: normalizeFieldsSchema(input.entryFieldsSchema) }
        : {}),
      ...(input.resolutionFieldsSchema !== undefined
        ? { resolutionFieldsSchema: normalizeFieldsSchema(input.resolutionFieldsSchema) }
        : {}),
      ...(input.allowedResolutionStates !== undefined
        ? { allowedResolutionStates: input.allowedResolutionStates }
        : {}),
      ...(input.autoResolveWithAi !== undefined ? { autoResolveWithAi: input.autoResolveWithAi } : {}),
      ...(externalTargetUrl !== undefined ? { externalTargetUrl } : {}),
    });

    await this.deps.tableSync.rebuildOpenTable(id);

    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'FORM_UPDATE',
      resourceType: 'FORM',
      resourceId: id,
      folderId: form.folderId,
      ipAddress,
    });
    return updated;
  }

  public async deleteForm(
    id: string,
    principal: Principal,
    ipAddress?: string
  ): Promise<{ deleted: boolean }> {
    const form = await this.deps.formsRepo.findFormById(id);
    if (!form) throw AppError.notFound('Formulario no encontrado.', 'FORM_NOT_FOUND');

    const folder = await this.deps.foldersRepo.findByIdWithContext(form.folderId);
    if (!folder || !FolderAccessPolicy.canDeleteFormOrEntry(principal, folder)) {
      throw AppError.forbidden(
        'Solo el propietario del espacio de trabajo o el administrador puede eliminar formularios.',
        'FORBIDDEN'
      );
    }

    const linkedTable = form.linkedTable;
    await this.deps.formsRepo.deleteForm(id);

    if (linkedTable) {
      await this.deps.tablesRepo.deleteById(linkedTable.id).catch(() => {});
      await this.deps.fileStorage.deleteFile(linkedTable.storagePath).catch(() => {});
      await this.deps.fileStorage.deleteFile(`tables/${linkedTable.shortCode}.data.json.gz`).catch(() => {});
    }

    const actor = getPrincipalActorInfo(principal);
    await this.deps.auditLogger.log({
      actorId: actor.actorId,
      actorUsername: actor.actorUsername,
      action: 'FORM_DELETE',
      resourceType: 'FORM',
      resourceId: id,
      folderId: form.folderId,
      ipAddress,
    });
    return { deleted: true };
  }
}
