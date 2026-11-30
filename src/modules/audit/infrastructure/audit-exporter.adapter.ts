import ExcelJS from 'exceljs';
import { sanitizeFormulaCell } from '../../../core/domain/validation/formula-sanitizer.js';
import type { AuditExporterPort, AuditLogEntity } from '../domain/audit.entity.js';

function csvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  const str = typeof val === 'object' ? JSON.stringify(val) : String(sanitizeFormulaCell(val));
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

export class AuditExporterAdapter implements AuditExporterPort {
  public async exportLogs(
    items: AuditLogEntity[],
    format: 'csv' | 'xlsx'
  ): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
    const headers = [
      'id',
      'createdAt',
      'actorUsername',
      'action',
      'resourceType',
      'resourceId',
      'folderId',
      'ipAddress',
      'metadata',
    ];
    const toRow = (log: AuditLogEntity) => ({
      id: log.id,
      createdAt: log.createdAt.toISOString(),
      actorUsername: sanitizeFormulaCell(log.actorUsername),
      action: sanitizeFormulaCell(log.action),
      resourceType: sanitizeFormulaCell(log.resourceType),
      resourceId: sanitizeFormulaCell(log.resourceId ?? ''),
      folderId: log.folderId ?? '',
      ipAddress: log.ipAddress ?? '',
      metadata: log.metadata ? sanitizeFormulaCell(JSON.stringify(log.metadata)) : '',
    });

    if (format === 'csv') {
      const lines = [headers.join(',')];
      for (const item of items) {
        const row = toRow(item);
        lines.push(headers.map((h) => csvCell((row as Record<string, unknown>)[h])).join(','));
      }
      return {
        buffer: Buffer.from('\uFEFF' + lines.join('\n') + '\n', 'utf8'),
        contentType: 'text/csv; charset=utf-8',
        filename: 'audit-logs.csv',
      };
    }

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Auditoría');
    ws.columns = headers.map((h) => ({ header: h, key: h, width: 22 }));
    for (const item of items) {
      ws.addRow(toRow(item));
    }
    const buf = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(buf),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename: 'audit-logs.xlsx',
    };
  }
}
