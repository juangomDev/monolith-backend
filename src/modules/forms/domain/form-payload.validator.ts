import { AppError } from '../../../core/domain/errors/app-error.js';
import type { FieldDefinition } from './form.entity.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_JSON_DEPTH = 6;

export function normalizeFieldsSchema(raw: unknown): FieldDefinition[] {
  if (!Array.isArray(raw)) return [];
  const valid: FieldDefinition[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const f = item as Record<string, unknown>;
    const name = typeof f.name === 'string' ? f.name.trim() : '';
    if (!name || FORBIDDEN_KEYS.has(name)) continue;
    const rawType = typeof f.type === 'string' ? f.type.toLowerCase() : 'string';
    const type: FieldDefinition['type'] =
      rawType === 'number' ||
      rawType === 'boolean' ||
      rawType === 'date' ||
      rawType === 'select' ||
      rawType === 'array' ||
      rawType === 'object'
        ? rawType
        : 'string';

    const rawItemSchema = Array.isArray(f.itemsSchema)
      ? f.itemsSchema
      : Array.isArray(f.itemSchema)
        ? f.itemSchema
        : undefined;
    const rawResolutionItemsSchema = Array.isArray(f.resolutionItemsSchema)
      ? f.resolutionItemsSchema
      : undefined;

    valid.push({
      name,
      ...(typeof f.label === 'string' ? { label: f.label.trim() } : {}),
      type,
      required: Boolean(f.required),
      ...(Array.isArray(f.options) ? { options: f.options.map((o) => String(o)) } : {}),
      ...(rawItemSchema
        ? {
            itemSchema: normalizeFieldsSchema(rawItemSchema),
            itemsSchema: normalizeFieldsSchema(rawItemSchema),
          }
        : {}),
      ...(rawResolutionItemsSchema
        ? { resolutionItemsSchema: normalizeFieldsSchema(rawResolutionItemsSchema) }
        : {}),
      ...(Array.isArray(f.fields) ? { fields: normalizeFieldsSchema(f.fields) } : {}),
    });
  }
  return valid;
}

function assertMaxDepth(value: unknown, depth = 0): void {
  if (depth > MAX_JSON_DEPTH) {
    throw AppError.badRequest(
      `El payload excede la profundidad máxima permitida (${MAX_JSON_DEPTH} niveles).`,
      'PAYLOAD_TOO_DEEP'
    );
  }
  if (Array.isArray(value)) {
    for (const item of value) assertMaxDepth(item, depth + 1);
  } else if (value && typeof value === 'object') {
    for (const val of Object.values(value as Record<string, unknown>)) {
      assertMaxDepth(val, depth + 1);
    }
  }
}

function coerceAndValidateField(field: FieldDefinition, rawVal: unknown, pathPrefix: string): unknown {
  const fieldPath = pathPrefix ? `${pathPrefix}.${field.name}` : field.name;

  if (rawVal === undefined || rawVal === null || rawVal === '') {
    if (field.required) {
      throw AppError.badRequest(`El campo '${fieldPath}' es obligatorio.`, 'VALIDATION_ERROR', [
        { name: fieldPath, reason: 'Campo obligatorio' },
      ]);
    }
    return rawVal === undefined ? undefined : null;
  }

  if (field.type === 'number') {
    const num = typeof rawVal === 'number' ? rawVal : Number(String(rawVal).trim());
    if (!Number.isFinite(num)) {
      throw AppError.badRequest(`El campo '${fieldPath}' debe ser un número válido.`, 'VALIDATION_ERROR', [
        { name: fieldPath, reason: 'Número inválido' },
      ]);
    }
    return num;
  }

  if (field.type === 'boolean') {
    if (typeof rawVal === 'boolean') return rawVal;
    const lowered = String(rawVal).trim().toLowerCase();
    if (lowered === 'true' || lowered === '1' || lowered === 'si' || lowered === 'sí') return true;
    if (lowered === 'false' || lowered === '0' || lowered === 'no') return false;
    throw AppError.badRequest(`El campo '${fieldPath}' debe ser booleano.`, 'VALIDATION_ERROR', [
      { name: fieldPath, reason: 'Booleano inválido' },
    ]);
  }

  if (field.type === 'array') {
    if (!Array.isArray(rawVal)) {
      throw AppError.badRequest(`El campo '${fieldPath}' debe ser un arreglo.`, 'VALIDATION_ERROR', [
        { name: fieldPath, reason: 'Se esperaba un arreglo' },
      ]);
    }
    const itemSchema = field.itemSchema ?? field.fields ?? [];
    if (itemSchema.length === 0) {
      return rawVal.map((item) => (item && typeof item === 'object' ? stripForbiddenKeys(item) : item));
    }
    return rawVal.map((item, idx) =>
      validateRecordStrictly(item, itemSchema, `${fieldPath}[${idx}]`)
    );
  }

  if (field.type === 'object') {
    if (!rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) {
      throw AppError.badRequest(`El campo '${fieldPath}' debe ser un objeto.`, 'VALIDATION_ERROR', [
        { name: fieldPath, reason: 'Se esperaba un objeto' },
      ]);
    }
    const subSchema = field.fields ?? field.itemSchema ?? [];
    if (subSchema.length === 0) return stripForbiddenKeys(rawVal);
    return validateRecordStrictly(rawVal, subSchema, fieldPath);
  }

  const str = String(rawVal).trim();
  if (field.options && field.options.length > 0 && !field.options.includes(str)) {
    throw AppError.badRequest(
      `Valor '${str}' no permitido para '${fieldPath}'. Opciones: ${field.options.join(', ')}.`,
      'VALIDATION_ERROR',
      [{ name: fieldPath, reason: `Debe ser una de: ${field.options.join(', ')}` }]
    );
  }

  return str;
}

