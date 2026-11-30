import { sanitizeFormulaCell } from '../../../core/domain/validation/formula-sanitizer.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isBlankValue(val: unknown): boolean {
  return val === null || val === undefined || (typeof val === 'string' && val.trim() === '');
}

function coerceSafeValue(raw: unknown): unknown {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' || typeof raw === 'boolean') return raw;
  if (raw instanceof Date) return raw.toISOString();
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === '') return '';
    if (/^-?\d+(\.\d+)?$/.test(trimmed) && !/^0\d+/.test(trimmed.replace(/^-/, ''))) {
      const asNum = Number(trimmed);
      if (Number.isFinite(asNum)) return asNum;
    }
    return sanitizeFormulaCell(raw);
  }
  return String(raw);
}

export function cleanTabularData(
  rawColumns: string[],
  rawRows: Record<string, unknown>[]
): { columns: string[]; rows: Record<string, unknown>[] } {
  const safeColumns = Array.from(
    new Set(
      rawColumns
        .map((c) => String(c ?? '').trim())
        .filter((c) => c.length > 0 && !FORBIDDEN_KEYS.has(c))
    )
  );

  const nonEmptyRows: Record<string, unknown>[] = [];
  for (const row of rawRows) {
    if (!row || typeof row !== 'object') continue;
    const cleanedRow: Record<string, unknown> = Object.create(null);
    let hasAnyValue = false;

    for (const col of safeColumns) {
      if (!Object.prototype.hasOwnProperty.call(row, col)) {
        cleanedRow[col] = null;
        continue;
      }
      const val = coerceSafeValue(row[col]);
      cleanedRow[col] = val;
      if (!isBlankValue(val)) hasAnyValue = true;
    }

    if (hasAnyValue) {
      nonEmptyRows.push({ ...cleanedRow });
    }
  }

  return { columns: safeColumns, rows: nonEmptyRows };
}
