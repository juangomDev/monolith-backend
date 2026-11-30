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
import { ScryptPasswordHasher } from '../../src/infrastructure/security/scrypt-hasher.js';
import { JwtTokenService } from '../../src/infrastructure/security/jwt-token.service.js';
import { CryptoIdGenerator } from '../../src/infrastructure/system/system-adapters.js';
import { registerErrorHandler } from '../../src/infrastructure/http/error-handler.js';
import { createAuthHooks } from '../../src/infrastructure/http/auth.hooks.js';
import { runSystemBootstrap } from '../../src/infrastructure/bootstrap/system-bootstrap.js';
import { InMemoryFoldersRepository } from '../../src/modules/folders/infrastructure/in-memory-folders.repository.js';
import { InMemoryImagesRepository } from '../../src/modules/images/infrastructure/in-memory-images.repository.js';
import { SharpImageProcessor } from '../../src/modules/images/infrastructure/sharp-image.processor.js';
import { ImagesUseCases } from '../../src/modules/images/application/images.use-cases.js';
import { registerImagesRoutes } from '../../src/modules/images/presentation/images.routes.js';

const REAL_1X1_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function buildMultipart(fieldName: string, filename: string, contentType: string, data: Buffer) {
  const boundary = '----MonolithTestBoundary7MA4YWxkTrZu0gW';
  const header = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    payload: Buffer.concat([header, data, footer]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

describe('Module: images (Magic Bytes sin fake-png, Private Cache-Control, Hot-Swap y Bulk)', () => {
  const tmpDirs: string[] = [];

  after(async () => {
    await Promise.all(tmpDirs.map((d) => fs.rm(d, { recursive: true, force: true })));
  });

  async function setup() {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'monolith-images-test-'));
    tmpDirs.push(tmpDir);

    const env = validateEnv({ NODE_ENV: 'test', DB_DRIVER: 'memory', STORAGE_DIR: tmpDir });
    const db = new InMemoryDatabase();
    const fileStorage = new LocalFileStorageAdapter(tmpDir);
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

    const createMgr = async (username: string) => {
      const id = idGenerator.uuid();
      db.users.set(id, {
        id,
        username,
        passwordHash: await hasher.hash('Pass123!'),
        role: 'MANAGER',
        tokenVersion: 0,
        isActive: true,
        createdById: null,
        createdAt: new Date(),
      });
      const folderId = idGenerator.uuid();
      db.folders.set(folderId, {
        id: folderId,
        name: `${username}_imgs`,
        type: 'IMAGE',
        color: null,
        isPrivate: true,
        isSystem: false,
        parentId: null,
        userId: id,
        createdAt: new Date(),
      });
      const token = tokenService.signAccessToken({ sub: id, username, role: 'MANAGER', tokenVersion: 0 });
      return { id, folderId, token };
    };

    const mgrA = await createMgr('mgr_img_a');
    const mgrB = await createMgr('mgr_img_b');

    const foldersRepo = new InMemoryFoldersRepository(db);
    const imagesRepo = new InMemoryImagesRepository(db);
    const imageProcessor = new SharpImageProcessor();

    const useCases = new ImagesUseCases({
      imagesRepo,
      foldersRepo,
      fileStorage,
      imageProcessor,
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
    await app.register(multipart, { limits: { fileSize: 15 * 1024 * 1024 } });
    registerErrorHandler(app, 'test');
    registerImagesRoutes(app, { useCases, authHooks });

    return { app, fileStorage, mgrA, mgrB };
  }

  it('rechaza fake-png (415), sube PNG real con miniatura WebP, aplica Cache-Control private y aísla entre Managers', async () => {
    const { app, fileStorage, mgrA, mgrB } = await setup();

    // S-03: fake-png rechazado
    const fakeForm = buildMultipart('file', 'fake.png', 'image/png', Buffer.from('fake-png-bytes'));
    const fakeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/images?folderId=${mgrA.folderId}`,
      headers: { ...fakeForm.headers, authorization: `Bearer ${mgrA.token}` },
      payload: fakeForm.payload,
    });
    assert.strictEqual(fakeRes.statusCode, 415);

    // Subida PNG real
    const realForm = buildMultipart('file', 'foto.png', 'image/png', REAL_1X1_PNG);
    const upRes = await app.inject({
      method: 'POST',
      url: `/api/v1/images?folderId=${mgrA.folderId}`,
      headers: { ...realForm.headers, authorization: `Bearer ${mgrA.token}` },
      payload: realForm.payload,
    });
    assert.strictEqual(upRes.statusCode, 201);
    const img = upRes.json();
    assert.strictEqual(img.width, 1);
    assert.strictEqual(img.height, 1);
    assert.strictEqual(await fileStorage.exists(`images/thumbs/${img.shortCode}.webp`), true);

    // Entrega /i/:short_code en carpeta privada -> Cache-Control: private
    const pubRes = await app.inject({ method: 'GET', url: `/i/${img.shortCode}?v=1` });
    assert.strictEqual(pubRes.statusCode, 200);
    assert.match(String(pubRes.headers['cache-control']), /private/);

    // MANAGER B NO ve la imagen de MANAGER A en GET /api/v1/images ni puede borrarla
    const listB = await app.inject({
      method: 'GET',
      url: '/api/v1/images',
      headers: { authorization: `Bearer ${mgrB.token}` },
    });
    assert.strictEqual(listB.statusCode, 200);
    assert.strictEqual(listB.json().images.length, 0);

    const delByB = await app.inject({
      method: 'DELETE',
      url: `/api/v1/images/${img.id}`,
      headers: { authorization: `Bearer ${mgrB.token}` },
    });
    assert.strictEqual(delByB.statusCode, 403);

    // Hot-swap (PUT) preserva shortCode y actualiza metadata/rename
    const swapForm = buildMultipart('file', 'nueva.png', 'image/png', REAL_1X1_PNG);
    const swapRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/images/${img.id}`,
      headers: { ...swapForm.headers, authorization: `Bearer ${mgrA.token}` },
      payload: swapForm.payload,
    });
    assert.strictEqual(swapRes.statusCode, 200);
    assert.strictEqual(swapRes.json().shortCode, img.shortCode);

    // Bulk-delete con > 50 IDs rechazado (400 VALIDATION_ERROR)
    const tooManyIds = Array.from({ length: 51 }, () => '11111111-1111-4111-8111-111111111111');
    const badBulk = await app.inject({
      method: 'POST',
      url: '/api/v1/images/bulk-delete',
      headers: { authorization: `Bearer ${mgrA.token}` },
      payload: { ids: tooManyIds },
    });
    assert.strictEqual(badBulk.statusCode, 400);

    // Bulk-delete válido limpia disco
    const bulkDel = await app.inject({
      method: 'POST',
      url: '/api/v1/images/bulk-delete',
      headers: { authorization: `Bearer ${mgrA.token}` },
      payload: { ids: [img.id] },
    });
    assert.strictEqual(bulkDel.statusCode, 200);
    assert.strictEqual(bulkDel.json().deletedCount, 1);
    assert.strictEqual(await fileStorage.exists(`images/${img.shortCode}.png`), false);

    await app.close();
  });
});
