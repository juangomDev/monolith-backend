import ExcelJS from 'exceljs';
import { sanitizeFormulaCell } from '../../../core/domain/validation/formula-sanitizer.js';
import type {
  FormDefinitionEntity,
  FormEntriesExporterPort,
  FormEntryEntity,
} from '../domain/form.entity.js';
import { mergeEntryAndResolutionPayload } from '../domain/form-payload.validator.js';

function csvEscape(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const str = typeof raw === 'object' ? JSON.stringify(raw) : String(sanitizeFormulaCell(raw));
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

export class FormEntriesExporter implements FormEntriesExporterPort {
  public async exportEntries(
    form: FormDefinitionEntity,
    entries: FormEntryEntity[],
    format: 'csv' | 'xlsx'
  ): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
    const cols = new Set<string>(['id', 'status', 'createdAt', 'resolvedAt', 'resolvedBy']);
    for (const f of form.entryFieldsSchema) cols.add(f.name);
    for (const f of form.resolutionFieldsSchema) cols.add(f.name);
    const columns = Array.from(cols);

    const rows = entries.map((e) => {
      const merged = mergeEntryAndResolutionPayload(e.entryPayload, e.resolutionPayload);
      const record: Record<string, unknown> = {
        id: e.id,
        status: e.status,
        createdAt: e.createdAt.toISOString(),
        resolvedAt: e.resolvedAt ? e.resolvedAt.toISOString() : '',
        resolvedBy: e.resolvedBy?.username ?? '',
      };
      for (const c of columns) {
        if (c in record) continue;
        const val = merged[c];
        record[c] =
          val === null || val === undefined
            ? ''
            : typeof val === 'object'
              ? JSON.stringify(val)
              : sanitizeFormulaCell(val);
      }
      return record;
    });

    if (format === 'csv') {
      const lines = [columns.map(csvEscape).join(',')];
      for (const row of rows) {
        lines.push(columns.map((c) => csvEscape(row[c])).join(','));
      }
      return {
        buffer: Buffer.from('\uFEFF' + lines.join('\n') + '\n', 'utf8'),
        contentType: 'text/csv; charset=utf-8',
        filename: `${form.slug}-entries.csv`,
      };
    }

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Entradas');
    ws.columns = columns.map((c) => ({ header: c, key: c, width: 22 }));
    for (const row of rows) {
      ws.addRow(row);
    }

    const arrayBuf = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(arrayBuf),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename: `${form.slug}-entries.xlsx`,
    };
  }
}
