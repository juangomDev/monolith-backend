import type { FormEntryEntity } from '../form.entity.js';
import { computeDeltaPct, round2 } from './period.calculator.js';
import type {
  AnalystMetric,
  ParsedReportPeriod,
  SlaBucketKey,
  SlaBucketMetric,
  StalePendingItem,
  StatusCountItem,
} from './report.types.js';

const APPROVAL_STATUSES = new Set(['VALID', 'APPROVED', 'APROBADO', 'COMPLETADO', 'ACEPTADO']);

export function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * (sorted.length - 1))));
  return round2(sorted[idx]);
}

export function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const val = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  return round2(val);
}

export function responseHoursOf(entry: FormEntryEntity): number | null {
  if (!entry.resolvedAt) return null;
  const diffMs = entry.resolvedAt.getTime() - entry.createdAt.getTime();
  return diffMs >= 0 ? diffMs / 3_600_000 : 0;
}

function buildStatusCounts(entries: FormEntryEntity[]): StatusCountItem[] {
  const counts = new Map<string, number>();
  for (const e of entries) {
    counts.set(e.status, (counts.get(e.status) ?? 0) + 1);
  }
  const total = entries.length || 1;
  return Array.from(counts.entries())
    .map(([status, count]) => ({ status, count, pct: round2((count / total) * 100) }))
    .sort((a, b) => b.count - a.count);
}

