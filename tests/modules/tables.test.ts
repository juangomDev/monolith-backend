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
  const boundary = '----MonolithTableBoundary7MA4YWxkTrZu0gW';
  const payload = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n${content}\r\n--${boundary}--\r\n`
  );
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

describe('Module: tables (Parsers Strategy, _ts ignorado, Números Negativos, Anti-Prototype Pollution y Hot-Swap)', () => {
  const tmpDirs: string[] = [];

  after(async () => {
    await Promise.all(tmpDirs.map((d) => fs.rm(d, { recursive: true, force: true })));
  });

  async function setup() {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'monolith-tables-test-'));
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
    const auditLogger = { log: async () => {} };

    await runSystemBootstrap({ db, env, passwordHasher: hasher });

    const admin = Array.from(db.users.values()).find((u) => u.role === 'ADMIN')!;
    const tableFolderId = idGenerator.uuid();
    db.folders.set(tableFolderId, {
      id: tableFolderId,
      name: 'Catalogos',
      type: 'TABLE',
      color: null,
      isPrivate: false,
      isSystem: false,
      parentId: null,
      userId: admin.id,
      createdAt: new Date(),
    });

    const adminToken = tokenService.signAccessToken({
      sub: admin.id,
      username: admin.username,
      role: 'ADMIN',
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

    return { app, eventBus, adminToken, tableFolderId };
  }

  it('sube CSV preservando negativos (-150.5), sanitizando fórmulas, ignorando ?_ts= en /t/:code y soportando format=rows/select', async () => {
    const { app, eventBus, adminToken, tableFolderId } = await setup();

    const mutatedEvents: string[] = [];
    eventBus.on('table.mutated', (e) => {
      mutatedEvents.push(e.tableId);
    });

    const csv = 'id,father_id,nombre,saldo,nota\n1,10,Miranda,-150.5,=SUM(A1:A2)\n2,20,Zulia,300,Normal\n';
    const form = buildMultipart('territorios.csv', 'text/csv', csv);

    const upRes = await app.inject({
      method: 'POST',
      url: `/api/v1/tables?folderId=${tableFolderId}`,
      headers: { ...form.headers, authorization: `Bearer ${adminToken}` },
      payload: form.payload,
    });
    assert.strictEqual(upRes.statusCode, 201);
    const tbl = upRes.json();
    assert.strictEqual(tbl.rowCount, 2);
    assert.strictEqual(mutatedEvents.length, 1);

    // Consulta estilo ruralidad/plugin y ruralidad/web-analista con ?father=10&format=rows&select=id,nombre,saldo,nota&_ts=999999
    const rowsRes = await app.inject({
      method: 'GET',
      url: `/t/${tbl.shortCode}?father=10&format=rows&select=id,nombre,saldo,nota&_ts=1730000000`,
    });
    assert.strictEqual(rowsRes.statusCode, 200);
    const rows = rowsRes.json();
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].nombre, 'Miranda');
    assert.strictEqual(rows[0].saldo, -150.5);
    assert.strictEqual(rows[0].nota, "'=SUM(A1:A2)");

    // Actualizar metadata manual y hacer Hot-Swap -> metadata manual debe preservarse
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/tables/${tbl.id}/metadata`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: 'Catálogo Oficial', description: 'División territorial' },
    });

    const swapJson = JSON.stringify([
      { id: 1, __proto__: { hacked: true }, nombre: 'Caracas', monto: -42 },
    ]);
    const swapForm = buildMultipart('nuevo.json', 'application/json', swapJson);
    const swapRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/tables/${tbl.id}`,
      headers: { ...swapForm.headers, authorization: `Bearer ${adminToken}` },
      payload: swapForm.payload,
    });
    assert.strictEqual(swapRes.statusCode, 200);
    assert.strictEqual(swapRes.json().metadataCard.title, 'Catálogo Oficial');
    assert.strictEqual(swapRes.json().columns.includes('__proto__'), false);

    await app.close();
  });
});
