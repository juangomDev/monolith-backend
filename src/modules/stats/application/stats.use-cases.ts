import type { Principal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import type { FileStoragePort } from '../../../core/ports/file-storage.port.js';
import type { StatsRepositoryPort, StorageStatsResponse } from '../domain/stats.entity.js';

const DISK_CACHE_TTL_MS = 30_000;

interface CachedDiskScan {
  expiresAt: number;
  value: NonNullable<StorageStatsResponse['disk']>;
}

export interface StatsUseCasesDeps {
  statsRepo: StatsRepositoryPort;
  fileStorage: FileStoragePort;
  maxStorageBytes: number;
}

export class StatsUseCases {
  private diskCache: CachedDiskScan | null = null;

  constructor(private readonly deps: StatsUseCasesDeps) {}

  private async getCachedDiskStats(): Promise<NonNullable<StorageStatsResponse['disk']>> {
    const now = Date.now();
    if (this.diskCache && this.diskCache.expiresAt > now) {
      return this.diskCache.value;
    }

    const [imagesDisk, tablesDisk, pdfsDisk] = await Promise.all([
      this.deps.fileStorage.getDirectoryStats('images'),
      this.deps.fileStorage.getDirectoryStats('tables'),
      this.deps.fileStorage.getDirectoryStats('pdfs'),
    ]);

    const totalBytes = imagesDisk.totalBytes + tablesDisk.totalBytes + pdfsDisk.totalBytes;
    const totalFilesCount = imagesDisk.fileCount + tablesDisk.fileCount + pdfsDisk.fileCount;
    const maxStorageBytes = Math.max(1, this.deps.maxStorageBytes);
    const usagePercent = Math.round((totalBytes / maxStorageBytes) * 10_000) / 100;

    const value: NonNullable<StorageStatsResponse['disk']> = {
      imagesBytes: imagesDisk.totalBytes,
      imagesFilesCount: imagesDisk.fileCount,
      tablesBytes: tablesDisk.totalBytes,
      tablesFilesCount: tablesDisk.fileCount,
      pdfsBytes: pdfsDisk.totalBytes,
      pdfsFilesCount: pdfsDisk.fileCount,
      totalBytes,
      totalFilesCount,
      maxStorageBytes,
      usagePercent,
    };

    this.diskCache = { expiresAt: now + DISK_CACHE_TTL_MS, value };
    return value;
  }

  public async getStorageStats(principal: Principal): Promise<StorageStatsResponse> {
    if (principal.kind === 'USER' && principal.role === 'COLLABORATOR') {
      throw AppError.forbidden(
        'Los colaboradores no tienen permiso para consultar estadísticas del sistema.',
        'FORBIDDEN'
      );
    }

    const isAdmin = principal.kind === 'API_KEY' || principal.role === 'ADMIN';
    const snapshot = isAdmin
      ? await this.deps.statsRepo.getGlobalStats()
      : await this.deps.statsRepo.getManagerStats(principal.id);

    let disk: StorageStatsResponse['disk'] = null;
    let warning = false;
    let warningMessage: string | null = null;

    if (isAdmin) {
      disk = await this.getCachedDiskStats();
      if (disk.totalBytes >= disk.maxStorageBytes * 0.8) {
        warning = true;
        warningMessage = `El almacenamiento físico superó el 80% de la cuota configurada (${disk.usagePercent}%).`;
      }
    }

    return {
      isAdmin,
      database: {
        images: snapshot.images,
        tables: snapshot.tables,
        pdfs: snapshot.pdfs,
        totalCount: snapshot.images.count + snapshot.tables.count + snapshot.pdfs.count,
        totalSizeBytes:
          snapshot.images.sizeBytes + snapshot.tables.sizeBytes + snapshot.pdfs.sizeBytes,
      },
      disk,
      topFolders: snapshot.topFolders,
      summary: {
        ...(snapshot.activeUsersCount !== undefined
          ? { activeUsersCount: snapshot.activeUsersCount }
          : {}),
        formsCount: snapshot.formsCount,
        pendingEntriesCount: snapshot.pendingEntriesCount,
        resolvedEntriesCount: snapshot.resolvedEntriesCount,
      },
      warning,
      warningMessage,
    };
  }
}
