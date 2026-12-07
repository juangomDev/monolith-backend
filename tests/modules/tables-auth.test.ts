import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import { validateEnv } from '../../src/core/config/env.js';
import { InMemoryDatabase } from '../../src/infrastructure/database/in-memory-store.js';
import { LocalFileStorageAdapter } from '../../src/infrastructure/storage/local-file-storage.adapter.js';
import { InMemoryEventBus } from '../../src/infrastructure/events/in-memory-event-bus.js';
import { ScryptPasswordHasher } from '../../src/infrastructure/security/scrypt-hasher.js';
import { JwtTokenService } from '../../src/infrastructure/security/jwt-token.service.js';
import { CryptoIdGenerator } from '../../src/infrastructure/system/system-adapters.js';
import { registerErrorHandler } from '../../src/infrastructure/http/error-handler.js';
import { createAuthHooks } from '../../src/infrastructure/http/auth.hooks.js';
import { runSystemBootstrap } from '../../src/infrastructure/bootstrap/system-bootstrap.js';
import { InMemoryFoldersRepository } from '../../src/modules/folders/infrastructure/in-memory-folders.repository.js';
import { InMemoryTablesRepository } from '../../src/modules/tables/infrastructure/in-memory-tables.repository.js';
import { StrategyTableParser } from '../../src/modules/tables/infrastructure/table-parsers.js';
import { TablesUseCases } from '../../src/modules/tables/application/tables.use-cases.js';
import { registerTablesRoutes } from '../../src/modules/tables/presentation/tables.routes.js';

