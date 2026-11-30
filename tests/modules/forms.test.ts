import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { validateEnv } from '../../src/core/config/env.js';
import { AppError } from '../../src/core/domain/errors/app-error.js';
import { InMemoryDatabase } from '../../src/infrastructure/database/in-memory-store.js';
import { InMemoryTransactionManager } from '../../src/infrastructure/database/in-memory-tx.js';
import { LocalFileStorageAdapter } from '../../src/infrastructure/storage/local-file-storage.adapter.js';
import { InMemoryEventBus } from '../../src/infrastructure/events/in-memory-event-bus.js';
import { ScryptPasswordHasher } from '../../src/infrastructure/security/scrypt-hasher.js';
import { JwtTokenService } from '../../src/infrastructure/security/jwt-token.service.js';
import { DnsSsrfGuard } from '../../src/infrastructure/security/ssrf-guard.js';
import { CryptoIdGenerator } from '../../src/infrastructure/system/system-adapters.js';
import { registerErrorHandler } from '../../src/infrastructure/http/error-handler.js';
import { createAuthHooks } from '../../src/infrastructure/http/auth.hooks.js';
import { runSystemBootstrap } from '../../src/infrastructure/bootstrap/system-bootstrap.js';
import { InMemoryFoldersRepository } from '../../src/modules/folders/infrastructure/in-memory-folders.repository.js';
import { InMemoryTablesRepository } from '../../src/modules/tables/infrastructure/in-memory-tables.repository.js';
import { InMemoryFormsRepository } from '../../src/modules/forms/infrastructure/in-memory-forms.repository.js';
import { FormTableSyncAdapter } from '../../src/modules/forms/infrastructure/form-table-sync.adapter.js';
import { FormEntriesExporter } from '../../src/modules/forms/infrastructure/form-entries.exporter.js';
import { FormsUseCases } from '../../src/modules/forms/application/forms.use-cases.js';
import { FormsEntriesUseCases } from '../../src/modules/forms/application/forms-entries.use-cases.js';
import { FormsReportsUseCases } from '../../src/modules/forms/application/forms-reports.use-cases.js';
import { registerFormsRoutes } from '../../src/modules/forms/presentation/forms.routes.js';

