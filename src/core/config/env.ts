import { z } from 'zod';

const DEFAULT_JWT_SECRET = 'development_jwt_secret_must_be_long_and_safe_32_chars';
const DEFAULT_ADMIN_PASSWORD = 'AdminPass123!';
const DEFAULT_AI_MANAGER_PASSWORD = 'AiManagerPass123!';
const DEFAULT_API_KEY_PEPPER = 'change_this_pepper_to_a_long_random_secret_string_32_chars_min';
const DEFAULT_DEV_PEPPER = 'development_secret_pepper_32_characters_long';

const FORBIDDEN_PROD_SECRETS = {
  JWT_SECRET: new Set([DEFAULT_JWT_SECRET, 'change_me', 'secret']),
  ADMIN_PASSWORD: new Set([DEFAULT_ADMIN_PASSWORD, 'admin', 'admin123', 'password']),
  AI_MANAGER_PASSWORD: new Set([DEFAULT_AI_MANAGER_PASSWORD, 'ai_manager', 'password']),
  API_KEY_PEPPER: new Set([DEFAULT_API_KEY_PEPPER, DEFAULT_DEV_PEPPER]),
};

function parseTrustProxy(raw: string | undefined): boolean | number {
  if (!raw || raw.trim() === '' || raw.toLowerCase() === 'false') {
    return false;
  }
  if (raw.toLowerCase() === 'true') {
    return true;
  }
  const parsed = Number(raw);
  if (Number.isInteger(parsed) && parsed >= 0) {
    return parsed === 0 ? false : parsed;
  }
  throw new Error(`TRUST_PROXY inválido: "${raw}". Use true, false o un entero no negativo.`);
}

function parseBooleanFlag(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return defaultValue;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  throw new Error(`Valor booleano inválido: "${raw}".`);
}

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DB_DRIVER: z.enum(['prisma', 'memory']).default('prisma'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().optional().default(''),
  STORAGE_DIR: z.string().optional(),
  PUBLIC_BASE_URL: z.string().optional().default(''),
  API_KEY_PEPPER: z.string().min(16).default(DEFAULT_DEV_PEPPER),
  CORS_ALLOWED_ORIGINS: z.string().optional().default(''),
  CORS_ALLOW_SSLIP: z.string().optional(),
  TRUST_PROXY: z.string().optional(),
  COOKIE_SAME_SITE: z.enum(['strict', 'lax', 'none']).default('strict'),
  JWT_SECRET: z.string().min(32).default(DEFAULT_JWT_SECRET),
  JWT_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  ADMIN_USERNAME: z.string().min(2).max(50).default('admin'),
  ADMIN_PASSWORD: z.string().min(8).default(DEFAULT_ADMIN_PASSWORD),
  AI_MANAGER_USERNAME: z.string().min(2).max(50).default('ai_manager'),
  AI_MANAGER_PASSWORD: z.string().min(8).default(DEFAULT_AI_MANAGER_PASSWORD),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  OPENROUTER_API_KEY: z.string().optional().default(''),
  OPENROUTER_MODEL: z.string().default('google/gemini-2.5-flash'),
  AI_CHAT_CACHE_TTL_MS: z.coerce.number().int().positive().default(600000),
  AI_CHAT_CACHE_MAX_ITEMS: z.coerce.number().int().positive().default(150),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(200),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
  PDF_STORAGE_QUOTA_MB: z.coerce.number().int().positive().default(2048),
});

export interface EnvConfig {
  NODE_ENV: 'development' | 'production' | 'test';
  DB_DRIVER: 'prisma' | 'memory';
  PORT: number;
  HOST: string;
  LOG_LEVEL: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  DATABASE_URL: string;
  STORAGE_DIR: string;
  PUBLIC_BASE_URL: string;
  API_KEY_PEPPER: string;
  CORS_ALLOWED_ORIGINS: string;
  CORS_ALLOW_SSLIP: boolean;
  TRUST_PROXY: boolean | number;
  COOKIE_SAME_SITE: 'strict' | 'lax' | 'none';
  JWT_SECRET: string;
  JWT_EXPIRES_IN: string;
  JWT_REFRESH_EXPIRES_IN: string;
  ADMIN_USERNAME: string;
  ADMIN_PASSWORD: string;
  AI_MANAGER_USERNAME: string;
  AI_MANAGER_PASSWORD: string;
  GEMINI_API_KEY: string;
  GEMINI_MODEL: string;
  OPENROUTER_API_KEY: string;
  OPENROUTER_MODEL: string;
  AI_CHAT_CACHE_TTL_MS: number;
  AI_CHAT_CACHE_MAX_ITEMS: number;
  RATE_LIMIT_MAX: number;
  RATE_LIMIT_WINDOW_MS: number;
  PDF_STORAGE_QUOTA_MB: number;
}

export function validateEnv(source: Record<string, string | undefined>): EnvConfig {
  const parsed = rawEnvSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Configuración de entorno inválida: ${details}`);
  }

  const data = parsed.data;
  const trustProxy = parseTrustProxy(data.TRUST_PROXY);
  const corsAllowSslip = parseBooleanFlag(data.CORS_ALLOW_SSLIP, false);

  if (data.NODE_ENV === 'production' && data.DB_DRIVER === 'memory') {
    throw new Error('DB_DRIVER=memory está estrictamente prohibido cuando NODE_ENV=production.');
  }

  if (data.DB_DRIVER === 'prisma' && data.DATABASE_URL.trim().length === 0) {
    throw new Error('DATABASE_URL es obligatoria cuando DB_DRIVER=prisma.');
  }

  if (data.NODE_ENV === 'production') {
    if (FORBIDDEN_PROD_SECRETS.JWT_SECRET.has(data.JWT_SECRET)) {
      throw new Error('JWT_SECRET inseguro o por defecto prohibido en producción.');
    }
    if (FORBIDDEN_PROD_SECRETS.ADMIN_PASSWORD.has(data.ADMIN_PASSWORD)) {
      throw new Error('ADMIN_PASSWORD inseguro o por defecto prohibido en producción.');
    }
    if (FORBIDDEN_PROD_SECRETS.AI_MANAGER_PASSWORD.has(data.AI_MANAGER_PASSWORD)) {
      throw new Error('AI_MANAGER_PASSWORD inseguro o por defecto prohibido en producción.');
    }
    if (FORBIDDEN_PROD_SECRETS.API_KEY_PEPPER.has(data.API_KEY_PEPPER)) {
      throw new Error('API_KEY_PEPPER inseguro o por defecto prohibido en producción.');
    }
  }

  const defaultStorageDir = data.DB_DRIVER === 'memory' ? './storage-local-dev' : './storage';
  const storageDir =
    data.STORAGE_DIR && data.STORAGE_DIR.trim().length > 0 ? data.STORAGE_DIR.trim() : defaultStorageDir;

  return {
    ...data,
    STORAGE_DIR: storageDir,
    TRUST_PROXY: trustProxy,
    CORS_ALLOW_SSLIP: corsAllowSslip,
  };
}

export function loadEnv(): EnvConfig {
  return validateEnv(process.env);
}
