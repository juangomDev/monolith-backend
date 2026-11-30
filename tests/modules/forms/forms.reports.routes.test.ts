import { describe, it, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../../src/app.js';
import { prisma } from '../../../src/config/db.js';
import { AppError } from '../../../src/shared/errors.js';
import { formsReportsService } from '../../../src/modules/forms/forms.reports.service.js';

describe('Rutas HTTP de Reportes de Formularios (/api/v1/forms/reports/*)', () => {
  const validKey = 'mk_live_valid_reports_api_key_12345';
  const formUuid = '33333333-3333-4333-8333-333333333333';
  const originalFindUnique = prisma.apiClient.findUnique;

  afterEach(() => {
    (prisma.apiClient as any).findUnique = originalFindUnique;
    mock.reset();
  });

  function mockValidAuthClient() {
    (prisma.apiClient as any).findUnique = async () => ({
      id: 'client-test-id',
      name: 'Cliente Reportes',
      keyPrefix: 'mk_live_valid_re',
      keyHash: 'fake_hash',
      rateLimit: 100,
      isActive: true,
      createdAt: new Date(),
    });
  }

  it('GET /api/v1/forms/reports/overview: 401 sin autenticación', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/api/v1/forms/reports/overview' });
    assert.strictEqual(res.statusCode, 401);
  });

  it('GET /api/v1/forms/reports/overview: 200 devuelve consolidado global y no colisiona con /forms/:id', async () => {
    const app = await buildApp();
    mockValidAuthClient();

    mock.method(formsReportsService, 'getOverview', async () => ({
      generatedAt: '2026-11-29T18:00:00.000Z',
      period: {
        type: 'month' as const,
        value: '2026-11',
        label: 'Noviembre 2026',
        start: '2026-11-01T00:00:00.000Z',
        end: '2026-12-01T00:00:00.000Z',
        asOf: '2026-11-29T18:00:00.000Z',
        isClosed: false,
        previousValue: '2026-10',
        previousLabel: 'Octubre 2026',
      },
      totals: {
        formsCount: 1,
        activeFormsCount: 1,
        received: 12,
        receivedPrevious: 10,
        receivedDeltaPct: 20,
        resolved: 9,
        resolvedPrevious: 8,
        resolvedDeltaPct: 12.5,
        pendingBacklog: 3,
        resolutionRatePct: 75,
        medianResponseHours: 6.5,
      },
      forms: [],
      analystsGlobal: [],
    }));

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/forms/reports/overview?periodType=month&period=2026-11',
      headers: { 'x-api-key': validKey },
    });

    assert.strictEqual(res.statusCode, 200);
    const body = res.json();
    assert.strictEqual(body.period.value, '2026-11');
    assert.strictEqual(body.totals.received, 12);
  });

  it('GET /api/v1/forms/:id/report: 403 cuando el servicio deniega acceso por rol', async () => {
    const app = await buildApp();
    mockValidAuthClient();

    mock.method(formsReportsService, 'getFormReport', async () => {
      throw new AppError(403, 'Solo administradores y gestores pueden consultar reportes', 'FORBIDDEN');
    });

    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/forms/${formUuid}/report?periodType=month&period=2026-11`,
      headers: { 'x-api-key': validKey },
    });

    assert.strictEqual(res.statusCode, 403);
  });

  it('GET /api/v1/forms/:id/report: 200 devuelve reporte analítico completo para período anual', async () => {
    const app = await buildApp();
    mockValidAuthClient();

    mock.method(formsReportsService, 'getFormReport', async () => ({
      schemaVersion: 1 as const,
      generatedAt: '2026-11-29T18:00:00.000Z',
      form: {
        id: formUuid,
        slug: 'solicitud-ruralidad',
        title: 'Solicitud de Constancia de Ruralidad',
        folderId: 'fld-1',
        folderName: 'solicitudes',
        allowedResolutionStates: ['VALID', 'INVALID'],
        totalHistoricalEntries: 40,
      },
      period: {
        type: 'year' as const,
        value: '2026',
        label: 'Año 2026',
        start: '2026-01-01T00:00:00.000Z',
        end: '2027-01-01T00:00:00.000Z',
        asOf: '2026-11-29T18:00:00.000Z',
        isClosed: false,
        previousValue: '2025',
        previousLabel: 'Año 2025',
      },
      kpis: {
        received: 40,
        receivedPrevious: 20,
        receivedDeltaPct: 100,
        resolved: 35,
        resolvedPrevious: 18,
        resolvedDeltaPct: 94.4,
        cohortResolved: 35,
        cohortPending: 5,
        pendingBacklogTotal: 5,
        pendingBacklogPrior: 0,
        resolutionRatePct: 87.5,
        approvalRatePct: 85.7,
        byResolutionStatus: [],
        byCohortStatus: [],
        avgResponseHours: 14.2,
        medianResponseHours: 8.5,
        p90ResponseHours: 36,
        maxResponseHours: 72,
        avgResponseHoursPrevious: 18,
        activeAnalystsCount: 3,
      },
      narrative: { headline: 'Año 2026: 40 recibidas', paragraphs: ['Resumen'], highlights: [] },
      timeline: { granularity: 'month' as const, buckets: [], peakReceivedBucket: null, peakResolvedBucket: null },
      analysts: [],
      slaDistribution: [],
      stalePending: { totalPending: 5, oldestAgeHours: 48, items: [] },
      originBreakdown: null,
      fieldBreakdowns: [],
      numericSummaries: [],
      arrayStats: [],
    }));

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/forms/solicitud-ruralidad/report?periodType=year&period=2026',
      headers: { 'x-api-key': validKey },
    });

    assert.strictEqual(res.statusCode, 200);
    const body = res.json();
    assert.strictEqual(body.schemaVersion, 1);
    assert.strictEqual(body.form.slug, 'solicitud-ruralidad');
    assert.strictEqual(body.period.type, 'year');
    assert.strictEqual(body.kpis.received, 40);
  });

  it('GET /api/v1/forms/:id/report: 400 cuando el período es inválido', async () => {
    const app = await buildApp();
    mockValidAuthClient();

    mock.method(formsReportsService, 'getFormReport', async () => {
      throw new AppError(400, "Para reportes mensuales, 'period' debe tener formato YYYY-MM", 'INVALID_PERIOD');
    });

    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/forms/${formUuid}/report?periodType=month&period=bad-date`,
      headers: { 'x-api-key': validKey },
    });

    assert.strictEqual(res.statusCode, 400);
  });
});
