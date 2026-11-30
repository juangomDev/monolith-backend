import type { z } from 'zod';
import { AppError, type InvalidParam } from '../../core/domain/errors/app-error.js';

export function parseOrThrow<T extends z.ZodTypeAny>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (result.success) {
    return result.data;
  }

  const invalidParams: InvalidParam[] = result.error.issues.map((issue) => ({
    name: issue.path.length > 0 ? issue.path.join('.') : 'body',
    reason: issue.message,
  }));

  const firstReason = invalidParams[0]?.reason ?? 'Los datos enviados no son válidos.';
  throw AppError.badRequest(firstReason, 'VALIDATION_ERROR', invalidParams);
}

export function normalizeQueryBoolean(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  const str = String(value).trim().toLowerCase();
  if (str === 'true' || str === '1') return true;
  if (str === 'false' || str === '0') return false;
  return undefined;
}
