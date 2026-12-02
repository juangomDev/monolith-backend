import type { VisibilityScope } from '../../../core/domain/authorization/principal.js';
import type { TransactionContext } from '../../../core/ports/transaction-manager.port.js';

export interface FieldDefinition {
  name: string;
  label?: string;
  type: 'string' | 'number' | 'boolean' | 'date' | 'select' | 'array' | 'object';
  required?: boolean;
  options?: string[];
  itemSchema?: FieldDefinition[];
  itemsSchema?: FieldDefinition[];
  resolutionItemsSchema?: FieldDefinition[];
  fields?: FieldDefinition[];
}

export interface LinkedTableRef {
  id: string;
  shortCode: string;
  tableName: string;
  rowCount: number;
  storagePath: string;
}

export interface FormDefinitionEntity {
  id: string;
  slug: string;
  title: string;
  entryFieldsSchema: FieldDefinition[];
  resolutionFieldsSchema: FieldDefinition[];
  allowedResolutionStates: string[];
  autoResolveWithAi: boolean;
  externalTargetUrl: string | null;
  folderId: string;
  folderName?: string | null;
  linkedTableId: string | null;
  linkedTable?: LinkedTableRef | null;
  entryCount?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface FormEntryEntity {
  id: string;
  formId: string;
  entryPayload: Record<string, unknown>;
  status: string;
  resolutionPayload: Record<string, unknown> | null;
  resolvedById: string | null;
  resolvedBy?: { id: string; username: string; profile?: Record<string, unknown> | null } | null;
  resolvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface FormEntryWithForm extends FormEntryEntity {
  form: FormDefinitionEntity;
}

export interface ListFormsFilter {
  scope: VisibilityScope;
  folderId?: string;
  search?: string;
  page: number;
  limit: number;
}

export interface ListEntriesFilter {
  formId: string;
  month?: string;
  status?: string;
  page?: number;
  limit?: number;
}

export interface FormsRepositoryPort {
  createForm(input: {
    id: string;
    slug: string;
    title: string;
    folderId: string;
    entryFieldsSchema: FieldDefinition[];
    resolutionFieldsSchema: FieldDefinition[];
    allowedResolutionStates: string[];
    autoResolveWithAi: boolean;
    externalTargetUrl: string | null;
  }): Promise<FormDefinitionEntity>;
  findFormById(id: string): Promise<FormDefinitionEntity | null>;
  findFormBySlug(slug: string): Promise<FormDefinitionEntity | null>;
  listVisibleForms(filter: ListFormsFilter): Promise<{ items: FormDefinitionEntity[]; total: number }>;
  listAllVisibleFormsForReports(scope: VisibilityScope): Promise<FormDefinitionEntity[]>;
  updateForm(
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
  ): Promise<FormDefinitionEntity>;
  deleteForm(id: string): Promise<void>;
  createEntry(input: {
    id: string;
    formId: string;
    entryPayload: Record<string, unknown>;
    status: string;
  }): Promise<FormEntryEntity>;
  findEntryById(id: string, tx?: TransactionContext): Promise<FormEntryWithForm | null>;
  listEntries(filter: ListEntriesFilter): Promise<{ items: FormEntryEntity[]; total: number }>;
  listAllEntriesForForm(formId: string): Promise<FormEntryEntity[]>;
  listAllEntriesForForms(formIds: string[]): Promise<FormEntryEntity[]>;
  resolveEntryAtomic(
    id: string,
    input: {
      status: string;
      resolutionPayload: Record<string, unknown>;
      resolvedById: string | null;
      resolvedAt: Date;
    },
    tx: TransactionContext
  ): Promise<FormEntryEntity | null>;
  deleteEntry(id: string): Promise<void>;
}

export interface FormTableSyncPort {
  initializeLinkedTable(form: FormDefinitionEntity): Promise<LinkedTableRef>;
  rebuildOpenTable(formId: string): Promise<void>;
}

export interface FormEntriesExporterPort {
  exportEntries(
    form: FormDefinitionEntity,
    entries: FormEntryEntity[],
    format: 'csv' | 'xlsx'
  ): Promise<{ buffer: Buffer; contentType: string; filename: string }>;
}

export interface WebhookDispatcherPort {
  dispatch(
    url: string,
    payload: Record<string, unknown>
  ): Promise<{ dispatched: boolean; statusCode?: number; error?: string }>;
}
