import { AppError } from '../../shared/errors.js';
import {
  mergeEntryAndResolutionPayload,
  normalizeFieldsSchema,
  type FieldDefinition,
} from './forms.validator.js';

export type ReportPeriodType = 'month' | 'year';
export type BreakdownUniverse = 'received' | 'resolved';
export type BreakdownSource = 'entry' | 'resolution' | 'array_entry_item' | 'array_resolution_item';
export type BreakdownKind = 'origin' | 'boolean' | 'options' | 'categorical';
export type SlaBucketKey = '<24h' | '1-3d' | '3-7d' | '>7d';

export interface ParsedReportPeriod {
  type: ReportPeriodType;
  value: string;
  label: string;
  start: Date;
  end: Date;
  asOf: Date;
  isClosed: boolean;
  previousValue: string;
  previousLabel: string;
  prevStart: Date;
  prevEnd: Date;
}

export interface ReportPeriodMeta {
  type: ReportPeriodType;
  value: string;
  label: string;
  start: string;
  end: string;
  asOf: string;
  isClosed: boolean;
  previousValue: string;
  previousLabel: string;
}

export interface ReportFormMeta {
  id: string;
  slug: string;
  title: string;
  folderId: string;
  folderName: string | null;
  allowedResolutionStates: string[];
  entryFieldsSchema: unknown;
  resolutionFieldsSchema: unknown;
}

export interface ReportEntryRecord {
  id: string;
  formId: string;
  status: string;
  entryPayload: Record<string, unknown> | null;
  resolutionPayload: Record<string, unknown> | null;
  resolvedById: string | null;
  resolvedBy?: { id: string; username: string } | null;
  resolvedAt: Date | null;
  createdAt: Date;
}

export interface StatusCountItem {
  status: string;
  count: number;
  pct: number;
}

export interface TimelineBucket {
  key: string;
  label: string;
  received: number;
  resolved: number;
}

export interface AnalystMetric {
  userId: string | null;
  username: string;
  resolvedCount: number;
  sharePct: number;
  byStatus: Record<string, number>;
  approvalRatePct: number | null;
  avgResponseHours: number | null;
  medianResponseHours: number | null;
}

export interface SlaBucketMetric {
  bucket: SlaBucketKey;
  label: string;
  count: number;
  pct: number;
}

export interface StalePendingItem {
  id: string;
  createdAt: string;
  ageHours: number;
  summary: string;
  fromPriorPeriod: boolean;
}

export interface FieldBreakdownItem {
  value: string;
  count: number;
  pct: number;
}

export interface FieldBreakdownSection {
  fieldName: string;
  label: string;
  universe: BreakdownUniverse;
  source: BreakdownSource;
  parentArrayName?: string;
  kind: BreakdownKind;
  totalCounted: number;
  missingCount: number;
  distinctValues: number;
  items: FieldBreakdownItem[];
}

export interface NumericFieldSummary {
  fieldName: string;
  label: string;
  universe: BreakdownUniverse;
  source: BreakdownSource;
  parentArrayName?: string;
  count: number;
  min: number;
  max: number;
  avg: number;
  median: number;
  sum: number;
}

export interface ArrayFieldStat {
  fieldName: string;
  label: string;
  entriesWithItems: number;
  totalItems: number;
  avgItemsPerEntry: number;
  maxItemsInEntry: number;
}

export interface NarrativeHighlight {
  tone: 'info' | 'ok' | 'warn';
  text: string;
}

export interface FormAnalyticalReportResponse {
  schemaVersion: 1;
  generatedAt: string;
  form: {
    id: string;
    slug: string;
    title: string;
    folderId: string;
    folderName: string | null;
    allowedResolutionStates: string[];
    totalHistoricalEntries: number;
  };
  period: ReportPeriodMeta;
  kpis: {
    received: number;
    receivedPrevious: number;
    receivedDeltaPct: number | null;
    resolved: number;
    resolvedPrevious: number;
    resolvedDeltaPct: number | null;
    cohortResolved: number;
    cohortPending: number;
    pendingBacklogTotal: number;
    pendingBacklogPrior: number;
    resolutionRatePct: number | null;
    approvalRatePct: number | null;
    byResolutionStatus: StatusCountItem[];
    byCohortStatus: StatusCountItem[];
    avgResponseHours: number | null;
    medianResponseHours: number | null;
    p90ResponseHours: number | null;
    maxResponseHours: number | null;
    avgResponseHoursPrevious: number | null;
    activeAnalystsCount: number;
  };
  narrative: {
    headline: string;
    paragraphs: string[];
    highlights: NarrativeHighlight[];
  };
  timeline: {
    granularity: 'day' | 'month';
    buckets: TimelineBucket[];
    peakReceivedBucket: { key: string; label: string; count: number } | null;
    peakResolvedBucket: { key: string; label: string; count: number } | null;
  };
  analysts: AnalystMetric[];
  slaDistribution: SlaBucketMetric[];
  stalePending: {
    totalPending: number;
    oldestAgeHours: number | null;
    items: StalePendingItem[];
  };
  originBreakdown: FieldBreakdownSection | null;
  fieldBreakdowns: FieldBreakdownSection[];
  numericSummaries: NumericFieldSummary[];
  arrayStats: ArrayFieldStat[];
}

export interface FormOverviewSummaryItem {
  id: string;
  slug: string;
  title: string;
  folderId: string;
  folderName: string | null;
  received: number;
  receivedDeltaPct: number | null;
  resolved: number;
  pendingBacklog: number;
  approvalRatePct: number | null;
  medianResponseHours: number | null;
  byResolutionStatus: Record<string, number>;
  topAnalyst: { username: string; count: number } | null;
  topOrigin: { fieldLabel: string; value: string; count: number } | null;
}

export interface GlobalAnalystSummary {
  userId: string | null;
  username: string;
  resolvedCount: number;
  formsWorked: number;
  sharePct: number;
  medianResponseHours: number | null;
}

export interface FormsReportsOverviewResponse {
  generatedAt: string;
  period: ReportPeriodMeta;
  totals: {
    formsCount: number;
    activeFormsCount: number;
    received: number;
    receivedPrevious: number;
    receivedDeltaPct: number | null;
    resolved: number;
    resolvedPrevious: number;
    resolvedDeltaPct: number | null;
    pendingBacklog: number;
    resolutionRatePct: number | null;
    medianResponseHours: number | null;
  };
  forms: FormOverviewSummaryItem[];
  analystsGlobal: GlobalAnalystSummary[];
}