function stripForbiddenKeys(obj: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    out[k] = v;
  }
  return out;
}

function validateRecordStrictly(
  rawInput: unknown,
  schema: FieldDefinition[],
  pathPrefix: string
): Record<string, unknown> {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    throw AppError.badRequest(`Se esperaba un objeto JSON en '${pathPrefix || 'payload'}'.`, 'VALIDATION_ERROR');
  }

  const input = rawInput as Record<string, unknown>;
  const sanitized: Record<string, unknown> = {};

  // Estrictamente solo llaves declaradas en schema (elimina preserveExtraKeys e inyección de columnas)
  for (const field of schema) {
    if (FORBIDDEN_KEYS.has(field.name)) continue;
    const val = coerceAndValidateField(field, input[field.name], pathPrefix);
    if (val !== undefined) {
      sanitized[field.name] = val;
    }
  }

  return sanitized;
}

export function validatePayloadAgainstSchema(
  rawPayload: unknown,
  rawSchema: unknown,
  label = 'payload'
): Record<string, unknown> {
  assertMaxDepth(rawPayload);
  const fields = normalizeFieldsSchema(rawSchema);
  if (fields.length === 0) {
    return rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
      ? stripForbiddenKeys(rawPayload)
      : {};
  }
  return validateRecordStrictly(rawPayload, fields, label);
}

export function buildEffectiveResolutionSchema(
  entryFieldsSchema: unknown,
  resolutionFieldsSchema: unknown
): FieldDefinition[] {
  const resFields = normalizeFieldsSchema(resolutionFieldsSchema);
  const existingNames = new Set(resFields.map((f) => f.name));
  const entryFields = normalizeFieldsSchema(entryFieldsSchema);

  for (const field of entryFields) {
    if (
      field.type === 'array' &&
      Array.isArray(field.resolutionItemsSchema) &&
      field.resolutionItemsSchema.length > 0 &&
      !existingNames.has(field.name)
    ) {
      resFields.push({
        name: field.name,
        ...(field.label ? { label: field.label } : {}),
        type: 'array',
        required: false,
        itemSchema: field.resolutionItemsSchema,
        itemsSchema: field.resolutionItemsSchema,
      });
      existingNames.add(field.name);
    }
  }
  return resFields;
}

export function mergeEntryAndResolutionPayload(
  entryPayload: Record<string, unknown> | null,
  resolutionPayload: Record<string, unknown> | null
): Record<string, unknown> {
  const entry = entryPayload ?? {};
  const resolution = resolutionPayload ?? {};
  const merged: Record<string, unknown> = { ...entry };

  for (const [key, resVal] of Object.entries(resolution)) {
    const entryVal = entry[key];
    if (Array.isArray(entryVal) && Array.isArray(resVal)) {
      merged[key] = entryVal.map((item, idx) => {
        const resItem = resVal[idx];
        if (
          item &&
          typeof item === 'object' &&
          !Array.isArray(item) &&
          resItem &&
          typeof resItem === 'object' &&
          !Array.isArray(resItem)
        ) {
          return {
            ...(item as Record<string, unknown>),
            ...(resItem as Record<string, unknown>),
          };
        }
        return resItem !== undefined ? resItem : item;
      });
    } else {
      merged[key] = resVal;
    }
  }

  return merged;
}
