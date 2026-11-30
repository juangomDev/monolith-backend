import type { Readable } from 'node:stream';

export interface DirectoryStats {
  totalBytes: number;
  fileCount: number;
}

export interface FileStoragePort {
  resolvePath(relativePath: string): string;
  writeBuffer(relativePath: string, data: Buffer): Promise<{ sizeBytes: number }>;
  writeStream(relativePath: string, stream: Readable): Promise<{ sizeBytes: number }>;
  readBuffer(relativePath: string): Promise<Buffer>;
  createReadStream(relativePath: string): Readable;
  deleteFile(relativePath: string): Promise<void>;
  renameFile(fromRelativePath: string, toRelativePath: string): Promise<void>;
  exists(relativePath: string): Promise<boolean>;
  getFileSize(relativePath: string): Promise<number>;
  getDirectoryStats(relativeSubdir: string): Promise<DirectoryStats>;
}
