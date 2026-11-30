import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { LocalFileStorageAdapter } from '../../src/infrastructure/storage/local-file-storage.adapter.js';

describe('Infrastructure: LocalFileStorageAdapter', () => {
  let tmpDir = '';

  after(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('escribe, lee, renombra, calcula estadísticas y elimina archivos de forma segura y tolerante a ENOENT', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'monolith-storage-test-'));
    const storage = new LocalFileStorageAdapter(tmpDir);

    const { sizeBytes } = await storage.writeBuffer('images/a.bin', Buffer.from('hola mundo'));
    assert.strictEqual(sizeBytes, 10);
    assert.strictEqual(await storage.exists('images/a.bin'), true);
    assert.strictEqual((await storage.readBuffer('images/a.bin')).toString('utf8'), 'hola mundo');

    await storage.renameFile('images/a.bin', 'images/b.bin');
    assert.strictEqual(await storage.exists('images/a.bin'), false);
    assert.strictEqual(await storage.getFileSize('images/b.bin'), 10);

    await storage.writeStream('images/c.bin', Readable.from([Buffer.from('12345')]));
    const stats = await storage.getDirectoryStats('images');
    assert.strictEqual(stats.fileCount, 2);
    assert.strictEqual(stats.totalBytes, 15);

    await storage.deleteFile('images/b.bin');
    await assert.doesNotReject(() => storage.deleteFile('images/inexistente.bin'));
  });

  it('bloquea path traversal fuera del directorio raíz de almacenamiento', () => {
    const storage = new LocalFileStorageAdapter(path.join(os.tmpdir(), 'monolith-sandbox-root'));
    assert.throws(() => storage.resolvePath('../../etc/passwd'), /fuera|traversal|permitid/i);
  });
});
