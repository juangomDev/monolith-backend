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
import {
  DEV_TEST_API_KEY,
  runSystemBootstrap,
} from '../../src/infrastructure/bootstrap/system-bootstrap.js';
import { InMemoryApiKeysRepository } from '../../src/modules/api-keys/infrastructure/in-memory-api-keys.repository.js';
import { ApiKeysUseCases } from '../../src/modules/api-keys/application/api-keys.use-cases.js';
import { registerApiKeysRoutes } from '../../src/modules/api-keys/presentation/api-keys.routes.js';

describe('Module: api-keys (S-02 Bloqueo a API_KEY y CRUD exclusivo de ADMIN humano)', () => {
  async function setup() {
    const env = validateEnv({ NODE_ENV: 'test', DB_DRIVER: 'memory' });
    const db = new InMemoryDatabase();
    const hasher = new ScryptPasswordHasher();
    const idGenerator = new CryptoIdGenerator();
    const tokenService = new JwtTokenService({
      secret: env.JWT_SECRET,
      accessExpiresIn: env.JWT_EXPIRES_IN,
      refreshExpiresIn: env.JWT_REFRESH_EXPIRES_IN,
      pepper: env.API_KEY_PEPPER,
    });
    const auditLogs: any[] = [];
    const auditLogger = {
      log: async (entry: any) => {
        auditLogs.push(entry);
      },
    };

    await runSystemBootstrap({ db, env, passwordHasher: hasher });

    const repo = new InMemoryApiKeysRepository(db);
    const useCases = new ApiKeysUseCases({ repo, tokenService, auditLogger, idGenerator });

    const authHooks = createAuthHooks({
      tokenService,
      findUserById: async (id) => db.users.get(id) ?? null,
      findApiClientByHash: (hash) => repo.findByKeyHash(hash),
      touchApiClientLastUsed: (id, at) => repo.touchLastUsedAt(id, at),
    });

    const app = Fastify();
    registerErrorHandler(app, 'test');
    registerApiKeysRoutes(app, { useCases, authHooks });

    const admin = Array.from(db.users.values()).find((u) => u.role === 'ADMIN')!;
    const manager = Array.from(db.users.values()).find((u) => u.role === 'MANAGER')!;

    const adminToken = tokenService.signAccessToken({
      sub: admin.id,
      username: admin.username,
      role: admin.role,
      tokenVersion: admin.tokenVersion,
    });
    const managerToken = tokenService.signAccessToken({
      sub: manager.id,
      username: manager.username,
      role: manager.role,
      tokenVersion: manager.tokenVersion,
    });

    return { app, adminToken, managerToken, auditLogs };
  }

  it('S-02: rechaza con 403 a clientes X-API-Key y a MANAGER en /api/v1/api-keys', async () => {
    const { app, managerToken } = await setup();

    const byApiKey = await app.inject({
      method: 'GET',
      url: '/api/v1/api-keys',
      headers: { 'x-api-key': DEV_TEST_API_KEY },
    });
    assert.strictEqual(byApiKey.statusCode, 403);

    const createByApiKey = await app.inject({
      method: 'POST',
      url: '/api/v1/api-keys',
      headers: { 'x-api-key': DEV_TEST_API_KEY },
      payload: { name: 'Intento Escalación' },
    });
    assert.strictEqual(createByApiKey.statusCode, 403);

    const byManager = await app.inject({
      method: 'GET',
      url: '/api/v1/api-keys',
      headers: { authorization: `Bearer ${managerToken}` },
    });
    assert.strictEqual(byManager.statusCode, 403);

    await app.close();
  });

  it('permite CRUD completo solo al ADMIN humano con validación real y auditoría', async () => {
    const { app, adminToken, auditLogs } = await setup();

    // Validación Zod real: nombre vacío -> 400 VALIDATION_ERROR
    const invalidRes = await app.inject({
      method: 'POST',
      url: '/api/v1/api-keys',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: '' },
    });
    assert.strictEqual(invalidRes.statusCode, 400);
    assert.strictEqual(invalidRes.json().code, 'VALIDATION_ERROR');

    // Crear
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/api-keys',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: 'Ruralidad Sync', description: 'Script nocturno', rateLimit: 250 },
    });
    assert.strictEqual(createRes.statusCode, 201);
    const created = createRes.json();
    assert.ok(created.key.startsWith('mk_live_'));
    assert.strictEqual(created.rateLimit, 250);

    // Listar sin exponer keyHash
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/api-keys?page=1&limit=10',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(listRes.statusCode, 200);
    assert.ok(listRes.json().keys.length >= 2);
    assert.strictEqual('keyHash' in listRes.json().keys[0], false);

    // Actualizar (retorna ApiKeyItem plano, contrato de gestor-multimedia)
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/api-keys/${created.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { rateLimit: 500, isActive: false },
    });
    assert.strictEqual(patchRes.statusCode, 200);
    assert.strictEqual(patchRes.json().rateLimit, 500);
    assert.strictEqual(patchRes.json().isActive, false);

    // Eliminar
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/api-keys/${created.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(delRes.statusCode, 200);
    assert.ok(auditLogs.some((a) => a.action === 'API_KEY_CREATE' && a.actorUsername === 'admin'));

    await app.close();
  });
});
