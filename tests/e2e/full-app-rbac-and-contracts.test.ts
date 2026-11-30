import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validateEnv } from '../../src/core/config/env.js';
import { buildApp } from '../../src/app.js';
import { createContainer } from '../../src/infrastructure/container/create-container.js';
import { DEV_TEST_API_KEY } from '../../src/infrastructure/bootstrap/system-bootstrap.js';

const REAL_1X1_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function buildMultipart(filename: string, contentType: string, data: Buffer) {
  const boundary = '----MonolithE2EBoundary998877';
  const header = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    payload: Buffer.concat([header, data, footer]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

describe('E2E Full App: Composition Root, OpenAPI 3.1, Aislamiento Multi-Manager y Contratos Consumidores', () => {
  const tmpDirs: string[] = [];

  after(async () => {
    await Promise.all(tmpDirs.map((d) => fs.rm(d, { recursive: true, force: true })));
  });

  async function bootFullApp() {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'monolith-e2e-'));
    tmpDirs.push(tmpDir);

    const env = validateEnv({
      NODE_ENV: 'test',
      DB_DRIVER: 'memory',
      STORAGE_DIR: tmpDir,
      PORT: '8080',
    });
    const container = createContainer(env);
    await container.bootstrap();
    const app = await buildApp(container);
    await app.ready();
    return { app, env, container };
  }

  it('expone /health en modo memory, OpenAPI 3.1.0 completo y cumple contratos de gestor-multimedia y ruralidad', async () => {
    const { app, env } = await bootFullApp();

    // 1. Health & OpenAPI 3.1
    const health = await app.inject({ method: 'GET', url: '/health' });
    assert.strictEqual(health.statusCode, 200);
    assert.strictEqual(health.json().database.driver, 'memory');
    assert.strictEqual(health.json().status, 'ok');

    const openapi = await app.inject({ method: 'GET', url: '/docs/json' });
    assert.strictEqual(openapi.statusCode, 200);
    const spec = openapi.json();
    assert.strictEqual(spec.openapi, '3.1.0');
    const paths = Object.keys(spec.paths ?? {});
    assert.ok(paths.length >= 50, `Esperaba >= 50 rutas OpenAPI, obtuvo ${paths.length}`);

    // 2. Login ADMIN y creación de dos MANAGERS independientes (Alpha y Beta)
    const loginAdmin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD },
    });
    assert.strictEqual(loginAdmin.statusCode, 200);
    const adminToken = loginAdmin.json().token as string;

    const createAlpha = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { username: 'mgr_alpha', password: 'Password123!', role: 'MANAGER' },
    });
    assert.strictEqual(createAlpha.statusCode, 201);

    const createBeta = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { username: 'mgr_beta', password: 'Password123!', role: 'MANAGER' },
    });
    assert.strictEqual(createBeta.statusCode, 201);

    const alphaToken = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username: 'mgr_alpha', password: 'Password123!' },
      })
    ).json().token as string;

    const betaToken = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username: 'mgr_beta', password: 'Password123!' },
      })
    ).json().token as string;

    // 3. Alpha crea carpeta IMAGE con isPrivate: false y sube PNG real
    const alphaImgFolder = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/folders',
        headers: { authorization: `Bearer ${alphaToken}` },
        payload: { name: 'Alpha Fotos', type: 'IMAGE', isPrivate: false },
      })
    ).json().folder;

    const pngForm = buildMultipart('alpha.png', 'image/png', REAL_1X1_PNG);
    const upImg = await app.inject({
      method: 'POST',
      url: `/api/v1/images?folderId=${alphaImgFolder.id}`,
      headers: { ...pngForm.headers, authorization: `Bearer ${alphaToken}` },
      payload: pngForm.payload,
    });
    assert.strictEqual(upImg.statusCode, 201);

    // 4. Beta NO ve las carpetas ni imágenes ni stats de Alpha
    const betaFolders = (
      await app.inject({
        method: 'GET',
        url: '/api/v1/folders',
        headers: { authorization: `Bearer ${betaToken}` },
      })
    ).json().folders;
    assert.strictEqual(betaFolders.some((f: any) => f.id === alphaImgFolder.id), false);

    const betaImages = (
      await app.inject({
        method: 'GET',
        url: '/api/v1/images',
        headers: { authorization: `Bearer ${betaToken}` },
      })
    ).json().images;
    assert.strictEqual(betaImages.length, 0);

    // 5. Contrato ruralidad: X-API-Key crea carpeta TABLE + formulario + envío público + consulta /t/:code?format=rows&_ts=
    const ruralFolder = await app.inject({
      method: 'POST',
      url: '/api/v1/folders',
      headers: { 'x-api-key': DEV_TEST_API_KEY },
      payload: { name: 'Ruralidad', type: 'TABLE', isPrivate: false },
    });
    assert.strictEqual(ruralFolder.statusCode, 201);
    const ruralFolderId = ruralFolder.json().folder.id as string;

    const ruralForm = await app.inject({
      method: 'POST',
      url: '/api/v1/forms',
      headers: { 'x-api-key': DEV_TEST_API_KEY },
      payload: {
        slug: 'ruralidad-e2e',
        title: 'Solicitudes Ruralidad E2E',
        folderId: ruralFolderId,
        entryFieldsSchema: [
          { name: 'estado', type: 'string', required: true },
          { name: 'hectareas', type: 'number', required: false },
        ],
        resolutionFieldsSchema: [{ name: 'observacion', type: 'string', required: true }],
      },
    });
    assert.strictEqual(ruralForm.statusCode, 201);
    const formData = ruralForm.json();
    assert.ok(formData.linkedTable?.shortCode);

    const pubSubmit = await app.inject({
      method: 'POST',
      url: '/api/v1/public/forms/ruralidad-e2e/entries',
      payload: { estado: 'Barinas', hectareas: 12.5 },
    });
    assert.strictEqual(pubSubmit.statusCode, 201);

    // Consulta pública sin auth como ruralidad/web-analista (con _ts cache-buster y select)
    const liveTableRes = await app.inject({
      method: 'GET',
      url: `/t/${formData.linkedTable.shortCode}?format=rows&select=estado,hectareas&_ts=1730001234`,
    });
    assert.strictEqual(liveTableRes.statusCode, 200);
    const rows = liveTableRes.json();
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].estado, 'Barinas');
    assert.strictEqual(rows[0].hectareas, 12.5);

    // 6. X-API-Key sigue bloqueada en gobernanza y personal (S-02)
    for (const url of ['/api/v1/api-keys', '/api/v1/audit-logs', '/api/v1/notifications']) {
      const blocked = await app.inject({
        method: 'GET',
        url,
        headers: { 'x-api-key': DEV_TEST_API_KEY },
      });
      assert.strictEqual(blocked.statusCode, 403, `Esperaba 403 en ${url} para X-API-Key`);
    }

    // 7. Reporte analítico y stats para ADMIN
    const reportRes = await app.inject({
      method: 'GET',
      url: `/api/v1/forms/${formData.id}/report`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(reportRes.statusCode, 200);
    assert.strictEqual(reportRes.json().schemaVersion, 1);

    const statsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/stats/storage',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(statsRes.statusCode, 200);
    assert.strictEqual(statsRes.json().isAdmin, true);

    await app.close();
  });
});
