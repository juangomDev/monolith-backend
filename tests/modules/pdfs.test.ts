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
import { InMemoryFolderAssetsAdapter } from '../../src/modules/folders/infrastructure/in-memory-folder-assets.adapter.js';
import { MoveResourceUseCase } from '../../src/modules/folders/application/move-resource.use-case.js';
import { InMemoryPdfsRepository } from '../../src/modules/pdfs/infrastructure/in-memory-pdfs.repository.js';
import { PdfsUseCases } from '../../src/modules/pdfs/application/pdfs.use-cases.js';
import { registerPdfsRoutes } from '../../src/modules/pdfs/presentation/pdfs.routes.js';

function buildMultipart(filename: string, data: Buffer) {
  const boundary = '----MonolithPdfBoundary7MA4YWxkTrZu0gW';
  const header = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/pdf\r\n\r\n`
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    payload: Buffer.concat([header, data, footer]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

describe('Module: pdfs (Validación de Permisos Pre-Parseo, Doble Artefacto, Hot-Swap y /p/:code)', () => {
  const tmpDirs: string[] = [];

  after(async () => {
    await Promise.all(tmpDirs.map((d) => fs.rm(d, { recursive: true, force: true })));
  });

  async function setup() {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'monolith-pdfs-test-'));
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
    const mgrId = idGenerator.uuid();
    db.users.set(mgrId, {
      id: mgrId,
      username: 'mgr_pdf',
      passwordHash: await hasher.hash('Pass123!'),
      role: 'MANAGER',
      tokenVersion: 0,
      isActive: true,
      createdById: admin.id,
      createdAt: new Date(),
    });

    const adminPdfFolderId = idGenerator.uuid();
    db.folders.set(adminPdfFolderId, {
      id: adminPdfFolderId,
      name: 'Docs Admin Privados',
      type: 'PDF',
      color: null,
      isPrivate: true,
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
    const mgrToken = tokenService.signAccessToken({
      sub: mgrId,
      username: 'mgr_pdf',
      role: 'MANAGER',
      tokenVersion: 0,
    });

    let parseInvocations = 0;
    const pdfParser = {
      parse: async (_buf: Buffer, filename: string) => {
        parseInvocations += 1;
        return {
          pageCount: 2,
          isScanned: false,
          pages: [
            { pageNumber: 1, text: 'Manual de operaciones página uno' },
            { pageNumber: 2, text: 'Anexo financiero página dos' },
          ],
          metadataCard: { title: filename.replace(/\.pdf$/i, ''), keywords: ['manual'] },
        };
      },
    };

    const foldersRepo = new InMemoryFoldersRepository(db);
    const pdfsRepo = new InMemoryPdfsRepository(db);
    const assetsPort = new InMemoryFolderAssetsAdapter(db);
    const moveResourceUseCase = new MoveResourceUseCase({ foldersRepo, assetsPort, auditLogger });

    const useCases = new PdfsUseCases({
      pdfsRepo,
      foldersRepo,
      fileStorage,
      pdfParser,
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
    await app.register(multipart, { limits: { fileSize: 55 * 1024 * 1024 } });
    registerErrorHandler(app, 'test');
    registerPdfsRoutes(app, { useCases, moveResourceUseCase, authHooks });

    return { app, fileStorage, adminToken, mgrToken, adminPdfFolderId, getParseCalls: () => parseInvocations };
  }

  it('verifica permisos de carpeta ANTES de parsear PDF, sirve /p/:code con format=text&page=2 y limpia ambos artefactos al eliminar', async () => {
    const { app, fileStorage, adminToken, mgrToken, adminPdfFolderId, getParseCalls } = await setup();

    const validPdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');

    // MANAGER sin acceso a carpeta de ADMIN -> 403 SIN haber invocado el parser PDF
    const blockedForm = buildMultipart('intruso.pdf', validPdf);
    const blockedRes = await app.inject({
      method: 'POST',
      url: `/api/v1/pdfs?folderId=${adminPdfFolderId}`,
      headers: { ...blockedForm.headers, authorization: `Bearer ${mgrToken}` },
      payload: blockedForm.payload,
    });
    assert.strictEqual(blockedRes.statusCode, 403);
    assert.strictEqual(getParseCalls(), 0);

    // ADMIN sube PDF válido
    const okForm = buildMultipart('manual.pdf', validPdf);
    const upRes = await app.inject({
      method: 'POST',
      url: `/api/v1/pdfs?folderId=${adminPdfFolderId}`,
      headers: { ...okForm.headers, authorization: `Bearer ${adminToken}` },
      payload: okForm.payload,
    });
    assert.strictEqual(upRes.statusCode, 201);
    const pdf = upRes.json();
    assert.strictEqual(pdf.pageCount, 2);
    assert.strictEqual(await fileStorage.exists(`pdfs/${pdf.shortCode}.pdf`), true);
    assert.strictEqual(await fileStorage.exists(`pdfs/${pdf.shortCode}.text.json.gz`), true);

    // Entrega /p/:short_code en carpeta privada -> Cache-Control: private
    const dlRes = await app.inject({ method: 'GET', url: `/p/${pdf.shortCode}` });
    assert.strictEqual(dlRes.statusCode, 200);
    assert.match(String(dlRes.headers['cache-control']), /private/);

    // ?format=text&page=2 devuelve únicamente página 2
    const textRes = await app.inject({ method: 'GET', url: `/p/${pdf.shortCode}?format=text&page=2` });
    assert.strictEqual(textRes.statusCode, 200);
    assert.strictEqual(textRes.json().pages.length, 1);
    assert.strictEqual(textRes.json().pages[0].pageNumber, 2);

    // Metadata manual se preserva tras Hot-Swap (PUT)
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/pdfs/${pdf.id}/metadata`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: 'Manual Corporativo Editado', tags: ['iso'] },
    });
    const swapForm = buildMultipart('manual_v2.pdf', validPdf);
    const swapRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/pdfs/${pdf.id}`,
      headers: { ...swapForm.headers, authorization: `Bearer ${adminToken}` },
      payload: swapForm.payload,
    });
    assert.strictEqual(swapRes.statusCode, 200);
    assert.strictEqual(swapRes.json().metadataCard.title, 'Manual Corporativo Editado');

    // Eliminar borra .pdf y .text.json.gz
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/pdfs/${pdf.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(delRes.statusCode, 200);
    assert.strictEqual(await fileStorage.exists(`pdfs/${pdf.shortCode}.pdf`), false);
    assert.strictEqual(await fileStorage.exists(`pdfs/${pdf.shortCode}.text.json.gz`), false);

    await app.close();
  });
});
