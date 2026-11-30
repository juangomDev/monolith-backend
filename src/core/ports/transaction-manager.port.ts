export type TransactionContext = unknown;

export interface TransactionManagerPort {
  withTransaction<T>(work: (tx: TransactionContext) => Promise<T>): Promise<T>;
}
