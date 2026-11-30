import { PrismaClient } from '@prisma/client';
import type { EnvConfig } from '../../core/config/env.js';

export function createPrismaClient(env: Pick<EnvConfig, 'NODE_ENV' | 'DATABASE_URL'>): PrismaClient {
  return new PrismaClient({
    datasources: {
      db: {
        url: env.DATABASE_URL,
      },
    },
    log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });
}
