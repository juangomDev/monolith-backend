import type { EnvConfig } from '../../core/config/env.js';

const LOCAL_DEV_HOST_REGEX =
  /^(localhost|127\.0\.0\.1|\[::1\]|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/i;
const SSLIP_REGEX = /\.sslip\.io$/i;

export function buildCorsOriginValidator(
  env: Pick<EnvConfig, 'NODE_ENV' | 'CORS_ALLOWED_ORIGINS' | 'CORS_ALLOW_SSLIP'>
): (origin: string | undefined) => boolean {
  const allowedSet = new Set(
    env.CORS_ALLOWED_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );

  return (origin: string | undefined): boolean => {
    // Peticiones server-to-server, curl o same-origin sin cabecera Origin
    if (!origin) return true;

    if (allowedSet.has('*') || allowedSet.has(origin)) {
      return true;
    }

    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      return false;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }

    if (env.CORS_ALLOW_SSLIP && SSLIP_REGEX.test(parsed.hostname)) {
      return true;
    }

    if (env.NODE_ENV !== 'production') {
      if (LOCAL_DEV_HOST_REGEX.test(parsed.hostname) || SSLIP_REGEX.test(parsed.hostname)) {
        return true;
      }
    }

    return false;
  };
}
