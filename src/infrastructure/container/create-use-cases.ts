import type { Logger } from 'pino';
import type { EnvConfig } from '../../core/config/env.js';
import type { EventBusPort } from '../../core/ports/event-bus.port.js';
import type { FileStoragePort } from '../../core/ports/file-storage.port.js';
import type {
  PasswordHasherPort,
  SsrfGuardPort,
  TokenServicePort,
} from '../../core/ports/security.ports.js';
import type { ClockPort, IdGeneratorPort } from '../../core/ports/system.ports.js';
import { ApiKeysUseCases } from '../../modules/api-keys/application/api-keys.use-cases.js';
import { AuditUseCases } from '../../modules/audit/application/audit.use-cases.js';
import { AuditExporterAdapter } from '../../modules/audit/infrastructure/audit-exporter.adapter.js';
import { ChatUseCases } from '../../modules/chat/application/chat.use-cases.js';
import type { LlmProviderPort } from '../../modules/chat/domain/chat.ports.js';
import { AiChatLlmProvider } from '../../modules/chat/infrastructure/ai-llm.provider.js';
import { FolderSharesUseCases } from '../../modules/folders/application/folder-shares.use-cases.js';
import { FoldersUseCases } from '../../modules/folders/application/folders.use-cases.js';
import { MoveResourceUseCase } from '../../modules/folders/application/move-resource.use-case.js';
import { FormsEntriesUseCases } from '../../modules/forms/application/forms-entries.use-cases.js';
import { FormsReportsUseCases } from '../../modules/forms/application/forms-reports.use-cases.js';
import { FormsUseCases } from '../../modules/forms/application/forms.use-cases.js';
import { FormEntriesExporter } from '../../modules/forms/infrastructure/form-entries.exporter.js';
import { FormTableSyncAdapter } from '../../modules/forms/infrastructure/form-table-sync.adapter.js';
import { HttpWebhookDispatcher } from '../../modules/forms/infrastructure/http-webhook.dispatcher.js';
import { ImagesUseCases } from '../../modules/images/application/images.use-cases.js';
import { SharpImageProcessor } from '../../modules/images/infrastructure/sharp-image.processor.js';
import { NotificationsEventSubscriber } from '../../modules/notifications/application/notifications.subscriber.js';
import { NotificationsUseCases } from '../../modules/notifications/application/notifications.use-cases.js';
import type { SseConnectionManager } from '../../modules/notifications/infrastructure/sse-connection.manager.js';
import { PdfsUseCases } from '../../modules/pdfs/application/pdfs.use-cases.js';
import { UnpdfParserAdapter } from '../../modules/pdfs/infrastructure/unpdf-parser.adapter.js';
import { StatsUseCases } from '../../modules/stats/application/stats.use-cases.js';
import { TablesUseCases } from '../../modules/tables/application/tables.use-cases.js';
import { StrategyTableParser } from '../../modules/tables/infrastructure/table-parsers.js';
import { AuthUseCases } from '../../modules/users/application/auth.use-cases.js';
import { UserProfileUseCases } from '../../modules/users/application/user-profile.use-cases.js';
import { UsersUseCases } from '../../modules/users/application/users.use-cases.js';
import type { RepositoryBundle } from './create-repositories.js';

export interface UseCaseBundle {
  auth: AuthUseCases;
  users: UsersUseCases;
  userProfile: UserProfileUseCases;
  apiKeys: ApiKeysUseCases;
  folders: FoldersUseCases;
  folderShares: FolderSharesUseCases;
  moveResource: MoveResourceUseCase;
  images: ImagesUseCases;
  tables: TablesUseCases;
  pdfs: PdfsUseCases;
  forms: FormsUseCases;
  formsEntries: FormsEntriesUseCases;
  formsReports: FormsReportsUseCases;
  chat: ChatUseCases;
  notifications: NotificationsUseCases;
  audit: AuditUseCases;
  stats: StatsUseCases;
}

export interface CreateUseCasesDeps {
  env: EnvConfig;
  logger: Logger;
  repos: RepositoryBundle;
  fileStorage: FileStoragePort;
  eventBus: EventBusPort;
  clock: ClockPort;
  idGenerator: IdGeneratorPort;
  passwordHasher: PasswordHasherPort;
  tokenService: TokenServicePort;
  ssrfGuard: SsrfGuardPort;
  sseManager: SseConnectionManager;
  llmProvider?: LlmProviderPort;
}

