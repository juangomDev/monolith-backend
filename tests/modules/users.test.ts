import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import { validateEnv } from '../../src/core/config/env.js';
import { InMemoryDatabase } from '../../src/infrastructure/database/in-memory-store.js';
import { InMemoryTransactionManager } from '../../src/infrastructure/database/in-memory-tx.js';
import { LocalFileStorageAdapter } from '../../src/infrastructure/storage/local-file-storage.adapter.js';
import { ScryptPasswordHasher } from '../../src/infrastructure/security/scrypt-hasher.js';
import { JwtTokenService } from '../../src/infrastructure/security/jwt-token.service.js';
import { CryptoIdGenerator } from '../../src/infrastructure/system/system-adapters.js';
import { registerErrorHandler } from '../../src/infrastructure/http/error-handler.js';
import { createAuthHooks } from '../../src/infrastructure/http/auth.hooks.js';
import { runSystemBootstrap } from '../../src/infrastructure/bootstrap/system-bootstrap.js';
import { InMemoryUsersRepository } from '../../src/modules/users/infrastructure/in-memory-users.repository.js';
import { InMemoryRefreshTokensRepository } from '../../src/modules/users/infrastructure/in-memory-refresh-tokens.repository.js';
import { UsersUseCases } from '../../src/modules/users/application/users.use-cases.js';
import { AuthUseCases } from '../../src/modules/users/application/auth.use-cases.js';
import { registerUsersRoutes } from '../../src/modules/users/presentation/users.routes.js';

function extractCookie(res: { headers: Record<string, any> }, name: string): string | undefined {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  for (const item of list) {
    const match = String(item).match(new RegExp(`^${name}=([^;]+)`));
    if (match) return decodeURIComponent(match[1]);
  }
  return undefined;
}

