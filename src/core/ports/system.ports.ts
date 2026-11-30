export interface ClockPort {
  now(): Date;
}

export interface IdGeneratorPort {
  uuid(): string;
  shortCode(): string;
}

export interface HealthCheckResult {
  healthy: boolean;
  driver: 'prisma' | 'memory';
  latencyMs: number;
}

export interface HealthCheckPort {
  checkDatabase(): Promise<HealthCheckResult>;
}

export interface LoggerPort {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
  debug(obj: unknown, msg?: string): void;
}
