import path from 'node:path';
import type { FileStoragePort } from './file-storage.port.js';

export async function cleanupDerivedStorageFiles(
  fileStorage: FileStoragePort,
  storagePaths: string[]
): Promise<void> {
  if (storagePaths.length === 0) return;
  const toDelete = new Set<string>();
  for (const raw of storagePaths) {
    const normalized = raw.replace(/\\/g, '/');
    toDelete.add(normalized);
    const parsed = path.posix.parse(normalized);
    if (normalized.includes('images/')) {
      toDelete.add(path.posix.join(parsed.dir, 'thumbs', `${parsed.name}.webp`));
    } else if (normalized.includes('tables/')) {
      toDelete.add(path.posix.join(parsed.dir, `${parsed.name}.data.json.gz`));
    } else if (normalized.includes('pdfs/') && parsed.ext === '.pdf') {
      toDelete.add(path.posix.join(parsed.dir, `${parsed.name}.text.json.gz`));
    }
  }
  await Promise.allSettled(Array.from(toDelete).map((rel) => fileStorage.deleteFile(rel)));
}
