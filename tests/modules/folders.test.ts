import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { validateEnv } from '../../src/core/config/env.js';
import { InMemoryDatabase } from '../../src/infrastructure/database/in-memory-store.js';
import { InMemoryTransactionManager } from '../../src/infrastructure/database/in-memory-tx.js';
import { LocalFileStorageAdapter } from '../../src/infrastructure/storage/local-file-storage.adapter.js';
import { InMemoryEventBus } from '../../src/infrastructure/events/in-memory-event-bus.js';
import { ScryptPasswordHasher } from '../../src/infrastructure/security/scrypt-hasher.js';
import { JwtTokenService } from '../../src/infrastructure/security/jwt-token.service.js';
import { CryptoIdGenerator } from '../../src/infrastructure/system/system-adapters.js';
import { registerErrorHandler } from '../../src/infrastructure/http/error-handler.js';
import { createAuthHooks } from '../../src/infrastructure/http/auth.hooks.js';
import { runSystemBootstrap } from '../../src/infrastructure/bootstrap/system-bootstrap.js';
import { InMemoryFoldersRepository } from '../../src/modules/folders/infrastructure/in-memory-folders.repository.js';
import { InMemoryFolderSharesRepository } from '../../src/modules/folders/infrastructure/in-memory-folder-shares.repository.js';
import { InMemoryFolderAssetsAdapter } from '../../src/modules/folders/infrastructure/in-memory-folder-assets.adapter.js';
import { FoldersUseCases } from '../../src/modules/folders/application/folders.use-cases.js';
import { FolderSharesUseCases } from '../../src/modules/folders/application/folder-shares.use-cases.js';
import { MoveResourceUseCase } from '../../src/modules/folders/application/move-resource.use-case.js';
import { registerFoldersRoutes } from '../../src/modules/folders/presentation/folders.routes.js';
import { registerFolderSharesRoutes } from '../../src/modules/folders/presentation/folder-shares.routes.js';

