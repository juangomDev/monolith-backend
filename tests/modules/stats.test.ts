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
import { runSystemBootstrap } from '../../src/infrastructure/bootstrap/system-bootstrap.js';
import { InMemoryStatsRepository } from '../../src/modules/stats/infrastructure/in-memory-stats.repository.js';
import { StatsUseCases } from '../../src/modules/stats/application/stats.use-cases.js';
import { registerStatsRoutes } from '../../src/modules/stats/presentation/stats.routes.js';

describe('Module: stats (Agregación por Alcance y Escaneo de Disco Cacheado 30s)', () => {
  it('bloquea COLLABORATOR, aísla MANAGER y cachea escaneo de disco 30s para ADMIN', async () => {
    const env = validateEnv({ NODE_ENV: 'test', DB_DRIVER: 'memory' });
    const db = new InMemoryDatabase();
    const hasher = new ScryptPasswordHasher();
    const idGen = new CryptoIdGenerator();
    const tokenService = new JwtTokenService({
      secret: env.JWT_SECRET,
      accessExpiresIn: env.JWT_EXPIRES_IN,
      refreshExpiresIn: env.JWT_REFRESH_EXPIRES_IN,
      pepper: env.API_KEY_PEPPER,
    });

    await runSystemBootstrap({ db, env, passwordHasher: hasher });

    const admin = Array.from(db.users.values()).find((u) => u.role === 'ADMIN')!;
    const mgrId = idGen.uuid();
    const collabId = idGen.uuid();
    const pw = await hasher.hash('Pass123!');

    db.users.set(mgrId, { id: mgrId, username: 'mgr_s', passwordHash: pw, role: 'MANAGER', tokenVersion: 0, isActive: true, createdById: admin.id, createdAt: new Date() });
    db.users.set(collabId, { id: collabId, username: 'col_s', passwordHash: pw, role: 'COLLABORATOR', tokenVersion: 0, isActive: true, createdById: mgrId, createdAt: new Date() });

    const fAdmin = idGen.uuid();
    const fMgr = idGen.uuid();
    db.folders.set(fAdmin, { id: fAdmin, name: 'AdminImgs', type: 'IMAGE', color: null, isPrivate: true, isSystem: false, parentId: null, userId: admin.id, createdAt: new Date() });
    db.folders.set(fMgr, { id: fMgr, name: 'MgrImgs', type: 'IMAGE', color: null, isPrivate: true, isSystem: false, parentId: null, userId: mgrId, createdAt: new Date() });

    db.images.set(idGen.uuid(), { id: idGen.uuid(), shortCode: 'ImgAdm0001', originalName: 'a.png', mimeType: 'image/png', sizeBytes: 500, width: 1, height: 1, metadataCard: null, storagePath: 'images/a.png', folderId: fAdmin, createdAt: new Date(), updatedAt: new Date() });
    db.images.set(idGen.uuid(), { id: idGen.uuid(), shortCode: 'ImgMgr0001', originalName: 'm.png', mimeType: 'image/png', sizeBytes: 250, width: 1, height: 1, metadataCard: null, storagePath: 'images/m.png', folderId: fMgr, createdAt: new Date(), updatedAt: new Date() });

    let dirStatCalls = 0;
    const mockFileStorage = {
      getDirectoryStats: async () => {
        dirStatCalls += 1;
        return { totalBytes: 1024, fileCount: 1 };
      },
    } as any;

    const statsRepo = new InMemoryStatsRepository(db);
    const useCases = new StatsUseCases({
      statsRepo,
      fileStorage: mockFileStorage,
      maxStorageBytes: 5 * 1024 * 1024 * 1024,
    });

    const authHooks = createAuthHooks({
      tokenService,
      findUserById: async (id) => db.users.get(id) ?? null,
      findApiClientByHash: async () => null,
      touchApiClientLastUsed: async () => {},
    });

    const app = Fastify();
    registerErrorHandler(app, 'test');
    registerStatsRoutes(app, { useCases, authHooks });

    const adminToken = tokenService.signAccessToken({ sub: admin.id, username: admin.username, role: 'ADMIN', tokenVersion: 0 });
    const mgrToken = tokenService.signAccessToken({ sub: mgrId, username: 'mgr_s', role: 'MANAGER', tokenVersion: 0 });
    const collabToken = tokenService.signAccessToken({ sub: collabId, username: 'col_s', role: 'COLLABORATOR', tokenVersion: 0 });

    assert.strictEqual(
      (await app.inject({ method: 'GET', url: '/api/v1/stats/storage', headers: { authorization: `Bearer ${collabToken}` } })).statusCode,
      403
    );

    const mgrRes = await app.inject({
      method: 'GET',
      url: '/api/v1/stats/storage',
      headers: { authorization: `Bearer ${mgrToken}` },
    });
    assert.strictEqual(mgrRes.statusCode, 200);
    assert.strictEqual(mgrRes.json().isAdmin, false);
    assert.strictEqual(mgrRes.json().database.images.count, 1);
    assert.strictEqual(mgrRes.json().database.images.sizeBytes, 250);
    assert.strictEqual(mgrRes.json().disk, null);

    // ADMIN llama dos veces -> 2da vez usa caché de disco (3 llamadas totales = images+tables+pdfs una sola vez)
    const adm1 = await app.inject({
      method: 'GET',
      url: '/api/v1/stats/storage',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const adm2 = await app.inject({
      method: 'GET',
      url: '/api/v1/stats/storage',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(adm1.statusCode, 200);
    assert.strictEqual(adm2.statusCode, 200);
    assert.strictEqual(adm1.json().database.images.count, 2);
    assert.strictEqual(dirStatCalls, 3);

    await app.close();
  });
});