const MONTHS_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
] as const;

const MONTHS_SHORT_ES = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
] as const;

const PII_OR_FREE_TEXT_REGEX =
  /^(nombre|nombres|apellido|apellidos|nombres_apellidos|cedula|dni|rif|rut|pasaporte|correo|email|e_mail|telefono|celular|movil|direccion|domicilio|observacion|observaciones|comentario|comentarios|nota|notas|descripcion|motivo|numero_oficio|oficio|url|link|id)$/i;

const ORIGIN_PRIORITY_1_REGEX =
  /^(entidad_federal|entidad|estado_residencia|estado|provincia|departamento|region)$/i;

const ORIGIN_PRIORITY_2_REGEX =
  /(entidad|estado|municipio|parroquia|ciudad|sede|gerencia|origen|sucursal|zona|ubicacion)/i;

const SUMMARY_SKIP_KEY_REGEX = /^(correo|email|e_mail|telefono|celular|movil|direccion|domicilio|id)$/i;

const MAX_BREAKDOWN_ITEMS = 15;
const MAX_FIELD_BREAKDOWNS = 12;
const MAX_NUMERIC_SUMMARIES = 8;
const MAX_STALE_PENDING = 10;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function calcPct(part: number, total: number): number {
  if (total <= 0) return 0;
  return round1((part / total) * 100);
}

function calcDeltaPct(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return round1(((current - previous) / previous) * 100);
}

function calcResponseHours(entry: Pick<ReportEntryRecord, 'createdAt' | 'resolvedAt'>): number | null {
  if (!entry.resolvedAt) return null;
  const diffMs = entry.resolvedAt.getTime() - entry.createdAt.getTime();
  return Math.max(0, diffMs / 3_600_000);
}

function calcAvg(values: number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return round1(sum / values.length);
}

function calcMedian(sortedAsc: number[]): number | null {
  if (sortedAsc.length === 0) return null;
  const mid = Math.floor(sortedAsc.length / 2);
  if (sortedAsc.length % 2 === 1) return round1(sortedAsc[mid]);
  return round1((sortedAsc[mid - 1] + sortedAsc[mid]) / 2);
}

function calcPercentile(sortedAsc: number[], p: number): number | null {
  if (sortedAsc.length === 0) return null;
  if (sortedAsc.length === 1) return round1(sortedAsc[0]);
  const idx = (p / 100) * (sortedAsc.length - 1);
  const low = Math.floor(idx);
  const high = Math.ceil(idx);
  if (low === high) return round1(sortedAsc[low]);
  const weight = idx - low;
  return round1(sortedAsc[low] * (1 - weight) + sortedAsc[high] * weight);
}

function formatDurationEs(hours: number): string {
  if (hours < 24) return `${round1(hours)} h`;
  const days = round1(hours / 24);
  return `${days} días (${round1(hours)} h)`;
}

function formatPeriodMeta(parsed: ParsedReportPeriod): ReportPeriodMeta {
  return {
    type: parsed.type,
    value: parsed.value,
    label: parsed.label,
    start: parsed.start.toISOString(),
    end: parsed.end.toISOString(),
    asOf: parsed.asOf.toISOString(),
    isClosed: parsed.isClosed,
    previousValue: parsed.previousValue,
    previousLabel: parsed.previousLabel,
  };
}

/**
 * Parsea y valida los parámetros de período mensual (`YYYY-MM`) o anual (`YYYY`)
 * usando límites UTC consistentes con `forms.repository.ts`, calculando además
 * el período inmediato anterior y el instante de corte `asOf = isClosed ? end : now`.
 */