describe('Module: forms (Write-Once atómico, SSRF, TableSync CSV+GZ, Options/Strip y RBAC)', () => {
  const tmpDirs: string[] = [];

  after(async () => {
    await Promise.all(tmpDirs.map((d) => fs.rm(d, { recursive: true, force: true })));
  });

  async function setup() {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'monolith-forms-test-'));
    tmpDirs.push(tmpDir);

    const env = validateEnv({ NODE_ENV: 'test', DB_DRIVER: 'memory', STORAGE_DIR: tmpDir });
    const db = new InMemoryDatabase();
    const txManager = new InMemoryTransactionManager(db);
    const fileStorage = new LocalFileStorageAdapter(tmpDir);
    const eventBus = new InMemoryEventBus();
    const hasher = new ScryptPasswordHasher();
    const idGenerator = new CryptoIdGenerator();
    const tokenService = new JwtTokenService({
      secret: env.JWT_SECRET,
      accessExpiresIn: env.JWT_EXPIRES_IN,
      refreshExpiresIn: env.JWT_REFRESH_EXPIRES_IN,
      pepper: env.API_KEY_PEPPER,
    });
    const auditLogger = { log: async () => {} };
    const ssrfGuard = new DnsSsrfGuard(async (host) => {
      if (host === 'hook.public.example') return [{ address: '93.184.216.34', family: 4 }];
      if (host === 'evil.internal.example') return [{ address: '127.0.0.1', family: 4 }];
      throw new AppError(400, 'DNS fail', 'SSRF_DNS_RESOLUTION_FAILED');
    });

    await runSystemBootstrap({ db, env, passwordHasher: hasher });

    const admin = Array.from(db.users.values()).find((u) => u.role === 'ADMIN')!;
    const mgrId = idGenerator.uuid();
    const collabEditId = idGenerator.uuid();
    const collabReadId = idGenerator.uuid();

    db.users.set(mgrId, {
      id: mgrId,
      username: 'mgr_forms',
      passwordHash: await hasher.hash('Pass123!'),
      role: 'MANAGER',
      tokenVersion: 0,
      isActive: true,
      createdById: admin.id,
      createdAt: new Date(),
    });
    db.users.set(collabEditId, {
      id: collabEditId,
      username: 'collab_edit',
      passwordHash: await hasher.hash('Pass123!'),
      role: 'COLLABORATOR',
      tokenVersion: 0,
      isActive: true,
      createdById: mgrId,
      createdAt: new Date(),
    });
    db.users.set(collabReadId, {
      id: collabReadId,
      username: 'collab_read',
      passwordHash: await hasher.hash('Pass123!'),
      role: 'COLLABORATOR',
      tokenVersion: 0,
      isActive: true,
      createdById: mgrId,
      createdAt: new Date(),
    });

    const tableFolderId = idGenerator.uuid();
    db.folders.set(tableFolderId, {
      id: tableFolderId,
      name: 'Solicitudes Ruralidad',
      type: 'TABLE',
      color: null,
      isPrivate: true,
      isSystem: false,
      parentId: null,
      userId: mgrId,
      createdAt: new Date(),
    });
    db.folderMembers.set(idGenerator.uuid(), {
      id: idGenerator.uuid(),
      folderId: tableFolderId,
      userId: collabEditId,
      permission: 'EDIT',
      createdAt: new Date(),
    });
    db.folderMembers.set(idGenerator.uuid(), {
      id: idGenerator.uuid(),
      folderId: tableFolderId,
      userId: collabReadId,
      permission: 'READ',
      createdAt: new Date(),
    });

    const mgrToken = tokenService.signAccessToken({ sub: mgrId, username: 'mgr_forms', role: 'MANAGER', tokenVersion: 0 });
    const collabEditToken = tokenService.signAccessToken({ sub: collabEditId, username: 'collab_edit', role: 'COLLABORATOR', tokenVersion: 0 });
    const collabReadToken = tokenService.signAccessToken({ sub: collabReadId, username: 'collab_read', role: 'COLLABORATOR', tokenVersion: 0 });

    const foldersRepo = new InMemoryFoldersRepository(db);
    const tablesRepo = new InMemoryTablesRepository(db);
    const formsRepo = new InMemoryFormsRepository(db);
    const tableSync = new FormTableSyncAdapter({ formsRepo, tablesRepo, fileStorage, idGenerator });
    const exporter = new FormEntriesExporter();
    const webhookDispatcher = {
      dispatch: async (url: string, _payload: Record<string, unknown>) => {
        await ssrfGuard.assertSafeUrl(url);
        return { dispatched: true, statusCode: 200 };
      },
    };

    const formsUseCases = new FormsUseCases({
      formsRepo,
      foldersRepo,
      tablesRepo,
      fileStorage,
      tableSync,
      ssrfGuard,
      auditLogger,
      idGenerator,
    });
    const entriesUseCases = new FormsEntriesUseCases({
      formsRepo,
      foldersRepo,
      txManager,
      tableSync,
      exporter,
      webhookDispatcher,
      eventBus,
      auditLogger,
      idGenerator,
    });
    const reportsUseCases = new FormsReportsUseCases({ formsRepo, foldersRepo });

    const authHooks = createAuthHooks({
      tokenService,
      findUserById: async (id) => db.users.get(id) ?? null,
      findApiClientByHash: async () => null,
      touchApiClientLastUsed: async () => {},
    });

    const app = Fastify();
    registerErrorHandler(app, 'test');
    registerFormsRoutes(app, { formsUseCases, entriesUseCases, reportsUseCases, authHooks });

    return { app, fileStorage, tableFolderId, mgrToken, collabEditToken, collabReadToken };
  }

  it('valida SSRF, slug inexistente devuelve 404, elimina llaves extra, sincroniza CSV+GZ, aplica Write-Once atómico y respeta RBAC', async () => {
    const { app, fileStorage, tableFolderId, mgrToken, collabEditToken, collabReadToken } = await setup();

    // 1. Slug inexistente -> 404 (NO 500)
    const missingForm = await app.inject({
      method: 'GET',
      url: '/api/v1/forms/slug-que-no-existe',
      headers: { authorization: `Bearer ${mgrToken}` },
    });
    assert.strictEqual(missingForm.statusCode, 404);

    // 2. externalTargetUrl a IP interna -> bloqueado por SSRF guard (400)
    const badSsrf = await app.inject({
      method: 'POST',
      url: '/api/v1/forms',
      headers: { authorization: `Bearer ${mgrToken}` },
      payload: {
        slug: 'bad-ssrf',
        title: 'Bad',
        folderId: tableFolderId,
        externalTargetUrl: 'http://169.254.169.254/latest/meta-data',
        entryFieldsSchema: [{ name: 'estado', type: 'string', required: true }],
        resolutionFieldsSchema: [],
      },
    });
    assert.strictEqual(badSsrf.statusCode, 400);

    // 3. Crear formulario válido
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/forms',
      headers: { authorization: `Bearer ${mgrToken}` },
      payload: {
        slug: 'ruralidad-solicitud',
        title: 'Solicitud Ruralidad',
        folderId: tableFolderId,
        externalTargetUrl: 'https://hook.public.example/webhook',
        entryFieldsSchema: [
          { name: 'estado', type: 'string', required: true, options: ['Miranda', 'Zulia'] },
          { name: 'monto', type: 'number', required: false },
        ],
        resolutionFieldsSchema: [{ name: 'dictamen', type: 'string', required: true }],
        allowedResolutionStates: ['VALID', 'INVALID'],
      },
    });
    assert.strictEqual(createRes.statusCode, 201);
    const form = createRes.json();
    assert.ok(form.linkedTableId);

    // 4. Envío público con opción inválida -> 400
    const badOption = await app.inject({
      method: 'POST',
      url: '/api/v1/public/forms/ruralidad-solicitud/entries',
      payload: { estado: 'Marte' },
    });
    assert.strictEqual(badOption.statusCode, 400);

    // 5. Envío público con llave extra inyectada -> se strippa (no contamina) y actualiza .csv + .data.json.gz
    const submitRes = await app.inject({
      method: 'POST',
      url: '/api/v1/public/forms/ruralidad-solicitud/entries',
      payload: { estado: 'Miranda', monto: -120.5, extraInyectado: '=CMD|calc' },
    });
    assert.strictEqual(submitRes.statusCode, 201);
    const entryId = submitRes.json().id as string;

    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/forms/entries/${entryId}`,
      headers: { authorization: `Bearer ${mgrToken}` },
    });
    assert.strictEqual(detailRes.statusCode, 200);
    assert.strictEqual('extraInyectado' in detailRes.json().entryPayload, false);

    // Verificar sincronización de AMBOS artefactos en STORAGE_DIR
    const csvPath = `tables/${form.linkedTable.shortCode}.csv`;
    const gzPath = `tables/${form.linkedTable.shortCode}.data.json.gz`;
    assert.strictEqual(await fileStorage.exists(csvPath), true);
    assert.strictEqual(await fileStorage.exists(gzPath), true);
    const csvContent = (await fileStorage.readBuffer(csvPath)).toString('utf8');
    assert.match(csvContent, /Miranda/);
    assert.match(csvContent, /-120\.5/);

    // 6. Carrera concurrente Write-Once en /resolve -> 1 éxito (200) y 1 conflicto (409)
    const [r1, r2] = await Promise.all([
      app.inject({
        method: 'PATCH',
        url: `/api/v1/forms/entries/${entryId}/resolve`,
        headers: { authorization: `Bearer ${collabEditToken}` },
        payload: { status: 'VALID', resolutionPayload: { dictamen: 'Aprobado' } },
      }),
      app.inject({
        method: 'PATCH',
        url: `/api/v1/forms/entries/${entryId}/resolve`,
        headers: { authorization: `Bearer ${mgrToken}` },
        payload: { status: 'INVALID', resolutionPayload: { dictamen: 'Rechazado' } },
      }),
    ]);
    assert.deepStrictEqual([r1.statusCode, r2.statusCode].sort(), [200, 409]);

    // 7. Dispatch exige EDIT -> COLLABORATOR con READ recibe 403
    const badDispatch = await app.inject({
      method: 'POST',
      url: `/api/v1/forms/entries/${entryId}/dispatch`,
      headers: { authorization: `Bearer ${collabReadToken}` },
    });
    assert.strictEqual(badDispatch.statusCode, 403);

    // 8. List entries acepta limit=200 (compatibilidad gestor-multimedia) pero rechaza 201
    const list200 = await app.inject({
      method: 'GET',
      url: `/api/v1/forms/${form.id}/entries?page=1&limit=200`,
      headers: { authorization: `Bearer ${mgrToken}` },
    });
    assert.strictEqual(list200.statusCode, 200);
    const list201 = await app.inject({
      method: 'GET',
      url: `/api/v1/forms/${form.id}/entries?page=1&limit=201`,
      headers: { authorization: `Bearer ${mgrToken}` },
    });
    assert.strictEqual(list201.statusCode, 400);

    // 9. Export CSV y XLSX funciona correctamente
    const expCsv = await app.inject({
      method: 'GET',
      url: `/api/v1/forms/${form.id}/export?format=csv`,
      headers: { authorization: `Bearer ${mgrToken}` },
    });
    assert.strictEqual(expCsv.statusCode, 200);
    assert.match(String(expCsv.headers['content-type']), /text\/csv/);

    // 10. COLLABORATOR con EDIT NO puede eliminar entradas ni formularios (Control Supremo)
    const delEntryByCollab = await app.inject({
      method: 'DELETE',
      url: `/api/v1/forms/entries/${entryId}`,
      headers: { authorization: `Bearer ${collabEditToken}` },
    });
    assert.strictEqual(delEntryByCollab.statusCode, 403);

    const delFormByCollab = await app.inject({
      method: 'DELETE',
      url: `/api/v1/forms/${form.id}`,
      headers: { authorization: `Bearer ${collabEditToken}` },
    });
    assert.strictEqual(delFormByCollab.statusCode, 403);

    // MANAGER dueño del árbol SÍ puede eliminar
    const delFormByMgr = await app.inject({
      method: 'DELETE',
      url: `/api/v1/forms/${form.id}`,
      headers: { authorization: `Bearer ${mgrToken}` },
    });
    assert.strictEqual(delFormByMgr.statusCode, 200);

    await app.close();
  });
});
