export interface ColumnNumericStats {
  column: string;
  count: number;
  min: number;
  max: number;
  sum: number;
  avg: number;
}

export interface TabularMatchResult {
  tableId: string;
  tableName: string;
  shortCode: string;
  score: number;
  summaryText: string;
}

export function tokenizeSpanishQuery(text: string): string[] {
  const stop = new Set([
    'el', 'la', 'los', 'las', 'de', 'del', 'en', 'un', 'una', 'y', 'o', 'a', 'que', 'por', 'para',
    'con', 'como', 'cual', 'cuales', 'cuanto', 'cuantos', 'hay', 'son', 'es', 'se', 'al', 'su',
  ]);
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stop.has(w));
}

export function computeColumnStats(
  rows: Record<string, unknown>[],
  column: string
): ColumnNumericStats | null {
  let count = 0;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;

  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i]?.[column];
    if (raw === null || raw === undefined) continue;
    if (typeof raw === 'string' && raw.trim() === '') continue;
    const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
    if (!Number.isFinite(num)) continue;

    count += 1;
    if (num < min) min = num;
    if (num > max) max = num;
    sum += num;
  }

  if (count === 0) return null;
  return {
    column,
    count,
    min: Math.round(min * 100) / 100,
    max: Math.round(max * 100) / 100,
    sum: Math.round(sum * 100) / 100,
    avg: Math.round((sum / count) * 100) / 100,
  };
}

export function matchTableRowsForQuery(
  table: { id: string; tableName: string; shortCode: string; columns: string[] },
  rows: Record<string, unknown>[],
  question: string
): TabularMatchResult | null {
  const tokens = tokenizeSpanishQuery(question);
  if (tokens.length === 0) return null;

  const headerNorm = `${table.tableName} ${table.columns.join(' ')}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  let score = 0;
  for (const t of tokens) {
    if (headerNorm.includes(t)) score += 3;
  }

  const matchedRows: Record<string, unknown>[] = [];
  for (const row of rows) {
    const rowStr = Object.values(row)
      .map((v) => String(v ?? ''))
      .join(' ')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    let rowHits = 0;
    for (const t of tokens) {
      if (rowStr.includes(t)) rowHits += 1;
    }
    if (rowHits > 0) {
      score += rowHits;
      if (matchedRows.length < 15) matchedRows.push(row);
    }
  }

  if (score === 0) return null;

  const numericSummaries: string[] = [];
  for (const col of table.columns.slice(0, 8)) {
    const st = computeColumnStats(matchedRows.length > 0 ? matchedRows : rows, col);
    if (st) {
      numericSummaries.push(
        `${col}: count=${st.count}, min=${st.min}, max=${st.max}, avg=${st.avg}, sum=${st.sum}`
      );
    }
  }

  const sampleLines = (matchedRows.length > 0 ? matchedRows : rows.slice(0, 8))
    .slice(0, 10)
    .map((r) => JSON.stringify(r))
    .join('\n');

  const summaryText = [
    `Tabla "${table.tableName}" (${rows.length} filas, columnas: ${table.columns.join(', ')})`,
    numericSummaries.length > 0 ? `Estadísticas: ${numericSummaries.join(' | ')}` : '',
    `Muestra:\n${sampleLines}`,
  ]
    .filter(Boolean)
    .join('\n');

  return {
    tableId: table.id,
    tableName: table.tableName,
    shortCode: table.shortCode,
    score,
    summaryText,
  };
}
