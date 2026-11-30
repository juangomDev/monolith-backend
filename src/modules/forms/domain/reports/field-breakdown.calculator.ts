import type { FieldDefinition, FormEntryEntity } from '../form.entity.js';
import { normalizeFieldsSchema } from '../form-payload.validator.js';
import { round2 } from './period.calculator.js';
import { medianOf } from './sla-analyst.calculator.js';
import type {
  ArrayFieldStat,
  BreakdownKind,
  BreakdownSource,
  BreakdownUniverse,
  FieldBreakdownSection,
  NumericFieldSummary,
} from './report.types.js';

const PII_REGEX =
  /^(nombre|nombres|apellido|apellidos|cedula|dni|rif|pasaporte|correo|email|telefono|celular|direccion|observacion|observaciones|comentario|comentarios|nota|notas|descripcion|url|link|id)$/i;

const ORIGIN_REGEX =
  /^(entidad_federal|entidad|estado_residencia|estado|provincia|departamento|region|municipio|ciudad|pais|origen)$/i;

function computeNumericSummary(
  fieldName: string,
  label: string,
  universe: BreakdownUniverse,
  source: BreakdownSource,
  values: number[]
): NumericFieldSummary | null {
  if (values.length === 0) return null;
  let min = values[0];
  let max = values[0];
  let sum = 0;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  return {
    fieldName,
    label,
    universe,
    source,
    count: values.length,
    min: round2(min),
    max: round2(max),
    avg: round2(sum / values.length),
    median: medianOf(values) ?? round2(min),
    sum: round2(sum),
  };
}

function buildCategoricalSection(
  field: FieldDefinition,
  universe: BreakdownUniverse,
  source: BreakdownSource,
  kind: BreakdownKind,
  rawValues: unknown[]
): FieldBreakdownSection | null {
  const counts = new Map<string, number>();
  let missingCount = 0;

  for (const val of rawValues) {
    if (val === undefined || val === null || String(val).trim() === '') {
      missingCount += 1;
      continue;
    }
    const label = typeof val === 'boolean' ? (val ? 'Sí' : 'No') : String(val).trim();
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }

  const totalCounted = rawValues.length - missingCount;
  if (totalCounted === 0) return null;

  const items = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([value, count]) => ({
      value,
      count,
      pct: round2((count / totalCounted) * 100),
    }));

  return {
    fieldName: field.name,
    label: field.label || field.name,
    universe,
    source,
    kind,
    totalCounted,
    missingCount,
    distinctValues: counts.size,
    items,
  };
}

export function computeFieldBreakdowns(
  entrySchemaRaw: unknown,
  resolutionSchemaRaw: unknown,
  receivedEntries: FormEntryEntity[],
  resolvedEntries: FormEntryEntity[]
) {
  const entryFields = normalizeFieldsSchema(entrySchemaRaw);
  const resFields = normalizeFieldsSchema(resolutionSchemaRaw);

  let originBreakdown: FieldBreakdownSection | null = null;
  const fieldBreakdowns: FieldBreakdownSection[] = [];
  const numericSummaries: NumericFieldSummary[] = [];
  const arrayStats: ArrayFieldStat[] = [];

  const processFieldList = (
    fields: FieldDefinition[],
    entries: FormEntryEntity[],
    universe: BreakdownUniverse,
    source: BreakdownSource
  ) => {
    for (const field of fields) {
      const values = entries.map((e) =>
        source === 'entry' ? e.entryPayload?.[field.name] : e.resolutionPayload?.[field.name]
      );

      if (field.type === 'number') {
        const nums = values
          .filter((v) => v !== null && v !== undefined && v !== '')
          .map((v) => Number(v))
          .filter((n) => Number.isFinite(n));
        const summary = computeNumericSummary(
          field.name,
          field.label || field.name,
          universe,
          source,
          nums
        );
        if (summary) numericSummaries.push(summary);
        continue;
      }

      if (field.type === 'array') {
        let entriesWithItems = 0;
        let totalItems = 0;
        let maxItemsInEntry = 0;
        for (const v of values) {
          if (Array.isArray(v) && v.length > 0) {
            entriesWithItems += 1;
            totalItems += v.length;
            if (v.length > maxItemsInEntry) maxItemsInEntry = v.length;
          }
        }
        arrayStats.push({
          fieldName: field.name,
          label: field.label || field.name,
          entriesWithItems,
          totalItems,
          avgItemsPerEntry: entriesWithItems > 0 ? round2(totalItems / entriesWithItems) : 0,
          maxItemsInEntry,
        });
        continue;
      }

      if (PII_REGEX.test(field.name)) continue;

      const isOrigin = source === 'entry' && ORIGIN_REGEX.test(field.name);
      const kind: BreakdownKind = isOrigin
        ? 'origin'
        : field.type === 'boolean'
          ? 'boolean'
          : field.options && field.options.length > 0
            ? 'options'
            : 'categorical';

      const section = buildCategoricalSection(field, universe, source, kind, values);
      if (!section) continue;

      if (isOrigin && !originBreakdown) {
        originBreakdown = section;
      } else {
        fieldBreakdowns.push(section);
      }
    }
  };

  processFieldList(entryFields, receivedEntries, 'received', 'entry');
  processFieldList(resFields, resolvedEntries, 'resolved', 'resolution');

  return { originBreakdown, fieldBreakdowns, numericSummaries, arrayStats };
}
