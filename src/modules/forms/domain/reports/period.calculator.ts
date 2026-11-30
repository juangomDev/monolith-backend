import { AppError } from '../../../../core/domain/errors/app-error.js';
import type { FormEntryEntity } from '../form.entity.js';
import type {
  ParsedReportPeriod,
  ReportPeriodMeta,
  ReportPeriodType,
  TimelineBucket,
} from './report.types.js';

const MONTHS_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
] as const;

const MONTHS_SHORT_ES = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
] as const;

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computeDeltaPct(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? 100 : null;
  return round2(((current - previous) / previous) * 100);
}

export function parseReportPeriod(
  rawType?: string,
  rawPeriod?: string,
  now = new Date()
): ParsedReportPeriod {
  const type: ReportPeriodType = rawType === 'year' ? 'year' : 'month';

  if (type === 'year') {
    const yearStr = rawPeriod?.trim() || String(now.getUTCFullYear());
    if (!/^\d{4}$/.test(yearStr)) {
      throw AppError.badRequest('Formato de año inválido. Use YYYY (ej. 2026).', 'INVALID_PERIOD');
    }
    const year = Number(yearStr);
    const start = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
    const end = new Date(Date.UTC(year + 1, 0, 1, 0, 0, 0, 0));
    const prevStart = new Date(Date.UTC(year - 1, 0, 1, 0, 0, 0, 0));
    const isClosed = now.getTime() >= end.getTime();
    return {
      type: 'year',
      value: yearStr,
      label: `Año ${yearStr}`,
      start,
      end,
      asOf: isClosed ? new Date(end.getTime() - 1) : now,
      isClosed,
      previousValue: String(year - 1),
      previousLabel: `Año ${year - 1}`,
      prevStart,
      prevEnd: start,
    };
  }

  const defaultMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const periodStr = rawPeriod?.trim() || defaultMonth;
  const match = periodStr.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!match) {
    throw AppError.badRequest('Formato de período mensual inválido. Use YYYY-MM.', 'INVALID_PERIOD');
  }

  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const start = new Date(Date.UTC(year, monthIdx, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, monthIdx + 1, 1, 0, 0, 0, 0));
  const prevYear = monthIdx === 0 ? year - 1 : year;
  const prevMonthIdx = monthIdx === 0 ? 11 : monthIdx - 1;
  const prevStart = new Date(Date.UTC(prevYear, prevMonthIdx, 1, 0, 0, 0, 0));
  const isClosed = now.getTime() >= end.getTime();

  return {
    type: 'month',
    value: periodStr,
    label: `${MONTHS_ES[monthIdx]} ${year}`,
    start,
    end,
    asOf: isClosed ? new Date(end.getTime() - 1) : now,
    isClosed,
    previousValue: `${prevYear}-${String(prevMonthIdx + 1).padStart(2, '0')}`,
    previousLabel: `${MONTHS_ES[prevMonthIdx]} ${prevYear}`,
    prevStart,
    prevEnd: start,
  };
}

export function toPeriodMeta(p: ParsedReportPeriod): ReportPeriodMeta {
  return {
    type: p.type,
    value: p.value,
    label: p.label,
    start: p.start.toISOString(),
    end: p.end.toISOString(),
    asOf: p.asOf.toISOString(),
    isClosed: p.isClosed,
    previousValue: p.previousValue,
    previousLabel: p.previousLabel,
  };
}

export function buildTimeline(period: ParsedReportPeriod, entries: FormEntryEntity[]) {
  const granularity: 'day' | 'month' = period.type === 'year' ? 'month' : 'day';
  const buckets: TimelineBucket[] = [];
  const indexByKey = new Map<string, TimelineBucket>();

  if (granularity === 'month') {
    const year = period.start.getUTCFullYear();
    for (let m = 0; m < 12; m++) {
      const key = `${year}-${String(m + 1).padStart(2, '0')}`;
      const b: TimelineBucket = { key, label: MONTHS_SHORT_ES[m], received: 0, resolved: 0 };
      buckets.push(b);
      indexByKey.set(key, b);
    }
  } else {
    const cursor = new Date(period.start);
    while (cursor < period.end) {
      const key = cursor.toISOString().slice(0, 10);
      const day = String(cursor.getUTCDate()).padStart(2, '0');
      const b: TimelineBucket = { key, label: day, received: 0, resolved: 0 };
      buckets.push(b);
      indexByKey.set(key, b);
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  }

  for (const e of entries) {
    if (e.createdAt >= period.start && e.createdAt < period.end) {
      const k = granularity === 'month' ? e.createdAt.toISOString().slice(0, 7) : e.createdAt.toISOString().slice(0, 10);
      const b = indexByKey.get(k);
      if (b) b.received += 1;
    }
    if (e.resolvedAt && e.resolvedAt >= period.start && e.resolvedAt < period.end) {
      const k = granularity === 'month' ? e.resolvedAt.toISOString().slice(0, 7) : e.resolvedAt.toISOString().slice(0, 10);
      const b = indexByKey.get(k);
      if (b) b.resolved += 1;
    }
  }

  let peakRec: { key: string; label: string; count: number } | null = null;
  let peakRes: { key: string; label: string; count: number } | null = null;
  for (const b of buckets) {
    if (b.received > 0 && (!peakRec || b.received > peakRec.count)) {
      peakRec = { key: b.key, label: b.label, count: b.received };
    }
    if (b.resolved > 0 && (!peakRes || b.resolved > peakRes.count)) {
      peakRes = { key: b.key, label: b.label, count: b.resolved };
    }
  }

  return { granularity, buckets, peakReceivedBucket: peakRec, peakResolvedBucket: peakRes };
}
