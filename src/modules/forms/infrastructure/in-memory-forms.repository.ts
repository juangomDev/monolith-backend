import type { VisibilityScope } from '../../../core/domain/authorization/principal.js';
import type { InMemoryDatabase } from '../../../infrastructure/database/in-memory-store.js';
import type {
  FieldDefinition,
  FormDefinitionEntity,
  FormEntryEntity,
  FormEntryWithForm,
  FormsRepositoryPort,
  ListEntriesFilter,
  ListFormsFilter,
} from '../domain/form.entity.js';
import { normalizeFieldsSchema } from '../domain/form-payload.validator.js';

export class InMemoryFormsRepository implements FormsRepositoryPort {
  constructor(private readonly db: InMemoryDatabase) {}

  private mapForm(rec: any): FormDefinitionEntity {
    const folder = this.db.folders.get(rec.folderId);
    const tbl = rec.linkedTableId ? this.db.tables.get(rec.linkedTableId) : null;
    const entryCount = Array.from(this.db.formEntries.values()).filter(
      (e) => e.formId === rec.id
    ).length;

    return {
      id: rec.id,
      slug: rec.slug,
      title: rec.title,
      entryFieldsSchema: normalizeFieldsSchema(rec.entryFieldsSchema),
      resolutionFieldsSchema: normalizeFieldsSchema(rec.resolutionFieldsSchema),
      allowedResolutionStates: [...rec.allowedResolutionStates],
      autoResolveWithAi: rec.autoResolveWithAi,
      externalTargetUrl: rec.externalTargetUrl,
      folderId: rec.folderId,
      folderName: folder?.name ?? null,
      linkedTableId: rec.linkedTableId,
      linkedTable: tbl
        ? {
            id: tbl.id,
            shortCode: tbl.shortCode,
            tableName: tbl.tableName,
            rowCount: tbl.rowCount,
            storagePath: tbl.storagePath,
          }
        : null,
      entryCount,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
    };
  }

  private mapEntry(rec: any): FormEntryEntity {
    const resolver = rec.resolvedById ? this.db.users.get(rec.resolvedById) : null;
    return {
      id: rec.id,
      formId: rec.formId,
      entryPayload: structuredClone(rec.entryPayload),
      status: rec.status,
      resolutionPayload: rec.resolutionPayload ? structuredClone(rec.resolutionPayload) : null,
      resolvedById: rec.resolvedById,
      resolvedBy: resolver
        ? {
            id: resolver.id,
            username: resolver.username,
            profile: resolver.profile ? structuredClone(resolver.profile) : null,
          }
        : null,
      resolvedAt: rec.resolvedAt,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
    };
  }

