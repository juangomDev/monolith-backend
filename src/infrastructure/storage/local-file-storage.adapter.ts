import { createReadStream as fsCreateReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AppError } from '../../core/domain/errors/app-error.js';
import type { DirectoryStats, FileStoragePort } from '../../core/ports/file-storage.port.js';

export class LocalFileStorageAdapter implements FileStoragePort {
  private readonly rootDir: string;

  constructor(storageDir: string) {
    this.rootDir = path.resolve(storageDir);
  }

  public resolvePath(relativePath: string): string {
    const normalized = relativePath.replace(/^[/\\]+/, '');
    const candidate = path.isAbsolute(relativePath)
      ? path.resolve(relativePath)
      : path.resolve(this.rootDir, normalized);

    const rel = path.relative(this.rootDir, candidate);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw AppError.badRequest(
        'Ruta de archivo no permitida (fuera del directorio de almacenamiento).',
        'PATH_TRAVERSAL_BLOCKED'
      );
    }

    return candidate;
  }

  public async writeBuffer(relativePath: string, data: Buffer): Promise<{ sizeBytes: number }> {
    const fullPath = this.resolvePath(relativePath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, data);
    return { sizeBytes: data.length };
  }

  public async writeStream(relativePath: string, stream: Readable): Promise<{ sizeBytes: number }> {
    const fullPath = this.resolvePath(relativePath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    const target = createWriteStream(fullPath);
    await pipeline(stream, target);
    const stats = await fs.stat(fullPath);
    return { sizeBytes: stats.size };
  }

  public async readBuffer(relativePath: string): Promise<Buffer> {
    const fullPath = this.resolvePath(relativePath);
    return fs.readFile(fullPath);
  }

  public createReadStream(relativePath: string): Readable {
    const fullPath = this.resolvePath(relativePath);
    return fsCreateReadStream(fullPath);
  }

  public async deleteFile(relativePath: string): Promise<void> {
    const fullPath = this.resolvePath(relativePath);
    try {
      await fs.unlink(fullPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }
  }

  public async renameFile(fromRelativePath: string, toRelativePath: string): Promise<void> {
    const fromPath = this.resolvePath(fromRelativePath);
    const toPath = this.resolvePath(toRelativePath);
    await fs.mkdir(path.dirname(toPath), { recursive: true });
    try {
      await fs.rename(fromPath, toPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EXDEV') {
        await fs.copyFile(fromPath, toPath);
        await fs.unlink(fromPath);
        return;
      }
      throw err;
    }
  }

  public async exists(relativePath: string): Promise<boolean> {
    const fullPath = this.resolvePath(relativePath);
    try {
      await fs.access(fullPath);
      return true;
    } catch {
      return false;
    }
  }

  public async getFileSize(relativePath: string): Promise<number> {
    const fullPath = this.resolvePath(relativePath);
    try {
      const stat = await fs.stat(fullPath);
      return stat.size;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return 0;
      }
      throw err;
    }
  }

  public async getDirectoryStats(relativeSubdir: string): Promise<DirectoryStats> {
    const targetDir = this.resolvePath(relativeSubdir);
    let totalBytes = 0;
    let fileCount = 0;

    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw err;
      }

      for (const entry of entries) {
        const entryPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(entryPath);
        } else if (entry.isFile() && entry.name !== '.gitkeep') {
          try {
            const st = await fs.stat(entryPath);
            totalBytes += st.size;
            fileCount += 1;
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
              throw err;
            }
          }
        }
      }
    };

    await walk(targetDir);
    return { totalBytes, fileCount };
  }
}
