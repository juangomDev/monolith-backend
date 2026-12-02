import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { EnvConfig } from '../../core/config/env.js';
import type { PasswordHasherPort } from '../../core/ports/security.ports.js';
import type { LoggerPort } from '../../core/ports/system.ports.js';
import type { InMemoryDatabase } from '../database/in-memory-store.js';

export const DEV_TEST_API_KEY = 'mk_live_dev_test_api_key_12345';

export interface SystemBootstrapInput {
  env: EnvConfig;
  passwordHasher: PasswordHasherPort;
  db?: InMemoryDatabase;
  prisma?: PrismaClient;
  logger?: LoggerPort;
}

function hmacApiKey(rawKey: string, pepper: string): string {
  return crypto.createHmac('sha256', pepper).update(rawKey).digest('hex');
}

async function bootstrapInMemory(
  db: InMemoryDatabase,
  env: EnvConfig,
  hasher: PasswordHasherPort
): Promise<void> {
  const now = new Date();
  const findUserByUsername = (username: string) =>
    Array.from(db.users.values()).find((u) => u.username === username);

  let admin = findUserByUsername(env.ADMIN_USERNAME);
  if (!admin) {
    admin = {
      id: crypto.randomUUID(),
      username: env.ADMIN_USERNAME,
      passwordHash: await hasher.hash(env.ADMIN_PASSWORD),
      role: 'ADMIN',
      tokenVersion: 0,
      isActive: true,
      profile: null,
      createdById: null,
      createdAt: now,
    };
    db.users.set(admin.id, admin);
  }

  let aiManager = findUserByUsername(env.AI_MANAGER_USERNAME);
  if (!aiManager) {
    aiManager = {
      id: crypto.randomUUID(),
      username: env.AI_MANAGER_USERNAME,
      passwordHash: await hasher.hash(env.AI_MANAGER_PASSWORD),
      role: 'MANAGER',
      tokenVersion: 0,
      isActive: true,
      profile: null,
      createdById: admin.id,
      createdAt: now,
    };
    db.users.set(aiManager.id, aiManager);
  }

  const sharedVault = Array.from(db.folders.values()).find((f) => f.isSystem && f.parentId === null);
  if (!sharedVault) {
    const id = crypto.randomUUID();
    db.folders.set(id, {
      id,
      name: 'shared',
      type: 'CONTAINER',
      color: '#6366f1',
      isPrivate: false,
      isSystem: true,
      parentId: null,
      userId: admin.id,
      createdAt: now,
    });
  }

  const aiRoot = Array.from(db.folders.values()).find(
    (f) => f.userId === aiManager!.id && f.parentId === null && !f.isSystem
  );
  if (!aiRoot) {
    const id = crypto.randomUUID();
    db.folders.set(id, {
      id,
      name: env.AI_MANAGER_USERNAME,
      type: 'CONTAINER',
      color: '#10b981',
      isPrivate: true,
      isSystem: false,
      parentId: null,
      userId: aiManager.id,
      createdAt: now,
    });
  }

  if (env.NODE_ENV !== 'production') {
    const keyHash = hmacApiKey(DEV_TEST_API_KEY, env.API_KEY_PEPPER);
    const exists = Array.from(db.apiClients.values()).some((c) => c.keyHash === keyHash);
    if (!exists) {
      const id = crypto.randomUUID();
      db.apiClients.set(id, {
        id,
        name: 'Development Default Client',
        description: 'Clave automática solo para desarrollo/pruebas locales',
        keyPrefix: DEV_TEST_API_KEY.slice(0, 16),
        keyHash,
        rateLimit: 1000,
        isActive: true,
        lastUsedAt: null,
        createdAt: now,
      });
    }
  }
}

async function bootstrapPrisma(
  prisma: PrismaClient,
  env: EnvConfig,
  hasher: PasswordHasherPort
): Promise<void> {
  let admin = await prisma.user.findUnique({ where: { username: env.ADMIN_USERNAME } });
  if (!admin) {
    admin = await prisma.user.create({
      data: {
        username: env.ADMIN_USERNAME,
        passwordHash: await hasher.hash(env.ADMIN_PASSWORD),
        role: 'ADMIN',
      },
    });
  }

  let aiManager = await prisma.user.findUnique({ where: { username: env.AI_MANAGER_USERNAME } });
  if (!aiManager) {
    aiManager = await prisma.user.create({
      data: {
        username: env.AI_MANAGER_USERNAME,
        passwordHash: await hasher.hash(env.AI_MANAGER_PASSWORD),
        role: 'MANAGER',
        createdById: admin.id,
      },
    });
  }

  const sharedVault = await prisma.folder.findFirst({
    where: { isSystem: true, parentId: null },
  });
  if (!sharedVault) {
    await prisma.folder.create({
      data: {
        name: 'shared',
        type: 'CONTAINER',
        color: '#6366f1',
        isPrivate: false,
        isSystem: true,
        userId: admin.id,
      },
    });
  }

  const aiRoot = await prisma.folder.findFirst({
    where: { userId: aiManager.id, parentId: null, isSystem: false },
  });
  if (!aiRoot) {
    await prisma.folder.create({
      data: {
        name: env.AI_MANAGER_USERNAME,
        type: 'CONTAINER',
        color: '#10b981',
        isPrivate: true,
        isSystem: false,
        userId: aiManager.id,
      },
    });
  }

  if (env.NODE_ENV !== 'production') {
    const keyHash = hmacApiKey(DEV_TEST_API_KEY, env.API_KEY_PEPPER);
    const existing = await prisma.apiClient.findUnique({ where: { keyHash } });
    if (!existing) {
      await prisma.apiClient.create({
        data: {
          name: 'Development Default Client',
          description: 'Clave automática solo para desarrollo/pruebas locales',
          keyPrefix: DEV_TEST_API_KEY.slice(0, 16),
          keyHash,
          rateLimit: 1000,
          isActive: true,
        },
      });
    }
  }
}

export async function runSystemBootstrap(input: SystemBootstrapInput): Promise<void> {
  if (input.db) {
    await bootstrapInMemory(input.db, input.env, input.passwordHasher);
    input.logger?.info('Bootstrap del sistema completado (driver: memory)');
    return;
  }
  if (input.prisma) {
    await bootstrapPrisma(input.prisma, input.env, input.passwordHasher);
    input.logger?.info('Bootstrap del sistema completado (driver: prisma)');
  }
}