  public async createForm(input: {
    id: string;
    slug: string;
    title: string;
    folderId: string;
    entryFieldsSchema: FieldDefinition[];
    resolutionFieldsSchema: FieldDefinition[];
    allowedResolutionStates: string[];
    autoResolveWithAi: boolean;
    externalTargetUrl: string | null;
  }): Promise<FormDefinitionEntity> {
    const now = new Date();
    const rec = {
      ...input,
      linkedTableId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.db.formDefinitions.set(rec.id, rec);
    return this.mapForm(rec);
  }

  public async findFormById(id: string): Promise<FormDefinitionEntity | null> {
    const rec = this.db.formDefinitions.get(id);
    return rec ? this.mapForm(rec) : null;
  }

  public async findFormBySlug(slug: string): Promise<FormDefinitionEntity | null> {
    for (const rec of this.db.formDefinitions.values()) {
      if (rec.slug === slug) return this.mapForm(rec);
    }
    return null;
  }

  public async listVisibleForms(
    filter: ListFormsFilter
  ): Promise<{ items: FormDefinitionEntity[]; total: number }> {
    const all = Array.from(this.db.formDefinitions.values())
      .filter((f) => this.db.isFolderVisibleToScope(f.folderId, filter.scope))
      .filter((f) => (filter.folderId ? f.folderId === filter.folderId : true))
      .filter((f) =>
        filter.search
          ? f.title.toLowerCase().includes(filter.search.toLowerCase()) ||
            f.slug.toLowerCase().includes(filter.search.toLowerCase())
          : true
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const start = (filter.page - 1) * filter.limit;
    return {
      items: all.slice(start, start + filter.limit).map((r) => this.mapForm(r)),
      total: all.length,
    };
  }

  public async listAllVisibleFormsForReports(
    scope: VisibilityScope
  ): Promise<FormDefinitionEntity[]> {
    return Array.from(this.db.formDefinitions.values())
      .filter((f) => this.db.isFolderVisibleToScope(f.folderId, scope))
      .map((r) => this.mapForm(r));
  }

  public async updateForm(
    id: string,
    input: Partial<{
      title: string;
      entryFieldsSchema: FieldDefinition[];
      resolutionFieldsSchema: FieldDefinition[];
      allowedResolutionStates: string[];
      autoResolveWithAi: boolean;
      externalTargetUrl: string | null;
      linkedTableId: string | null;
    }>
  ): Promise<FormDefinitionEntity> {
    const rec = this.db.formDefinitions.get(id);
    if (!rec) throw new Error('Formulario no encontrado');
    Object.assign(rec, input, { updatedAt: new Date() });
    return this.mapForm(rec);
  }

  public async deleteForm(id: string): Promise<void> {
    this.db.deleteFormCascade(id);
  }

  public async createEntry(input: {
    id: string;
    formId: string;
    entryPayload: Record<string, unknown>;
    status: string;
  }): Promise<FormEntryEntity> {
    const now = new Date();
    const rec = {
      id: input.id,
      formId: input.formId,
      entryPayload: structuredClone(input.entryPayload),
      status: input.status,
      resolutionPayload: null,
      resolvedById: null,
      resolvedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.db.formEntries.set(rec.id, rec);
    return this.mapEntry(rec);
  }

  public async findEntryById(id: string): Promise<FormEntryWithForm | null> {
    const rec = this.db.formEntries.get(id);
    if (!rec) return null;
    const formRec = this.db.formDefinitions.get(rec.formId);
    if (!formRec) return null;
    return { ...this.mapEntry(rec), form: this.mapForm(formRec) };
  }

  public async listEntries(
    filter: ListEntriesFilter
  ): Promise<{ items: FormEntryEntity[]; total: number }> {
    let items = Array.from(this.db.formEntries.values()).filter((e) => e.formId === filter.formId);
    if (filter.status) {
      items = items.filter((e) => e.status === filter.status);
    }
    if (filter.month && /^\d{4}-\d{2}$/.test(filter.month)) {
      items = items.filter((e) => e.createdAt.toISOString().slice(0, 7) === filter.month);
    }
    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const total = items.length;
    if (filter.page !== undefined && filter.limit !== undefined) {
      const start = (filter.page - 1) * filter.limit;
      items = items.slice(start, start + filter.limit);
    }
    return { items: items.map((e) => this.mapEntry(e)), total };
  }

  public async listAllEntriesForForm(formId: string): Promise<FormEntryEntity[]> {
    return Array.from(this.db.formEntries.values())
      .filter((e) => e.formId === formId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((e) => this.mapEntry(e));
  }

  public async listAllEntriesForForms(formIds: string[]): Promise<FormEntryEntity[]> {
    const set = new Set(formIds);
    return Array.from(this.db.formEntries.values())
      .filter((e) => set.has(e.formId))
      .map((e) => this.mapEntry(e));
  }

  public async resolveEntryAtomic(
    id: string,
    input: {
      status: string;
      resolutionPayload: Record<string, unknown>;
      resolvedById: string | null;
      resolvedAt: Date;
    }
  ): Promise<FormEntryEntity | null> {
    const rec = this.db.formEntries.get(id);
    if (!rec || rec.status !== 'NEW' || rec.resolvedAt !== null) {
      return null;
    }
    rec.status = input.status;
    rec.resolutionPayload = structuredClone(input.resolutionPayload);
    rec.resolvedById = input.resolvedById;
    rec.resolvedAt = input.resolvedAt;
    rec.updatedAt = input.resolvedAt;
    return this.mapEntry(rec);
  }

  public async deleteEntry(id: string): Promise<void> {
    this.db.formEntries.delete(id);
  }
}
