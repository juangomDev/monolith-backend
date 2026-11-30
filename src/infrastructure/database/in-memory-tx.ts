import type {
  TransactionContext,
  TransactionManagerPort,
} from '../../core/ports/transaction-manager.port.js';
import type { HealthCheckPort, HealthCheckResult } from '../../core/ports/system.ports.js';
import type { InMemoryDatabase } from './in-memory-store.js';

export class InMemoryTransactionManager implements TransactionManagerPort {
  private tail: Promise<void> = Promise.resolve();

  constructor(private readonly db: InMemoryDatabase) {}

  public async withTransaction<T>(work: (tx: TransactionContext) => Promise<T>): Promise<T> {
    const prev = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });

    await prev;

    const snap = this.db.snapshot();
    try {
      return await work(this.db);
    } catch (err) {
      this.db.restore(snap);
      throw err;
    } finally {
      release();
    }
  }
}

export class InMemoryHealthCheck implements HealthCheckPort {
  public async checkDatabase(): Promise<HealthCheckResult> {
    return {
      healthy: true,
      driver: 'memory',
      latencyMs: 0,
    };
  }
}
