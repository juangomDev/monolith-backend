import { Readable } from 'node:stream';
import { parseStream } from 'fast-csv';
import ExcelJS from 'exceljs';
import { AppError } from '../../../core/domain/errors/app-error.js';
import { validateTableBuffer } from '../../../infrastructure/security/file-guard.js';
import { cleanTabularData } from '../domain/table-cleaner.js';
import type { ParsedTableData, TableParserPort } from '../domain/table.entity.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

async function parseCsvBuffer(buffer: Buffer): Promise<ParsedTableData> {
  return new Promise((resolve, reject) => {
    const rows: Record<string, unknown>[] = [];
    let columns: string[] = [];

    parseStream(Readable.from([buffer]), { headers: true, ignoreEmpty: true, trim: true })
      .on('headers', (hdrs: string[]) => {
        columns = hdrs.map((h) => String(h).trim()).filter(Boolean);
      })
      .on('data', (row: Record<string, unknown>) => {
        rows.push(row);
      })
      .on('error', (err) => reject(AppError.badRequest(`Error parseando CSV: ${err.message}`, 'INVALID_CSV')))
      .on('end', () => {
        const cleaned = cleanTabularData(columns, rows);
        resolve(cleaned);
      });
  });
}

async function parseXlsxBuffer(buffer: Buffer): Promise<ParsedTableData> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) {
    throw AppError.badRequest('El archivo Excel no contiene hojas de cálculo.', 'EMPTY_XLSX');
  }

  const columns: string[] = [];
  const rows: Record<string, unknown>[] = [];
  const headerRow = sheet.getRow(1);
  headerRow.eachCell((cell, colNumber) => {
    columns[colNumber - 1] = String(cell.value ?? `col_${colNumber}`).trim();
  });

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const obj: Record<string, unknown> = {};
    columns.forEach((col, idx) => {
      if (!col) return;
      const cellVal = row.getCell(idx + 1).value;
      if (cellVal && typeof cellVal === 'object' && 'result' in cellVal) {
        obj[col] = (cellVal as { result: unknown }).result;
      } else if (cellVal && typeof cellVal === 'object' && 'text' in cellVal) {
        obj[col] = (cellVal as { text: string }).text;
      } else {
        obj[col] = cellVal ?? null;
      }
    });
    rows.push(obj);
  });

  const cleaned = cleanTabularData(columns.filter(Boolean), rows);
  return cleaned;
}

async function parseJsonBuffer(buffer: Buffer): Promise<ParsedTableData> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(buffer.toString('utf8'));
  } catch {
    throw AppError.badRequest('El archivo JSON está malformado.', 'INVALID_JSON');
  }

  const rawArray = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).data)
      ? ((parsed as Record<string, unknown>).data as unknown[])
      : null;

  if (!rawArray) {
    throw AppError.badRequest(
      'El archivo JSON debe ser un arreglo de objetos o contener una propiedad "data" tipo arreglo.',
      'INVALID_JSON_STRUCTURE'
    );
  }

  const colSet = new Set<string>();
  const safeRows: Record<string, unknown>[] = [];

  for (const item of rawArray) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const row: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      colSet.add(k);
      row[k] = v;
    }
    safeRows.push(row);
  }

  return cleanTabularData(Array.from(colSet), safeRows);
}

export class StrategyTableParser implements TableParserPort {
  public async parse(buffer: Buffer, ext: '.csv' | '.xlsx' | '.json'): Promise<ParsedTableData> {
    await validateTableBuffer(buffer, ext);
    if (ext === '.csv') return parseCsvBuffer(buffer);
    if (ext === '.xlsx') return parseXlsxBuffer(buffer);
    return parseJsonBuffer(buffer);
  }
}