export function createUseCases(deps: CreateUseCasesDeps): {
  useCases: UseCaseBundle;
  notificationsSubscriber: NotificationsEventSubscriber;
} {
  const { env, logger, repos, fileStorage, eventBus, clock, idGenerator, passwordHasher, tokenService, ssrfGuard, sseManager } = deps;
  const baseUrl =
    env.PUBLIC_BASE_URL && env.PUBLIC_BASE_URL.trim().length > 0
      ? env.PUBLIC_BASE_URL.replace(/\/$/, '')
      : `http://localhost:${env.PORT}`;

  const audit = new AuditUseCases({
    auditRepo: repos.auditRepo,
    exporter: new AuditExporterAdapter(),
    idGenerator,
    logger,
  });

  const auth = new AuthUseCases({
    usersRepo: repos.usersRepo,
    refreshTokensRepo: repos.refreshTokensRepo,
    passwordHasher,
    tokenService,
    txManager: repos.txManager,
    auditLogger: audit,
    clock,
    idGenerator,
  });

  const users = new UsersUseCases({
    usersRepo: repos.usersRepo,
    refreshTokensRepo: repos.refreshTokensRepo,
    passwordHasher,
    txManager: repos.txManager,
    fileStorage,
    auditLogger: audit,
    idGenerator,
    env,
  });

  const userProfile = new UserProfileUseCases({
    usersRepo: repos.usersRepo,
    auditLogger: audit,
  });

  const apiKeys = new ApiKeysUseCases({ repo: repos.apiKeysRepo, tokenService, auditLogger: audit, idGenerator });
  const folders = new FoldersUseCases({
    foldersRepo: repos.foldersRepo,
    txManager: repos.txManager,
    fileStorage,
    eventBus,
    auditLogger: audit,
    idGenerator,
  });
  const folderShares = new FolderSharesUseCases({
    foldersRepo: repos.foldersRepo,
    sharesRepo: repos.folderSharesRepo,
    eventBus,
    auditLogger: audit,
    idGenerator,
    aiManagerUsername: env.AI_MANAGER_USERNAME,
  });
  const moveResource = new MoveResourceUseCase({
    foldersRepo: repos.foldersRepo,
    assetsPort: repos.folderAssetsPort,
    auditLogger: audit,
  });

  const images = new ImagesUseCases({
    imagesRepo: repos.imagesRepo,
    foldersRepo: repos.foldersRepo,
    fileStorage,
    imageProcessor: new SharpImageProcessor(),
    auditLogger: audit,
    idGenerator,
    baseUrl,
  });
  const tables = new TablesUseCases({
    tablesRepo: repos.tablesRepo,
    foldersRepo: repos.foldersRepo,
    fileStorage,
    tableParser: new StrategyTableParser(),
    eventBus,
    auditLogger: audit,
    idGenerator,
    baseUrl,
  });
  const pdfs = new PdfsUseCases({
    pdfsRepo: repos.pdfsRepo,
    foldersRepo: repos.foldersRepo,
    fileStorage,
    pdfParser: new UnpdfParserAdapter(),
    eventBus,
    auditLogger: audit,
    idGenerator,
    baseUrl,
  });

  const formTableSync = new FormTableSyncAdapter({
    formsRepo: repos.formsRepo,
    tablesRepo: repos.tablesRepo,
    fileStorage,
    idGenerator,
  });
  const forms = new FormsUseCases({
    formsRepo: repos.formsRepo,
    foldersRepo: repos.foldersRepo,
    tablesRepo: repos.tablesRepo,
    fileStorage,
    tableSync: formTableSync,
    ssrfGuard,
    auditLogger: audit,
    idGenerator,
  });
  const formsEntries = new FormsEntriesUseCases({
    formsRepo: repos.formsRepo,
    foldersRepo: repos.foldersRepo,
    txManager: repos.txManager,
    tableSync: formTableSync,
    exporter: new FormEntriesExporter(),
    webhookDispatcher: new HttpWebhookDispatcher(ssrfGuard),
    eventBus,
    auditLogger: audit,
    idGenerator,
  });
  const formsReports = new FormsReportsUseCases({ formsRepo: repos.formsRepo, foldersRepo: repos.foldersRepo });

  const chat = new ChatUseCases({
    chatRepo: repos.chatRepo,
    fileStorage,
    llmProvider: deps.llmProvider ?? new AiChatLlmProvider(env),
    eventBus,
    env,
  });
  chat.registerCacheInvalidation();

  const notifications = new NotificationsUseCases({
    notifRepo: repos.notifRepo,
    formsRepo: repos.formsRepo,
    foldersRepo: repos.foldersRepo,
    sseManager,
    idGenerator,
  });
  const notificationsSubscriber = new NotificationsEventSubscriber({
    eventBus,
    notifRepo: repos.notifRepo,
    foldersRepo: repos.foldersRepo,
    sseManager,
    idGenerator,
  });
  notificationsSubscriber.register();

  const stats = new StatsUseCases({
    statsRepo: repos.statsRepo,
    fileStorage,
    maxStorageBytes: env.PDF_STORAGE_QUOTA_MB * 1024 * 1024,
  });

  return {
    useCases: {
      auth,
      users,
      userProfile,
      apiKeys,
      folders,
      folderShares,
      moveResource,
      images,
      tables,
      pdfs,
      forms,
      formsEntries,
      formsReports,
      chat,
      notifications,
      audit,
      stats,
    },
    notificationsSubscriber,
  };
}
