import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateEnv } from '../../src/core/config/env.js';

describe('Core Config: validateEnv (DB_DRIVER, Producción y Proxy)', () => {
  const baseDevEnv = {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
    API_KEY_PEPPER: 'development_secret_pepper_32_characters_long',
  };

  it('permite DB_DRIVER=memory en desarrollo sin DATABASE_URL', () => {
    const cfg = validateEnv({
      NODE_ENV: 'development',
      DB_DRIVER: 'memory',
      API_KEY_PEPPER: 'development_secret_pepper_32_characters_long',
    });

    assert.strictEqual(cfg.DB_DRIVER, 'memory');
    assert.strictEqual(cfg.DATABASE_URL, '');
    assert.strictEqual(cfg.PORT, 8080);
    assert.strictEqual(cfg.TRUST_PROXY, false);
    assert.strictEqual(cfg.COOKIE_SAME_SITE, 'strict');
    assert.strictEqual(cfg.CORS_ALLOW_SSLIP, false);
  });

  it('exige DATABASE_URL cuando DB_DRIVER=prisma', () => {
    assert.throws(
      () =>
        validateEnv({
          NODE_ENV: 'development',
          DB_DRIVER: 'prisma',
          API_KEY_PEPPER: 'development_secret_pepper_32_characters_long',
        }),
      /DATABASE_URL/
    );
  });

  it('rechaza DB_DRIVER=memory en NODE_ENV=production', () => {
    assert.throws(
      () =>
        validateEnv({
          NODE_ENV: 'production',
          DB_DRIVER: 'memory',
          JWT_SECRET: 'super_strong_production_jwt_secret_64_chars_00001',
          ADMIN_PASSWORD: 'ProdAdminPassword!99',
          AI_MANAGER_PASSWORD: 'ProdAiPassword!99',
          API_KEY_PEPPER: 'prod_random_pepper_value_32_chars_min_ok',
        }),
      /DB_DRIVER/
    );
  });

  it('rechaza secretos por defecto (JWT_SECRET, ADMIN_PASSWORD, AI_MANAGER_PASSWORD, API_KEY_PEPPER) en producción', () => {
    const prodBase = {
      NODE_ENV: 'production',
      DB_DRIVER: 'prisma',
      DATABASE_URL: 'postgresql://u:p@db:5432/prod',
      JWT_SECRET: 'super_strong_production_jwt_secret_64_chars_00001',
      ADMIN_PASSWORD: 'ProdAdminPassword!99',
      AI_MANAGER_PASSWORD: 'ProdAiPassword!99',
      API_KEY_PEPPER: 'prod_random_pepper_value_32_chars_min_ok',
    };

    assert.doesNotThrow(() => validateEnv(prodBase));

    assert.throws(
      () => validateEnv({ ...prodBase, JWT_SECRET: 'development_jwt_secret_must_be_long_and_safe_32_chars' }),
      /JWT_SECRET/
    );
    assert.throws(() => validateEnv({ ...prodBase, ADMIN_PASSWORD: 'AdminPass123!' }), /ADMIN_PASSWORD/);
    assert.throws(() => validateEnv({ ...prodBase, AI_MANAGER_PASSWORD: 'AiManagerPass123!' }), /AI_MANAGER_PASSWORD/);
    assert.throws(
      () => validateEnv({ ...prodBase, API_KEY_PEPPER: 'change_this_pepper_to_a_long_random_secret_string_32_chars_min' }),
      /API_KEY_PEPPER/
    );
  });

  it('parsea TRUST_PROXY (boolean o número de saltos), COOKIE_SAME_SITE y CORS_ALLOW_SSLIP', () => {
    const withBool = validateEnv({
      ...baseDevEnv,
      TRUST_PROXY: 'true',
      COOKIE_SAME_SITE: 'lax',
      CORS_ALLOW_SSLIP: 'true',
    });
    assert.strictEqual(withBool.TRUST_PROXY, true);
    assert.strictEqual(withBool.COOKIE_SAME_SITE, 'lax');
    assert.strictEqual(withBool.CORS_ALLOW_SSLIP, true);

    const withHops = validateEnv({ ...baseDevEnv, TRUST_PROXY: '2', COOKIE_SAME_SITE: 'none' });
    assert.strictEqual(withHops.TRUST_PROXY, 2);
    assert.strictEqual(withHops.COOKIE_SAME_SITE, 'none');
  });
});
