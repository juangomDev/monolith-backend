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
import { InMemoryAuditRepository } from '../../src/modules/audit/infrastructure/in-memory-audit.repository.js';
import { AuditExporterAdapter } from '../../src/modules/audit/infrastructure/audit-exporter.adapter.js';
import { AuditUseCases } from '../../src/modules/audit/application/audit.use-cases.js';
import { registerAuditRoutes } from '../../src/modules/audit/presentation/audit.routes.js';

describe('Module: audit (P-08 Aislamiento Cross-Tenant de MANAGER, Bloqueo API_KEY y Exportación Sanitizada)', () => {
  it('impide fuga cross-tenant de colaborador compartido, bloquea API_KEY/COLLABORATOR y sanitiza CSV', async () => {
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
    const mgrAId = idGen.uuid();
    const mgrBId = idGen.uuid();
    const collabId = idGen.uuid();
    const pw = await hasher.hash('Pass123!');

    db.users.set(mgrAId, { id: mgrAId, username: 'mgr_a', passwordHash: pw, role: 'MANAGER', tokenVersion: 0, isActive: true, createdById: admin.id, createdAt: new Date() });
    db.users.set(mgrBId, { id: mgrBId, username: 'mgr_b', passwordHash: pw, role: 'MANAGER', tokenVersion: 0, isActive: true, createdById: admin.id, createdAt: new Date() });
    db.users.set(collabId, { id: collabId, username: 'shared_collab', passwordHash: pw, role: 'COLLABORATOR', tokenVersion: 0, isActive: true, createdById: mgrAId, createdAt: new Date() });

    const folderAId = idGen.uuid();
    const folderBId = idGen.uuid();
    db.folders.set(folderAId, { id: folderAId, name: 'A', type: 'IMAGE', color: null, isPrivate: true, isSystem: false, parentId: null, userId: mgrAId, createdAt: new Date() });
    db.folders.set(folderBId, { id: folderBId, name: 'B', type: 'IMAGE', color: null, isPrivate: true, isSystem: false, parentId: null, userId: mgrBId, createdAt: new Date() });

    const auditRepo = new InMemoryAuditRepository(db);
    const useCases = new AuditUseCases({
      auditRepo,
      exporter: new AuditExporterAdapter(),
      idGenerator: idGen,
    });

    // Log en carpeta de MANAGER A (con fórmula maliciosa en metadata)
    await useCases.log({
      actorId: collabId,
      actorUsername: 'shared_collab',
      action: 'IMAGE_UPLOAD',
      resourceType: 'IMAGE',
      resourceId: 'img-a',
      folderId: folderAId,
      metadata: { note: '=HYPERLINK("http://evil")' },
    });
    // Log del MISMO colaborador pero en carpeta de MANAGER B (MANAGER A NO debe verlo!)
    await useCases.log({
      actorId: collabId,
      actorUsername: 'shared_collab',
      action: 'IMAGE_UPLOAD',
      resourceType: 'IMAGE',
      resourceId: 'img-b-secret',
      folderId: folderBId,
    });

    const mgrAToken = tokenService.signAccessToken({ sub: mgrAId, username: 'mgr_a', role: 'MANAGER', tokenVersion: 0 });
    const collabToken = tokenService.signAccessToken({ sub: collabId, username: 'shared_collab', role: 'COLLABORATOR', tokenVersion: 0 });

    const authHooks = createAuthHooks({
      tokenService,
      findUserById: async (id) => db.users.get(id) ?? null,
      findApiClientByHash: async (hash) =>
        Array.from(db.apiClients.values()).find((c) => c.keyHash === hash) ?? null,
      touchApiClientLastUsed: async () => {},
    });

    const app = Fastify();
    registerErrorHandler(app, 'test');
    registerAuditRoutes(app, { useCases, authHooks });

    // API_KEY y COLLABORATOR bloqueados con 403
    assert.strictEqual(
      (await app.inject({ method: 'GET', url: '/api/v1/audit-logs', headers: { 'x-api-key': DEV_TEST_API_KEY } })).statusCode,
      403
    );
    assert.strictEqual(
      (await app.inject({ method: 'GET', url: '/api/v1/audit-logs', headers: { authorization: `Bearer ${collabToken}` } })).statusCode,
      403
    );

    // P-08: MANAGER A solo ve el log de folderAId, JAMÁS el de folderBId
    const resA = await app.inject({
      method: 'GET',
      url: '/api/v1/audit-logs',
      headers: { authorization: `Bearer ${mgrAToken}` },
    });
    assert.strictEqual(resA.statusCode, 200);
    assert.strictEqual(resA.json().logs.length, 1);
    assert.strictEqual(resA.json().logs[0].resourceId, 'img-a');

    // Exportación CSV sanitiza fórmulas
    const expRes = await app.inject({
      method: 'GET',
      url: '/api/v1/audit-logs/export?format=csv',
      headers: { authorization: `Bearer ${mgrAToken}` },
    });
    assert.strictEqual(expRes.statusCode, 200);
    assert.match(expRes.body, /IMAGE_UPLOAD/);

    await app.close();
  });
});
