import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../../../src/shared/errors.js';
import {
  parseReportPeriod,
  buildFormAnalyticalReport,
  buildFormsOverviewReport,
  type ReportEntryRecord,
  type ReportFormMeta,
} from '../../../src/modules/forms/forms.reports.analytics.js';

const RURALIDAD_FORM: ReportFormMeta = {
  id: 'form-ruralidad-1',
  slug: 'solicitud-ruralidad',
  title: 'Solicitud de Constancia de Ruralidad',
  folderId: 'fld-solicitudes',
  folderName: 'solicitudes',
  allowedResolutionStates: ['VALID', 'INVALID'],
  entryFieldsSchema: [
    { name: 'nombres_apellidos', label: 'Nombres y Apellidos', type: 'string', required: true },
    { name: 'cedula', label: 'Cédula de Identidad', type: 'string', required: true },
    { name: 'correo', label: 'Correo Electrónico', type: 'string', required: true },
    { name: 'entidad_federal', label: 'Entidad Federal', type: 'string', required: true },
    { name: 'telefono', label: 'Teléfono celular', type: 'string', required: true },
    { name: 'direccion', label: 'Dirección de Habitación', type: 'string', required: true },
    {
      name: 'periodos',
      label: 'Períodos y Ubicaciones Geográficas',
      type: 'array',
      required: true,
      itemsSchema: [
        { name: 'anio_inicio', label: 'Año de inicio', type: 'number', required: true },
        { name: 'anio_culminacion', label: 'Año de culminación', type: 'number', required: true },
        { name: 'estado', label: 'Estado', type: 'string', required: true },
        { name: 'municipio', label: 'Municipio', type: 'string', required: true },
      ],
      resolutionItemsSchema: [
        { name: 'es_rural', label: 'Es Rural', type: 'boolean', required: true },
        { name: 'poblacion', label: 'Población', type: 'number', required: true },
        { name: 'censo', label: 'Censo', type: 'string', required: true, options: ['2001', '2011'] },
      ],
    },
  ],
  resolutionFieldsSchema: [
    { name: 'numero_oficio', label: 'N° de Oficio', type: 'string', required: false },
    { name: 'observaciones', label: 'Observaciones / Motivo', type: 'string', required: false },
  ],
};

function makeEntry(overrides: Partial<ReportEntryRecord> & { id: string }): ReportEntryRecord {
  return {
    formId: RURALIDAD_FORM.id,
    status: 'NEW',
    entryPayload: {},
    resolutionPayload: null,
    resolvedById: null,
    resolvedBy: null,
    resolvedAt: null,
    createdAt: new Date('2026-11-10T12:00:00.000Z'),
    ...overrides,
  };
}

