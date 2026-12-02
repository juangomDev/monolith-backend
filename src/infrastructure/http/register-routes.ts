import type { FastifyInstance } from 'fastify';
import { registerApiKeysRoutes } from '../../modules/api-keys/presentation/api-keys.routes.js';
import { registerAuditRoutes } from '../../modules/audit/presentation/audit.routes.js';
import { registerChatRoutes } from '../../modules/chat/presentation/chat.routes.js';
import { registerFolderSharesRoutes } from '../../modules/folders/presentation/folder-shares.routes.js';
import { registerFoldersRoutes } from '../../modules/folders/presentation/folders.routes.js';
import { registerFormsRoutes } from '../../modules/forms/presentation/forms.routes.js';
import { registerImagesRoutes } from '../../modules/images/presentation/images.routes.js';
import { registerNotificationsRoutes } from '../../modules/notifications/presentation/notifications.routes.js';
import { registerPdfsRoutes } from '../../modules/pdfs/presentation/pdfs.routes.js';
import { registerStatsRoutes } from '../../modules/stats/presentation/stats.routes.js';
import { registerTablesRoutes } from '../../modules/tables/presentation/tables.routes.js';
import { registerUsersRoutes } from '../../modules/users/presentation/users.routes.js';
import type { AppContainer } from '../container/create-container.js';
import { registerHealthRoutes } from './health.routes.js';

export function registerAllRoutes(app: FastifyInstance, container: AppContainer): void {
  const { useCases, authHooks, sseManager, env, repos } = container;

  registerHealthRoutes(app, repos.healthCheck);
  registerUsersRoutes(app, {
    authUseCases: useCases.auth,
    usersUseCases: useCases.users,
    userProfileUseCases: useCases.userProfile,
    authHooks,
    env,
  });
  registerApiKeysRoutes(app, { useCases: useCases.apiKeys, authHooks });
  registerFoldersRoutes(app, {
    foldersUseCases: useCases.folders,
    moveResourceUseCase: useCases.moveResource,
    authHooks,
  });
  registerFolderSharesRoutes(app, { sharesUseCases: useCases.folderShares, authHooks });
  registerImagesRoutes(app, { useCases: useCases.images, authHooks });
  registerTablesRoutes(app, { useCases: useCases.tables, authHooks });
  registerPdfsRoutes(app, {
    useCases: useCases.pdfs,
    moveResourceUseCase: useCases.moveResource,
    authHooks,
  });
  registerFormsRoutes(app, {
    formsUseCases: useCases.forms,
    entriesUseCases: useCases.formsEntries,
    reportsUseCases: useCases.formsReports,
    authHooks,
  });
  registerChatRoutes(app, { useCases: useCases.chat, authHooks });
  registerNotificationsRoutes(app, {
    useCases: useCases.notifications,
    sseManager,
    authHooks,
  });
  registerAuditRoutes(app, { useCases: useCases.audit, authHooks });
  registerStatsRoutes(app, { useCases: useCases.stats, authHooks });
}
