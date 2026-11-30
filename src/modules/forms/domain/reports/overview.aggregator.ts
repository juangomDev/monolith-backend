import type { FormDefinitionEntity, FormEntryEntity } from '../form.entity.js';
import { buildFormAnalyticalReport } from './narrative.builder.js';
import { computeDeltaPct, round2, toPeriodMeta } from './period.calculator.js';
import type {
  FormOverviewSummaryItem,
  FormsReportsOverviewResponse,
  GlobalAnalystSummary,
  ParsedReportPeriod,
} from './report.types.js';
import { medianOf, responseHoursOf } from './sla-analyst.calculator.js';

export function buildFormsOverviewReport(
  forms: FormDefinitionEntity[],
  allEntries: FormEntryEntity[],
  period: ParsedReportPeriod,
  generatedAt = new Date()
): FormsReportsOverviewResponse {
  const entriesByForm = new Map<string, FormEntryEntity[]>();
  for (const entry of allEntries) {
    const list = entriesByForm.get(entry.formId) ?? [];
    list.push(entry);
    entriesByForm.set(entry.formId, list);
  }

  const formSummaries: FormOverviewSummaryItem[] = [];
  let totalReceived = 0;
  let totalReceivedPrev = 0;
  let totalResolved = 0;
  let totalResolvedPrev = 0;
  let totalPending = 0;
  let activeFormsCount = 0;
  const globalHours: number[] = [];

  const analystGlobalMap = new Map<
    string,
    { userId: string | null; username: string; count: number; forms: Set<string>; hours: number[] }
  >();

  for (const form of forms) {
    const entries = entriesByForm.get(form.id) ?? [];
    const report = buildFormAnalyticalReport(form, entries, period, generatedAt);
    const k = report.kpis;

    if (k.received > 0 || k.resolved > 0) activeFormsCount += 1;
    totalReceived += k.received;
    totalReceivedPrev += k.receivedPrevious;
    totalResolved += k.resolved;
    totalResolvedPrev += k.resolvedPrevious;
    totalPending += k.pendingBacklogTotal;

    for (const e of entries) {
      if (e.resolvedAt && e.resolvedAt >= period.start && e.resolvedAt < period.end) {
        const h = responseHoursOf(e);
        if (h !== null) globalHours.push(h);
        const key = e.resolvedById ?? 'system';
        let acc = analystGlobalMap.get(key);
        if (!acc) {
          acc = {
            userId: e.resolvedById,
            username: e.resolvedBy?.username ?? 'Sistema / API',
            count: 0,
            forms: new Set(),
            hours: [],
          };
          analystGlobalMap.set(key, acc);
        }
        acc.count += 1;
        acc.forms.add(form.id);
        if (h !== null) acc.hours.push(h);
      }
    }

    const byResolutionStatus: Record<string, number> = {};
    for (const item of k.byResolutionStatus) {
      byResolutionStatus[item.status] = item.count;
    }

    formSummaries.push({
      id: form.id,
      slug: form.slug,
      title: form.title,
      folderId: form.folderId,
      folderName: form.folderName ?? null,
      received: k.received,
      receivedDeltaPct: k.receivedDeltaPct,
      resolved: k.resolved,
      pendingBacklog: k.pendingBacklogTotal,
      approvalRatePct: k.approvalRatePct,
      medianResponseHours: k.medianResponseHours,
      byResolutionStatus,
      topAnalyst: report.analysts[0]
        ? { username: report.analysts[0].username, count: report.analysts[0].resolvedCount }
        : null,
      topOrigin:
        report.originBreakdown && report.originBreakdown.items[0]
          ? {
              fieldLabel: report.originBreakdown.label,
              value: report.originBreakdown.items[0].value,
              count: report.originBreakdown.items[0].count,
            }
          : null,
    });
  }

  const analystsGlobal: GlobalAnalystSummary[] = Array.from(analystGlobalMap.values())
    .map((a) => ({
      userId: a.userId,
      username: a.username,
      resolvedCount: a.count,
      formsWorked: a.forms.size,
      sharePct: totalResolved > 0 ? round2((a.count / totalResolved) * 100) : 0,
      medianResponseHours: medianOf(a.hours),
    }))
    .sort((a, b) => b.resolvedCount - a.resolvedCount);

  return {
    generatedAt: generatedAt.toISOString(),
    period: toPeriodMeta(period),
    totals: {
      formsCount: forms.length,
      activeFormsCount,
      received: totalReceived,
      receivedPrevious: totalReceivedPrev,
      receivedDeltaPct: computeDeltaPct(totalReceived, totalReceivedPrev),
      resolved: totalResolved,
      resolvedPrevious: totalResolvedPrev,
      resolvedDeltaPct: computeDeltaPct(totalResolved, totalResolvedPrev),
      pendingBacklog: totalPending,
      resolutionRatePct: totalReceived > 0 ? round2((totalResolved / totalReceived) * 100) : null,
      medianResponseHours: medianOf(globalHours),
    },
    forms: formSummaries,
    analystsGlobal,
  };
}
