import type { FormDefinitionEntity, FormEntryEntity } from '../form.entity.js';
import { computeFieldBreakdowns } from './field-breakdown.calculator.js';
import { buildTimeline, toPeriodMeta } from './period.calculator.js';
import type {
  FormAnalyticalReportResponse,
  NarrativeHighlight,
  ParsedReportPeriod,
} from './report.types.js';
import { computeSlaAndAnalysts } from './sla-analyst.calculator.js';

export function buildFormAnalyticalReport(
  form: FormDefinitionEntity,
  allEntries: FormEntryEntity[],
  period: ParsedReportPeriod,
  generatedAt = new Date()
): FormAnalyticalReportResponse {
  const sla = computeSlaAndAnalysts(period, allEntries);
  const timeline = buildTimeline(period, allEntries);
  const breakdowns = computeFieldBreakdowns(
    form.entryFieldsSchema,
    form.resolutionFieldsSchema,
    sla.receivedCurrent,
    sla.resolvedCurrent
  );

  const highlights: NarrativeHighlight[] = [];
  if (sla.kpis.received === 0) {
    highlights.push({ tone: 'info', text: `No se registraron entradas durante ${period.label}.` });
  } else {
    highlights.push({
      tone: 'ok',
      text: `Se recibieron ${sla.kpis.received} solicitudes y se resolvieron ${sla.kpis.resolved} en ${period.label}.`,
    });
  }
  if (sla.kpis.pendingBacklogTotal > 0) {
    highlights.push({
      tone: 'warn',
      text: `Existen ${sla.kpis.pendingBacklogTotal} solicitudes pendientes en bandeja.`,
    });
  }
  if (sla.analysts[0]) {
    highlights.push({
      tone: 'info',
      text: `Mayor productividad: ${sla.analysts[0].username} (${sla.analysts[0].resolvedCount} resoluciones).`,
    });
  }

  const headline = `${form.title} — ${period.label}: ${sla.kpis.received} recibidas, ${sla.kpis.resolved} resueltas`;
  const paragraphs = [
    `Durante ${period.label} el formulario "${form.title}" registró ${sla.kpis.received} solicitudes nuevas y ${sla.kpis.resolved} resoluciones completadas.`,
    sla.kpis.avgResponseHours !== null
      ? `El tiempo promedio de respuesta fue de ${sla.kpis.avgResponseHours} horas (mediana: ${sla.kpis.medianResponseHours} h).`
      : 'Aún no hay resoluciones en el período para calcular tiempos de respuesta.',
  ];

  return {
    schemaVersion: 1,
    generatedAt: generatedAt.toISOString(),
    form: {
      id: form.id,
      slug: form.slug,
      title: form.title,
      folderId: form.folderId,
      folderName: form.folderName ?? null,
      allowedResolutionStates: form.allowedResolutionStates,
      totalHistoricalEntries: allEntries.length,
    },
    period: toPeriodMeta(period),
    kpis: sla.kpis,
    narrative: { headline, paragraphs, highlights },
    timeline,
    analysts: sla.analysts,
    slaDistribution: sla.slaDistribution,
    stalePending: sla.stalePending,
    originBreakdown: breakdowns.originBreakdown,
    fieldBreakdowns: breakdowns.fieldBreakdowns,
    numericSummaries: breakdowns.numericSummaries,
    arrayStats: breakdowns.arrayStats,
  };
}
