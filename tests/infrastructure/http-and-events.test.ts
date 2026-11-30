import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { z } from 'zod';
import { InMemoryEventBus } from '../../src/infrastructure/events/in-memory-event-bus.js';
import { buildCorsOriginValidator } from '../../src/infrastructure/http/cors.js';
import { parseOrThrow } from '../../src/infrastructure/http/validation.js';
import { registerErrorHandler } from '../../src/infrastructure/http/error-handler.js';
import { createAuthHooks } from '../../src/infrastructure/http/auth.hooks.js';
import { JwtTokenService } from '../../src/infrastructure/security/jwt-token.service.js';
import { ScryptPasswordHasher } from '../../src/infrastructure/security/scrypt-hasher.js';
import { InMemoryDatabase } from '../../src/infrastructure/database/in-memory-store.js';
import { runSystemBootstrap } from '../../src/infrastructure/bootstrap/system-bootstrap.js';
import { validateEnv } from '../../src/core/config/env.js';

describe('Infrastructure: EventBus, CORS, Zod Validation, Auth Hooks y Bootstrap', () => {
  it('InMemoryEventBus aísla instancias y contiene errores de suscriptores asíncronos', async () => {
    const busA = new InMemoryEventBus();
    const busB = new InMemoryEventBus();
    const received: string[] = [];

    busA.on('folder.deleted', async () => {
      throw new Error('listener roto');
    });
    busA.on('folder.deleted', (payload) => {
      received.push(payload.folderId);
    });
    busB.on('folder.deleted', () => {
      received.push('WRONG_BUS');
    });

    busA.emit('folder.deleted', { folderId: 'f-1', deletedFolderIds: ['f-1'] });
    await new Promise((r) => setTimeout(r, 10));

    assert.deepStrictEqual(received, ['f-1']);
  });

  it('CORS bloquea localhost y sslip.io en producción salvo whitelist explícita', () => {
    const prodStrict = buildCorsOriginValidator({
      NODE_ENV: 'production',
      CORS_ALLOWED_ORIGINS: 'https://panel.empresa.com',
      CORS_ALLOW_SSLIP: false,
    });
    assert.strictEqual(prodStrict('https://panel.empresa.com'), true);
    assert.strictEqual(prodStrict('http://localhost:5173'), false);
    assert.strictEqual(prodStrict('http://app.192.168.1.10.sslip.io'), false);

    const prodSslip = buildCorsOriginValidator({
      NODE_ENV: 'production',
      CORS_ALLOWED_ORIGINS: '',
      CORS_ALLOW_SSLIP: true,
    });
    assert.strictEqual(prodSslip('https://app.10.20.30.40.sslip.io'), true);

    const dev = buildCorsOriginValidator({
      NODE_ENV: 'development',
      CORS_ALLOWED_ORIGINS: '',
      CORS_ALLOW_SSLIP: false,
    });
    assert.strictEqual(dev('http://localhost:5173'), true);
  });

  it('parseOrThrow convierte errores Zod en AppError 400 con invalidParams RFC 7807', () => {
    const schema = z.object({ name: z.string().min(3) });
    assert.throws(
      () => parseOrThrow(schema, { name: 'a' }),
      (err: any) =>
        err.status === 400 &&
        err.code === 'VALIDATION_ERROR' &&
        Array.isArray(err.invalidParams) &&
        err.invalidParams[0].name === 'name'
    );
  });

  it('AuthHooks rechaza refresh tokens como Bearer, sincroniza rol desde BD y bloquea API_KEY en gobernanza', async () => {
    const db = new InMemoryDatabase();
    const jwt = new JwtTokenService({
      secret: 'test_super_secret_key_that_is_at_least_32_characters',
      accessExpiresIn: '15m',
      refreshExpiresIn: '7d',
      pepper: 'test_pepper_at_least_16_chars',
    });

    db.users.set('u-1', {
      id: 'u-1',
      username: 'maria_live',
      passwordHash: 'salt:hash',
      role: 'COLLABORATOR', // degradada en BD aunque su JWT decía MANAGER
      tokenVersion: 1,
      isActive: true,
      createdById: null,
      createdAt: new Date(),
    });

    const rawApiKey = 'mk_live_machine_key_001';
    db.apiClients.set('c-1', {
      id: 'c-1',
      name: 'ruralidad-bot',
      description: null,
      keyPrefix: rawApiKey.slice(0, 16),
      keyHash: jwt.hashOpaqueToken(rawApiKey),
      rateLimit: 42,
      isActive: true,
      lastUsedAt: null,
      createdAt: new Date(),
    });

    const authHooks = createAuthHooks({
      tokenService: jwt,
      findUserById: async (id) => db.users.get(id) ?? null,
      findApiClientByHash: async (hash) =>
        Array.from(db.apiClients.values()).find((c) => c.keyHash === hash) ?? null,
      touchApiClientLastUsed: async (id, at) => {
        const client = db.apiClients.get(id);
        if (client) client.lastUsedAt = at;
      },
    });

    const app = Fastify();
    registerErrorHandler(app, 'test');

    app.get('/op', { preHandler: [authHooks.authenticate] }, async (req) => ({ principal: req.principal }));
    app.get(
      '/gov',
      { preHandler: [authHooks.authenticate, authHooks.requireHumanAdmin] },
      async () => ({ ok: true })
    );

    const staleRoleToken = jwt.signAccessToken({
      sub: 'u-1',
      username: 'maria_old',
      role: 'MANAGER',
      tokenVersion: 1,
    });
    const refreshToken = jwt.signRefreshToken({
      sub: 'u-1',
      tokenVersion: 1,
      familyId: 'fam-1',
      jti: 'jti-1',
    });

    // Refresh token como Bearer -> 401
    const rRefresh = await app.inject({
      method: 'GET',
      url: '/op',
      headers: { authorization: `Bearer ${refreshToken}` },
    });
    assert.strictEqual(rRefresh.statusCode, 401);

    // Access token válido -> sincroniza role y username LIVE desde BD
    const rSync = await app.inject({
      method: 'GET',
      url: '/op',
      headers: { authorization: `Bearer ${staleRoleToken}` },
    });
    assert.strictEqual(rSync.statusCode, 200);
    assert.deepStrictEqual(rSync.json().principal, {
      kind: 'USER',
      id: 'u-1',
      username: 'maria_live',
      role: 'COLLABORATOR',
    });

    // API_KEY en operativo -> 200 y actualiza lastUsedAt; en gobernanza -> 403
    const rKeyOp = await app.inject({
      method: 'GET',
      url: '/op',
      headers: { 'x-api-key': rawApiKey },
    });
    assert.strictEqual(rKeyOp.statusCode, 200);
    assert.strictEqual(rKeyOp.json().principal.kind, 'API_KEY');
    assert.ok(db.apiClients.get('c-1')?.lastUsedAt instanceof Date);

    const rKeyGov = await app.inject({
      method: 'GET',
      url: '/gov',
      headers: { 'x-api-key': rawApiKey },
    });
    assert.strictEqual(rKeyGov.statusCode, 403);

    await app.close();
  });

  it('runSystemBootstrap crea admin, ai_manager, shared y NUNCA siembra API key dev en producción', async () => {
    const devDb = new InMemoryDatabase();
    const hasher = new ScryptPasswordHasher();
    const devEnv = validateEnv({ NODE_ENV: 'development', DB_DRIVER: 'memory' });

    await runSystemBootstrap({ db: devDb, env: devEnv, passwordHasher: hasher });
    assert.strictEqual(devDb.users.size, 2);
    assert.strictEqual(devDb.apiClients.size, 1);
    assert.ok(Array.from(devDb.folders.values()).some((f) => f.isSystem && f.name === 'shared'));

    // Idempotente en segunda ejecución
    await runSystemBootstrap({ db: devDb, env: devEnv, passwordHasher: hasher });
    assert.strictEqual(devDb.users.size, 2);
    assert.strictEqual(devDb.apiClients.size, 1);

    // En producción NO siembra la clave dev
    const prodDb = new InMemoryDatabase();
    const prodEnv = validateEnv({
      NODE_ENV: 'production',
      DB_DRIVER: 'prisma',
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
      JWT_SECRET: 'prod_jwt_secret_super_strong_value_1234567890',
      ADMIN_PASSWORD: 'ProdAdminPassword!99',
      AI_MANAGER_PASSWORD: 'ProdAiPassword!99',
      API_KEY_PEPPER: 'prod_pepper_super_strong_value_1234567890',
    });

    await runSystemBootstrap({ db: prodDb, env: prodEnv, passwordHasher: hasher });
    assert.strictEqual(prodDb.users.size, 2);
    assert.strictEqual(prodDb.apiClients.size, 0);
  });
});