export function parseReportPeriod(input: {
  periodType?: string;
  period?: string;
  now?: Date;
} = {}): ParsedReportPeriod {
  const now = input.now ? new Date(input.now.getTime()) : new Date();
  const rawType = input.periodType ? String(input.periodType).trim().toLowerCase() : 'month';
  if (rawType !== 'month' && rawType !== 'year') {
    throw new AppError(400, "El parámetro 'periodType' debe ser 'month' o 'year'", 'INVALID_PERIOD');
  }
  const type: ReportPeriodType = rawType;

  if (type === 'month') {
    const rawPeriod =
      input.period && input.period.trim().length > 0
        ? input.period.trim()
        : `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;

    const match = /^(\d{4})-(\d{2})$/.exec(rawPeriod);
    if (!match) {
      throw new AppError(400, "Para reportes mensuales, 'period' debe tener formato YYYY-MM", 'INVALID_PERIOD');
    }
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    if (year < 2000 || year > 2100 || month < 1 || month > 12) {
      throw new AppError(400, `Período mensual fuera de rango: '${rawPeriod}'`, 'INVALID_PERIOD');
    }

    const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
    const end = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));
    const prevYear = month === 1 ? year - 1 : year;
    const prevMonth = month === 1 ? 12 : month - 1;
    const prevStart = new Date(Date.UTC(prevYear, prevMonth - 1, 1, 0, 0, 0, 0));
    const prevEnd = start;

    const isClosed = now.getTime() >= end.getTime();
    const asOf = isClosed ? end : now;

    return {
      type,
      value: `${year}-${String(month).padStart(2, '0')}`,
      label: `${MONTHS_ES[month - 1]} ${year}`,
      start,
      end,
      asOf,
      isClosed,
      previousValue: `${prevYear}-${String(prevMonth).padStart(2, '0')}`,
      previousLabel: `${MONTHS_ES[prevMonth - 1]} ${prevYear}`,
      prevStart,
      prevEnd,
    };
  }

  const rawYear =
    input.period && input.period.trim().length > 0
      ? input.period.trim()
      : String(now.getUTCFullYear());

  const yearMatch = /^(\d{4})$/.exec(rawYear);
  if (!yearMatch) {
    throw new AppError(400, "Para reportes anuales, 'period' debe tener formato YYYY", 'INVALID_PERIOD');
  }
  const year = parseInt(yearMatch[1], 10);
  if (year < 2000 || year > 2100) {
    throw new AppError(400, `Año fuera de rango: '${rawYear}'`, 'INVALID_PERIOD');
  }

  const start = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year + 1, 0, 1, 0, 0, 0, 0));
  const prevStart = new Date(Date.UTC(year - 1, 0, 1, 0, 0, 0, 0));
  const prevEnd = start;
  const isClosed = now.getTime() >= end.getTime();
  const asOf = isClosed ? end : now;

  return {
    type,
    value: String(year),
    label: `Año ${year}`,
    start,
    end,
    asOf,
    isClosed,
    previousValue: String(year - 1),
    previousLabel: `Año ${year - 1}`,
    prevStart,
    prevEnd,
  };
}

/** Determina el estado efectivo de una entrada al instante de corte `asOf` (modelo Write-Once). */
export function resolveEffectiveStatusAt(
  entry: Pick<ReportEntryRecord, 'status' | 'resolvedAt'>,
  asOf: Date
): string {
  if (entry.status === 'NEW' || !entry.resolvedAt) return 'NEW';
  if (entry.resolvedAt.getTime() >= asOf.getTime()) return 'NEW';
  return entry.status;
}

function buildStatusBreakdown(counts: Map<string, number>, total: number, orderedKeys?: string[]): StatusCountItem[] {
  const keys = new Set<string>(orderedKeys ?? []);
  for (const k of counts.keys()) keys.add(k);

  return Array.from(keys)
    .map((status) => {
      const count = counts.get(status) ?? 0;
      return { status, count, pct: calcPct(count, total) };
    })
    .filter((item) => item.count > 0 || (orderedKeys ? orderedKeys.includes(item.status) : false));
}

function computeTimeline(
  period: ParsedReportPeriod,
  receivedEntries: ReportEntryRecord[],
  resolvedEntries: ReportEntryRecord[]
): FormAnalyticalReportResponse['timeline'] {
  const buckets: TimelineBucket[] = [];
  const bucketMap = new Map<string, TimelineBucket>();

  if (period.type === 'month') {
    const year = period.start.getUTCFullYear();
    const monthIdx = period.start.getUTCMonth();
    const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
    for (let day = 1; day <= daysInMonth; day++) {
      const key = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const bucket: TimelineBucket = { key, label: String(day).padStart(2, '0'), received: 0, resolved: 0 };
      buckets.push(bucket);
      bucketMap.set(key, bucket);
    }

    for (const entry of receivedEntries) {
      const key = entry.createdAt.toISOString().slice(0, 10);
      const b = bucketMap.get(key);
      if (b) b.received += 1;
    }
    for (const entry of resolvedEntries) {
      if (!entry.resolvedAt) continue;
      const key = entry.resolvedAt.toISOString().slice(0, 10);
      const b = bucketMap.get(key);
      if (b) b.resolved += 1;
    }
  } else {
    const year = period.start.getUTCFullYear();
    for (let m = 0; m < 12; m++) {
      const key = `${year}-${String(m + 1).padStart(2, '0')}`;
      const bucket: TimelineBucket = { key, label: MONTHS_SHORT_ES[m], received: 0, resolved: 0 };
      buckets.push(bucket);
      bucketMap.set(key, bucket);
    }

    for (const entry of receivedEntries) {
      const key = entry.createdAt.toISOString().slice(0, 7);
      const b = bucketMap.get(key);
      if (b) b.received += 1;
    }
    for (const entry of resolvedEntries) {
      if (!entry.resolvedAt) continue;
      const key = entry.resolvedAt.toISOString().slice(0, 7);
      const b = bucketMap.get(key);
      if (b) b.resolved += 1;
    }
  }

  let peakReceivedBucket: { key: string; label: string; count: number } | null = null;
  let peakResolvedBucket: { key: string; label: string; count: number } | null = null;

  for (const b of buckets) {
    if (b.received > 0 && (!peakReceivedBucket || b.received > peakReceivedBucket.count)) {
      peakReceivedBucket = { key: b.key, label: b.label, count: b.received };
    }
    if (b.resolved > 0 && (!peakResolvedBucket || b.resolved > peakResolvedBucket.count)) {
      peakResolvedBucket = { key: b.key, label: b.label, count: b.resolved };
    }
  }

  return {
    granularity: period.type === 'month' ? 'day' : 'month',
    buckets,
    peakReceivedBucket,
    peakResolvedBucket,
  };
}

function computeAnalysts(
  resolvedEntries: ReportEntryRecord[],
  hasValidState: boolean
): AnalystMetric[] {
  const grouped = new Map<
    string,
    {
      userId: string | null;
      username: string;
      resolvedCount: number;
      byStatus: Record<string, number>;
      hours: number[];
    }
  >();

  for (const entry of resolvedEntries) {
    const userId = entry.resolvedBy?.id ?? entry.resolvedById ?? null;
    const key = userId ?? '__system__';
    const username = entry.resolvedBy?.username || 'Sistema / Sin asignar';

    let bucket = grouped.get(key);
    if (!bucket) {
      bucket = { userId, username, resolvedCount: 0, byStatus: {}, hours: [] };
      grouped.set(key, bucket);
    }

    bucket.resolvedCount += 1;
    bucket.byStatus[entry.status] = (bucket.byStatus[entry.status] ?? 0) + 1;
    const h = calcResponseHours(entry);
    if (h !== null) bucket.hours.push(h);
  }

  const totalResolved = resolvedEntries.length;
  return Array.from(grouped.values())
    .map((item) => {
      const sortedHours = [...item.hours].sort((a, b) => a - b);
      const validCount = item.byStatus.VALID ?? 0;
      return {
        userId: item.userId,
        username: item.username,
        resolvedCount: item.resolvedCount,
        sharePct: calcPct(item.resolvedCount, totalResolved),
        byStatus: item.byStatus,
        approvalRatePct: hasValidState && item.resolvedCount > 0 ? calcPct(validCount, item.resolvedCount) : null,
        avgResponseHours: calcAvg(sortedHours),
        medianResponseHours: calcMedian(sortedHours),
      };
    })
    .sort((a, b) => b.resolvedCount - a.resolvedCount || a.username.localeCompare(b.username, 'es'));
}

function computeSlaDistribution(responseHours: number[]): SlaBucketMetric[] {
  const counts: Record<SlaBucketKey, number> = {
    '<24h': 0,
    '1-3d': 0,
    '3-7d': 0,
    '>7d': 0,
  };

  for (const h of responseHours) {
    if (h < 24) counts['<24h'] += 1;
    else if (h < 72) counts['1-3d'] += 1;
    else if (h < 168) counts['3-7d'] += 1;
    else counts['>7d'] += 1;
  }

  const total = responseHours.length;
  const specs: Array<{ bucket: SlaBucketKey; label: string }> = [
    { bucket: '<24h', label: 'Menos de 24 horas' },
    { bucket: '1-3d', label: 'Entre 1 y 3 días' },
    { bucket: '3-7d', label: 'Entre 3 y 7 días' },
    { bucket: '>7d', label: 'Más de 7 días' },
  ];

  return specs.map(({ bucket, label }) => ({
    bucket,
    label,
    count: counts[bucket],
    pct: calcPct(counts[bucket], total),
  }));
}

function buildEntrySummary(payload: Record<string, unknown> | null | undefined): string {
  if (!payload || typeof payload !== 'object') return 'Sin resumen';
  const preferred: string[] = [];
  const fallback: string[] = [];

  for (const [key, raw] of Object.entries(payload)) {
    if (raw === null || raw === undefined || raw === '' || typeof raw === 'object') continue;
    const text = String(raw).trim();
    if (!text) continue;
    const truncated = text.length > 42 ? `${text.slice(0, 39)}...` : text;
    if (SUMMARY_SKIP_KEY_REGEX.test(key)) {
      fallback.push(truncated);
    } else {
      preferred.push(truncated);
    }
    if (preferred.length >= 2) break;
  }

  const parts = preferred.length > 0 ? preferred.slice(0, 2) : fallback.slice(0, 2);
  return parts.length > 0 ? parts.join(' · ') : 'Sin resumen';
}

function computeStalePending(
  openPendingEntries: ReportEntryRecord[],
  period: ParsedReportPeriod
): FormAnalyticalReportResponse['stalePending'] {
  const sorted = [...openPendingEntries].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const items: StalePendingItem[] = sorted.slice(0, MAX_STALE_PENDING).map((entry) => {
    const ageMs = Math.max(0, period.asOf.getTime() - entry.createdAt.getTime());
    return {
      id: entry.id,
      createdAt: entry.createdAt.toISOString(),
      ageHours: round1(ageMs / 3_600_000),
      summary: buildEntrySummary(entry.entryPayload),
      fromPriorPeriod: entry.createdAt.getTime() < period.start.getTime(),
    };
  });

  return {
    totalPending: sorted.length,
    oldestAgeHours: items.length > 0 ? items[0].ageHours : null,
    items,
  };
}

function getOriginPriority(fieldName: string): 0 | 1 | 2 {
  if (ORIGIN_PRIORITY_1_REGEX.test(fieldName)) return 2;
  if (ORIGIN_PRIORITY_2_REGEX.test(fieldName)) return 1;
  return 0;
}

function isPiiOrFreeTextField(field: FieldDefinition): boolean {
  const fieldType = String(field.type || 'string').toLowerCase();
  if (fieldType === 'email' || fieldType === 'textarea') return true;
  return PII_OR_FREE_TEXT_REGEX.test(field.name);
}

function buildCategoricalSection(params: {
  field: FieldDefinition;
  rawValues: unknown[];
  totalUniverse: number;
  universe: BreakdownUniverse;
  source: BreakdownSource;
  parentArrayName?: string;
}): FieldBreakdownSection | null {
  const { field, rawValues, totalUniverse, universe, source, parentArrayName } = params;
  if (isPiiOrFreeTextField(field)) return null;

  const fieldType = String(field.type || 'string').toLowerCase();
  const originPriority = getOriginPriority(field.name);
  const hasOptions = Array.isArray(field.options) && field.options.length > 0;
  const isBooleanField = fieldType === 'boolean';

  const freqMap = new Map<string, { display: string; count: number }>();
  let totalCounted = 0;

  for (const val of rawValues) {
    if (val === null || val === undefined || val === '') continue;

    let normKey: string;
    let display: string;

    if (typeof val === 'boolean' || isBooleanField) {
      if (typeof val === 'boolean') {
        normKey = val ? 'true' : 'false';
        display = val ? 'Sí' : 'No';
      } else {
        const low = String(val).trim().toLowerCase();
        if (low === 'true' || low === 'si' || low === 'sí' || low === '1') {
          normKey = 'true';
          display = 'Sí';
        } else if (low === 'false' || low === 'no' || low === '0') {
          normKey = 'false';
          display = 'No';
        } else {
          continue;
        }
      }
    } else if (typeof val === 'string' || typeof val === 'number') {
      const cleaned = String(val).trim().replace(/\s+/g, ' ');
      if (!cleaned) continue;
      normKey = cleaned.toLowerCase();
      display = cleaned;
    } else {
      continue;
    }

    totalCounted += 1;
    const existing = freqMap.get(normKey);
    if (existing) {
      existing.count += 1;
    } else {
      freqMap.set(normKey, { display, count: 1 });
    }
  }

  if (totalCounted === 0) return null;

  const distinctValues = freqMap.size;
  let kind: BreakdownKind;

  if (isBooleanField) {
    kind = 'boolean';
  } else if (originPriority > 0) {
    kind = 'origin';
  } else if (hasOptions || fieldType === 'select') {
    kind = 'options';
  } else {
    // Regla de elegibilidad categórica para strings libres sin opciones
    const lowCardinality = distinctValues <= 30 && (totalCounted < 5 || distinctValues / totalCounted <= 0.75);
    if (!lowCardinality) return null;
    kind = 'categorical';
  }

  const sorted = Array.from(freqMap.values()).sort(
    (a, b) => b.count - a.count || a.display.localeCompare(b.display, 'es')
  );

  let items: FieldBreakdownItem[];
  if (sorted.length > MAX_BREAKDOWN_ITEMS) {
    const head = sorted.slice(0, MAX_BREAKDOWN_ITEMS);
    const tail = sorted.slice(MAX_BREAKDOWN_ITEMS);
    const tailSum = tail.reduce((acc, item) => acc + item.count, 0);
    items = [
      ...head.map((item) => ({ value: item.display, count: item.count, pct: calcPct(item.count, totalCounted) })),
      { value: `Otros (${tail.length} categorías)`, count: tailSum, pct: calcPct(tailSum, totalCounted) },
    ];
  } else {
    items = sorted.map((item) => ({
      value: item.display,
      count: item.count,
      pct: calcPct(item.count, totalCounted),
    }));
  }

  return {
    fieldName: field.name,
    label: field.label || field.name,
    universe,
    source,
    ...(parentArrayName ? { parentArrayName } : {}),
    kind,
    totalCounted,
    missingCount: Math.max(0, totalUniverse - totalCounted),
    distinctValues,
    items,
  };
}

function buildNumericSummary(params: {
  field: FieldDefinition;
  rawValues: unknown[];
  universe: BreakdownUniverse;
  source: BreakdownSource;
  parentArrayName?: string;
}): NumericFieldSummary | null {
  const { field, rawValues, universe, source, parentArrayName } = params;
  const nums: number[] = [];

  for (const val of rawValues) {
    if (val === null || val === undefined || val === '') continue;
    const parsed = typeof val === 'number' ? val : Number(val);
    if (Number.isFinite(parsed)) nums.push(parsed);
  }

  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const sum = round1(sorted.reduce((acc, n) => acc + n, 0));

  return {
    fieldName: field.name,
    label: field.label || field.name,
    universe,
    source,
    ...(parentArrayName ? { parentArrayName } : {}),
    count: sorted.length,
    min: round1(sorted[0]),
    max: round1(sorted[sorted.length - 1]),
    avg: round1(sum / sorted.length),
    median: calcMedian(sorted) ?? round1(sorted[0]),
    sum,
  };
}

/**
 * Perfila automáticamente campos de entrada sobre `receivedEntries` (`universe: 'received'`)
 * y campos de resolución sobre `resolvedEntries` (`universe: 'resolved'`), soportando
 * esquemas planos y listas maestro-detalle (`array`, p. ej. `periodos` en Ruralidad).
 */
export function computeFieldProfiles(params: {
  form: ReportFormMeta;
  receivedEntries: ReportEntryRecord[];
  resolvedEntries: ReportEntryRecord[];
}): {
  originBreakdown: FieldBreakdownSection | null;
  fieldBreakdowns: FieldBreakdownSection[];
  numericSummaries: NumericFieldSummary[];
  arrayStats: ArrayFieldStat[];
} {
  const { form, receivedEntries, resolvedEntries } = params;
  const entryFields = normalizeFieldsSchema(form.entryFieldsSchema);
  const resFields = normalizeFieldsSchema(form.resolutionFieldsSchema);

  const candidates: Array<{ section: FieldBreakdownSection; originScore: number }> = [];
  const numericSummaries: NumericFieldSummary[] = [];
  const arrayStats: ArrayFieldStat[] = [];

  const registerField = (
    field: FieldDefinition,
    rawValues: unknown[],
    totalUniverse: number,
    universe: BreakdownUniverse,
    source: BreakdownSource,
    parentArrayName?: string
  ) => {
    const fieldType = String(field.type || 'string').toLowerCase();
    if (fieldType === 'number') {
      const summary = buildNumericSummary({ field, rawValues, universe, source, parentArrayName });
      if (summary) numericSummaries.push(summary);
      return;
    }
    if (fieldType === 'date' || fieldType === 'object' || fieldType === 'array') return;

    const section = buildCategoricalSection({ field, rawValues, totalUniverse, universe, source, parentArrayName });
    if (!section) return;

    const basePriority = getOriginPriority(field.name);
    const rootBonus = source === 'entry' ? 10 : source === 'array_entry_item' ? 5 : 0;
    const originScore = basePriority > 0 && universe === 'received' ? basePriority + rootBonus : 0;
    candidates.push({ section, originScore });
  };

  // 1. Campos de entrada sobre receivedEntries
  for (const field of entryFields) {
    if (field.type === 'array') {
      let entriesWithItems = 0;
      let totalItems = 0;
      let maxItemsInEntry = 0;
      const flatReceivedItems: Record<string, unknown>[] = [];

      for (const entry of receivedEntries) {
        const arr = entry.entryPayload?.[field.name];
        if (Array.isArray(arr) && arr.length > 0) {
          entriesWithItems += 1;
          totalItems += arr.length;
          if (arr.length > maxItemsInEntry) maxItemsInEntry = arr.length;
          for (const item of arr) {
            if (item && typeof item === 'object' && !Array.isArray(item)) {
              flatReceivedItems.push(item as Record<string, unknown>);
            }
          }
        }
      }

      if (receivedEntries.length > 0) {
        arrayStats.push({
          fieldName: field.name,
          label: field.label || field.name,
          entriesWithItems,
          totalItems,
          avgItemsPerEntry: entriesWithItems > 0 ? round1(totalItems / entriesWithItems) : 0,
          maxItemsInEntry,
        });
      }

      for (const subField of field.itemsSchema ?? []) {
        registerField(
          subField,
          flatReceivedItems.map((item) => item[subField.name]),
          flatReceivedItems.length,
          'received',
          'array_entry_item',
          field.name
        );
      }

      // Sub-campos de resolución del array sobre resolvedEntries
      if (field.resolutionItemsSchema && field.resolutionItemsSchema.length > 0) {
        const flatResolvedItems: Record<string, unknown>[] = [];
        for (const entry of resolvedEntries) {
          const merged = mergeEntryAndResolutionPayload(
            entry.entryPayload as Record<string, any>,
            entry.resolutionPayload as Record<string, any>
          );
          const resArr = entry.resolutionPayload?.[field.name];
          const sourceArr = Array.isArray(resArr) && resArr.length > 0 ? resArr : merged[field.name];
          if (Array.isArray(sourceArr)) {
            for (const item of sourceArr) {
              if (item && typeof item === 'object' && !Array.isArray(item)) {
                flatResolvedItems.push(item as Record<string, unknown>);
              }
            }
          }
        }

        for (const resSub of field.resolutionItemsSchema) {
          registerField(
            resSub,
            flatResolvedItems.map((item) => item[resSub.name]),
            flatResolvedItems.length,
            'resolved',
            'array_resolution_item',
            field.name
          );
        }
      }
      continue;
    }

    registerField(
      field,
      receivedEntries.map((e) => e.entryPayload?.[field.name]),
      receivedEntries.length,
      'received',
      'entry'
    );
  }

  // 2. Campos de resolución de nivel raíz sobre resolvedEntries
  const entryArrayNames = new Set(entryFields.filter((f) => f.type === 'array').map((f) => f.name));
  for (const field of resFields) {
    if (field.type === 'array') {
      if (entryArrayNames.has(field.name)) continue; // ya perfilado arriba
      const flatResItems: Record<string, unknown>[] = [];
      for (const entry of resolvedEntries) {
        const arr = entry.resolutionPayload?.[field.name];
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (item && typeof item === 'object' && !Array.isArray(item)) {
              flatResItems.push(item as Record<string, unknown>);
            }
          }
        }
      }
      for (const sub of field.itemsSchema ?? []) {
        registerField(
          sub,
          flatResItems.map((item) => item[sub.name]),
          flatResItems.length,
          'resolved',
          'array_resolution_item',
          field.name
        );
      }
      continue;
    }

    registerField(
      field,
      resolvedEntries.map((e) => e.resolutionPayload?.[field.name]),
      resolvedEntries.length,
      'resolved',
      'resolution'
    );
  }

  // Promover el mejor campo de origen a originBreakdown
  let bestOriginIdx = -1;
  let bestOriginScore = 0;
  candidates.forEach((c, idx) => {
    if (c.originScore > bestOriginScore) {
      bestOriginScore = c.originScore;
      bestOriginIdx = idx;
    }
  });

  const originBreakdown = bestOriginIdx >= 0 ? candidates[bestOriginIdx].section : null;
  const fieldBreakdowns = candidates
    .filter((_, idx) => idx !== bestOriginIdx)
    .map((c) => c.section)
    .slice(0, MAX_FIELD_BREAKDOWNS);

  return {
    originBreakdown,
    fieldBreakdowns,
    numericSummaries: numericSummaries.slice(0, MAX_NUMERIC_SUMMARIES),
    arrayStats,
  };
}

function buildExecutiveNarrative(params: {
  formTitle: string;
  period: ParsedReportPeriod;
  kpis: FormAnalyticalReportResponse['kpis'];
  analysts: AnalystMetric[];
  slaDistribution: SlaBucketMetric[];
  originBreakdown: FieldBreakdownSection | null;
  fieldBreakdowns: FieldBreakdownSection[];
  stalePending: FormAnalyticalReportResponse['stalePending'];
}): FormAnalyticalReportResponse['narrative'] {
  const { formTitle, period, kpis, analysts, slaDistribution, originBreakdown, fieldBreakdowns, stalePending } =
    params;
  const highlights: NarrativeHighlight[] = [];

  if (kpis.received === 0 && kpis.resolved === 0) {
    const headline = `Sin actividad registrada en ${period.label} para ${formTitle}.`;
    const paragraphs = [
      `Durante ${period.label} no se registraron nuevas solicitudes ni resoluciones en el formulario «${formTitle}».`,
    ];
    if (kpis.pendingBacklogTotal > 0) {
      paragraphs.push(
        `Sin embargo, al corte del período permanecen ${kpis.pendingBacklogTotal} solicitudes pendientes acumuladas de períodos anteriores` +
          (stalePending.oldestAgeHours !== null
            ? `, la más antigua con ${formatDurationEs(stalePending.oldestAgeHours)} de espera.`
            : '.')
      );
      highlights.push({
        tone: 'warn',
        text: `${kpis.pendingBacklogTotal} solicitudes pendientes acumuladas de períodos anteriores.`,
      });
    } else {
      paragraphs.push('No existen solicitudes pendientes acumuladas al corte de este período.');
      highlights.push({ tone: 'info', text: 'Bandeja sin rezagos acumulados al cierre del período.' });
    }
    return { headline, paragraphs, highlights };
  }

  const deltaClause =
    kpis.receivedDeltaPct !== null
      ? ` (${kpis.receivedDeltaPct >= 0 ? '+' : ''}${kpis.receivedDeltaPct}% frente a ${period.previousLabel})`
      : '';
  const headline = `${period.label}: ${kpis.received} solicitudes recibidas${deltaClause} y ${kpis.resolved} resueltas.`;

  const paragraphs: string[] = [];

  // Párrafo 1: Volumen, variación y saldo pendiente
  let p1 = `Durante ${period.label}, el formulario «${formTitle}» registró ${kpis.received} solicitudes nuevas`;
  if (kpis.receivedDeltaPct !== null) {
    const dir = kpis.receivedDeltaPct > 0 ? 'un incremento' : kpis.receivedDeltaPct < 0 ? 'una reducción' : 'estabilidad';
    p1 += `, lo que representa ${dir} de ${Math.abs(kpis.receivedDeltaPct)}% respecto a ${period.previousLabel} (${kpis.receivedPrevious}).`;
  } else {
    p1 += '.';
  }
  p1 += ` En el mismo período se resolvieron ${kpis.resolved} solicitudes`;
  if (kpis.approvalRatePct !== null) {
    p1 += ` con una tasa de aprobación del ${kpis.approvalRatePct}%`;
  }
  p1 += `. Al corte del período quedan ${kpis.pendingBacklogTotal} solicitudes pendientes`;
  if (kpis.pendingBacklogPrior > 0) {
    p1 += ` (${kpis.pendingBacklogPrior} heredadas de períodos anteriores y ${kpis.cohortPending} ingresadas en este período).`;
  } else {
    p1 += '.';
  }
  paragraphs.push(p1);

  // Párrafo 2: Equipo y tiempos de respuesta
  if (analysts.length > 0 && kpis.resolved > 0) {
    const top = analysts[0];
    const fast24 = slaDistribution.find((s) => s.bucket === '<24h');
    let p2 = `La atención fue ejecutada por ${kpis.activeAnalystsCount > 0 ? `${kpis.activeAnalystsCount} colaborador(es) activo(s)` : 'procesos del sistema'}, destacando ${top.username} con ${top.resolvedCount} solicitudes resueltas (${top.sharePct}% del total).`;
    if (kpis.medianResponseHours !== null && kpis.avgResponseHours !== null) {
      p2 += ` El tiempo mediano de respuesta fue de ${formatDurationEs(kpis.medianResponseHours)} (promedio ${formatDurationEs(kpis.avgResponseHours)})`;
      if (fast24 && fast24.count > 0) {
        p2 += `, logrando atender el ${fast24.pct}% de los casos en menos de 24 horas.`;
      } else {
        p2 += '.';
      }
    }
    paragraphs.push(p2);

    highlights.push({
      tone: 'ok',
      text: `Mayor productividad: ${top.username} (${top.resolvedCount} resueltas · ${top.sharePct}%).`,
    });
  } else {
    paragraphs.push(`No se registraron dictámenes cerrados durante ${period.label}, por lo que aún no es posible calcular productividad de analistas ni tiempos de atención.`);
  }

  // Párrafo 3: Procedencia y desglose principal
  const insightParts: string[] = [];
  if (originBreakdown && originBreakdown.items.length > 0) {
    const topOrig = originBreakdown.items[0];
    insightParts.push(
      `En cuanto a procedencia (${originBreakdown.label}), la mayor concentración provino de ${topOrig.value} con ${topOrig.count} registros (${topOrig.pct}% de las solicitudes con dato), abarcando ${originBreakdown.distinctValues} valor(es) distinto(s).`
    );
    highlights.push({
      tone: 'info',
      text: `Principal origen (${originBreakdown.label}): ${topOrig.value} (${topOrig.pct}%).`,
    });
  }
  const keyBoolOrOption = fieldBreakdowns.find(
    (b) => (b.kind === 'boolean' || b.kind === 'options') && b.items.length > 0
  );
  if (keyBoolOrOption) {
    const topVal = keyBoolOrOption.items[0];
    const baseTxt = keyBoolOrOption.universe === 'resolved' ? 'dictámenes del período' : 'solicitudes recibidas';
    insightParts.push(
      `En el desglose de «${keyBoolOrOption.label}» (sobre ${baseTxt}), predominó «${topVal.value}» con ${topVal.count} registros (${topVal.pct}%).`
    );
  }
  if (insightParts.length > 0) {
    paragraphs.push(insightParts.join(' '));
  }

  // Alertas operativas
  if (kpis.pendingBacklogPrior > 0) {
    highlights.push({
      tone: 'warn',
      text: `Atención: ${kpis.pendingBacklogPrior} solicitud(es) pendiente(s) provienen de períodos anteriores` +
        (stalePending.oldestAgeHours !== null ? ` (máxima espera: ${formatDurationEs(stalePending.oldestAgeHours)}).` : '.'),
    });
  } else if (kpis.pendingBacklogTotal === 0 && kpis.received > 0) {
    highlights.push({ tone: 'ok', text: 'Cero solicitudes pendientes acumuladas al corte del período.' });
  }

  if (kpis.receivedDeltaPct !== null && kpis.receivedDeltaPct >= 25) {
    highlights.push({
      tone: 'info',
      text: `Crecimiento de demanda del +${kpis.receivedDeltaPct}% frente a ${period.previousLabel}.`,
    });
  }

  return { headline, paragraphs, highlights };
}

/**
 * Construye el reporte analítico completo de un formulario individual para el período indicado.
 */
export function buildFormAnalyticalReport(params: {
  form: ReportFormMeta;
  period: ParsedReportPeriod;
  totalHistoricalEntries: number;
  receivedEntries: ReportEntryRecord[];
  resolvedEntries: ReportEntryRecord[];
  openPendingAtAsOfEntries: ReportEntryRecord[];
  prevReceivedCount: number;
  prevResolvedEntries: Array<Pick<ReportEntryRecord, 'createdAt' | 'resolvedAt'>>;
  generatedAt?: Date;
}): FormAnalyticalReportResponse {
  const {
    form,
    period,
    totalHistoricalEntries,
    receivedEntries,
    resolvedEntries,
    openPendingAtAsOfEntries,
    prevReceivedCount,
    prevResolvedEntries,
    generatedAt = new Date(),
  } = params;

  const hasValidState = form.allowedResolutionStates.includes('VALID');

  // Estados de la cohorte recibida al instante de corte asOf
  const cohortCounts = new Map<string, number>();
  let cohortResolved = 0;
  let cohortPending = 0;

  for (const entry of receivedEntries) {
    const effStatus = resolveEffectiveStatusAt(entry, period.asOf);
    cohortCounts.set(effStatus, (cohortCounts.get(effStatus) ?? 0) + 1);
    if (effStatus === 'NEW') cohortPending += 1;
    else cohortResolved += 1;
  }

  // Estados de las resoluciones cerradas en el período
  const resCounts = new Map<string, number>();
  const responseHours: number[] = [];
  for (const entry of resolvedEntries) {
    resCounts.set(entry.status, (resCounts.get(entry.status) ?? 0) + 1);
    const h = calcResponseHours(entry);
    if (h !== null) responseHours.push(h);
  }
  responseHours.sort((a, b) => a - b);

  const prevResponseHours = prevResolvedEntries
    .map((e) => calcResponseHours(e))
    .filter((h): h is number => h !== null);

  const pendingBacklogPrior = openPendingAtAsOfEntries.filter(
    (e) => e.createdAt.getTime() < period.start.getTime()
  ).length;

  const analysts = computeAnalysts(resolvedEntries, hasValidState);
  const activeAnalystsCount = analysts.filter((a) => a.userId !== null).length;

  const validResolvedCount = resCounts.get('VALID') ?? 0;
  const kpis: FormAnalyticalReportResponse['kpis'] = {
    received: receivedEntries.length,
    receivedPrevious: prevReceivedCount,
    receivedDeltaPct: calcDeltaPct(receivedEntries.length, prevReceivedCount),
    resolved: resolvedEntries.length,
    resolvedPrevious: prevResolvedEntries.length,
    resolvedDeltaPct: calcDeltaPct(resolvedEntries.length, prevResolvedEntries.length),
    cohortResolved,
    cohortPending,
    pendingBacklogTotal: openPendingAtAsOfEntries.length,
    pendingBacklogPrior,
    resolutionRatePct: receivedEntries.length > 0 ? calcPct(cohortResolved, receivedEntries.length) : null,
    approvalRatePct: hasValidState && resolvedEntries.length > 0 ? calcPct(validResolvedCount, resolvedEntries.length) : null,
    byResolutionStatus: buildStatusBreakdown(resCounts, resolvedEntries.length, form.allowedResolutionStates),
    byCohortStatus: buildStatusBreakdown(cohortCounts, receivedEntries.length, ['NEW', ...form.allowedResolutionStates]),
    avgResponseHours: calcAvg(responseHours),
    medianResponseHours: calcMedian(responseHours),
    p90ResponseHours: calcPercentile(responseHours, 90),
    maxResponseHours: responseHours.length > 0 ? round1(responseHours[responseHours.length - 1]) : null,
    avgResponseHoursPrevious: calcAvg(prevResponseHours),
    activeAnalystsCount,
  };

  const timeline = computeTimeline(period, receivedEntries, resolvedEntries);
  const slaDistribution = computeSlaDistribution(responseHours);
  const stalePending = computeStalePending(openPendingAtAsOfEntries, period);
  const { originBreakdown, fieldBreakdowns, numericSummaries, arrayStats } = computeFieldProfiles({
    form,
    receivedEntries,
    resolvedEntries,
  });
  const narrative = buildExecutiveNarrative({
    formTitle: form.title,
    period,
    kpis,
    analysts,
    slaDistribution,
    originBreakdown,
    fieldBreakdowns,
    stalePending,
  });

  return {
    schemaVersion: 1,
    generatedAt: generatedAt.toISOString(),
    form: {
      id: form.id,
      slug: form.slug,
      title: form.title,
      folderId: form.folderId,
      folderName: form.folderName,
      allowedResolutionStates: form.allowedResolutionStates,
      totalHistoricalEntries,
    },
    period: formatPeriodMeta(period),
    kpis,
    narrative,
    timeline,
    analysts,
    slaDistribution,
    stalePending,
    originBreakdown,
    fieldBreakdowns,
    numericSummaries,
    arrayStats,
  };
}

/**
 * Construye la vista consolidada global de reportes de todos los formularios visibles.
 */
export function buildFormsOverviewReport(params: {
  period: ParsedReportPeriod;
  forms: ReportFormMeta[];
  receivedEntries: ReportEntryRecord[];
  resolvedEntries: ReportEntryRecord[];
  openPendingAtAsOfEntries: ReportEntryRecord[];
  prevReceivedByForm: Map<string, number>;
  prevResolvedCount: number;
  generatedAt?: Date;
}): FormsReportsOverviewResponse {
  const {
    period,
    forms,
    receivedEntries,
    resolvedEntries,
    openPendingAtAsOfEntries,
    prevReceivedByForm,
    prevResolvedCount,
    generatedAt = new Date(),
  } = params;

  const receivedByForm = new Map<string, ReportEntryRecord[]>();
  const resolvedByForm = new Map<string, ReportEntryRecord[]>();
  const pendingByForm = new Map<string, ReportEntryRecord[]>();

  for (const e of receivedEntries) {
    const list = receivedByForm.get(e.formId) ?? [];
    list.push(e);
    receivedByForm.set(e.formId, list);
  }
  for (const e of resolvedEntries) {
    const list = resolvedByForm.get(e.formId) ?? [];
    list.push(e);
    resolvedByForm.set(e.formId, list);
  }
  for (const e of openPendingAtAsOfEntries) {
    const list = pendingByForm.get(e.formId) ?? [];
    list.push(e);
    pendingByForm.set(e.formId, list);
  }

  let cohortResolvedGlobal = 0;
  for (const e of receivedEntries) {
    if (resolveEffectiveStatusAt(e, period.asOf) !== 'NEW') cohortResolvedGlobal += 1;
  }

  const allResponseHours = resolvedEntries
    .map((e) => calcResponseHours(e))
    .filter((h): h is number => h !== null)
    .sort((a, b) => a - b);

  const formSummaries: FormOverviewSummaryItem[] = forms
    .map((form) => {
      const fRec = receivedByForm.get(form.id) ?? [];
      const fRes = resolvedByForm.get(form.id) ?? [];
      const fPen = pendingByForm.get(form.id) ?? [];
      const prevRec = prevReceivedByForm.get(form.id) ?? 0;

      const byResolutionStatus: Record<string, number> = {};
      const hours: number[] = [];
      for (const e of fRes) {
        byResolutionStatus[e.status] = (byResolutionStatus[e.status] ?? 0) + 1;
        const h = calcResponseHours(e);
        if (h !== null) hours.push(h);
      }
      hours.sort((a, b) => a - b);

      const hasValid = form.allowedResolutionStates.includes('VALID');
      const analysts = computeAnalysts(fRes, hasValid);
      const topAnalyst =
        analysts.length > 0 ? { username: analysts[0].username, count: analysts[0].resolvedCount } : null;

      const { originBreakdown } = computeFieldProfiles({
        form,
        receivedEntries: fRec,
        resolvedEntries: [],
      });
      const topOrigin =
        originBreakdown && originBreakdown.items.length > 0
          ? {
              fieldLabel: originBreakdown.label,
              value: originBreakdown.items[0].value,
              count: originBreakdown.items[0].count,
            }
          : null;

      return {
        id: form.id,
        slug: form.slug,
        title: form.title,
        folderId: form.folderId,
        folderName: form.folderName,
        received: fRec.length,
        receivedDeltaPct: calcDeltaPct(fRec.length, prevRec),
        resolved: fRes.length,
        pendingBacklog: fPen.length,
        approvalRatePct: hasValid && fRes.length > 0 ? calcPct(byResolutionStatus.VALID ?? 0, fRes.length) : null,
        medianResponseHours: calcMedian(hours),
        byResolutionStatus,
        topAnalyst,
        topOrigin,
      };
    })
    .sort((a, b) => b.received - a.received || b.resolved - a.resolved || a.title.localeCompare(b.title, 'es'));

  // Ranking global de colaboradores sumando todos los formularios visibles
  const analystMap = new Map<
    string,
    { userId: string | null; username: string; resolvedCount: number; formIds: Set<string>; hours: number[] }
  >();
  for (const e of resolvedEntries) {
    const userId = e.resolvedBy?.id ?? e.resolvedById ?? null;
    const key = userId ?? '__system__';
    const username = e.resolvedBy?.username || 'Sistema / Sin asignar';
    let item = analystMap.get(key);
    if (!item) {
      item = { userId, username, resolvedCount: 0, formIds: new Set(), hours: [] };
      analystMap.set(key, item);
    }
    item.resolvedCount += 1;
    item.formIds.add(e.formId);
    const h = calcResponseHours(e);
    if (h !== null) item.hours.push(h);
  }

  const analystsGlobal: GlobalAnalystSummary[] = Array.from(analystMap.values())
    .map((item) => {
      const sortedH = [...item.hours].sort((a, b) => a - b);
      return {
        userId: item.userId,
        username: item.username,
        resolvedCount: item.resolvedCount,
        formsWorked: item.formIds.size,
        sharePct: calcPct(item.resolvedCount, resolvedEntries.length),
        medianResponseHours: calcMedian(sortedH),
      };
    })
    .sort((a, b) => b.resolvedCount - a.resolvedCount || a.username.localeCompare(b.username, 'es'));

  const totalPrevReceived = Array.from(prevReceivedByForm.values()).reduce((acc, v) => acc + v, 0);
  const activeFormsCount = formSummaries.filter((f) => f.received > 0 || f.resolved > 0).length;

  return {
    generatedAt: generatedAt.toISOString(),
    period: formatPeriodMeta(period),
    totals: {
      formsCount: forms.length,
      activeFormsCount,
      received: receivedEntries.length,
      receivedPrevious: totalPrevReceived,
      receivedDeltaPct: calcDeltaPct(receivedEntries.length, totalPrevReceived),
      resolved: resolvedEntries.length,
      resolvedPrevious: prevResolvedCount,
      resolvedDeltaPct: calcDeltaPct(resolvedEntries.length, prevResolvedCount),
      pendingBacklog: openPendingAtAsOfEntries.length,
      resolutionRatePct: receivedEntries.length > 0 ? calcPct(cohortResolvedGlobal, receivedEntries.length) : null,
      medianResponseHours: calcMedian(allResponseHours),
    },
    forms: formSummaries,
    analystsGlobal,
  };
}