describe('Motor Analítico de Reportes de Formularios (forms.reports.analytics)', () => {
  describe('parseReportPeriod', () => {
    it('parsea período mensual YYYY-MM, calcula período anterior con rollover de año e isClosed', () => {
      const nowInFeb = new Date('2026-02-10T15:00:00.000Z');
      const closedJan = parseReportPeriod({ periodType: 'month', period: '2026-01', now: nowInFeb });

      assert.strictEqual(closedJan.type, 'month');
      assert.strictEqual(closedJan.value, '2026-01');
      assert.strictEqual(closedJan.label, 'Enero 2026');
      assert.strictEqual(closedJan.start.toISOString(), '2026-01-01T00:00:00.000Z');
      assert.strictEqual(closedJan.end.toISOString(), '2026-02-01T00:00:00.000Z');
      assert.strictEqual(closedJan.previousValue, '2025-12');
      assert.strictEqual(closedJan.previousLabel, 'Diciembre 2025');
      assert.strictEqual(closedJan.prevStart.toISOString(), '2025-12-01T00:00:00.000Z');
      assert.strictEqual(closedJan.prevEnd.toISOString(), '2026-01-01T00:00:00.000Z');
      assert.strictEqual(closedJan.isClosed, true);
      assert.strictEqual(closedJan.asOf.toISOString(), '2026-02-01T00:00:00.000Z');

      const openFeb = parseReportPeriod({ periodType: 'month', period: '2026-02', now: nowInFeb });
      assert.strictEqual(openFeb.isClosed, false);
      assert.strictEqual(openFeb.asOf.toISOString(), nowInFeb.toISOString());
    });

    it('parsea período anual YYYY y usa mes/año UTC actual por defecto cuando period se omite', () => {
      const now = new Date('2026-11-29T18:00:00.000Z');
      const annual = parseReportPeriod({ periodType: 'year', period: '2025', now });
      assert.strictEqual(annual.type, 'year');
      assert.strictEqual(annual.value, '2025');
      assert.strictEqual(annual.label, 'Año 2025');
      assert.strictEqual(annual.start.toISOString(), '2025-01-01T00:00:00.000Z');
      assert.strictEqual(annual.end.toISOString(), '2026-01-01T00:00:00.000Z');
      assert.strictEqual(annual.previousValue, '2024');
      assert.strictEqual(annual.isClosed, true);
      assert.strictEqual(annual.asOf.toISOString(), '2026-01-01T00:00:00.000Z');

      const defaultMonth = parseReportPeriod({ now });
      assert.strictEqual(defaultMonth.type, 'month');
      assert.strictEqual(defaultMonth.value, '2026-11');
      assert.strictEqual(defaultMonth.isClosed, false);
    });

    it('lanza AppError 400 INVALID_PERIOD ante formatos inválidos o inconsistentes', () => {
      for (const bad of [
        { periodType: 'month' as const, period: '2026-13' },
        { periodType: 'month' as const, period: '2026' },
        { periodType: 'year' as const, period: '2026-11' },
        { periodType: 'month' as const, period: 'noviembre' },
      ]) {
        assert.throws(
          () => parseReportPeriod(bad),
          (err: unknown) => {
            assert.ok(err instanceof AppError);
            assert.strictEqual(err.status, 400);
            assert.strictEqual(err.code, 'INVALID_PERIOD');
            return true;
          }
        );
      }
    });
  });

  describe('Reconstrucción point-in-time al cierre (isClosed) vs. tiempo real', () => {
    it('en período cerrado, una entrada creada en noviembre y resuelta en diciembre sigue pendiente al cierre de noviembre', () => {
      const period = parseReportPeriod({
        periodType: 'month',
        period: '2026-11',
        now: new Date('2026-12-15T12:00:00.000Z'),
      });

      const resolvedLaterInDec = makeEntry({
        id: 'e-nov-resolved-dec',
        status: 'VALID',
        createdAt: new Date('2026-11-20T00:00:00.000Z'),
        resolvedAt: new Date('2026-12-03T12:00:00.000Z'),
        resolvedById: 'u-ana',
        resolvedBy: { id: 'u-ana', username: 'ana' },
        entryPayload: { nombres_apellidos: 'Pedro Perez', entidad_federal: 'Miranda' },
        resolutionPayload: { numero_oficio: '15-0000001', periodos: [{ es_rural: true, poblacion: 900, censo: '2011' }] },
      });

      const resolvedInsideNov = makeEntry({
        id: 'e-nov-resolved-nov',
        status: 'VALID',
        createdAt: new Date('2026-11-10T00:00:00.000Z'),
        resolvedAt: new Date('2026-11-11T00:00:00.000Z'), // 24h
        resolvedById: 'u-luis',
        resolvedBy: { id: 'u-luis', username: 'luis' },
        entryPayload: { nombres_apellidos: 'Maria Gomez', entidad_federal: 'Lara' },
        resolutionPayload: { numero_oficio: '13-0000001', periodos: [{ es_rural: false, poblacion: 5000, censo: '2011' }] },
      });

      const report = buildFormAnalyticalReport({
        form: RURALIDAD_FORM,
        period,
        totalHistoricalEntries: 2,
        receivedEntries: [resolvedLaterInDec, resolvedInsideNov],
        resolvedEntries: [resolvedInsideNov],
        openPendingAtAsOfEntries: [resolvedLaterInDec],
        prevReceivedCount: 1,
        prevResolvedEntries: [],
      });

      assert.strictEqual(report.period.isClosed, true);
      assert.strictEqual(report.kpis.received, 2);
      assert.strictEqual(report.kpis.resolved, 1);
      assert.strictEqual(report.kpis.cohortResolved, 1);
      assert.strictEqual(report.kpis.cohortPending, 1);
      assert.strictEqual(report.kpis.pendingBacklogTotal, 1);
      assert.strictEqual(report.kpis.resolutionRatePct, 50);
      assert.strictEqual(report.analysts.length, 1);
      assert.strictEqual(report.analysts[0].username, 'luis');

      // Rezago medido al cierre de noviembre (2026-12-01T00:00Z - 2026-11-20T00:00Z = 11 días = 264h)
      assert.strictEqual(report.stalePending.totalPending, 1);
      assert.strictEqual(report.stalePending.items[0].id, 'e-nov-resolved-dec');
      assert.strictEqual(report.stalePending.items[0].ageHours, 264);
    });
  });

  describe('Analistas, SLA, serie temporal y perfilado separado por universo (Ruralidad)', () => {
    it('calcula analistas, tiempos de respuesta, SLA y separa campos de entrada (recibidas) vs dictamen (resueltas)', () => {
      const period = parseReportPeriod({
        periodType: 'month',
        period: '2026-11',
        now: new Date('2026-11-29T18:00:00.000Z'),
      });

      // Entrada de octubre resuelta en noviembre por Ana (10h -> <24h, es_rural: true)
      const priorOctResolvedInNov = makeEntry({
        id: 'e-oct-1',
        status: 'VALID',
        createdAt: new Date('2026-10-31T20:00:00.000Z'),
        resolvedAt: new Date('2026-11-01T06:00:00.000Z'), // 10h
        resolvedById: 'u-ana',
        resolvedBy: { id: 'u-ana', username: 'ana' },
        entryPayload: {
          nombres_apellidos: 'Octubre Resuelto',
          cedula: 'V-11111111',
          correo: 'oct@test.com',
          entidad_federal: 'Zulia',
          telefono: '04141111111',
          direccion: 'Calle 1',
          periodos: [{ anio_inicio: 2010, anio_culminacion: 2012, estado: 'Zulia', municipio: 'Maracaibo' }],
        },
        resolutionPayload: {
          numero_oficio: '23-0000001',
          observaciones: '',
          periodos: [{ es_rural: true, poblacion: 800, censo: '2011' }],
        },
      });

      // Entrada de noviembre resuelta por Ana (48h -> 1-3d, INVALID)
      const nov1 = makeEntry({
        id: 'e-nov-1',
        status: 'INVALID',
        createdAt: new Date('2026-11-05T10:00:00.000Z'),
        resolvedAt: new Date('2026-11-07T10:00:00.000Z'), // 48h
        resolvedById: 'u-ana',
        resolvedBy: { id: 'u-ana', username: 'ana' },
        entryPayload: {
          nombres_apellidos: 'Carlos Ruiz',
          cedula: 'V-22222222',
          correo: 'carlos@test.com',
          entidad_federal: 'Miranda',
          telefono: '04122222222',
          direccion: 'Av 2',
          periodos: [
            { anio_inicio: 2015, anio_culminacion: 2016, estado: 'Miranda', municipio: 'Sucre' },
            { anio_inicio: 2016, anio_culminacion: 2018, estado: 'Miranda', municipio: 'Plaza' },
          ],
        },
        resolutionPayload: { numero_oficio: null, observaciones: 'Duplicada', periodos: [] },
      });

      // Entrada de noviembre resuelta por sistema (resolvedBy null, 120h -> 3-7d, VALID)
      const nov2 = makeEntry({
        id: 'e-nov-2',
        status: 'VALID',
        createdAt: new Date('2026-11-05T12:00:00.000Z'),
        resolvedAt: new Date('2026-11-10T12:00:00.000Z'), // 120h
        resolvedById: null,
        resolvedBy: null,
        entryPayload: {
          nombres_apellidos: 'Elena Diaz',
          cedula: 'V-33333333',
          correo: 'elena@test.com',
          entidad_federal: 'Miranda',
          telefono: '04243333333',
          direccion: 'Av 3',
          periodos: [{ anio_inicio: 2019, anio_culminacion: 2020, estado: 'Lara', municipio: 'Iribarren' }],
        },
        resolutionPayload: {
          numero_oficio: '13-0000002',
          observaciones: 'OK',
          periodos: [{ es_rural: false, poblacion: 4200, censo: '2001' }],
        },
      });

      // Entrada pendiente heredada de octubre (>7d)
      const staleOct = makeEntry({
        id: 'e-stale-oct',
        status: 'NEW',
        createdAt: new Date('2026-10-15T18:00:00.000Z'),
        entryPayload: {
          nombres_apellidos: 'Rezago Viejo',
          entidad_federal: 'Aragua',
          correo: 'rezago@test.com',
        },
      });

      // Entrada pendiente de noviembre
      const pendingNov = makeEntry({
        id: 'e-nov-3',
        status: 'NEW',
        createdAt: new Date('2026-11-28T18:00:00.000Z'),
        entryPayload: {
          nombres_apellidos: 'Nuevo Ayer',
          cedula: 'V-44444444',
          correo: 'nuevo@test.com',
          entidad_federal: 'Lara',
          telefono: '04164444444',
          direccion: 'Av 4',
          periodos: [{ anio_inicio: 2020, anio_culminacion: 2022, estado: 'Lara', municipio: 'Palavecino' }],
        },
      });

      const report = buildFormAnalyticalReport({
        form: RURALIDAD_FORM,
        period,
        totalHistoricalEntries: 50,
        receivedEntries: [nov1, nov2, pendingNov],
        resolvedEntries: [priorOctResolvedInNov, nov1, nov2],
        openPendingAtAsOfEntries: [staleOct, pendingNov],
        prevReceivedCount: 2,
        prevResolvedEntries: [
          makeEntry({
            id: 'prev-1',
            status: 'VALID',
            createdAt: new Date('2026-10-01T00:00:00.000Z'),
            resolvedAt: new Date('2026-10-02T00:00:00.000Z'), // 24h
          }),
        ],
      });

      // KPIs y deltas
      assert.strictEqual(report.kpis.received, 3);
      assert.strictEqual(report.kpis.receivedPrevious, 2);
      assert.strictEqual(report.kpis.receivedDeltaPct, 50);
      assert.strictEqual(report.kpis.resolved, 3);
      assert.strictEqual(report.kpis.resolvedPrevious, 1);
      assert.strictEqual(report.kpis.resolvedDeltaPct, 200);
      assert.strictEqual(report.kpis.cohortResolved, 2);
      assert.strictEqual(report.kpis.cohortPending, 1);
      assert.strictEqual(report.kpis.pendingBacklogTotal, 2);
      assert.strictEqual(report.kpis.pendingBacklogPrior, 1);
      assert.strictEqual(report.kpis.approvalRatePct, 66.7); // 2 VALID / 3 resolved
      assert.strictEqual(report.kpis.medianResponseHours, 48); // [10, 48, 120]
      assert.strictEqual(report.kpis.avgResponseHours, 59.3); // 178 / 3
      assert.strictEqual(report.kpis.maxResponseHours, 120);
      assert.strictEqual(report.kpis.avgResponseHoursPrevious, 24);
      assert.strictEqual(report.kpis.activeAnalystsCount, 1); // solo usuarios reales (excluye sistema) o cuenta 2? verificamos analistas abajo

      // Analistas: ana (2) > Sistema / Sin asignar (1)
      assert.strictEqual(report.analysts.length, 2);
      assert.strictEqual(report.analysts[0].username, 'ana');
      assert.strictEqual(report.analysts[0].resolvedCount, 2);
      assert.strictEqual(report.analysts[0].byStatus.VALID, 1);
      assert.strictEqual(report.analysts[0].byStatus.INVALID, 1);
      assert.strictEqual(report.analysts[0].approvalRatePct, 50);
      assert.strictEqual(report.analysts[0].medianResponseHours, 29); // (10 + 48) / 2
      assert.strictEqual(report.analysts[1].userId, null);
      assert.strictEqual(report.analysts[1].username, 'Sistema / Sin asignar');

      // SLA buckets: 10h (<24h), 48h (1-3d), 120h (3-7d), 0 (>7d)
      assert.deepStrictEqual(
        report.slaDistribution.map((b) => [b.bucket, b.count]),
        [
          ['<24h', 1],
          ['1-3d', 1],
          ['3-7d', 1],
          ['>7d', 0],
        ]
      );

      // Stale pending ordenado del más antiguo al más reciente
      assert.strictEqual(report.stalePending.totalPending, 2);
      assert.strictEqual(report.stalePending.items[0].id, 'e-stale-oct');
      assert.strictEqual(report.stalePending.items[0].fromPriorPeriod, true);
      assert.strictEqual(report.stalePending.items[1].id, 'e-nov-3');
      assert.strictEqual(report.stalePending.items[1].fromPriorPeriod, false);

      // Timeline noviembre tiene 30 días y pico el día 05 con 2 recibidas
      assert.strictEqual(report.timeline.granularity, 'day');
      assert.strictEqual(report.timeline.buckets.length, 30);
      assert.strictEqual(report.timeline.peakReceivedBucket?.key, '2026-11-05');
      assert.strictEqual(report.timeline.peakReceivedBucket?.count, 2);

      // OriginBreakdown: detecta entidad_federal sobre recibidas (Miranda: 2, Lara: 1; NO incluye Zulia de octubre)
      assert.ok(report.originBreakdown);
      assert.strictEqual(report.originBreakdown.fieldName, 'entidad_federal');
      assert.strictEqual(report.originBreakdown.universe, 'received');
      assert.strictEqual(report.originBreakdown.items[0].value, 'Miranda');
      assert.strictEqual(report.originBreakdown.items[0].count, 2);

      // PII excluido de fieldBreakdowns
      const profiledNames = report.fieldBreakdowns.map((b) => b.fieldName);
      for (const pii of ['nombres_apellidos', 'cedula', 'correo', 'telefono', 'direccion', 'numero_oficio', 'observaciones']) {
        assert.ok(!profiledNames.includes(pii), `PII field '${pii}' must not be profiled`);
      }

      // Campos de resolución (es_rural, censo) perfilados sobre resolvedEntries (incluye la entrada de octubre resuelta en noviembre!)
      const esRural = report.fieldBreakdowns.find((b) => b.fieldName === 'es_rural');
      assert.ok(esRural, 'es_rural debe estar perfilado');
      assert.strictEqual(esRural.universe, 'resolved');
      assert.strictEqual(esRural.source, 'array_resolution_item');
      assert.strictEqual(esRural.totalCounted, 2);
      assert.deepStrictEqual(
        esRural.items.map((i) => [i.value, i.count]),
        [
          ['No', 1],
          ['Sí', 1],
        ]
      );

      const censo = report.fieldBreakdowns.find((b) => b.fieldName === 'censo');
      assert.ok(censo);
      assert.strictEqual(censo.universe, 'resolved');
      assert.strictEqual(censo.totalCounted, 2);

      // Array stats sobre periodos de recibidas: 3 entradas, 4 períodos totales (2+1+1)
      assert.strictEqual(report.arrayStats.length, 1);
      assert.strictEqual(report.arrayStats[0].totalItems, 4);
      assert.strictEqual(report.arrayStats[0].maxItemsInEntry, 2);

      // Numeric summaries: poblacion sobre resolvedEntries (800 y 4200 -> avg 2500, sum 5000)
      const poblacion = report.numericSummaries.find((n) => n.fieldName === 'poblacion');
      assert.ok(poblacion);
      assert.strictEqual(poblacion.universe, 'resolved');
      assert.strictEqual(poblacion.count, 2);
      assert.strictEqual(poblacion.min, 800);
      assert.strictEqual(poblacion.max, 4200);
      assert.strictEqual(poblacion.avg, 2500);

      // Narrativa determinista presente con párrafos y hallazgos
      assert.ok(report.narrative.headline.length > 10);
      assert.ok(report.narrative.paragraphs.length >= 3);
      assert.ok(report.narrative.highlights.some((h) => h.tone === 'warn')); // hay backlog previo
    });

    it('agrupa cola larga (>15 categorías) en "Otros (N categorías)" y maneja período vacío limpiamente', () => {
      const period = parseReportPeriod({
        periodType: 'year',
        period: '2026',
        now: new Date('2026-11-29T18:00:00.000Z'),
      });

      const manyOrigins = Array.from({ length: 18 }, (_, i) =>
        makeEntry({
          id: `orig-${i}`,
          createdAt: new Date(`2026-03-${String((i % 20) + 1).padStart(2, '0')}T10:00:00.000Z`),
          entryPayload: { entidad_federal: `Estado ${String(i + 1).padStart(2, '0')}` },
        })
      );

      const annual = buildFormAnalyticalReport({
        form: RURALIDAD_FORM,
        period,
        totalHistoricalEntries: 18,
        receivedEntries: manyOrigins,
        resolvedEntries: [],
        openPendingAtAsOfEntries: manyOrigins,
        prevReceivedCount: 0,
        prevResolvedEntries: [],
      });

      assert.strictEqual(annual.timeline.granularity, 'month');
      assert.strictEqual(annual.timeline.buckets.length, 12);
      assert.ok(annual.originBreakdown);
      assert.strictEqual(annual.originBreakdown.distinctValues, 18);
      assert.strictEqual(annual.originBreakdown.items.length, 16); // 15 + Otros
      assert.strictEqual(annual.originBreakdown.items[15].value, 'Otros (3 categorías)');
      assert.strictEqual(annual.originBreakdown.items[15].count, 3);

      // Período completamente vacío
      const empty = buildFormAnalyticalReport({
        form: RURALIDAD_FORM,
        period,
        totalHistoricalEntries: 0,
        receivedEntries: [],
        resolvedEntries: [],
        openPendingAtAsOfEntries: [],
        prevReceivedCount: 0,
        prevResolvedEntries: [],
      });
      assert.strictEqual(empty.kpis.received, 0);
      assert.strictEqual(empty.kpis.resolved, 0);
      assert.strictEqual(empty.kpis.resolutionRatePct, null);
      assert.strictEqual(empty.kpis.approvalRatePct, null);
      assert.ok(empty.narrative.headline.toLowerCase().includes('sin actividad'));
    });
  });

  describe('buildFormsOverviewReport (consolidado global)', () => {
    it('consolida totales, ordena formularios por actividad y agrupa analistas entre múltiples formularios', () => {
      const period = parseReportPeriod({
        periodType: 'month',
        period: '2026-11',
        now: new Date('2026-11-29T18:00:00.000Z'),
      });

      const formA: ReportFormMeta = RURALIDAD_FORM;
      const formB: ReportFormMeta = {
        id: 'form-b',
        slug: 'soporte-ti',
        title: 'Mesa de Ayuda TI',
        folderId: 'fld-ti',
        folderName: 'TI',
        allowedResolutionStates: ['VALID', 'INVALID'],
        entryFieldsSchema: [{ name: 'sede', label: 'Sede', type: 'string' }],
        resolutionFieldsSchema: [],
      };

      const overview = buildFormsOverviewReport({
        period,
        forms: [formA, formB],
        receivedEntries: [
          makeEntry({ id: 'a1', formId: formA.id, entryPayload: { entidad_federal: 'Miranda' } }),
          makeEntry({ id: 'a2', formId: formA.id, entryPayload: { entidad_federal: 'Miranda' } }),
          makeEntry({ id: 'b1', formId: formB.id, entryPayload: { sede: 'Torre Británica' } }),
        ],
        resolvedEntries: [
          makeEntry({
            id: 'a1',
            formId: formA.id,
            status: 'VALID',
            createdAt: new Date('2026-11-10T00:00:00.000Z'),
            resolvedAt: new Date('2026-11-10T10:00:00.000Z'),
            resolvedById: 'u-ana',
            resolvedBy: { id: 'u-ana', username: 'ana' },
          }),
          makeEntry({
            id: 'b1',
            formId: formB.id,
            status: 'VALID',
            createdAt: new Date('2026-11-11T00:00:00.000Z'),
            resolvedAt: new Date('2026-11-11T06:00:00.000Z'),
            resolvedById: 'u-ana',
            resolvedBy: { id: 'u-ana', username: 'ana' },
          }),
        ],
        openPendingAtAsOfEntries: [makeEntry({ id: 'a2', formId: formA.id, status: 'NEW' })],
        prevReceivedByForm: new Map([[formA.id, 1]]),
        prevResolvedCount: 1,
      });

      assert.strictEqual(overview.totals.formsCount, 2);
      assert.strictEqual(overview.totals.activeFormsCount, 2);
      assert.strictEqual(overview.totals.received, 3);
      assert.strictEqual(overview.totals.resolved, 2);
      assert.strictEqual(overview.totals.pendingBacklog, 1);
      assert.strictEqual(overview.totals.medianResponseHours, 8); // (6 + 10) / 2
      assert.strictEqual(overview.forms[0].id, formA.id);
      assert.strictEqual(overview.forms[0].topOrigin?.value, 'Miranda');
      assert.strictEqual(overview.forms[0].topAnalyst?.username, 'ana');
      assert.strictEqual(overview.analystsGlobal.length, 1);
      assert.strictEqual(overview.analystsGlobal[0].resolvedCount, 2);
      assert.strictEqual(overview.analystsGlobal[0].formsWorked, 2);
    });
  });
});
