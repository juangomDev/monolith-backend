import type { FastifyInstance } from 'fastify';
import type { AuthHooks } from '../../../infrastructure/http/auth.hooks.js';
import { parseOrThrow } from '../../../infrastructure/http/validation.js';
import type { ApiKeysUseCases } from '../application/api-keys.use-cases.js';
import {
  apiKeyIdParamsSchema,
  createApiKeyBodySchema,
  listApiKeysQuerySchema,
  updateApiKeyBodySchema,
} from './api-keys.schemas.js';

export interface ApiKeysRoutesDeps {
  useCases: ApiKeysUseCases;
  authHooks: AuthHooks;
}

export function registerApiKeysRoutes(app: FastifyInstance, deps: ApiKeysRoutesDeps): void {
  const adminOnly = [deps.authHooks.authenticate, deps.authHooks.requireHumanAdmin];

  app.post(
    '/api/v1/api-keys',
    {
      preHandler: adminOnly,
      schema: { tags: ['API Keys'], summary: 'Emitir una nueva API Key (Solo ADMIN)', security: [{ bearerAuth: [] }] },
    },
    async (request, reply) => {
      const body = parseOrThrow(createApiKeyBodySchema, request.body);
      const result = await deps.useCases.createApiKey(request.principal!, body, request.ip);
      return reply.status(201).send(result);
    }
  );

  app.get(
    '/api/v1/api-keys',
    {
      preHandler: adminOnly,
      schema: { tags: ['API Keys'], summary: 'Listar API Keys registradas (Solo ADMIN)', security: [{ bearerAuth: [] }] },
    },
    async (request, reply) => {
      const query = parseOrThrow(listApiKeysQuerySchema, request.query ?? {});
      const result = await deps.useCases.listApiKeys(request.principal!, query);
      return reply.status(200).send(result);
    }
  );

  app.patch(
    '/api/v1/api-keys/:id',
    {
      preHandler: adminOnly,
      schema: { tags: ['API Keys'], summary: 'Actualizar configuración de API Key (Solo ADMIN)', security: [{ bearerAuth: [] }] },
    },
    async (request, reply) => {
      const params = parseOrThrow(apiKeyIdParamsSchema, request.params);
      const body = parseOrThrow(updateApiKeyBodySchema, request.body);
      const updated = await deps.useCases.updateApiKey(
        request.principal!,
        params.id,
        body,
        request.ip
      );
      return reply.status(200).send(updated);
    }
  );

  app.delete(
    '/api/v1/api-keys/:id',
    {
      preHandler: adminOnly,
      schema: { tags: ['API Keys'], summary: 'Revocar API Key permanentemente (Solo ADMIN)', security: [{ bearerAuth: [] }] },
    },
    async (request, reply) => {
      const params = parseOrThrow(apiKeyIdParamsSchema, request.params);
      const result = await deps.useCases.revokeApiKey(request.principal!, params.id, request.ip);
      return reply.status(200).send(result);
    }
  );
}