describe('Module: users (Auth Rotation, Multi-tab Grace, RBAC y Cascade Cleanup)', () => {
  const tmpDirs: string[] = [];

  after(async () => {
    await Promise.all(tmpDirs.map((d) => fs.rm(d, { recursive: true, force: true })));
  });

  async function setup(initialNow = new Date('2026-11-29T12:00:00.000Z')) {
    let currentTime = new Date(initialNow);
    const clock = {
      now: () => new Date(currentTime),
      advanceMs: (ms: number) => {
        currentTime = new Date(currentTime.getTime() + ms);
      },
    };

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'monolith-users-test-'));
    tmpDirs.push(tmpDir);

    const env = validateEnv({ NODE_ENV: 'test', DB_DRIVER: 'memory', STORAGE_DIR: tmpDir });
    const db = new InMemoryDatabase();
    const txManager = new InMemoryTransactionManager(db);
    const fileStorage = new LocalFileStorageAdapter(tmpDir);
    const passwordHasher = new ScryptPasswordHasher();
    const idGenerator = new CryptoIdGenerator();
    const tokenService = new JwtTokenService({
      secret: env.JWT_SECRET,
      accessExpiresIn: env.JWT_EXPIRES_IN,
      refreshExpiresIn: env.JWT_REFRESH_EXPIRES_IN,
      pepper: env.API_KEY_PEPPER,
    });
    const auditEvents: any[] = [];
    const auditLogger = {
      log: async (entry: any) => {
        auditEvents.push(entry);
      },
    };

    await runSystemBootstrap({ db, env, passwordHasher });

    const usersRepo = new InMemoryUsersRepository(db);
    const refreshTokensRepo = new InMemoryRefreshTokensRepository(db);

    const authUseCases = new AuthUseCases({
      usersRepo,
      refreshTokensRepo,
      passwordHasher,
      tokenService,
      txManager,
      auditLogger,
      clock,
      idGenerator,
    });

    const usersUseCases = new UsersUseCases({
      usersRepo,
      refreshTokensRepo,
      passwordHasher,
      txManager,
      fileStorage,
      auditLogger,
      idGenerator,
      env,
    });

    const authHooks = createAuthHooks({
      tokenService,
      findUserById: (id) => usersRepo.findById(id),
      findApiClientByHash: async (hash) =>
        Array.from(db.apiClients.values()).find((c) => c.keyHash === hash) ?? null,
      touchApiClientLastUsed: async () => {},
    });

    const app = Fastify();
    await app.register(cookie);
    registerErrorHandler(app, 'test');
    registerUsersRoutes(app, { authUseCases, usersUseCases, authHooks, env });

    return { app, db, fileStorage, clock, auditEvents, env };
  }

  it('rota refresh tokens en un solo uso, tolera carrera multi-pestaña (<=10s) y revoca la familia ante reuso (>10s)', async () => {
    const { app, clock, auditEvents, env } = await setup();

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD },
    });
    assert.strictEqual(loginRes.statusCode, 200);
    const rt1 = extractCookie(loginRes, 'refreshToken');
    assert.ok(rt1);

    // Primera rotación: rt1 -> rt2
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: { cookie: `refreshToken=${rt1}` },
    });
    assert.strictEqual(r1.statusCode, 200);
    const rt2 = extractCookie(r1, 'refreshToken');
    assert.ok(rt2 && rt2 !== rt1);

    // Carrera multi-pestaña dentro de ventana de 10s (ej. +3s): rt1 sigue devolviendo access token sin matar familia
    clock.advanceMs(3_000);
    const rRace = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: { cookie: `refreshToken=${rt1}` },
    });
    assert.strictEqual(rRace.statusCode, 200);
    assert.ok(rRace.json().token);

    // Ataque de reuso después de ventana de gracia (+15s): revoca TODA la familia
    clock.advanceMs(15_000);
    const rReuse = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: { cookie: `refreshToken=${rt1}` },
    });
    assert.strictEqual(rReuse.statusCode, 401);
    assert.strictEqual(rReuse.json().code, 'SESSION_REVOKED');
    assert.ok(auditEvents.some((e) => e.action === 'AUTH_REFRESH_REUSE_DETECTED'));

    // Ahora incluso rt2 (de la misma familia comprometida) es rechazado
    const rAfterRevoke = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: { cookie: `refreshToken=${rt2}` },
    });
    assert.strictEqual(rAfterRevoke.statusCode, 401);

    await app.close();
  });

  it('logout rechaza tokens revocados/ausentes y revoca correctamente sesiones válidas', async () => {
    const { app, env } = await setup();

    const noAuth = await app.inject({ method: 'POST', url: '/api/v1/auth/logout' });
    assert.strictEqual(noAuth.statusCode, 401);

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD },
    });
    const accessToken = loginRes.json().token as string;

    // Bearer-only logout incrementa tokenVersion
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    assert.strictEqual(logoutRes.statusCode, 200);

    // Reutilizar el mismo Bearer en /auth/me o /auth/logout debe fallar con 401
    const meAfter = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    assert.strictEqual(meAfter.statusCode, 401);

    const secondLogout = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    assert.strictEqual(secondLogout.statusCode, 401);

    await app.close();
  });

  it('creación jerárquica crea carpeta raíz privada para MANAGER, protege cuentas de sistema y limpia disco en DELETE', async () => {
    const { app, db, fileStorage, env } = await setup();

    const loginAdmin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD },
    });
    const adminToken = loginAdmin.json().token as string;
    const adminId = loginAdmin.json().user.id as string;

    // ADMIN no puede resetear su propia contraseña sin currentPassword
    const selfReset = await app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${adminId}/password`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { newPassword: 'NewPassword99!' },
    });
    assert.strictEqual(selfReset.statusCode, 400);

    // ADMIN crea MANAGER -> crea automáticamente carpeta raíz privada
    const createMgr = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { username: 'mgr_norte', password: 'Password123!', role: 'MANAGER' },
    });
    assert.strictEqual(createMgr.statusCode, 201);
    const mgrId = createMgr.json().user.id as string;

    const mgrFolder = Array.from(db.folders.values()).find(
      (f) => f.userId === mgrId && f.parentId === null
    );
    assert.ok(mgrFolder);
    assert.strictEqual(mgrFolder.type, 'CONTAINER');
    assert.strictEqual(mgrFolder.isPrivate, true);

    // Simular archivo en disco propiedad de esa carpeta del manager
    await fileStorage.writeBuffer('images/mgr_asset.png', Buffer.from('binary'));
    await fileStorage.writeBuffer('images/thumbs/mgr_asset.webp', Buffer.from('thumb'));
    db.images.set('img-1', {
      id: 'img-1',
      shortCode: 'ImgCode123',
      originalName: 'foto.png',
      mimeType: 'image/png',
      sizeBytes: 6,
      width: 10,
      height: 10,
      metadataCard: null,
      storagePath: 'images/mgr_asset.png',
      folderId: mgrFolder.id,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // MANAGER puede crear COLLABORATOR pero NO otro MANAGER
    const loginMgr = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'mgr_norte', password: 'Password123!' },
    });
    const mgrToken = loginMgr.json().token as string;

    const badMgrCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: { authorization: `Bearer ${mgrToken}` },
      payload: { username: 'mgr_clone', password: 'Password123!', role: 'MANAGER' },
    });
    assert.strictEqual(badMgrCreate.statusCode, 403);

    const collabCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: { authorization: `Bearer ${mgrToken}` },
      payload: { username: 'collab_1', password: 'Password123!' },
    });
    assert.strictEqual(collabCreate.statusCode, 201);
    assert.strictEqual(collabCreate.json().user.role, 'COLLABORATOR');

    // ADMIN elimina MANAGER -> borra usuario, carpetas y archivos del disco (principal + miniatura)
    const delMgr = await app.inject({
      method: 'DELETE',
      url: `/api/v1/users/${mgrId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(delMgr.statusCode, 200);
    assert.strictEqual(await fileStorage.exists('images/mgr_asset.png'), false);
    assert.strictEqual(await fileStorage.exists('images/thumbs/mgr_asset.webp'), false);

    await app.close();
  });
});
