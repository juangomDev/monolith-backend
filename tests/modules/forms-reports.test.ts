import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { validateEnv } from '../../src/core/config/env.js';
import { InMemoryDatabase } from '../../src/infrastructure/database/in-memory-store.js';
import { ScryptPasswordHasher } from '../../src/infrastructure/security/scrypt-hasher.js';
import { JwtTokenService } from '../../src/infrastructure/security/jwt-token.service.js';
import { CryptoIdGenerator } from '../../src/infrastructure/system/system-adapters.js';
import { registerErrorHandler } from '../../src/infrastructure/http/error-handler.js';
import { createAuthHooks } from '../../src/infrastructure/http/auth.hooks.js';
import { InMemoryFoldersRepository } from '../../src/modules/folders/infrastructure/in-memory-folders.repository.js';
import { InMemoryFormsRepository } from '../../src/modules/forms/infrastructure/in-memory-forms.repository.js';
import { FormsReportsUseCases } from '../../src/modules/forms/application/forms-reports.use-cases.js';
import { registerFormsReportRoutes } from '../../src/modules/forms/presentation/forms-reports.routes.js';

describe('Module: forms-reports (Analítica Descompuesta, SLA, Narrativa y Aislamiento)', () => {
  it('calcula overview y reporte individual (schemaVersion 1) y bloquea a COLLABORATOR y MANAGER ajeno', async () => {
    const env = validateEnv({ NODE_ENV: 'test', DB_DRIVER: 'memory' });
    const db = new InMemoryDatabase();
    const idGen = new CryptoIdGenerator();
    const hasher = new ScryptPasswordHasher();
    const tokenService = new JwtTokenService({
      secret: env.JWT_SECRET,
      accessExpiresIn: env.JWT_EXPIRES_IN,
      refreshExpiresIn: env.JWT_REFRESH_EXPIRES_IN,
      pepper: env.API_KEY_PEPPER,
    });

    const mgrAId = idGen.uuid();
    const mgrBId = idGen.uuid();
    const collabId = idGen.uuid();
    const pw = await hasher.hash('Pass123!');

    db.users.set(mgrAId, { id: mgrAId, username: 'mgr_a', passwordHash: pw, role: 'MANAGER', tokenVersion: 0, isActive: true, createdById: null, createdAt: new Date() });
    db.users.set(mgrBId, { id: mgrBId, username: 'mgr_b', passwordHash: pw, role: 'MANAGER', tokenVersion: 0, isActive: true, createdById: null, createdAt: new Date() });
    db.users.set(collabId, { id: collabId, username: 'collab', passwordHash: pw, role: 'COLLABORATOR', tokenVersion: 0, isActive: true, createdById: mgrAId, createdAt: new Date() });

    const folderAId = idGen.uuid();
    db.folders.set(folderAId, { id: folderAId, name: 'Tablas A', type: 'TABLE', color: null, isPrivate: true, isSystem: false, parentId: null, userId: mgrAId, createdAt: new Date() });

    const formId = idGen.uuid();
    db.formDefinitions.set(formId, {
      id: formId,
      slug: 'becas-2026',
      title: 'Becas 2026',
      entryFieldsSchema: [
        { name: 'estado', type: 'string', required: true },
        { name: 'puntaje', type: 'number', required: false },
      ],
      resolutionFieldsSchema: [],
      allowedResolutionStates: ['VALID', 'INVALID'],
      autoResolveWithAi: false,
      externalTargetUrl: null,
      folderId: folderAId,
      linkedTableId: null,
      createdAt: new Date('2026-10-01T00:00:00Z'),
      updatedAt: new Date('2026-10-01T00:00:00Z'),
    });

    db.formEntries.set(idGen.uuid(), {
      id: idGen.uuid(),
      formId,
      entryPayload: { estado: 'Miranda', puntaje: 85 },
      status: 'VALID',
      resolutionPayload: {},
      resolvedById: mgrAId,
      resolvedAt: new Date('2026-11-10T18:00:00Z'),
      createdAt: new Date('2026-11-10T10:00:00Z'),
      updatedAt: new Date('2026-11-10T18:00:00Z'),
    });
    db.formEntries.set(idGen.uuid(), {
      id: idGen.uuid(),
      formId,
      entryPayload: { estado: 'Zulia', puntaje: 65 },
      status: 'NEW',
      resolutionPayload: null,
      resolvedById: null,
      resolvedAt: null,
      createdAt: new Date('2026-11-12T10:00:00Z'),
      updatedAt: new Date('2026-11-12T10:00:00Z'),
    });

    const mgrAToken = tokenService.signAccessToken({ sub: mgrAId, username: 'mgr_a', role: 'MANAGER', tokenVersion: 0 });
    const mgrBToken = tokenService.signAccessToken({ sub: mgrBId, username: 'mgr_b', role: 'MANAGER', tokenVersion: 0 });
    const collabToken = tokenService.signAccessToken({ sub: collabId, username: 'collab', role: 'COLLABORATOR', tokenVersion: 0 });

    const formsRepo = new InMemoryFormsRepository(db);
    const foldersRepo = new InMemoryFoldersRepository(db);
    const reportsUseCases = new FormsReportsUseCases({ formsRepo, foldersRepo });
    const authHooks = createAuthHooks({
      tokenService,
      findUserById: async (id) => db.users.get(id) ?? null,
      findApiClientByHash: async () => null,
      touchApiClientLastUsed: async () => {},
    });

    const app = Fastify();
    registerErrorHandler(app, 'test');
    registerFormsReportRoutes(app, { reportsUseCases, authHooks });

    // COLLABORATOR bloqueado con 403
    assert.strictEqual(
      (await app.inject({ method: 'GET', url: '/api/v1/forms/reports/overview?periodType=month&period=2026-11', headers: { authorization: `Bearer ${collabToken}` } })).statusCode,
      403
    );

    // MANAGER B no ve el formulario de MANAGER A
    const ovB = await app.inject({
      method: 'GET',
      url: '/api/v1/forms/reports/overview?periodType=month&period=2026-11',
      headers: { authorization: `Bearer ${mgrBToken}` },
    });
    assert.strictEqual(ovB.statusCode, 200);
    assert.strictEqual(ovB.json().forms.length, 0);

    // MANAGER A recibe reporte analítico completo schemaVersion 1
    const repA = await app.inject({
      method: 'GET',
      url: `/api/v1/forms/${formId}/report?periodType=month&period=2026-11`,
      headers: { authorization: `Bearer ${mgrAToken}` },
    });
    assert.strictEqual(repA.statusCode, 200);
    const body = repA.json();
    assert.strictEqual(body.schemaVersion, 1);
    assert.strictEqual(body.kpis.received, 2);
    assert.strictEqual(body.kpis.resolved, 1);
    assert.strictEqual(body.kpis.avgResponseHours, 8);
    assert.strictEqual(body.originBreakdown?.fieldName, 'estado');
    assert.strictEqual(body.numericSummaries[0]?.avg, 75);
    assert.ok(body.narrative.headline.length > 0);
    assert.strictEqual(body.analysts[0]?.username, 'mgr_a');

    await app.close();
  });
});