function buildMultipart(filename: string, contentType: string, content: string) {
  const boundary = '----MonolithTableAuthBoundary7MA4YWxkTrZu0gW';
  const payload = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n${content}\r\n--${boundary}--\r\n`
  );
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

describe('Module: tables auth protection (authenticateOptional, ADMIN-only requireAuth, bulk-auth)', () => {
  const tmpDirs: string[] = [];

  after(async () => {
    await Promise.all(tmpDirs.map((d) => fs.rm(d, { recursive: true, force: true })));
  });

  async function setup() {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'monolith-tables-auth-test-'));
    tmpDirs.push(tmpDir);

    const env = validateEnv({ NODE_ENV: 'test', DB_DRIVER: 'memory', STORAGE_DIR: tmpDir });
    const db = new InMemoryDatabase();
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
    const auditLogs: Array<Record<string, unknown>> = [];
    const auditLogger = {
      log: async (entry: Record<string, unknown>) => {
        auditLogs.push(entry);
      },
    };

    await runSystemBootstrap({ db, env, passwordHasher: hasher });

    const admin = Array.from(db.users.values()).find((u) => u.role === 'ADMIN')!;

    const editorId = idGenerator.uuid();
    db.users.set(editorId, {
      id: editorId,
      username: 'editor_censo',
      passwordHash: 'unused',
      role: 'COLLABORATOR',
      isActive: true,
      tokenVersion: 0,
      createdById: admin.id,
      profile: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const outsiderId = idGenerator.uuid();
    db.users.set(outsiderId, {
      id: outsiderId,
      username: 'outsider',
      passwordHash: 'unused',
      role: 'COLLABORATOR',
      isActive: true,
      tokenVersion: 0,
      createdById: admin.id,
      profile: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const censoFolderId = idGenerator.uuid();
    db.folders.set(censoFolderId, {
      id: censoFolderId,
      name: 'censo2024',
      type: 'TABLE',
      color: null,
      isPrivate: true,
      isSystem: false,
      parentId: null,
      userId: admin.id,
      createdAt: new Date(),
    });

    const memberId = idGenerator.uuid();
    db.folderMembers.set(memberId, {
      id: memberId,
      folderId: censoFolderId,
      userId: editorId,
      permission: 'EDIT',
      createdAt: new Date(),
    });

    const adminToken = tokenService.signAccessToken({
      sub: admin.id,
      username: admin.username,
      role: 'ADMIN',
      tokenVersion: 0,
    });
    const editorToken = tokenService.signAccessToken({
      sub: editorId,
      username: 'editor_censo',
      role: 'COLLABORATOR',
      tokenVersion: 0,
    });
    const outsiderToken = tokenService.signAccessToken({
      sub: outsiderId,
      username: 'outsider',
      role: 'COLLABORATOR',
      tokenVersion: 0,
    });

    const foldersRepo = new InMemoryFoldersRepository(db);
    const tablesRepo = new InMemoryTablesRepository(db);
    const tableParser = new StrategyTableParser();
    const useCases = new TablesUseCases({
      tablesRepo,
      foldersRepo,
      fileStorage,
      tableParser,
      eventBus,
      auditLogger,
      idGenerator,
      baseUrl: `http://localhost:${env.PORT}`,
    });

    const authHooks = createAuthHooks({
      tokenService,
      findUserById: async (id) => db.users.get(id) ?? null,
      findApiClientByHash: async () => null,
      touchApiClientLastUsed: async () => {},
    });

    const app = Fastify();
    await app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024 } });
    registerErrorHandler(app, 'test');
    registerTablesRoutes(app, { useCases, authHooks });

    async function uploadCsv(filename: string) {
      const form = buildMultipart(filename, 'text/csv', 'cod_entidad,total_personas\n01,1000\n');
      const res = await app.inject({
        method: 'POST',
        url: `/tables?folderId=${censoFolderId}`,
        headers: { ...form.headers, authorization: `Bearer ${adminToken}` },
        payload: form.payload,
      });
      assert.strictEqual(res.statusCode, 201);
      return res.json();
    }

    return {
      app,
      adminToken,
      editorToken,
      outsiderToken,
      censoFolderId,
      auditLogs,
      uploadCsv,
    };
  }

  it('permite consultar una tabla pública aunque se envíe un Bearer inválido o vencido', async () => {
    const { app, uploadCsv } = await setup();
    const tbl = await uploadCsv('2011_territorio.csv');

    const res = await app.inject({
      method: 'GET',
      url: `/t/${tbl.shortCode}?limit=1`,
      headers: { authorization: 'Bearer invalid.expired.token' },
    });

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.json().shortCode, tbl.shortCode);
  });

  it('restringe el cambio de requireAuth en PATCH /tables/:id/metadata exclusivamente a ADMIN', async () => {
    const { app, adminToken, editorToken, uploadCsv } = await setup();
    const tbl = await uploadCsv('2024_territorio.csv');

    // Editor con permiso EDIT en la carpeta SÍ puede editar title
    const editTitleRes = await app.inject({
      method: 'PATCH',
      url: `/tables/${tbl.id}/metadata`,
      headers: { authorization: `Bearer ${editorToken}` },
      payload: { title: 'Territorio 2024' },
    });
    assert.strictEqual(editTitleRes.statusCode, 200);

    // Editor con permiso EDIT NO puede modificar requireAuth
    const editAuthRes = await app.inject({
      method: 'PATCH',
      url: `/tables/${tbl.id}/metadata`,
      headers: { authorization: `Bearer ${editorToken}` },
      payload: { requireAuth: true },
    });
    assert.strictEqual(editAuthRes.statusCode, 403);

    // ADMIN SÍ puede activar requireAuth
    const adminAuthRes = await app.inject({
      method: 'PATCH',
      url: `/tables/${tbl.id}/metadata`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { requireAuth: true },
    });
    assert.strictEqual(adminAuthRes.statusCode, 200);
    assert.strictEqual(adminAuthRes.json().metadataCard.requireAuth, true);
    assert.strictEqual(adminAuthRes.json().metadataCard.title, 'Territorio 2024');
  });

  it('PATCH /tables/bulk-auth protege y desprotege todas las tablas de una carpeta y exige ADMIN', async () => {
    const { app, adminToken, editorToken, outsiderToken, censoFolderId, auditLogs, uploadCsv } = await setup();
    const t1 = await uploadCsv('01_territorio.csv');
    const t2 = await uploadCsv('02_demografia.csv');

    // No-ADMIN rechazado
    const forbiddenRes = await app.inject({
      method: 'PATCH',
      url: '/tables/bulk-auth',
      headers: { authorization: `Bearer ${editorToken}` },
      payload: { folderId: censoFolderId, requireAuth: true },
    });
    assert.strictEqual(forbiddenRes.statusCode, 403);

    // ADMIN protege toda la carpeta
    const lockRes = await app.inject({
      method: 'PATCH',
      url: '/tables/bulk-auth',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { folderId: censoFolderId, requireAuth: true },
    });
    assert.strictEqual(lockRes.statusCode, 200);
    const lockBody = lockRes.json();
    assert.strictEqual(lockBody.updatedCount, 2);
    assert.strictEqual(lockBody.requireAuth, true);
    assert.deepStrictEqual(lockBody.tableIds.sort(), [t1.id, t2.id].sort());
    assert.ok(auditLogs.some((l) => l.action === 'TABLE_AUTH_BULK_UPDATE'));

    // Sin token -> 401
    const unauthRes = await app.inject({ method: 'GET', url: `/t/${t1.shortCode}?limit=1` });
    assert.strictEqual(unauthRes.statusCode, 401);

    // Usuario sin permiso en carpeta -> 403
    const outsiderRes = await app.inject({
      method: 'GET',
      url: `/t/${t1.shortCode}?limit=1`,
      headers: { authorization: `Bearer ${outsiderToken}` },
    });
    assert.strictEqual(outsiderRes.statusCode, 403);

    // Usuario con permiso en carpeta -> 200
    const editorRes = await app.inject({
      method: 'GET',
      url: `/t/${t2.shortCode}?limit=1`,
      headers: { authorization: `Bearer ${editorToken}` },
    });
    assert.strictEqual(editorRes.statusCode, 200);

    // ADMIN abre toda la carpeta de nuevo
    const unlockRes = await app.inject({
      method: 'PATCH',
      url: '/tables/bulk-auth',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { folderId: censoFolderId, requireAuth: false },
    });
    assert.strictEqual(unlockRes.statusCode, 200);
    assert.strictEqual(unlockRes.json().updatedCount, 2);

    // Ahora sin token -> 200
    const publicAgainRes = await app.inject({ method: 'GET', url: `/t/${t1.shortCode}?limit=1` });
    assert.strictEqual(publicAgainRes.statusCode, 200);
  });
});
