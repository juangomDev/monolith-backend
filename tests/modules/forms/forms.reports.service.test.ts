import { describe, it, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { FolderPermission, Role } from '@prisma/client';
import { prisma } from '../../../src/config/db.js';
import { AppError } from '../../../src/shared/errors.js';
import { FormsReportsService } from '../../../src/modules/forms/forms.reports.service.js';

describe('Servicio de Reportes de Formularios (forms.reports.service)', () => {
  const originalFormFindMany = prisma.formDefinition.findMany;
  const originalEntryFindMany = prisma.formEntry.findMany;
  const originalEntryCount = prisma.formEntry.count;
  const originalEntryGroupBy = prisma.formEntry.groupBy;

  afterEach(() => {
    (prisma.formDefinition as any).findMany = originalFormFindMany;
    (prisma.formEntry as any).findMany = originalEntryFindMany;
    (prisma.formEntry as any).count = originalEntryCount;
    (prisma.formEntry as any).groupBy = originalEntryGroupBy;
    mock.reset();
  });

  it('rechaza con 403 FORBIDDEN a usuarios COLLABORATOR en overview y reporte individual', async () => {
    const service = new FormsReportsService();

    await assert.rejects(
      () => service.getOverview({ periodType: 'month', period: '2026-11' }, { id: 'u-collab', role: Role.COLLABORATOR }),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.strictEqual(err.status, 403);
        assert.strictEqual(err.code, 'FORBIDDEN');
        return true;
      }
    );

    await assert.rejects(
      () =>
        service.getFormReport(
          'solicitud-ruralidad',
          { periodType: 'month', period: '2026-11' },
          { id: 'u-collab', role: Role.COLLABORATOR }
        ),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.strictEqual(err.status, 403);
        assert.strictEqual(err.code, 'FORBIDDEN');
        return true;
      }
    );
  });

  it('getFormReport busca por slug o UUID, valida FolderPermission.READ para MANAGER y devuelve reporte completo', async () => {
    const fakeForm = {
      id: '33333333-3333-4333-8333-333333333333',
      slug: 'solicitud-ruralidad',
      title: 'Solicitud de Constancia de Ruralidad',
      folderId: 'fld-1',
      folder: { id: 'fld-1', name: 'solicitudes' },
      allowedResolutionStates: ['VALID', 'INVALID'],
      entryFieldsSchema: [{ name: 'entidad_federal', label: 'Entidad Federal', type: 'string' }],
      resolutionFieldsSchema: [],
    };

    const fakeRepo = {
      findFormBySlug: mock.fn(async (s: string) => (s === fakeForm.slug ? fakeForm : null)),
      findFormById: mock.fn(async () => null),
    };
    const fakeShares = {
      assertFolderAccess: mock.fn(async () => ({ folder: fakeForm.folder })),
    };

    const entryFindManyCalls: any[] = [];
    (prisma.formEntry as any).findMany = async (args: any) => {
      entryFindManyCalls.push(args);
      // 1a: receivedEntries, 2a: resolvedEntries, 3a: openPendingAtAsOf, 4a: prevResolved
      if (entryFindManyCalls.length === 1) {
        return [
          {
            id: 'e1',
            formId: fakeForm.id,
            status: 'VALID',
            entryPayload: { entidad_federal: 'Miranda' },
            resolutionPayload: {},
            resolvedById: 'u-1',
            resolvedBy: { id: 'u-1', username: 'ana' },
            resolvedAt: new Date('2026-11-12T10:00:00.000Z'),
            createdAt: new Date('2026-11-11T10:00:00.000Z'),
          },
        ];
      }
      if (entryFindManyCalls.length === 2) {
        return [
          {
            id: 'e1',
            formId: fakeForm.id,
            status: 'VALID',
            entryPayload: { entidad_federal: 'Miranda' },
            resolutionPayload: {},
            resolvedById: 'u-1',
            resolvedBy: { id: 'u-1', username: 'ana' },
            resolvedAt: new Date('2026-11-12T10:00:00.000Z'),
            createdAt: new Date('2026-11-11T10:00:00.000Z'),
          },
        ];
      }
      return [];
    };
    (prisma.formEntry as any).count = async () => 1;

    const service = new FormsReportsService(fakeRepo as any, fakeShares as any);
    const report = await service.getFormReport(
      'solicitud-ruralidad',
      { periodType: 'month', period: '2026-11' },
      { id: 'u-mgr', role: Role.MANAGER }
    );

    assert.strictEqual(fakeShares.assertFolderAccess.mock.callCount(), 1);
    assert.deepStrictEqual(fakeShares.assertFolderAccess.mock.calls[0].arguments, [
      'fld-1',
      { id: 'u-mgr', role: Role.MANAGER },
      FolderPermission.READ,
    ]);
    assert.strictEqual(report.form.slug, 'solicitud-ruralidad');
    assert.strictEqual(report.kpis.received, 1);
    assert.strictEqual(report.kpis.resolved, 1);
    assert.strictEqual(report.analysts[0].username, 'ana');
    assert.strictEqual(report.originBreakdown?.items[0].value, 'Miranda');
  });

  it('getFormReport lanza 404 FORM_NOT_FOUND cuando el formulario no existe', async () => {
    const fakeRepo = {
      findFormBySlug: mock.fn(async () => null),
      findFormById: mock.fn(async () => null),
    };
    const service = new FormsReportsService(fakeRepo as any);

    await assert.rejects(
      () =>
        service.getFormReport(
          'no-existe',
          { periodType: 'month', period: '2026-11' },
          { id: 'u-admin', role: Role.ADMIN }
        ),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.strictEqual(err.status, 404);
        assert.strictEqual(err.code, 'FORM_NOT_FOUND');
        return true;
      }
    );
  });

  it('getOverview aplica visibilidad de carpetas para MANAGER y consolida formularios accesibles', async () => {
    let capturedFormWhere: any = null;
    (prisma.formDefinition as any).findMany = async (args: any) => {
      capturedFormWhere = args.where;
      return [
        {
          id: 'form-1',
          slug: 'solicitud-ruralidad',
          title: 'Solicitud de Ruralidad',
          folderId: 'fld-1',
          folder: { id: 'fld-1', name: 'solicitudes' },
          allowedResolutionStates: ['VALID', 'INVALID'],
          entryFieldsSchema: [{ name: 'entidad_federal', label: 'Entidad Federal', type: 'string' }],
          resolutionFieldsSchema: [],
        },
      ];
    };

    let callIdx = 0;
    (prisma.formEntry as any).findMany = async () => {
      callIdx += 1;
      if (callIdx === 1) {
        return [
          {
            id: 'e1',
            formId: 'form-1',
            status: 'VALID',
            entryPayload: { entidad_federal: 'Lara' },
            resolutionPayload: null,
            resolvedById: 'u-1',
            resolvedBy: { id: 'u-1', username: 'luis' },
            resolvedAt: new Date('2026-11-05T12:00:00.000Z'),
            createdAt: new Date('2026-11-05T08:00:00.000Z'),
          },
        ];
      }
      if (callIdx === 2) {
        return [
          {
            id: 'e1',
            formId: 'form-1',
            status: 'VALID',
            entryPayload: null,
            resolutionPayload: null,
            resolvedById: 'u-1',
            resolvedBy: { id: 'u-1', username: 'luis' },
            resolvedAt: new Date('2026-11-05T12:00:00.000Z'),
            createdAt: new Date('2026-11-05T08:00:00.000Z'),
          },
        ];
      }
      return [];
    };
    (prisma.formEntry as any).groupBy = async () => [{ formId: 'form-1', _count: { id: 2 } }];
    (prisma.formEntry as any).count = async () => 1;

    const service = new FormsReportsService();
    const overview = await service.getOverview(
      { periodType: 'month', period: '2026-11' },
      { id: 'u-mgr', role: Role.MANAGER }
    );

    assert.ok(capturedFormWhere && Object.keys(capturedFormWhere).length > 0, 'MANAGER debe recibir filtro de visibilidad');
    assert.strictEqual(overview.totals.formsCount, 1);
    assert.strictEqual(overview.totals.received, 1);
    assert.strictEqual(overview.totals.receivedPrevious, 2);
    assert.strictEqual(overview.totals.resolved, 1);
    assert.strictEqual(overview.analystsGlobal[0].username, 'luis');
  });
});
