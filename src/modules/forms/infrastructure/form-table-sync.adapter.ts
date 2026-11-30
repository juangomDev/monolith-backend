import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { sanitizeFormulaCell } from '../../../core/domain/validation/formula-sanitizer.js';
import type { FileStoragePort } from '../../../core/ports/file-storage.port.js';
import type { IdGeneratorPort } from '../../../core/ports/system.ports.js';
import type { TablesRepositoryPort } from '../../tables/domain/table.entity.js';
import type {
  FormDefinitionEntity,
  FormEntryEntity,
  FormsRepositoryPort,
  FormTableSyncPort,
  LinkedTableRef,
} from '../domain/form.entity.js';
import { mergeEntryAndResolutionPayload } from '../domain/form-payload.validator.js';

const gzipAsync = promisify(zlib.gzip);

export interface FormTableSyncDeps {
  formsRepo: FormsRepositoryPort;
  tablesRepo: TablesRepositoryPort;
  fileStorage: FileStoragePort;
  idGenerator: IdGeneratorPort;
}

function escapeCsvCell(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const serialized =
    typeof raw === 'object' ? JSON.stringify(raw) : String(sanitizeFormulaCell(raw));
  if (/[",\r\n]/.test(serialized)) {
    return `"${serialized.replace(/"/g, '""')}"`;
  }
  return serialized;
}

function buildCsvBuffer(columns: string[], rows: Record<string, unknown>[]): Buffer {
  const lines = [columns.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(columns.map((c) => escapeCsvCell(row[c])).join(','));
  }
  return Buffer.from(lines.join('\n') + '\n', 'utf8');
}

function buildColumnsForForm(form: FormDefinitionEntity): string[] {
  const cols = new Set<string>(['entryId', 'status', 'createdAt', 'resolvedAt']);
  for (const f of form.entryFieldsSchema) cols.add(f.name);
  for (const f of form.resolutionFieldsSchema) cols.add(f.name);
  return Array.from(cols);
}

function flattenEntryRow(columns: string[], entry: FormEntryEntity): Record<string, unknown> {
  const merged = mergeEntryAndResolutionPayload(entry.entryPayload, entry.resolutionPayload);
  const row: Record<string, unknown> = {
    entryId: entry.id,
    status: entry.status,
    createdAt: entry.createdAt.toISOString(),
    resolvedAt: entry.resolvedAt ? entry.resolvedAt.toISOString() : null,
  };
  for (const col of columns) {
    if (col in row) continue;
    const val = merged[col];
    row[col] = val !== undefined ? sanitizeFormulaCell(val) : null;
  }
  return row;
}

export class FormTableSyncAdapter implements FormTableSyncPort {
  private readonly locks = new Map<string, Promise<void>>();

  constructor(private readonly deps: FormTableSyncDeps) {}

  private withFormLock<T>(formId: string, work: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(formId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.locks.set(formId, next);

    return prev
      .catch(() => {})
      .then(work)
      .finally(() => {
        release();
        if (this.locks.get(formId) === next) {
          this.locks.delete(formId);
        }
      });
  }

  public async initializeLinkedTable(form: FormDefinitionEntity): Promise<LinkedTableRef> {
    const columns = buildColumnsForForm(form);
    const shortCode = this.deps.idGenerator.shortCode();
    const tableId = this.deps.idGenerator.uuid();
    const csvPath = `tables/${shortCode}.csv`;
    const gzPath = `tables/${shortCode}.data.json.gz`;
    const tableName = `${form.title} (Respuestas).csv`;

    const csvBuf = buildCsvBuffer(columns, []);
    const gzBuf = await gzipAsync(
      Buffer.from(
        JSON.stringify({ id: tableId, shortCode, tableName, rowCount: 0, columns, data: [] }),
        'utf8'
      )
    );

    await this.deps.fileStorage.writeBuffer(csvPath, csvBuf);
    await this.deps.fileStorage.writeBuffer(gzPath, gzBuf);

    const created = await this.deps.tablesRepo.create({
      id: tableId,
      shortCode,
      tableName,
      rowCount: 0,
      columnsSchema: columns,
      metadataCard: { title: form.title, sourceFormId: form.id, isFormLiveTable: true },
      sizeBytes: csvBuf.length,
      storagePath: csvPath,
      folderId: form.folderId,
    });

    await this.deps.formsRepo.updateForm(form.id, { linkedTableId: created.id });

    return {
      id: created.id,
      shortCode: created.shortCode,
      tableName: created.tableName,
      rowCount: 0,
      storagePath: created.storagePath,
    };
  }

  public async rebuildOpenTable(formId: string): Promise<void> {
    await this.withFormLock(formId, async () => {
      const form = await this.deps.formsRepo.findFormById(formId);
      if (!form || !form.linkedTableId || !form.linkedTable) return;

      const entries = await this.deps.formsRepo.listAllEntriesForForm(formId);
      const columns = buildColumnsForForm(form);
      const rows = entries.map((e) => flattenEntryRow(columns, e));

      const csvBuf = buildCsvBuffer(columns, rows);
      const gzBuf = await gzipAsync(
        Buffer.from(
          JSON.stringify({
            id: form.linkedTable.id,
            shortCode: form.linkedTable.shortCode,
            tableName: form.linkedTable.tableName,
            rowCount: rows.length,
            columns,
            data: rows,
          }),
          'utf8'
        )
      );

      const csvPath = `tables/${form.linkedTable.shortCode}.csv`;
      const gzPath = `tables/${form.linkedTable.shortCode}.data.json.gz`;
      await this.deps.fileStorage.writeBuffer(csvPath, csvBuf);
      await this.deps.fileStorage.writeBuffer(gzPath, gzBuf);

      await this.deps.tablesRepo.update(form.linkedTable.id, {
        rowCount: rows.length,
        columnsSchema: columns,
        sizeBytes: csvBuf.length,
      });
    });
  }
}
