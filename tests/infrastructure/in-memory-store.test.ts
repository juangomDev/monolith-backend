import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryDatabase } from '../../src/infrastructure/database/in-memory-store.js';
import { InMemoryTransactionManager } from '../../src/infrastructure/database/in-memory-tx.js';

describe('Infrastructure: InMemoryDatabase y InMemoryTransactionManager', () => {
  it('hace rollback automático completo cuando una transacción lanza un error', async () => {
    const db = new InMemoryDatabase();
    const txManager = new InMemoryTransactionManager(db);

    db.users.set('u-1', {
      id: 'u-1',
      username: 'alice',
      passwordHash: 'salt:hash',
      role: 'MANAGER',
      tokenVersion: 0,
      isActive: true,
      createdById: null,
      createdAt: new Date(),
    });

    await assert.rejects(
      () =>
        txManager.withTransaction(async () => {
          db.users.get('u-1')!.tokenVersion = 99;
          db.users.set('u-2', {
            id: 'u-2',
            username: 'bob',
            passwordHash: 'salt:hash',
            role: 'COLLABORATOR',
            tokenVersion: 0,
            isActive: true,
            createdById: 'u-1',
            createdAt: new Date(),
          });
          throw new Error('FALLO_FORZADO');
        }),
      /FALLO_FORZADO/
    );

    assert.strictEqual(db.users.get('u-1')?.tokenVersion, 0);
    assert.strictEqual(db.users.has('u-2'), false);
  });

  it('serializa transacciones concurrentes FIFO para evitar carreras Write-Once', async () => {
    const db = new InMemoryDatabase();
    const txManager = new InMemoryTransactionManager(db);

    db.formEntries.set('e-1', {
      id: 'e-1',
      formId: 'f-1',
      entryPayload: {},
      status: 'NEW',
      resolutionPayload: null,
      resolvedById: null,
      resolvedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const tryResolve = async (label: string): Promise<'OK' | 'CONFLICT'> =>
      txManager.withTransaction(async () => {
        const entry = db.formEntries.get('e-1')!;
        if (entry.status !== 'NEW') return 'CONFLICT';
        await new Promise((r) => setTimeout(r, 15));
        entry.status = label;
        return 'OK';
      });

    const results = await Promise.all([tryResolve('VALID'), tryResolve('INVALID')]);
    assert.deepStrictEqual(results.sort(), ['CONFLICT', 'OK']);
  });

  it('replica ON DELETE CASCADE al eliminar carpetas con descendientes, activos y formularios', () => {
    const db = new InMemoryDatabase();
    const now = new Date();

    db.folders.set('root', {
      id: 'root',
      name: 'Root',
      type: 'CONTAINER',
      color: null,
      isPrivate: true,
      isSystem: false,
      parentId: null,
      userId: 'u-1',
      createdAt: now,
    });
    db.folders.set('child', {
      id: 'child',
      name: 'Child',
      type: 'TABLE',
      color: null,
      isPrivate: false,
      isSystem: false,
      parentId: 'root',
      userId: 'u-1',
      createdAt: now,
    });
    db.folderMembers.set('m-1', {
      id: 'm-1',
      folderId: 'child',
      userId: 'u-2',
      permission: 'READ',
      createdAt: now,
    });
    db.tables.set('t-1', {
      id: 't-1',
      shortCode: 'AbCdEf1234',
      tableName: 'datos',
      rowCount: 1,
      columnsSchema: null,
      metadataCard: null,
      sizeBytes: 100,
      storagePath: 'tables/t1.csv',
      folderId: 'child',
      createdAt: now,
      updatedAt: now,
    });
    db.formDefinitions.set('form-1', {
      id: 'form-1',
      slug: 's1',
      title: 'F1',
      entryFieldsSchema: [],
      resolutionFieldsSchema: [],
      allowedResolutionStates: ['VALID'],
      autoResolveWithAi: false,
      externalTargetUrl: null,
      folderId: 'child',
      linkedTableId: 't-1',
      createdAt: now,
      updatedAt: now,
    });
    db.formEntries.set('entry-1', {
      id: 'entry-1',
      formId: 'form-1',
      entryPayload: {},
      status: 'NEW',
      resolutionPayload: null,
      resolvedById: null,
      resolvedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    const deletedIds = db.deleteFolderCascade('root');
    assert.deepStrictEqual(deletedIds.sort(), ['child', 'root']);
    assert.strictEqual(db.folders.size, 0);
    assert.strictEqual(db.folderMembers.size, 0);
    assert.strictEqual(db.tables.size, 0);
    assert.strictEqual(db.formDefinitions.size, 0);
    assert.strictEqual(db.formEntries.size, 0);
  });
});
