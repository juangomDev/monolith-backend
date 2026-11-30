import type { PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import type { EnvConfig } from '../../core/config/env.js';
import { createLogger } from '../../core/config/logger.js';
import type { SsrfGuardPort } from '../../core/ports/security.ports.js';
import type { LlmProviderPort } from '../../modules/chat/domain/chat.ports.js';
import { SseConnectionManager } from '../../modules/notifications/infrastructure/sse-connection.manager.js';
import { runSystemBootstrap } from '../bootstrap/system-bootstrap.js';
import type { InMemoryDatabase } from '../database/in-memory-store.js';
import { InMemoryEventBus } from '../events/in-memory-event-bus.js';
import { createAuthHooks, type AuthHooks } from '../http/auth.hooks.js';
import { JwtTokenService } from '../security/jwt-token.service.js';
import { ScryptPasswordHasher } from '../security/scrypt-hasher.js';
import { DnsSsrfGuard } from '../security/ssrf-guard.js';
import { LocalFileStorageAdapter } from '../storage/local-file-storage.adapter.js';
import { CryptoIdGenerator, SystemClock } from '../system/system-adapters.js';
import { createRepositories, type RepositoryBundle } from './create-repositories.js';
import { createUseCases, type UseCaseBundle } from './create-use-cases.js';

export interface ContainerOverrides {
  logger?: Logger;
  prisma?: PrismaClient;
  memoryDb?: InMemoryDatabase;
  llmProvider?: LlmProviderPort;
  ssrfGuard?: SsrfGuardPort;
}

export interface AppContainer {
  env: EnvConfig;
  logger: Logger;
  repos: RepositoryBundle;
  fileStorage: LocalFileStorageAdapter;
  eventBus: InMemoryEventBus;
  tokenService: JwtTokenService;
  authHooks: AuthHooks;
  sseManager: SseConnectionManager;
  useCases: UseCaseBundle;
  bootstrap: () => Promise<void>;
  dispose: () => Promise<void>;
}

export function createContainer(env: EnvConfig, overrides?: ContainerOverrides): AppContainer {
  const logger = overrides?.logger ?? createLogger(env);
  const repos = createRepositories(env, {
    prisma: overrides?.prisma,
    memoryDb: overrides?.memoryDb,
  });

  const fileStorage = new LocalFileStorageAdapter(env.STORAGE_DIR);
  const eventBus = new InMemoryEventBus(logger);
  const clock = new SystemClock();
  const idGenerator = new CryptoIdGenerator();
  const passwordHasher = new ScryptPasswordHasher();
  const tokenService = new JwtTokenService({
    secret: env.JWT_SECRET,
    accessExpiresIn: env.JWT_EXPIRES_IN,
    refreshExpiresIn: env.JWT_REFRESH_EXPIRES_IN,
    pepper: env.API_KEY_PEPPER,
  });
  const ssrfGuard = overrides?.ssrfGuard ?? new DnsSsrfGuard();
  const sseManager = new SseConnectionManager();

  const { useCases, notificationsSubscriber } = createUseCases({
    env,
    logger,
    repos,
    fileStorage,
    eventBus,
    clock,
    idGenerator,
    passwordHasher,
    tokenService,
    ssrfGuard,
    sseManager,
    llmProvider: overrides?.llmProvider,
  });

  const authHooks = createAuthHooks({
    tokenService,
    findUserById: (id) => repos.usersRepo.findById(id),
    findApiClientByHash: (hash) => repos.apiKeysRepo.findByKeyHash(hash),
    touchApiClientLastUsed: (id, at) => repos.apiKeysRepo.touchLastUsedAt(id, at),
  });

  const bootstrap = async () => {
    await runSystemBootstrap({
      env,
      passwordHasher,
      db: repos.memoryDb,
      prisma: repos.prisma,
      logger,
    });
  };

  const dispose = async () => {
    useCases.chat.unregisterCacheInvalidation();
    notificationsSubscriber.unregister();
    eventBus.removeAllListeners();
    sseManager.teardown();
    if (repos.prisma && !overrides?.prisma) {
      await repos.prisma.$disconnect().catch(() => {});
    }
  };

  return {
    env,
    logger,
    repos,
    fileStorage,
    eventBus,
    tokenService,
    authHooks,
    sseManager,
    useCases,
    bootstrap,
    dispose,
  };
}
