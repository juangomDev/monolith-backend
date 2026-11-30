export interface TopFolderStat {
  id: string;
  name: string;
  type: string;
  totalBytes: number;
  itemsCount: number;
}

export interface DatabaseStatsSnapshot {
  images: { count: number; sizeBytes: number };
  tables: { count: number; sizeBytes: number };
  pdfs: { count: number; sizeBytes: number };
  topFolders: TopFolderStat[];
  activeUsersCount?: number;
  formsCount: number;
  pendingEntriesCount: number;
  resolvedEntriesCount: number;
}

export interface StorageStatsResponse {
  isAdmin: boolean;
  database: {
    images: { count: number; sizeBytes: number };
    tables: { count: number; sizeBytes: number };
    pdfs: { count: number; sizeBytes: number };
    totalCount: number;
    totalSizeBytes: number;
  };
  disk: {
    imagesBytes: number;
    imagesFilesCount: number;
    tablesBytes: number;
    tablesFilesCount: number;
    pdfsBytes: number;
    pdfsFilesCount: number;
    totalBytes: number;
    totalFilesCount: number;
    maxStorageBytes: number;
    usagePercent: number;
  } | null;
  topFolders: TopFolderStat[];
  summary: {
    activeUsersCount?: number;
    formsCount: number;
    pendingEntriesCount: number;
    resolvedEntriesCount: number;
  };
  warning: boolean;
  warningMessage: string | null;
}

export interface StatsRepositoryPort {
  getGlobalStats(): Promise<DatabaseStatsSnapshot>;
  getManagerStats(managerId: string): Promise<DatabaseStatsSnapshot>;
}
