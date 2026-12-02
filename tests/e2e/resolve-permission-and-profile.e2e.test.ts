import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validateEnv } from '../../src/core/config/env.js';
import { buildApp } from '../../src/app.js';
import { createContainer } from '../../src/infrastructure/container/create-container.js';

describe('E2E Permiso RESOLVE y Perfil Write-Once de Usuario', () => {
  const tmpDirs: string[] = [];

  after(async () => {
    await Promise.all(tmpDirs.map((d) => fs.rm(d, { recursive: true, force: true })));
  });

  async function bootFullApp() {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'monolith-resolve-profile-'));
    tmpDirs.push(tmpDir);
    const env = validateEnv({ NODE_ENV: 'test', DB_DRIVER: 'memory', STORAGE_DIR: tmpDir });
    const container = createContainer(env);
    await container.bootstrap();
    const app = await buildApp(container);
    await app.ready();
    return { app, env, container };
  }

  async function login(app: Awaited<ReturnType<typeof bootFullApp>>['app'], username: string, password: string) {
    const res = await app.inject({ method: 'POST', url: '/auth/login', payload: { username, password } });
    assert.strictEqual(res.statusCode, 200, `login ${username}: ${res.body}`);
    return res.json() as { token: string; user: { id: string; username: string; role: string; profile: unknown } };
  }

  it('un colaborador con permiso RESOLVE puede dictaminar formularios pero NO editar/borrar archivos ni subcarpetas', async () => {
    const { app, env } = await bootFullApp();
    const admin = await login(app, env.ADMIN_USERNAME, env.ADMIN_PASSWORD);

    // 1. Admin crea Manager y Manager crea 2 colaboradores (uno RESOLVE, otro READ)
    const mgrCreate = await app.inject({
      method: 'POST',
      url: '/users',
      headers: { authorization: `Bearer ${admin.token}` },
      payload: { username: 'mgr_rural', password: 'Password123!', role: 'MANAGER' },
    });
    assert.strictEqual(mgrCreate.statusCode, 201, mgrCreate.body);
    const mgr = await login(app, 'mgr_rural', 'Password123!');

    const colResolveRes = await app.inject({
      method: 'POST',
      url: '/users',
      headers: { authorization: `Bearer ${mgr.token}` },
      payload: { username: 'analista_resolve', password: 'Password123!', role: 'COLLABORATOR' },
    });
    assert.strictEqual(colResolveRes.statusCode, 201, colResolveRes.body);
    const colResolveId = colResolveRes.json().user.id as string;
    const colResolve = await login(app, 'analista_resolve', 'Password123!');

    const colReadRes = await app.inject({
      method: 'POST',
      url: '/users',
      headers: { authorization: `Bearer ${mgr.token}` },
      payload: { username: 'lector_puro', password: 'Password123!', role: 'COLLABORATOR' },
    });
    assert.strictEqual(colReadRes.statusCode, 201, colReadRes.body);
    const colReadId = colReadRes.json().user.id as string;
    const colRead = await login(app, 'lector_puro', 'Password123!');

    // 2. Manager crea carpeta TABLE y un formulario dentro
    const folderRes = await app.inject({
      method: 'POST',
      url: '/folders',
      headers: { authorization: `Bearer ${mgr.token}` },
      payload: { name: 'solicitudes', type: 'TABLE' },
    });
    assert.strictEqual(folderRes.statusCode, 201, folderRes.body);
    const folderId = folderRes.json().folder.id as string;

    const formRes = await app.inject({
      method: 'POST',
      url: '/forms',
      headers: { authorization: `Bearer ${mgr.token}` },
      payload: {
        title: 'Solicitudes de Prueba',
        slug: 'solicitudes-prueba',
        folderId,
        entryFieldsSchema: [{ name: 'nombre', type: 'string', required: true }],
        resolutionFieldsSchema: [{ name: 'observacion', type: 'string', required: false }],
        allowedResolutionStates: ['VALID', 'INVALID'],
      },
    });
    assert.strictEqual(formRes.statusCode, 201, formRes.body);
    const formJson = formRes.json();
    const formId = (formJson.id ?? formJson.form?.id) as string;

    // 3. Manager comparte carpeta con RESOLVE al analista y READ al lector
    const shareResolve = await app.inject({
      method: 'POST',
      url: `/folders/${folderId}/shares`,
      headers: { authorization: `Bearer ${mgr.token}` },
      payload: { userId: colResolveId, permission: 'RESOLVE' },
    });
    assert.strictEqual(shareResolve.statusCode, 201, shareResolve.body);
    assert.strictEqual(shareResolve.json().share?.permission ?? shareResolve.json().permission, 'RESOLVE');

    const shareRead = await app.inject({
      method: 'POST',
      url: `/folders/${folderId}/shares`,
      headers: { authorization: `Bearer ${mgr.token}` },
      payload: { userId: colReadId, permission: 'READ' },
    });
    assert.strictEqual(shareRead.statusCode, 201, shareRead.body);

    // 4. Ciudadano envía solicitud pública
    const submitRes = await app.inject({
      method: 'POST',
      url: '/public/forms/solicitudes-prueba/entries',
      payload: { nombre: 'María Pérez' },
    });
    assert.strictEqual(submitRes.statusCode, 201, submitRes.body);
    const entryId = submitRes.json().id as string;

    // 5. Colaborador con RESOLVE registra su perfil (Write-Once)
    const meBefore = await app.inject({
      method: 'GET',
      url: '/auth/me',
      headers: { authorization: `Bearer ${colResolve.token}` },
    });
    assert.strictEqual(meBefore.statusCode, 200);
    assert.strictEqual(meBefore.json().user.profile, null);

    const setProfileRes = await app.inject({
      method: 'PATCH',
      url: '/auth/profile',
      headers: { authorization: `Bearer ${colResolve.token}` },
      payload: {
        profile: { fullName: 'Ana López', initials: 'AL', entityCode: '13' },
      },
    });
    assert.strictEqual(setProfileRes.statusCode, 200, setProfileRes.body);
    assert.deepStrictEqual(setProfileRes.json().user.profile, {
      fullName: 'Ana López',
      initials: 'AL',
      entityCode: '13',
    });

    // Segundo intento del colaborador debe devolver 409 PROFILE_ALREADY_SET
    const secondSet = await app.inject({
      method: 'PATCH',
      url: '/auth/profile',
      headers: { authorization: `Bearer ${colResolve.token}` },
      payload: { profile: { fullName: 'Hacker', initials: 'XX', entityCode: '01' } },
    });
    assert.strictEqual(secondSet.statusCode, 409, secondSet.body);
    assert.strictEqual(secondSet.json().code, 'PROFILE_ALREADY_SET');

    // 6. Lector puro (READ) NO puede dictaminar -> 403
    const readResolve = await app.inject({
      method: 'PATCH',
      url: `/forms/entries/${entryId}/resolve`,
      headers: { authorization: `Bearer ${colRead.token}` },
      payload: { status: 'VALID', resolutionPayload: { observacion: 'Intento lector' } },
    });
    assert.strictEqual(readResolve.statusCode, 403, readResolve.body);

    // 7. Colaborador con RESOLVE SÍ puede dictaminar -> 200 y expone resolvedBy.profile
    const okResolve = await app.inject({
      method: 'PATCH',
      url: `/forms/entries/${entryId}/resolve`,
      headers: { authorization: `Bearer ${colResolve.token}` },
      payload: { status: 'VALID', resolutionPayload: { observacion: 'Aprobado por analista' } },
    });
    assert.strictEqual(okResolve.statusCode, 200, okResolve.body);
    const resolvedEntry = okResolve.json().entry ?? okResolve.json();
    assert.strictEqual(resolvedEntry.status, 'VALID');
    assert.strictEqual(resolvedEntry.resolvedBy.username, 'analista_resolve');
    assert.deepStrictEqual(resolvedEntry.resolvedBy.profile, {
      fullName: 'Ana López',
      initials: 'AL',
      entityCode: '13',
    });

    // GET /forms/:id/entries también incluye resolvedBy.profile
    const listRes = await app.inject({
      method: 'GET',
      url: `/forms/${formId}/entries`,
      headers: { authorization: `Bearer ${colResolve.token}` },
    });
    assert.strictEqual(listRes.statusCode, 200, listRes.body);
    assert.deepStrictEqual(listRes.json().entries[0].resolvedBy.profile, {
      fullName: 'Ana López',
      initials: 'AL',
      entityCode: '13',
    });

    // 8. Colaborador con RESOLVE NO puede editar el formulario ni borrar la tabla viva vinculada -> 403
    const editFormRes = await app.inject({
      method: 'PATCH',
      url: `/forms/${formId}`,
      headers: { authorization: `Bearer ${colResolve.token}` },
      payload: { title: 'Formulario Hackeado' },
    });
    assert.strictEqual(editFormRes.statusCode, 403, editFormRes.body);

    const linkedTableId = formJson.linkedTableId as string | undefined;
    if (linkedTableId) {
      const deleteTableRes = await app.inject({
        method: 'DELETE',
        url: `/tables/${linkedTableId}`,
        headers: { authorization: `Bearer ${colResolve.token}` },
      });
      assert.strictEqual(deleteTableRes.statusCode, 403, deleteTableRes.body);
    }

    // 9. Manager puede corregir el perfil del colaborador vía PATCH /users/:id/profile
    const mgrFixProfile = await app.inject({
      method: 'PATCH',
      url: `/users/${colResolveId}/profile`,
      headers: { authorization: `Bearer ${mgr.token}` },
      payload: { profile: { fullName: 'Ana López Corregida', initials: 'ALC', entityCode: '14' } },
    });
    assert.strictEqual(mgrFixProfile.statusCode, 200, mgrFixProfile.body);
    assert.strictEqual(mgrFixProfile.json().user.profile.initials, 'ALC');

    // GET /users incluye el perfil actualizado
    const usersList = await app.inject({
      method: 'GET',
      url: '/users?role=COLLABORATOR',
      headers: { authorization: `Bearer ${mgr.token}` },
    });
    assert.strictEqual(usersList.statusCode, 200, usersList.body);
    const listedCol = usersList.json().users.find((u: { id: string }) => u.id === colResolveId);
    assert.strictEqual(listedCol.profile.entityCode, '14');

    // 10. Manager puede cambiar el permiso del share de READ a RESOLVE vía PATCH
    const updateShare = await app.inject({
      method: 'PATCH',
      url: `/folders/${folderId}/shares/${colReadId}`,
      headers: { authorization: `Bearer ${mgr.token}` },
      payload: { permission: 'RESOLVE' },
    });
    assert.strictEqual(updateShare.statusCode, 200, updateShare.body);
    assert.strictEqual(updateShare.json().share.permission, 'RESOLVE');

    await app.close();
  });
});
