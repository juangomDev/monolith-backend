import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { validateEnv } from '../../src/core/config/env.js';
import { InMemoryDatabase } from '../../src/infrastructure/database/in-memory-store.js';
import { InMemoryEventBus } from '../../src/infrastructure/events/in-memory-event-bus.js';
import { ScryptPasswordHasher } from '../../src/infrastructure/security/scrypt-hasher.js';
import { JwtTokenService } from '../../src/infrastructure/security/jwt-token.service.js';
import { CryptoIdGenerator } from '../../src/infrastructure/system/system-adapters.js';
import { registerErrorHandler } from '../../src/infrastructure/http/error-handler.js';
import { createAuthHooks } from '../../src/infrastructure/http/auth.hooks.js';
import {
  DEV_TEST_API_KEY,
  runSystemBootstrap,
} from '../../src/infrastructure/bootstrap/system-bootstrap.js';
import { InMemoryFoldersRepository } from '../../src/modules/folders/infrastructure/in-memory-folders.repository.js';
import { InMemoryFormsRepository } from '../../src/modules/forms/infrastructure/in-memory-forms.repository.js';
import { InMemoryNotificationsRepository } from '../../src/modules/notifications/infrastructure/in-memory-notifications.repository.js';
import { SseConnectionManager } from '../../src/modules/notifications/infrastructure/sse-connection.manager.js';
import { NotificationsUseCases } from '../../src/modules/notifications/application/notifications.use-cases.js';
import { NotificationsEventSubscriber } from '../../src/modules/notifications/application/notifications.subscriber.js';
import { registerNotificationsRoutes } from '../../src/modules/notifications/presentation/notifications.routes.js';

describe('Module: notifications (Poda de Suscripciones al Revocar Share, Bloqueo API_KEY y SSE)', () => {
  it('bloquea API_KEY, entrega notificaciones, limpia suscripciones al revocar share y permite desuscribirse sin acceso', async () => {
    const env = validateEnv({ NODE_ENV: 'test', DB_DRIVER: 'memory' });
    const db = new InMemoryDatabase();
    const eventBus = new InMemoryEventBus();
    const hasher = new ScryptPasswordHasher();
    const idGen = new CryptoIdGenerator();
    const tokenService = new JwtTokenService({
      secret: env.JWT_SECRET,
      accessExpiresIn: env.JWT_EXPIRES_IN,
      refreshExpiresIn: env.JWT_REFRESH_EXPIRES_IN,
      pepper: env.API_KEY_PEPPER,
    });

    await runSystemBootstrap({ db, env, passwordHasher: hasher });

    const admin = Array.from(db.users.values()).find((u) => u.role === 'ADMIN')!;
    const collabId = idGen.uuid();
    db.users.set(collabId, {
      id: collabId,
      username: 'collab_notif',
      passwordHash: await hasher.hash('Pass123!'),
      role: 'COLLABORATOR',
      tokenVersion: 0,
      isActive: true,
      createdById: admin.id,
      createdAt: new Date(),
    });

    const folderId = idGen.uuid();
    db.folders.set(folderId, {
      id: folderId,
      name: 'Solicitudes',
      type: 'TABLE',
      color: null,
      isPrivate: true,
      isSystem: false,
      parentId: null,
      userId: admin.id,
      createdAt: new Date(),
    });
    const shareId = idGen.uuid();
    db.folderMembers.set(shareId, {
      id: shareId,
      folderId,
      userId: collabId,
      permission: 'READ',
      createdAt: new Date(),
    });

    const formId = idGen.uuid();
    db.formDefinitions.set(formId, {
      id: formId,
      slug: 'notif-form',
      title: 'Formulario Notif',
      entryFieldsSchema: [],
      resolutionFieldsSchema: [],
      allowedResolutionStates: ['VALID'],
      autoResolveWithAi: false,
      externalTargetUrl: null,
      folderId,
      linkedTableId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const collabToken = tokenService.signAccessToken({
      sub: collabId,
      username: 'collab_notif',
      role: 'COLLABORATOR',
      tokenVersion: 0,
    });

    const foldersRepo = new InMemoryFoldersRepository(db);
    const formsRepo = new InMemoryFormsRepository(db);
    const notifRepo = new InMemoryNotificationsRepository(db);
    const sseManager = new SseConnectionManager();

    const useCases = new NotificationsUseCases({
      notifRepo,
      formsRepo,
      foldersRepo,
      sseManager,
      idGenerator: idGen,
    });
    const subscriber = new NotificationsEventSubscriber({
      eventBus,
      notifRepo,
      foldersRepo,
      sseManager,
      idGenerator: idGen,
    });
    subscriber.register();

    const authHooks = createAuthHooks({
      tokenService,
      findUserById: async (id) => db.users.get(id) ?? null,
      findApiClientByHash: async (hash) =>
        Array.from(db.apiClients.values()).find((c) => c.keyHash === hash) ?? null,
      touchApiClientLastUsed: async () => {},
    });

    const app = Fastify();
    registerErrorHandler(app, 'test');
    registerNotificationsRoutes(app, { useCases, sseManager, authHooks });

    // API_KEY bloqueada con 403 en notificaciones personales
    const keyRes = await app.inject({
      method: 'GET',
      url: '/api/v1/notifications',
      headers: { 'x-api-key': DEV_TEST_API_KEY },
    });
    assert.strictEqual(keyRes.statusCode, 403);

    // Collab se suscribe al formulario -> 200
    const subRes = await app.inject({
      method: 'POST',
      url: `/api/v1/forms/${formId}/subscribe`,
      headers: { authorization: `Bearer ${collabToken}` },
      payload: { notifyOnNewEntry: true, notifyOnResolution: true },
    });
    assert.strictEqual(subRes.statusCode, 200);

    // Llega nueva entrada -> genera notificación para collab
    eventBus.emit('form.entry.created', {
      formId,
      formTitle: 'Formulario Notif',
      formSlug: 'notif-form',
      folderId,
      entryId: idGen.uuid(),
      entryPayload: {},
      createdAt: new Date().toISOString(),
    });
    await new Promise((r) => setTimeout(r, 15));

    const unread1 = await app.inject({
      method: 'GET',
      url: '/api/v1/notifications/unread-count',
      headers: { authorization: `Bearer ${collabToken}` },
    });
    assert.strictEqual(unread1.json().unreadCount, 1);

    // P-08: Se revoca el share del colaborador -> limpia suscripciones y ya NO recibe futuras notificaciones
    db.folderMembers.delete(shareId);
    eventBus.emit('folder.share.revoked', { folderId, targetUserId: collabId });
    await new Promise((r) => setTimeout(r, 15));

    eventBus.emit('form.entry.created', {
      formId,
      formTitle: 'Formulario Notif',
      formSlug: 'notif-form',
      folderId,
      entryId: idGen.uuid(),
      entryPayload: {},
      createdAt: new Date().toISOString(),
    });
    await new Promise((r) => setTimeout(r, 15));

    const unread2 = await app.inject({
      method: 'GET',
      url: '/api/v1/notifications/unread-count',
      headers: { authorization: `Bearer ${collabToken}` },
    });
    assert.strictEqual(unread2.json().unreadCount, 1);

    // DELETE /subscribe sigue funcionando incluso sin acceso a la carpeta
    const unsub = await app.inject({
      method: 'DELETE',
      url: `/api/v1/forms/${formId}/subscribe`,
      headers: { authorization: `Bearer ${collabToken}` },
    });
    assert.strictEqual(unsub.statusCode, 200);

    subscriber.unregister();
    sseManager.teardown();
    await app.close();
  });
});
