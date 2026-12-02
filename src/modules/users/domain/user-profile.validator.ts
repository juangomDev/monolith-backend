import { AppError } from '../../../core/domain/errors/app-error.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_PROFILE_BYTES = 4096;
const MAX_PROFILE_DEPTH = 2;

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw AppError.badRequest('El perfil contiene valores numéricos inválidos.', 'INVALID_PROFILE');
    }
    return value;
  }

  if (depth >= MAX_PROFILE_DEPTH) {
    throw AppError.badRequest(
      `El perfil excede la profundidad máxima permitida (${MAX_PROFILE_DEPTH}).`,
      'INVALID_PROFILE'
    );
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(key)) {
        throw AppError.badRequest(`Llave prohibida en perfil: '${key}'.`, 'INVALID_PROFILE');
      }
      if (val === undefined) continue;
      out[key] = sanitizeValue(val, depth + 1);
    }
    return out;
  }

  throw AppError.badRequest('El perfil solo admite valores JSON primitivos, arreglos u objetos planos.', 'INVALID_PROFILE');
}

export function sanitizeUserProfile(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw AppError.badRequest('El perfil debe ser un objeto JSON válido.', 'INVALID_PROFILE');
  }

  const sanitized = sanitizeValue(raw, 0) as Record<string, unknown>;
  if (Object.keys(sanitized).length === 0) {
    throw AppError.badRequest('El perfil no puede estar vacío.', 'INVALID_PROFILE');
  }

  const byteSize = Buffer.byteLength(JSON.stringify(sanitized), 'utf8');
  if (byteSize > MAX_PROFILE_BYTES) {
    throw AppError.badRequest(
      `El perfil excede el tamaño máximo permitido (${MAX_PROFILE_BYTES} bytes).`,
      'PROFILE_TOO_LARGE'
    );
  }

  return sanitized;
}
