import type { FastifyInstance } from 'fastify';
import type { EnvConfig } from '../../../core/config/env.js';
import type { UserPrincipal } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import type { AuthHooks } from '../../../infrastructure/http/auth.hooks.js';
import { normalizeQueryBoolean, parseOrThrow } from '../../../infrastructure/http/validation.js';
import type { AuthUseCases } from '../application/auth.use-cases.js';
import type { UsersUseCases } from '../application/users.use-cases.js';
import {
  changePasswordBodySchema,
  createUserBodySchema,
  listUsersQuerySchema,
  loginBodySchema,
  resetUserPasswordBodySchema,
  updateUserStatusBodySchema,
  userIdParamsSchema,
} from './users.schemas.js';

export interface UsersRoutesDeps {
  authUseCases: AuthUseCases;
  usersUseCases: UsersUseCases;
  authHooks: AuthHooks;
  env: Pick<EnvConfig, 'NODE_ENV' | 'COOKIE_SAME_SITE'>;
}

const REFRESH_COOKIE_MAX_AGE_SEC = 7 * 24 * 60 * 60;

export function registerUsersRoutes(app: FastifyInstance, deps: UsersRoutesDeps): void {
  const cookieOpts = {
    path: '/api/v1/auth',
    httpOnly: true,
    secure: deps.env.NODE_ENV === 'production',
    sameSite: deps.env.COOKIE_SAME_SITE,
  } as const;

  app.post(
    '/api/v1/auth/login',
    {
      config: { rateLimit: { max: 15, timeWindow: 60_000 } },
      schema: { tags: ['Auth'], summary: 'Iniciar sesión con usuario y contraseña' },
    },
    async (request, reply) => {
      const body = parseOrThrow(loginBodySchema, request.body);
      const result = await deps.authUseCases.login(body, request.ip);

      if (result.refreshToken) {
        reply.setCookie('refreshToken', result.refreshToken, {
          ...cookieOpts,
          maxAge: REFRESH_COOKIE_MAX_AGE_SEC,
        });
      }

      return reply.status(200).send({ token: result.token, user: result.user });
    }
  );

  app.post(
    '/api/v1/auth/refresh',
    {
      config: { rateLimit: { max: 30, timeWindow: 60_000 } },
      schema: { tags: ['Auth'], summary: 'Rotar refresh token y emitir nuevo access token' },
    },
    async (request, reply) => {
      const headerToken = request.headers['x-refresh-token'];
      const rawRefresh =
        request.cookies?.refreshToken ||
        (Array.isArray(headerToken) ? headerToken[0] : headerToken);

      if (!rawRefresh) {
        throw AppError.unauthorized('Refresh token no proporcionado.', 'UNAUTHORIZED');
      }

      const result = await deps.authUseCases.refresh(rawRefresh, request.ip);

      if (result.refreshToken) {
        reply.setCookie('refreshToken', result.refreshToken, {
          ...cookieOpts,
          maxAge: REFRESH_COOKIE_MAX_AGE_SEC,
        });
      }

      return reply.status(200).send({
        token: result.token,
        user: { id: result.user.id, username: result.user.username, role: result.user.role },
      });
    }
  );

  app.post(
    '/api/v1/auth/logout',
    {
      schema: { tags: ['Auth'], summary: 'Cerrar sesión activa y revocar tokens' },
    },
    async (request, reply) => {
      const authHeader = request.headers.authorization;
      const bearerToken =
        authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
      const headerRefresh = request.headers['x-refresh-token'];
      const refreshToken =
        request.cookies?.refreshToken ||
        (Array.isArray(headerRefresh) ? headerRefresh[0] : headerRefresh);
      const logoutAll = Boolean((request.body as { logoutAll?: boolean } | undefined)?.logoutAll);

      await deps.authUseCases.logout({
        bearerToken,
        refreshToken,
        logoutAll,
        ipAddress: request.ip,
      });

      reply.clearCookie('refreshToken', cookieOpts);
      return reply.status(200).send({ message: 'Sesión cerrada exitosamente' });
    }
  );

  app.get(
    '/api/v1/auth/me',
    {
      preHandler: [deps.authHooks.authenticateJwtOnly],
      schema: { tags: ['Auth'], summary: 'Obtener perfil del usuario autenticado', security: [{ bearerAuth: [] }] },
    },
    async (request, reply) => {
      const principal = request.principal as UserPrincipal;
      const user = await deps.authUseCases.getProfile(principal.id);
      return reply.status(200).send({ user });
    }
  );

  app.patch(
    '/api/v1/auth/password',
    {
      config: { rateLimit: { max: 10, timeWindow: 60_000 } },
      preHandler: [deps.authHooks.authenticateJwtOnly],
      schema: { tags: ['Auth'], summary: 'Cambiar contraseña propia', security: [{ bearerAuth: [] }] },
    },
    async (request, reply) => {
      const principal = request.principal as UserPrincipal;
      const body = parseOrThrow(changePasswordBodySchema, request.body);
      await deps.authUseCases.changePassword(
        principal.id,
        body.currentPassword,
        body.newPassword,
        request.ip
      );
      reply.clearCookie('refreshToken', cookieOpts);
      return reply.status(200).send({ message: 'Contraseña actualizada exitosamente' });
    }
  );

  const managePreHandler = [
    deps.authHooks.authenticateJwtOnly,
    deps.authHooks.requireRoles(['ADMIN', 'MANAGER']),
  ];

  app.post(
    '/api/v1/users',
    {
      preHandler: managePreHandler,
      schema: { tags: ['Users'], summary: 'Crear usuario jerárquico', security: [{ bearerAuth: [] }] },
    },
    async (request, reply) => {
      const body = parseOrThrow(createUserBodySchema, request.body);
      const user = await deps.usersUseCases.createUser(
        request.principal as UserPrincipal,
        body,
        request.ip
      );
      return reply.status(201).send({ user });
    }
  );

  app.get(
    '/api/v1/users',
    {
      preHandler: managePreHandler,
      schema: { tags: ['Users'], summary: 'Listar usuarios accesibles', security: [{ bearerAuth: [] }] },
    },
    async (request, reply) => {
      const query = parseOrThrow(listUsersQuerySchema, request.query ?? {});
      const result = await deps.usersUseCases.listUsers(request.principal as UserPrincipal, {
        search: query.search,
        role: query.role,
        isActive: normalizeQueryBoolean(query.isActive),
        page: query.page,
        limit: query.limit,
      });
      return reply.status(200).send(result);
    }
  );

  app.patch(
    '/api/v1/users/:id/status',
    {
      preHandler: managePreHandler,
      schema: { tags: ['Users'], summary: 'Activar o suspender usuario', security: [{ bearerAuth: [] }] },
    },
    async (request, reply) => {
      const params = parseOrThrow(userIdParamsSchema, request.params);
      const body = parseOrThrow(updateUserStatusBodySchema, request.body);
      const user = await deps.usersUseCases.updateUserStatus(
        request.principal as UserPrincipal,
        params.id,
        body.isActive,
        request.ip
      );
      return reply.status(200).send({ user });
    }
  );

  app.patch(
    '/api/v1/users/:id/password',
    {
      preHandler: managePreHandler,
      schema: { tags: ['Users'], summary: 'Restablecer contraseña de un subordinado', security: [{ bearerAuth: [] }] },
    },
    async (request, reply) => {
      const params = parseOrThrow(userIdParamsSchema, request.params);
      const body = parseOrThrow(resetUserPasswordBodySchema, request.body);
      await deps.usersUseCases.resetUserPassword(
        request.principal as UserPrincipal,
        params.id,
        body.newPassword,
        request.ip
      );
      return reply.status(200).send({ message: 'Contraseña restablecida exitosamente' });
    }
  );

  app.delete(
    '/api/v1/users/:id',
    {
      preHandler: managePreHandler,
      schema: { tags: ['Users'], summary: 'Eliminar usuario y sus recursos en cascada', security: [{ bearerAuth: [] }] },
    },
    async (request, reply) => {
      const params = parseOrThrow(userIdParamsSchema, request.params);
      const result = await deps.usersUseCases.deleteUser(
        request.principal as UserPrincipal,
        params.id,
        request.ip
      );
      return reply.status(200).send(result);
    }
  );
}
