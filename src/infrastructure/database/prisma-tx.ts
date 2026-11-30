import type { Prisma, PrismaClient } from '@prisma/client';
import type {
  TransactionContext,
  TransactionManagerPort,
} from '../../core/ports/transaction-manager.port.js';
import type { HealthCheckPort, HealthCheckResult } from '../../core/ports/system.ports.js';

export type PrismaClientLike = PrismaClient | Prisma.TransactionClient;

export function resolvePrismaClient(
  prisma: PrismaClient,
  tx?: TransactionContext
): PrismaClientLike {
  if (tx && typeof tx === 'object' && 'user' in (tx as Record<string, unknown>)) {
    return tx as Prisma.TransactionClient;
  }
  return prisma;
}

export class PrismaTransactionManager implements TransactionManagerPort {
  constructor(private readonly prisma: PrismaClient) {}

  public async withTransaction<T>(work: (tx: TransactionContext) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => work(tx), {
      maxWait: 10000,
      timeout: 30000,
    });
  }
}

export class PrismaHealthCheck implements HealthCheckPort {
  constructor(private readonly prisma: PrismaClient) {}

  public async checkDatabase(): Promise<HealthCheckResult> {
    const start = Date.now();
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return {
        healthy: true,
        driver: 'prisma',
        latencyMs: Date.now() - start,
      };
    } catch {
      return {
        healthy: false,
        driver: 'prisma',
        latencyMs: Date.now() - start,
      };
    }
  }
}
