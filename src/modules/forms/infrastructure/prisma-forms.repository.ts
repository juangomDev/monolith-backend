import type { Prisma, PrismaClient } from '@prisma/client';
import type { VisibilityScope } from '../../../core/domain/authorization/principal.js';
import type { TransactionContext } from '../../../core/ports/transaction-manager.port.js';
import { resolvePrismaClient } from '../../../infrastructure/database/prisma-tx.js';
import { buildPrismaFolderScopeWhere } from '../../folders/infrastructure/prisma-folder-scope.js';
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

const FORM_INCLUDE = {
  folder: { select: { name: true } },
  linkedTable: {
    select: { id: true, shortCode: true, tableName: true, rowCount: true, storagePath: true },
  },
  _count: { select: { entries: true } },
} as const;

function mapForm(row: any): FormDefinitionEntity {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    entryFieldsSchema: normalizeFieldsSchema(row.entryFieldsSchema),
    resolutionFieldsSchema: normalizeFieldsSchema(row.resolutionFieldsSchema),
    allowedResolutionStates: row.allowedResolutionStates ?? [],
    autoResolveWithAi: row.autoResolveWithAi,
    externalTargetUrl: row.externalTargetUrl ?? null,
    folderId: row.folderId,
    folderName: row.folder?.name ?? null,
    linkedTableId: row.linkedTableId ?? null,
    linkedTable: row.linkedTable ?? null,
    entryCount: row._count?.entries ?? 0,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapEntry(row: any): FormEntryEntity {
  return {
    id: row.id,
    formId: row.formId,
    entryPayload: (row.entryPayload as Record<string, unknown>) ?? {},
    status: row.status,
    resolutionPayload: (row.resolutionPayload as Record<string, unknown> | null) ?? null,
    resolvedById: row.resolvedById ?? null,
    resolvedBy: row.resolvedBy ?? null,
    resolvedAt: row.resolvedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PrismaFormsRepository implements FormsRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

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
    const row = await this.prisma.formDefinition.create({
      data: {
        id: input.id,
        slug: input.slug,
        title: input.title,
        folderId: input.folderId,
        entryFieldsSchema: input.entryFieldsSchema as unknown as Prisma.InputJsonValue,
        resolutionFieldsSchema: input.resolutionFieldsSchema as unknown as Prisma.InputJsonValue,
        allowedResolutionStates: input.allowedResolutionStates,
        autoResolveWithAi: input.autoResolveWithAi,
        externalTargetUrl: input.externalTargetUrl,
      },
      include: FORM_INCLUDE,
    });
    return mapForm(row);
  }

  public async findFormById(id: string): Promise<FormDefinitionEntity | null> {
    const row = await this.prisma.formDefinition.findUnique({
      where: { id },
      include: FORM_INCLUDE,
    });
    return row ? mapForm(row) : null;
  }

  public async findFormBySlug(slug: string): Promise<FormDefinitionEntity | null> {
    const row = await this.prisma.formDefinition.findUnique({
      where: { slug },
      include: FORM_INCLUDE,
    });
    return row ? mapForm(row) : null;
  }

  public async listVisibleForms(
    filter: ListFormsFilter
  ): Promise<{ items: FormDefinitionEntity[]; total: number }> {
    const scopeWhere = buildPrismaFolderScopeWhere(filter.scope);
    const where: Prisma.FormDefinitionWhereInput = {
      ...(Object.keys(scopeWhere).length > 0 ? { folder: scopeWhere } : {}),
      ...(filter.folderId ? { folderId: filter.folderId } : {}),
      ...(filter.search
        ? {
            OR: [
              { title: { contains: filter.search, mode: 'insensitive' } },
              { slug: { contains: filter.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.formDefinition.findMany({
        where,
        include: FORM_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (filter.page - 1) * filter.limit,
        take: filter.limit,
      }),
      this.prisma.formDefinition.count({ where }),
    ]);

    return { items: rows.map(mapForm), total };
  }

  public async listAllVisibleFormsForReports(
    scope: VisibilityScope
  ): Promise<FormDefinitionEntity[]> {
    const scopeWhere = buildPrismaFolderScopeWhere(scope);
    const rows = await this.prisma.formDefinition.findMany({
      where: Object.keys(scopeWhere).length > 0 ? { folder: scopeWhere } : {},
      include: FORM_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(mapForm);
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
    const row = await this.prisma.formDefinition.update({
      where: { id },
      data: input as Prisma.FormDefinitionUpdateInput,
      include: FORM_INCLUDE,
    });
    return mapForm(row);
  }

  public async deleteForm(id: string): Promise<void> {
    await this.prisma.formDefinition.delete({ where: { id } });
  }

  public async createEntry(input: {
    id: string;
    formId: string;
    entryPayload: Record<string, unknown>;
    status: string;
  }): Promise<FormEntryEntity> {
    const row = await this.prisma.formEntry.create({
      data: {
        id: input.id,
        formId: input.formId,
        entryPayload: input.entryPayload as Prisma.InputJsonValue,
        status: input.status,
      },
      include: { resolvedBy: { select: { id: true, username: true, profile: true } } },
    });
    return mapEntry(row);
  }

  public async findEntryById(
    id: string,
    tx?: TransactionContext
  ): Promise<FormEntryWithForm | null> {
    const db = resolvePrismaClient(this.prisma, tx);
    const row = await db.formEntry.findUnique({
      where: { id },
      include: {
        resolvedBy: { select: { id: true, username: true, profile: true } },
        form: { include: FORM_INCLUDE },
      },
    });
    if (!row || !row.form) return null;
    return { ...mapEntry(row), form: mapForm(row.form) };
  }

  public async listEntries(
    filter: ListEntriesFilter
  ): Promise<{ items: FormEntryEntity[]; total: number }> {
    const where: Prisma.FormEntryWhereInput = {
      formId: filter.formId,
      ...(filter.status ? { status: filter.status } : {}),
    };
    if (filter.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(filter.month)) {
      const [y, m] = filter.month.split('-').map(Number);
      where.createdAt = {
        gte: new Date(Date.UTC(y, m - 1, 1)),
        lt: new Date(Date.UTC(y, m, 1)),
      };
    }

    const skip =
      filter.page !== undefined && filter.limit !== undefined
        ? (filter.page - 1) * filter.limit
        : undefined;

    const [rows, total] = await Promise.all([
      this.prisma.formEntry.findMany({
        where,
        include: { resolvedBy: { select: { id: true, username: true, profile: true } } },
        orderBy: { createdAt: 'desc' },
        ...(skip !== undefined ? { skip } : {}),
        ...(filter.limit !== undefined ? { take: filter.limit } : {}),
      }),
      this.prisma.formEntry.count({ where }),
    ]);

    return { items: rows.map(mapEntry), total };
  }

  public async listAllEntriesForForm(formId: string): Promise<FormEntryEntity[]> {
    const rows = await this.prisma.formEntry.findMany({
      where: { formId },
      include: { resolvedBy: { select: { id: true, username: true, profile: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(mapEntry);
  }

  public async listAllEntriesForForms(formIds: string[]): Promise<FormEntryEntity[]> {
    if (formIds.length === 0) return [];
    const rows = await this.prisma.formEntry.findMany({
      where: { formId: { in: formIds } },
      include: { resolvedBy: { select: { id: true, username: true, profile: true } } },
    });
    return rows.map(mapEntry);
  }

  public async resolveEntryAtomic(
    id: string,
    input: {
      status: string;
      resolutionPayload: Record<string, unknown>;
      resolvedById: string | null;
      resolvedAt: Date;
    },
    tx: TransactionContext
  ): Promise<FormEntryEntity | null> {
    const db = resolvePrismaClient(this.prisma, tx);
    const updated = await db.formEntry.updateMany({
      where: { id, status: 'NEW', resolvedAt: null },
      data: {
        status: input.status,
        resolutionPayload: input.resolutionPayload as Prisma.InputJsonValue,
        resolvedById: input.resolvedById,
        resolvedAt: input.resolvedAt,
      },
    });
    if (updated.count === 0) return null;

    const fresh = await db.formEntry.findUnique({
      where: { id },
      include: { resolvedBy: { select: { id: true, username: true, profile: true } } },
    });
    return fresh ? mapEntry(fresh) : null;
  }

  public async deleteEntry(id: string): Promise<void> {
    await this.prisma.formEntry.delete({ where: { id } });
  }
}
