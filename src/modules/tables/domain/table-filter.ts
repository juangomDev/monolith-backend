const RESERVED_QUERY_KEYS = new Set([
  'download',
  'page',
  'limit',
  'raw',
  'format',
  'includeStyles',
  'v',
  '_ts',
  'search',
  'q',
  'select',
]);

function normalizeText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function hasDynamicTableFilters(query?: Record<string, unknown>): boolean {
  if (!query || typeof query !== 'object') return false;
  for (const [key, val] of Object.entries(query)) {
    if (val === undefined) continue;
    if (key === 'search' || key === 'q' || key === 'select') {
      if (String(val).trim() !== '') return true;
      continue;
    }
    if (!RESERVED_QUERY_KEYS.has(key)) {
      return true;
    }
  }
  return false;
}

export function resolveTargetColumn(
  queryKey: string,
  columns: string[],
  columnsMeta?: Record<string, unknown> | null
): string | null {
  const normQuery = normalizeText(queryKey);
  if (!normQuery) return null;

  const direct = columns.find((col) => normalizeText(col) === normQuery);
  if (direct) return direct;

  if (columnsMeta && typeof columnsMeta === 'object') {
    for (const [colKey, metaVal] of Object.entries(columnsMeta)) {
      const aliasStr =
        typeof metaVal === 'string'
          ? metaVal
          : metaVal && typeof metaVal === 'object'
            ? String(
                (metaVal as Record<string, unknown>).alias ??
                  (metaVal as Record<string, unknown>).label ??
                  (metaVal as Record<string, unknown>).name ??
                  ''
              )
            : '';

      if (aliasStr && normalizeText(aliasStr) === normQuery) {
        const matched = columns.find((c) => normalizeText(c) === normalizeText(colKey));
        if (matched) return matched;
      }
    }
  }

  const stripped = normQuery.replace(/_id$/, '');
  const withId = `${stripped}_id`;
  const byIdVariant = columns.find((col) => {
    const normCol = normalizeText(col);
    return normCol === stripped || normCol === withId;
  });

  return byIdVariant ?? null;
}

function isNullOrEmpty(val: unknown): boolean {
  return val === null || val === undefined || (typeof val === 'string' && val.trim() === '');
}

function matchesSingleToken(cellValue: unknown, token: string): boolean {
  const lower = token.trim().toLowerCase();
  if (lower === 'null' || lower === 'empty' || lower === 'none' || lower === '') {
    return isNullOrEmpty(cellValue);
  }
  if (isNullOrEmpty(cellValue)) return false;

  const cellStr = String(cellValue).trim();
  if (normalizeText(cellStr) === normalizeText(token)) return true;

  const cellLeadingZero = /^0\d+$/.test(cellStr);
  const tokenLeadingZero = /^0\d+$/.test(token.trim());
  if (!cellLeadingZero && !tokenLeadingZero) {
    const nCell = Number(cellStr);
    const nToken = Number(token);
    if (!Number.isNaN(nCell) && !Number.isNaN(nToken) && nCell === nToken) return true;
  }
  return false;
}

export function applyDynamicTableFilters(
  columns: string[],
  rows: Record<string, unknown>[],
  query?: Record<string, unknown>,
  metadataCard?: Record<string, unknown> | null
): { columns: string[]; rows: Record<string, unknown>[] } {
  if (!hasDynamicTableFilters(query)) {
    return { columns, rows };
  }

  const columnsMeta =
    (metadataCard?.columnsMeta as Record<string, unknown> | null | undefined) ?? null;
  let filtered = rows;

  const colFilters: Array<{ col: string; rawVal: unknown }> = [];
  for (const [key, val] of Object.entries(query!)) {
    if (val === undefined || RESERVED_QUERY_KEYS.has(key)) continue;
    const target = resolveTargetColumn(key, columns, columnsMeta);
    if (!target) return { columns, rows: [] };
    colFilters.push({ col: target, rawVal: val });
  }

  if (colFilters.length > 0) {
    filtered = filtered.filter((row) =>
      colFilters.every(({ col, rawVal }) => {
        const str = String(rawVal ?? '').trim();
        if (str === '') return isNullOrEmpty(row[col]);
        return str
          .split(',')
          .map((t) => t.trim())
          .some((t) => matchesSingleToken(row[col], t));
      })
    );
  }

  const rawSearch = query?.search ?? query?.q;
  if (rawSearch !== undefined && String(rawSearch).trim() !== '') {
    const needle = normalizeText(String(rawSearch));
    filtered = filtered.filter((row) =>
      columns.some((col) => !isNullOrEmpty(row[col]) && normalizeText(String(row[col])).includes(needle))
    );
  }

  let outputColumns = columns;
  if (query?.select !== undefined && String(query.select).trim() !== '') {
    const requested = String(query.select)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const resolved: string[] = [];
    for (const reqCol of requested) {
      const target = resolveTargetColumn(reqCol, columns, columnsMeta);
      if (target && !resolved.includes(target)) resolved.push(target);
    }
    if (resolved.length > 0) {
      outputColumns = resolved;
      filtered = filtered.map((row) => {
        const projected: Record<string, unknown> = {};
        for (const col of outputColumns) {
          projected[col] = row[col] !== undefined ? row[col] : null;
        }
        return projected;
      });
    }
  }

  return { columns: outputColumns, rows: filtered };
}
