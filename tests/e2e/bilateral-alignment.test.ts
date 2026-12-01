import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validateEnv } from '../../src/core/config/env.js';
import { buildApp } from '../../src/app.js';
import { createContainer } from '../../src/infrastructure/container/create-container.js';

/**
 * Alineación bilateral 1:1 con gestor-multimedia v3 (ajustes quirúrgicos del backend).
 */
describe('E2E Alineación bilateral con gestor-multimedia v3', () => {
  const tmpDirs: string[] = [];

  after(async () => {
    await Promise.all(tmpDirs.map((d) => fs.rm(d, { recursive: true, force: true })));
  });

  async function bootFullApp() {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'monolith-bilateral-'));
    tmpDirs.push(tmpDir);
    const env = validateEnv({ NODE_ENV: 'test', DB_DRIVER: 'memory', STORAGE_DIR: tmpDir });
    const container = createContainer(env);
    await container.bootstrap();
    const app = await buildApp(container);
    await app.ready();
    return { app, env, container };
  }

  it('el preflight CORS del stream SSE admite Cache-Control y Last-Event-ID', async () => {
    const { app } = await bootFullApp();

    const res = await app.inject({
      method: 'OPTIONS',
      url: '/api/v1/notifications/stream',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization,cache-control,last-event-id',
      },
    });

    assert.strictEqual(res.statusCode, 204);
    const allowed = String(res.headers['access-control-allow-headers'] ?? '').toLowerCase();
    assert.ok(allowed.includes('cache-control'), `allow-headers sin cache-control: ${allowed}`);
    assert.ok(allowed.includes('last-event-id'), `allow-headers sin last-event-id: ${allowed}`);
    assert.strictEqual(res.headers['access-control-allow-origin'], 'http://localhost:5173');
    assert.strictEqual(res.headers['access-control-allow-credentials'], 'true');

    await app.close();
  });

  async function login(app: Awaited<ReturnType<typeof bootFullApp>>['app'], username: string, password: string) {
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username, password } });
    assert.strictEqual(res.statusCode, 200, `login ${username}: ${res.body}`);
    return res.json().token as string;
  }

  async function createManager(app: Awaited<ReturnType<typeof bootFullApp>>['app'], adminToken: string, username: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { username, password: 'Password123!', role: 'MANAGER' },
    });
    assert.strictEqual(res.statusCode, 201, res.body);
    return login(app, username, 'Password123!');
  }

  it('GET /folders/:id/shares expone aiManagerTarget para que un MANAGER publique sin listar usuarios ajenos', async () => {
    const { app, env } = await bootFullApp();
    const adminToken = await login(app, env.ADMIN_USERNAME, env.ADMIN_PASSWORD);
    const mgrToken = await createManager(app, adminToken, 'mgr_widget');
    const auth = { authorization: `Bearer ${mgrToken}` };

    const folder = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/folders',
        headers: auth,
        payload: { name: 'Manuales', type: 'PDF', isPrivate: true },
      })
    ).json().folder;

    // El MANAGER no ve a ai_manager en su directorio de usuarios
    const users = (await app.inject({ method: 'GET', url: '/api/v1/users', headers: auth })).json();
    const userList = (users.users ?? users.data ?? []) as Array<{ username: string }>;
    assert.strictEqual(userList.some((u) => u.username === env.AI_MANAGER_USERNAME), false);

    const sharesRes = await app.inject({ method: 'GET', url: `/api/v1/folders/${folder.id}/shares`, headers: auth });
    assert.strictEqual(sharesRes.statusCode, 200);
    const body = sharesRes.json();
    assert.deepStrictEqual(body.shares, []);
    assert.strictEqual(body.aiManagerTarget?.username, env.AI_MANAGER_USERNAME);
    assert.match(body.aiManagerTarget.id, /^[0-9a-f-]{36}$/i);
    assert.deepStrictEqual(Object.keys(body.aiManagerTarget).sort(), ['id', 'username']);

    // Publica con un clic en el Widget IA (READ) y aparece en la lista de shares
    const publish = await app.inject({
      method: 'POST',
      url: `/api/v1/folders/${folder.id}/shares`,
      headers: auth,
      payload: { userId: body.aiManagerTarget.id, permission: 'READ' },
    });
    assert.strictEqual(publish.statusCode, 201, publish.body);

    const after = (await app.inject({ method: 'GET', url: `/api/v1/folders/${folder.id}/shares`, headers: auth })).json();
    assert.strictEqual(after.shares.length, 1);
    assert.strictEqual(after.shares[0].user.username, env.AI_MANAGER_USERNAME);

    await app.close();
  });

  it('notificaciones de formularios: tipo FORM_ENTRY_NEW con formId y folderId (resourceId sigue siendo la entrada)', async () => {
    const { app, env } = await bootFullApp();
    const adminToken = await login(app, env.ADMIN_USERNAME, env.ADMIN_PASSWORD);
    const mgrToken = await createManager(app, adminToken, 'mgr_forms');
    const auth = { authorization: `Bearer ${mgrToken}` };

    const folder = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/folders',
        headers: auth,
        payload: { name: 'Solicitudes', type: 'TABLE', isPrivate: true },
      })
    ).json().folder;

    const form = await app.inject({
      method: 'POST',
      url: '/api/v1/forms',
      headers: auth,
      payload: {
        slug: 'solicitud-bilateral',
        title: 'Solicitud Bilateral',
        folderId: folder.id,
        entryFieldsSchema: [{ name: 'estado', type: 'string', required: true }],
        resolutionFieldsSchema: [],
      },
    });
    assert.strictEqual(form.statusCode, 201, form.body);
    const formId = form.json().id as string;

    const sub = await app.inject({
      method: 'POST',
      url: `/api/v1/forms/${formId}/subscribe`,
      headers: auth,
      payload: { notifyOnNewEntry: true, notifyOnResolution: true },
    });
    assert.strictEqual(sub.statusCode, 200, sub.body);

    const submit = await app.inject({
      method: 'POST',
      url: '/api/v1/public/forms/solicitud-bilateral/entries',
      payload: { estado: 'Lara' },
    });
    assert.strictEqual(submit.statusCode, 201, submit.body);
    await new Promise((r) => setTimeout(r, 30));

    const entries = (
      await app.inject({ method: 'GET', url: `/api/v1/forms/${formId}/entries`, headers: auth })
    ).json().entries as Array<{ id: string }>;
    assert.strictEqual(entries.length, 1);

    const list = await app.inject({ method: 'GET', url: '/api/v1/notifications', headers: auth });
    assert.strictEqual(list.statusCode, 200);
    const [notif] = list.json().notifications;
    assert.strictEqual(notif.type, 'FORM_ENTRY_NEW');
    assert.strictEqual(notif.resourceId, entries[0].id);
    assert.strictEqual(notif.formId, formId);
    assert.strictEqual(notif.folderId, folder.id);

    await app.close();
  });
});