export function computeSlaAndAnalysts(period: ParsedReportPeriod, allEntries: FormEntryEntity[]) {
  const receivedCurrent = allEntries.filter(
    (e) => e.createdAt >= period.start && e.createdAt < period.end
  );
  const receivedPrev = allEntries.filter(
    (e) => e.createdAt >= period.prevStart && e.createdAt < period.prevEnd
  );
  const resolvedCurrent = allEntries.filter(
    (e) => e.resolvedAt && e.resolvedAt >= period.start && e.resolvedAt < period.end
  );
  const resolvedPrev = allEntries.filter(
    (e) => e.resolvedAt && e.resolvedAt >= period.prevStart && e.resolvedAt < period.prevEnd
  );

  const cohortResolved = receivedCurrent.filter((e) => e.status !== 'NEW').length;
  const cohortPending = receivedCurrent.length - cohortResolved;
  const pendingBacklog = allEntries.filter(
    (e) => e.createdAt < period.end && (!e.resolvedAt || e.resolvedAt >= period.end)
  );
  const pendingBacklogPrior = pendingBacklog.filter((e) => e.createdAt < period.start).length;

  const hoursList = resolvedCurrent
    .map(responseHoursOf)
    .filter((h): h is number => h !== null)
    .sort((a, b) => a - b);
  const prevHoursList = resolvedPrev
    .map(responseHoursOf)
    .filter((h): h is number => h !== null);

  const avgResponseHours =
    hoursList.length > 0 ? round2(hoursList.reduce((a, b) => a + b, 0) / hoursList.length) : null;
  const avgResponseHoursPrevious =
    prevHoursList.length > 0
      ? round2(prevHoursList.reduce((a, b) => a + b, 0) / prevHoursList.length)
      : null;

  const approvedCount = resolvedCurrent.filter((e) =>
    APPROVAL_STATUSES.has(e.status.toUpperCase())
  ).length;
  const approvalRatePct =
    resolvedCurrent.length > 0 ? round2((approvedCount / resolvedCurrent.length) * 100) : null;
  const resolutionRatePct =
    receivedCurrent.length > 0 ? round2((cohortResolved / receivedCurrent.length) * 100) : null;

  // SLA Buckets
  const bucketCounts: Record<SlaBucketKey, number> = { '<24h': 0, '1-3d': 0, '3-7d': 0, '>7d': 0 };
  for (const h of hoursList) {
    if (h < 24) bucketCounts['<24h'] += 1;
    else if (h < 72) bucketCounts['1-3d'] += 1;
    else if (h < 168) bucketCounts['3-7d'] += 1;
    else bucketCounts['>7d'] += 1;
  }
  const slaLabels: Record<SlaBucketKey, string> = {
    '<24h': 'Menos de 24 horas',
    '1-3d': '1 a 3 días',
    '3-7d': '3 a 7 días',
    '>7d': 'Más de 7 días',
  };
  const slaTotal = hoursList.length || 1;
  const slaDistribution: SlaBucketMetric[] = (['<24h', '1-3d', '3-7d', '>7d'] as SlaBucketKey[]).map(
    (bucket) => ({
      bucket,
      label: slaLabels[bucket],
      count: bucketCounts[bucket],
      pct: hoursList.length > 0 ? round2((bucketCounts[bucket] / slaTotal) * 100) : 0,
    })
  );

  // Analistas
  const analystMap = new Map<
    string,
    { userId: string | null; username: string; byStatus: Record<string, number>; hours: number[]; count: number; approved: number }
  >();
  for (const e of resolvedCurrent) {
    const key = e.resolvedById ?? 'system';
    const username = e.resolvedBy?.username ?? 'Sistema / API';
    let acc = analystMap.get(key);
    if (!acc) {
      acc = { userId: e.resolvedById, username, byStatus: {}, hours: [], count: 0, approved: 0 };
      analystMap.set(key, acc);
    }
    acc.count += 1;
    acc.byStatus[e.status] = (acc.byStatus[e.status] ?? 0) + 1;
    if (APPROVAL_STATUSES.has(e.status.toUpperCase())) acc.approved += 1;
    const h = responseHoursOf(e);
    if (h !== null) acc.hours.push(h);
  }

  const analysts: AnalystMetric[] = Array.from(analystMap.values())
    .map((a) => ({
      userId: a.userId,
      username: a.username,
      resolvedCount: a.count,
      sharePct: resolvedCurrent.length > 0 ? round2((a.count / resolvedCurrent.length) * 100) : 0,
      byStatus: a.byStatus,
      approvalRatePct: a.count > 0 ? round2((a.approved / a.count) * 100) : null,
      avgResponseHours: a.hours.length > 0 ? round2(a.hours.reduce((x, y) => x + y, 0) / a.hours.length) : null,
      medianResponseHours: medianOf(a.hours),
    }))
    .sort((a, b) => b.resolvedCount - a.resolvedCount);

  // Stale Pending
  const staleItems: StalePendingItem[] = pendingBacklog
    .map((e) => {
      const ageHours = round2(Math.max(0, (period.asOf.getTime() - e.createdAt.getTime()) / 3_600_000));
      const preview = Object.entries(e.entryPayload ?? {})
        .slice(0, 2)
        .map(([k, v]) => `${k}: ${String(v ?? '')}`)
        .join(' · ');
      return {
        id: e.id,
        createdAt: e.createdAt.toISOString(),
        ageHours,
        summary: preview || e.id.slice(0, 8),
        fromPriorPeriod: e.createdAt < period.start,
      };
    })
    .sort((a, b) => b.ageHours - a.ageHours)
    .slice(0, 15);

  return {
    receivedCurrent,
    resolvedCurrent,
    kpis: {
      received: receivedCurrent.length,
      receivedPrevious: receivedPrev.length,
      receivedDeltaPct: computeDeltaPct(receivedCurrent.length, receivedPrev.length),
      resolved: resolvedCurrent.length,
      resolvedPrevious: resolvedPrev.length,
      resolvedDeltaPct: computeDeltaPct(resolvedCurrent.length, resolvedPrev.length),
      cohortResolved,
      cohortPending,
      pendingBacklogTotal: pendingBacklog.length,
      pendingBacklogPrior,
      resolutionRatePct,
      approvalRatePct,
      byResolutionStatus: buildStatusCounts(resolvedCurrent),
      byCohortStatus: buildStatusCounts(receivedCurrent),
      avgResponseHours,
      medianResponseHours: medianOf(hoursList),
      p90ResponseHours: percentile(hoursList, 90),
      maxResponseHours: hoursList.length > 0 ? round2(hoursList[hoursList.length - 1]) : null,
      avgResponseHoursPrevious,
      activeAnalystsCount: analysts.length,
    },
    analysts,
    slaDistribution,
    stalePending: {
      totalPending: pendingBacklog.length,
      oldestAgeHours: staleItems[0]?.ageHours ?? null,
      items: staleItems,
    },
  };
}
