import type { PrismaClient } from '@prisma/client';
import type { EnvConfig } from '../../core/config/env.js';
import type { HealthCheckPort } from '../../core/ports/system.ports.js';
import type { TransactionManagerPort } from '../../core/ports/transaction-manager.port.js';
import type { ApiKeysRepositoryPort } from '../../modules/api-keys/domain/api-key.entity.js';
import { InMemoryApiKeysRepository } from '../../modules/api-keys/infrastructure/in-memory-api-keys.repository.js';
import { PrismaApiKeysRepository } from '../../modules/api-keys/infrastructure/prisma-api-keys.repository.js';
import type { AuditRepositoryPort } from '../../modules/audit/domain/audit.entity.js';
import { InMemoryAuditRepository } from '../../modules/audit/infrastructure/in-memory-audit.repository.js';
import { PrismaAuditRepository } from '../../modules/audit/infrastructure/prisma-audit.repository.js';
import type { ChatRepositoryPort } from '../../modules/chat/domain/chat.ports.js';
import { InMemoryChatRepository } from '../../modules/chat/infrastructure/in-memory-chat.repository.js';
import { PrismaChatRepository } from '../../modules/chat/infrastructure/prisma-chat.repository.js';
import type {
  FolderAssetsPort,
  FolderSharesRepositoryPort,
  FoldersRepositoryPort,
} from '../../modules/folders/domain/folders.ports.js';
import { InMemoryFolderAssetsAdapter } from '../../modules/folders/infrastructure/in-memory-folder-assets.adapter.js';
import { InMemoryFolderSharesRepository } from '../../modules/folders/infrastructure/in-memory-folder-shares.repository.js';
import { InMemoryFoldersRepository } from '../../modules/folders/infrastructure/in-memory-folders.repository.js';
import { PrismaFolderAssetsAdapter } from '../../modules/folders/infrastructure/prisma-folder-assets.adapter.js';
import { PrismaFolderSharesRepository } from '../../modules/folders/infrastructure/prisma-folder-shares.repository.js';
import { PrismaFoldersRepository } from '../../modules/folders/infrastructure/prisma-folders.repository.js';
import type { FormsRepositoryPort } from '../../modules/forms/domain/form.entity.js';
import { InMemoryFormsRepository } from '../../modules/forms/infrastructure/in-memory-forms.repository.js';
import { PrismaFormsRepository } from '../../modules/forms/infrastructure/prisma-forms.repository.js';
import type { ImagesRepositoryPort } from '../../modules/images/domain/image.entity.js';
import { InMemoryImagesRepository } from '../../modules/images/infrastructure/in-memory-images.repository.js';
import { PrismaImagesRepository } from '../../modules/images/infrastructure/prisma-images.repository.js';
import type { NotificationsRepositoryPort } from '../../modules/notifications/domain/notification.entity.js';
import { InMemoryNotificationsRepository } from '../../modules/notifications/infrastructure/in-memory-notifications.repository.js';
import { PrismaNotificationsRepository } from '../../modules/notifications/infrastructure/prisma-notifications.repository.js';
import type { PdfsRepositoryPort } from '../../modules/pdfs/domain/pdf.entity.js';
import { InMemoryPdfsRepository } from '../../modules/pdfs/infrastructure/in-memory-pdfs.repository.js';
import { PrismaPdfsRepository } from '../../modules/pdfs/infrastructure/prisma-pdfs.repository.js';
import type { StatsRepositoryPort } from '../../modules/stats/domain/stats.entity.js';
import { InMemoryStatsRepository } from '../../modules/stats/infrastructure/in-memory-stats.repository.js';
import { PrismaStatsRepository } from '../../modules/stats/infrastructure/prisma-stats.repository.js';
import type { TablesRepositoryPort } from '../../modules/tables/domain/table.entity.js';
import { InMemoryTablesRepository } from '../../modules/tables/infrastructure/in-memory-tables.repository.js';
import { PrismaTablesRepository } from '../../modules/tables/infrastructure/prisma-tables.repository.js';
import type {
  RefreshTokensRepositoryPort,
  UsersRepositoryPort,
} from '../../modules/users/domain/users.ports.js';
import { InMemoryRefreshTokensRepository } from '../../modules/users/infrastructure/in-memory-refresh-tokens.repository.js';
import { InMemoryUsersRepository } from '../../modules/users/infrastructure/in-memory-users.repository.js';
import { PrismaRefreshTokensRepository } from '../../modules/users/infrastructure/prisma-refresh-tokens.repository.js';
import { PrismaUsersRepository } from '../../modules/users/infrastructure/prisma-users.repository.js';
import { InMemoryDatabase } from '../database/in-memory-store.js';
import { InMemoryHealthCheck, InMemoryTransactionManager } from '../database/in-memory-tx.js';
import { createPrismaClient } from '../database/prisma-client.js';
import { PrismaHealthCheck, PrismaTransactionManager } from '../database/prisma-tx.js';