describe('Module: folders y shares (Aislamiento Multi-Manager, shared 3 niveles, IDOR Move y Cascade Disk)', () => {
  const tmpDirs: string[] = [];

  after(async () => {
    await Promise.all(tmpDirs.map((d) => fs.rm(d, { recursive: true, force: true })));
  });

  async function setup() {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'monolith-folders-test-'));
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

    await runSystemBootstrap({ db, env, passwordHasher: hasher });

    const admin = Array.from(db.users.values()).find((u) => u.role === 'ADMIN')!;
    const sharedVault = Array.from(db.folders.values()).find((f) => f.isSystem)!;

    const createUserWithToken = async (
      username: string,
      role: 'MANAGER' | 'COLLABORATOR',
      createdById: string
    ) => {
      const id = idGenerator.uuid();
      db.users.set(id, {
        id,
        username,
        passwordHash: await hasher.hash('Pass123!'),
        role,
        tokenVersion: 0,
        isActive: true,
        createdById,
        createdAt: new Date(),
      });
      const token = tokenService.signAccessToken({ sub: id, username, role, tokenVersion: 0 });
      return { id, username, role, token };
    };

    const adminToken = tokenService.signAccessToken({
      sub: admin.id,
      username: admin.username,
      role: 'ADMIN',
      tokenVersion: 0,
    });
    const mgrA = await createUserWithToken('mgr_a', 'MANAGER', admin.id);
    const mgrB = await createUserWithToken('mgr_b', 'MANAGER', admin.id);
    const collab = await createUserWithToken('collab_a', 'COLLABORATOR', mgrA.id);

    const foldersRepo = new InMemoryFoldersRepository(db);
    const sharesRepo = new InMemoryFolderSharesRepository(db);
    const assetsPort = new InMemoryFolderAssetsAdapter(db);

    const foldersUseCases = new FoldersUseCases({
      foldersRepo,
      txManager,
      fileStorage,
      eventBus,
      auditLogger,
      idGenerator,
    });
    const sharesUseCases = new FolderSharesUseCases({
      foldersRepo,
      sharesRepo,
      eventBus,
      auditLogger,
      idGenerator,
      aiManagerUsername: env.AI_MANAGER_USERNAME,
    });
    const moveResourceUseCase = new MoveResourceUseCase({
      foldersRepo,
      assetsPort,
      auditLogger,
    });

    const authHooks = createAuthHooks({
      tokenService,
      findUserById: async (id) => db.users.get(id) ?? null,
      findApiClientByHash: async () => null,
      touchApiClientLastUsed: async () => {},
    });

    const app = Fastify();
    registerErrorHandler(app, 'test');
    registerFoldersRoutes(app, { foldersUseCases, moveResourceUseCase, authHooks });
    registerFolderSharesRoutes(app, { sharesUseCases, authHooks });

    return { app, db, fileStorage, eventBus, adminToken, mgrA, mgrB, collab, sharedVault };
  }

  it('P-01 y P-02: aislamiento total entre MANAGER A y MANAGER B + bóveda shared en 3 niveles', async () => {
    const { app, adminToken, mgrA, mgrB, collab, sharedVault } = await setup();

    // MANAGER A crea carpeta con isPrivate: false -> MANAGER B NO debe verla ni leerla
    const createA = await app.inject({
      method: 'POST',
      url: '/api/v1/folders',
      headers: { authorization: `Bearer ${mgrA.token}` },
      payload: { name: 'Proyecto A', type: 'CONTAINER', isPrivate: false },
    });
    assert.strictEqual(createA.statusCode, 201);
    const folderAId = createA.json().folder.id as string;

    const listB = await app.inject({
      method: 'GET',
      url: '/api/v1/folders',
      headers: { authorization: `Bearer ${mgrB.token}` },
    });
    assert.strictEqual(listB.statusCode, 200);
    assert.strictEqual(listB.json().folders.some((f: any) => f.id === folderAId), false);

    const getAbyB = await app.inject({
      method: 'GET',
      url: `/api/v1/folders/${folderAId}`,
      headers: { authorization: `Bearer ${mgrB.token}` },
    });
    assert.strictEqual(getAbyB.statusCode, 403);

    // ADMIN crea subcarpeta Nivel 2 y Nivel 3 en shared -> visible en READ para COLLABORATOR y MANAGER
    const sharedL2 = await app.inject({
      method: 'POST',
      url: '/api/v1/folders',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: 'Politicas', type: 'CONTAINER', parentId: sharedVault.id },
    });
    assert.strictEqual(sharedL2.statusCode, 201);

    const sharedL3 = await app.inject({
      method: 'POST',
      url: '/api/v1/folders',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: 'PDFs 2026', type: 'PDF', parentId: sharedL2.json().folder.id },
    });
    assert.strictEqual(sharedL3.statusCode, 201);

    // Nivel 3 CONTAINER debe rechazarse (400)
    const badL3Container = await app.inject({
      method: 'POST',
      url: '/api/v1/folders',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: 'NoPermitido', type: 'CONTAINER', parentId: sharedL2.json().folder.id },
    });
    assert.strictEqual(badL3Container.statusCode, 400);

    // COLLABORATOR ve shared + L2 + L3 con myPermission: 'READ'
    const treeCollab = await app.inject({
      method: 'GET',
      url: '/api/v1/folders/tree',
      headers: { authorization: `Bearer ${collab.token}` },
    });
    assert.strictEqual(treeCollab.statusCode, 200);
    const sharedNode = treeCollab.json().tree.find((n: any) => n.id === sharedVault.id);
    assert.ok(sharedNode);
    assert.strictEqual(sharedNode.myPermission, 'READ');
    assert.strictEqual(sharedNode.children[0].children[0].myPermission, 'READ');

    // COLLABORATOR NO puede crear dentro de shared
    const createInShared = await app.inject({
      method: 'POST',
      url: '/api/v1/folders',
      headers: { authorization: `Bearer ${collab.token}` },
      payload: { name: 'Intruso', type: 'IMAGE', parentId: sharedVault.id },
    });
    assert.strictEqual(createInShared.statusCode, 403);

    await app.close();
  });

  it('P-03, P-04, P-05 y Shares: Control Supremo, IDOR move bloqueado, revocación emite evento y cascade disk cleanup', async () => {
    const { app, db, fileStorage, eventBus, adminToken, mgrA, mgrB, collab } = await setup();

    const revokedEvents: Array<{ folderId: string; targetUserId: string }> = [];
    const deletedEvents: Array<{ folderId: string; deletedFolderIds: string[] }> = [];
    eventBus.on('folder.share.revoked', (p) => {
      revokedEvents.push(p);
    });
    eventBus.on('folder.deleted', (p) => {
      deletedEvents.push(p);
    });

    // MANAGER A crea raíz privada
    const rootA = await app.inject({
      method: 'POST',
      url: '/api/v1/folders',
      headers: { authorization: `Bearer ${mgrA.token}` },
      payload: { name: 'Privada A', type: 'CONTAINER', isPrivate: true },
    });
    const rootAId = rootA.json().folder.id as string;

    // MANAGER A comparte raíz con COLLABORATOR en EDIT
    const shareRes = await app.inject({
      method: 'POST',
      url: `/api/v1/folders/${rootAId}/shares`,
      headers: { authorization: `Bearer ${mgrA.token}` },
      payload: { userId: collab.id, permission: 'EDIT' },
    });
    assert.strictEqual(shareRes.statusCode, 201);

    // COLLABORATOR crea subcarpeta IMAGE dentro -> dueño DEBE ser MANAGER A (root owner!)
    const subCollab = await app.inject({
      method: 'POST',
      url: '/api/v1/folders',
      headers: { authorization: `Bearer ${collab.token}` },
      payload: { name: 'Fotos Campo', type: 'IMAGE', parentId: rootAId },
    });
    assert.strictEqual(subCollab.statusCode, 201);
    const subId = subCollab.json().folder.id as string;
    assert.strictEqual(subCollab.json().folder.userId, mgrA.id);

    // COLLABORATOR NO puede renombrar, borrar ni listar shares de la subcarpeta
    assert.strictEqual(
      (
        await app.inject({
          method: 'PATCH',
          url: `/api/v1/folders/${subId}`,
          headers: { authorization: `Bearer ${collab.token}` },
          payload: { name: 'Hack' },
        })
      ).statusCode,
      403
    );
    assert.strictEqual(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/folders/${rootAId}/shares`,
          headers: { authorization: `Bearer ${collab.token}` },
        })
      ).statusCode,
      403
    );

    // PATCH share inexistente -> 404 (no upsert silencioso)
    const patchMissingShare = await app.inject({
      method: 'PATCH',
      url: `/api/v1/folders/${rootAId}/shares/${mgrB.id}`,
      headers: { authorization: `Bearer ${mgrA.token}` },
      payload: { permission: 'EDIT' },
    });
    assert.strictEqual(patchMissingShare.statusCode, 404);

    // P-03 IDOR Move: crear imagen en subId y carpeta destino de MANAGER B
    const folderB = await app.inject({
      method: 'POST',
      url: '/api/v1/folders',
      headers: { authorization: `Bearer ${mgrB.token}` },
      payload: { name: 'Destino B', type: 'IMAGE', isPrivate: true },
    });
    const folderBId = folderB.json().folder.id as string;

    const imgId = '11111111-1111-4111-8111-111111111111';
    await fileStorage.writeBuffer('images/nested.png', Buffer.from('img'));
    await fileStorage.writeBuffer('images/thumbs/nested.webp', Buffer.from('thumb'));
    db.images.set(imgId, {
      id: imgId,
      shortCode: 'ImgNest001',
      originalName: 'nested.png',
      mimeType: 'image/png',
      sizeBytes: 3,
      width: 1,
      height: 1,
      metadataCard: null,
      storagePath: 'images/nested.png',
      folderId: subId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // MANAGER B intenta robar la imagen de MANAGER A moviéndola a su carpeta -> 403!
    const stealAttempt = await app.inject({
      method: 'PATCH',
      url: `/api/v1/images/${imgId}/folder`,
      headers: { authorization: `Bearer ${mgrB.token}` },
      payload: { folderId: folderBId },
    });
    assert.strictEqual(stealAttempt.statusCode, 403);

    // P-04: Si MANAGER A comparte rootA con MANAGER B (EDIT), MANAGER B SÍ puede mover la imagen
    await app.inject({
      method: 'POST',
      url: `/api/v1/folders/${rootAId}/shares`,
      headers: { authorization: `Bearer ${mgrA.token}` },
      payload: { userId: mgrB.id, permission: 'EDIT' },
    });
    const validMove = await app.inject({
      method: 'PATCH',
      url: `/api/v1/images/${imgId}/folder`,
      headers: { authorization: `Bearer ${mgrB.token}` },
      payload: { folderId: folderBId },
    });
    assert.strictEqual(validMove.statusCode, 200);
    // Devolver la imagen a subId para probar limpieza en cascada de disco al borrar rootA
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/images/${imgId}/folder`,
      headers: { authorization: `Bearer ${mgrB.token}` },
      payload: { folderId: subId },
    });

    // Revocar share -> emite folder.share.revoked
    const revokeRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/folders/${rootAId}/shares/${collab.id}`,
      headers: { authorization: `Bearer ${mgrA.token}` },
    });
    assert.strictEqual(revokeRes.statusCode, 200);
    assert.strictEqual(revokedEvents.length, 1);
    assert.deepStrictEqual(revokedEvents[0], { folderId: rootAId, targetUserId: collab.id });

    // Prevención de ciclos: intentar mover rootA debajo de su propio hijo subId -> 400
    const cycleAttempt = await app.inject({
      method: 'PATCH',
      url: `/api/v1/folders/${rootAId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { parentId: subId },
    });
    assert.strictEqual(cycleAttempt.statusCode, 400);

    // Eliminar rootA -> borra archivos en disco de subcarpeta descendiente y emite folder.deleted
    const delRoot = await app.inject({
      method: 'DELETE',
      url: `/api/v1/folders/${rootAId}`,
      headers: { authorization: `Bearer ${mgrA.token}` },
    });
    assert.strictEqual(delRoot.statusCode, 200);
    assert.strictEqual(await fileStorage.exists('images/nested.png'), false);
    assert.strictEqual(await fileStorage.exists('images/thumbs/nested.webp'), false);
    assert.strictEqual(deletedEvents.length, 1);
    assert.ok(deletedEvents[0].deletedFolderIds.includes(subId));

    await app.close();
  });
});
