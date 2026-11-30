import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { UserPrincipal } from '../../../core/domain/authorization/principal.js';
import type { AuthHooks } from '../../../infrastructure/http/auth.hooks.js';
import { normalizeQueryBoolean, parseOrThrow } from '../../../infrastructure/http/validation.js';
import type { NotificationsUseCases } from '../application/notifications.use-cases.js';
import type { SseConnectionManager } from '../infrastructure/sse-connection.manager.js';

const uuidParamsSchema = z.object({ id: z.string().uuid('ID inválido') });
const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  unreadOnly: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
});
const subscribeBodySchema = z.object({
  notifyOnNewEntry: z.boolean().optional(),
  notifyOnResolution: z.boolean().optional(),
});

export interface NotificationsRoutesDeps {
  useCases: NotificationsUseCases;
  sseManager: SseConnectionManager;
  authHooks: AuthHooks;
}

export function registerNotificationsRoutes(
  app: FastifyInstance,
  deps: NotificationsRoutesDeps
): void {
  const humanOnly = [deps.authHooks.authenticate, deps.authHooks.requireHumanUser];
  const sec = [{ bearerAuth: [] }];

  app.get(
    '/api/v1/notifications',
    {
      preHandler: humanOnly,
      schema: { tags: ['Notifications'], summary: 'Listar notificaciones del usuario', security: sec },
    },
    async (request, reply) => {
      const q = parseOrThrow(listQuerySchema, request.query ?? {});
      const result = await deps.useCases.listNotifications(request.principal!, {
        page: q.page,
        limit: q.limit,
        unreadOnly: normalizeQueryBoolean(q.unreadOnly),
      });
      return reply.status(200).send(result);
    }
  );

  app.get(
    '/api/v1/notifications/unread-count',
    {
      preHandler: humanOnly,
      schema: { tags: ['Notifications'], summary: 'Conteo de notificaciones no leídas', security: sec },
    },
    async (request, reply) => {
      const result = await deps.useCases.getUnreadCount(request.principal!);
      return reply.status(200).send(result);
    }
  );

  app.patch(
    '/api/v1/notifications/read-all',
    {
      preHandler: humanOnly,
      schema: { tags: ['Notifications'], summary: 'Marcar todas las notificaciones como leídas', security: sec },
    },
    async (request, reply) => {
      const result = await deps.useCases.markAllAsRead(request.principal!);
      return reply.status(200).send(result);
    }
  );

  app.patch(
    '/api/v1/notifications/:id/read',
    {
      preHandler: humanOnly,
      schema: { tags: ['Notifications'], summary: 'Marcar notificación individual como leída', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(uuidParamsSchema, request.params);
      const updated = await deps.useCases.markAsRead(params.id, request.principal!);
      return reply.status(200).send(updated);
    }
  );

  app.delete(
    '/api/v1/notifications/read',
    {
      preHandler: humanOnly,
      schema: { tags: ['Notifications'], summary: 'Limpiar notificaciones leídas', security: sec },
    },
    async (request, reply) => {
      const result = await deps.useCases.clearRead(request.principal!);
      return reply.status(200).send(result);
    }
  );

  app.delete(
    '/api/v1/notifications/:id',
    {
      preHandler: humanOnly,
      schema: { tags: ['Notifications'], summary: 'Eliminar una notificación', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(uuidParamsSchema, request.params);
      const result = await deps.useCases.deleteNotification(params.id, request.principal!);
      return reply.status(200).send(result);
    }
  );

  app.get(
    '/api/v1/notifications/stream',
    {
      preHandler: humanOnly,
      schema: { tags: ['Notifications'], summary: 'Stream SSE de notificaciones en tiempo real', security: sec },
    },
    async (request, reply) => {
      const user = request.principal as UserPrincipal;
      deps.sseManager.registerClient(user.id, request, reply);
    }
  );

  app.post(
    '/api/v1/forms/:id/subscribe',
    {
      preHandler: humanOnly,
      schema: { tags: ['Notifications'], summary: 'Suscribirse a eventos de un formulario', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(uuidParamsSchema, request.params);
      const body = parseOrThrow(subscribeBodySchema, request.body ?? {});
      const result = await deps.useCases.subscribeToForm(params.id, body, request.principal!);
      return reply.status(200).send(result);
    }
  );

  app.delete(
    '/api/v1/forms/:id/subscribe',
    {
      preHandler: humanOnly,
      schema: { tags: ['Notifications'], summary: 'Cancelar suscripción a un formulario', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(uuidParamsSchema, request.params);
      const result = await deps.useCases.unsubscribeFromForm(params.id, request.principal!);
      return reply.status(200).send(result);
    }
  );

  app.get(
    '/api/v1/forms/:id/subscription',
    {
      preHandler: humanOnly,
      schema: { tags: ['Notifications'], summary: 'Consultar estado de suscripción en un formulario', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(uuidParamsSchema, request.params);
      const result = await deps.useCases.getSubscription(params.id, request.principal!);
      return reply.status(200).send(result);
    }
  );
}