export interface RepositoryBundle {
  driver: 'prisma' | 'memory';
  prisma?: PrismaClient;
  memoryDb?: InMemoryDatabase;
  txManager: TransactionManagerPort;
  healthCheck: HealthCheckPort;
  usersRepo: UsersRepositoryPort;
  refreshTokensRepo: RefreshTokensRepositoryPort;
  apiKeysRepo: ApiKeysRepositoryPort;
  foldersRepo: FoldersRepositoryPort;
  folderSharesRepo: FolderSharesRepositoryPort;
  folderAssetsPort: FolderAssetsPort;
  imagesRepo: ImagesRepositoryPort;
  tablesRepo: TablesRepositoryPort;
  pdfsRepo: PdfsRepositoryPort;
  formsRepo: FormsRepositoryPort;
  chatRepo: ChatRepositoryPort;
  notifRepo: NotificationsRepositoryPort;
  auditRepo: AuditRepositoryPort;
  statsRepo: StatsRepositoryPort;
}

export function createRepositories(
  env: EnvConfig,
  overrides?: { prisma?: PrismaClient; memoryDb?: InMemoryDatabase }
): RepositoryBundle {
  if (env.DB_DRIVER === 'memory') {
    const db = overrides?.memoryDb ?? new InMemoryDatabase();
    return {
      driver: 'memory',
      memoryDb: db,
      txManager: new InMemoryTransactionManager(db),
      healthCheck: new InMemoryHealthCheck(),
      usersRepo: new InMemoryUsersRepository(db),
      refreshTokensRepo: new InMemoryRefreshTokensRepository(db),
      apiKeysRepo: new InMemoryApiKeysRepository(db),
      foldersRepo: new InMemoryFoldersRepository(db),
      folderSharesRepo: new InMemoryFolderSharesRepository(db),
      folderAssetsPort: new InMemoryFolderAssetsAdapter(db),
      imagesRepo: new InMemoryImagesRepository(db),
      tablesRepo: new InMemoryTablesRepository(db),
      pdfsRepo: new InMemoryPdfsRepository(db),
      formsRepo: new InMemoryFormsRepository(db),
      chatRepo: new InMemoryChatRepository(db),
      notifRepo: new InMemoryNotificationsRepository(db),
      auditRepo: new InMemoryAuditRepository(db),
      statsRepo: new InMemoryStatsRepository(db),
    };
  }

  const prisma = overrides?.prisma ?? createPrismaClient(env);
  return {
    driver: 'prisma',
    prisma,
    txManager: new PrismaTransactionManager(prisma),
    healthCheck: new PrismaHealthCheck(prisma),
    usersRepo: new PrismaUsersRepository(prisma),
    refreshTokensRepo: new PrismaRefreshTokensRepository(prisma),
    apiKeysRepo: new PrismaApiKeysRepository(prisma),
    foldersRepo: new PrismaFoldersRepository(prisma),
    folderSharesRepo: new PrismaFolderSharesRepository(prisma),
    folderAssetsPort: new PrismaFolderAssetsAdapter(prisma),
    imagesRepo: new PrismaImagesRepository(prisma),
    tablesRepo: new PrismaTablesRepository(prisma),
    pdfsRepo: new PrismaPdfsRepository(prisma),
    formsRepo: new PrismaFormsRepository(prisma),
    chatRepo: new PrismaChatRepository(prisma),
    notifRepo: new PrismaNotificationsRepository(prisma),
    auditRepo: new PrismaAuditRepository(prisma),
    statsRepo: new PrismaStatsRepository(prisma),
  };
}
