import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { InMemoryDatabase } from '../../src/infrastructure/database/in-memory-store.js';
import { DEV_TEST_API_KEY } from '../../src/infrastructure/bootstrap/system-bootstrap.js';
import { runInMemoryCutoverRemediation } from '../../scripts/cutover-remediation.js';

describe('Scripts: Cutover v1 -> v2 Remediation (Idempotente)', () => {
  it('alinea dueños de subcarpetas, adopta huérfanos folderId:null, desactiva clave dev en prod y poda suscripciones sin permiso', async () => {
    const db = new InMemoryDatabase();
    const now = new Date();
    const pepper = 'prod_pepper_super_strong_value_1234567890';

    db.users.set('u-admin', { id: 'u-admin', username: 'admin', passwordHash: 'x', role: 'ADMIN', tokenVersion: 0, isActive: true, createdById: null, createdAt: now });
    db.users.set('u-mgr', { id: 'u-mgr', username: 'mgr', passwordHash: 'x', role: 'MANAGER', tokenVersion: 0, isActive: true, createdById: 'u-admin', createdAt: now });
    db.users.set('u-col', { id: 'u-col', username: 'col', passwordHash: 'x', role: 'COLLABORATOR', tokenVersion: 0, isActive: true, createdById: 'u-mgr', createdAt: now });

    // 1. Subcarpeta heredada con userId = colaborador bajo raíz de MANAGER
    db.folders.set('f-root', { id: 'f-root', name: 'mgr', type: 'CONTAINER', color: null, isPrivate: true, isSystem: false, parentId: null, userId: 'u-mgr', createdAt: now });
    db.folders.set('f-sub', { id: 'f-sub', name: 'Sub', type: 'TABLE', color: null, isPrivate: false, isSystem: false, parentId: 'f-root', userId: 'u-col', createdAt: now });

    // 2. Bóveda shared con share residual indebido
    db.folders.set('f-shared', { id: 'f-shared', name: 'shared', type: 'CONTAINER', color: null, isPrivate: true, isSystem: true, parentId: null, userId: 'u-admin', createdAt: now });
    db.folderMembers.set('m-bad', { id: 'm-bad', folderId: 'f-shared', userId: 'u-col', permission: 'EDIT', createdAt: now });

    // 3. Imagen huérfana con folderId: null
    db.images.set('img-orphan', { id: 'img-orphan', shortCode: 'OrphImg001', originalName: 'old.png', mimeType: 'image/png', sizeBytes: 10, width: 1, height: 1, metadataCard: null, storagePath: 'images/old.png', folderId: null, createdAt: now, updatedAt: now });

    // 4. API key de desarrollo activa en producción
    const devHash = crypto.createHmac('sha256', pepper).update(DEV_TEST_API_KEY).digest('hex');
    db.apiClients.set('c-dev', { id: 'c-dev', name: 'Dev', description: null, keyPrefix: DEV_TEST_API_KEY.slice(0, 16), keyHash: devHash, rateLimit: 100, isActive: true, lastUsedAt: null, createdAt: now });

    // 5. Suscripción obsoleta de colaborador sin acceso a f-sub
    db.formDefinitions.set('form-1', { id: 'form-1', slug: 's1', title: 'F1', entryFieldsSchema: [], resolutionFieldsSchema: [], allowedResolutionStates: ['VALID'], autoResolveWithAi: false, externalTargetUrl: null, folderId: 'f-sub', linkedTableId: null, createdAt: now, updatedAt: now });
    db.formSubscriptions.set('sub-stale', { id: 'sub-stale', userId: 'u-col', formId: 'form-1', notifyOnNewEntry: true, notifyOnResolution: false, createdAt: now });

    const report1 = await runInMemoryCutoverRemediation(db, {
      nodeEnv: 'production',
      apiKeyPepper: pepper,
    });

    assert.strictEqual(report1.realignedFolders, 1);
    assert.strictEqual(db.folders.get('f-sub')?.userId, 'u-mgr');
    assert.strictEqual(db.folders.get('f-shared')?.isPrivate, false);
    assert.strictEqual(db.folderMembers.has('m-bad'), false);
    assert.strictEqual(report1.adoptedOrphanImages, 1);
    assert.ok(db.images.get('img-orphan')?.folderId !== null);
    assert.strictEqual(report1.deactivatedDevApiKeys, 1);
    assert.strictEqual(db.apiClients.get('c-dev')?.isActive, false);
    assert.strictEqual(report1.prunedStaleSubscriptions, 1);
    assert.strictEqual(db.formSubscriptions.has('sub-stale'), false);

    // Idempotencia: segunda corrida produce 0 cambios
    const report2 = await runInMemoryCutoverRemediation(db, {
      nodeEnv: 'production',
      apiKeyPepper: pepper,
    });
    assert.strictEqual(report2.realignedFolders, 0);
    assert.strictEqual(report2.adoptedOrphanImages, 0);
    assert.strictEqual(report2.deactivatedDevApiKeys, 0);
    assert.strictEqual(report2.prunedStaleSubscriptions, 0);
  });
});
