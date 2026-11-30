import type { FastifyInstance } from 'fastify';
import type { AuthHooks } from '../../../infrastructure/http/auth.hooks.js';
import { parseOrThrow } from '../../../infrastructure/http/validation.js';
import type { FolderSharesUseCases } from '../application/folder-shares.use-cases.js';
import {
  folderIdParamsSchema,
  shareBodySchema,
  shareUserParamsSchema,
  updateShareBodySchema,
} from './folders.schemas.js';

export interface FolderSharesRoutesDeps {
  sharesUseCases: FolderSharesUseCases;
  authHooks: AuthHooks;
}

export function registerFolderSharesRoutes(
  app: FastifyInstance,
  deps: FolderSharesRoutesDeps
): void {
  const auth = [deps.authHooks.authenticate];
  const sec = [{ bearerAuth: [] }];

  app.post(
    '/api/v1/folders/:id/shares',
    {
      preHandler: auth,
      schema: { tags: ['Folders'], summary: 'Compartir carpeta con un usuario', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(folderIdParamsSchema, request.params);
      const body = parseOrThrow(shareBodySchema, request.body);
      const share = await deps.sharesUseCases.shareFolder(
        params.id,
        request.principal!,
        body.userId,
        body.permission,
        request.ip
      );
      return reply.status(201).send({ share });
    }
  );

  app.get(
    '/api/v1/folders/:id/shares',
    {
      preHandler: auth,
      schema: { tags: ['Folders'], summary: 'Listar miembros compartidos de una carpeta', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(folderIdParamsSchema, request.params);
      const shares = await deps.sharesUseCases.listShares(params.id, request.principal!);
      return reply.status(200).send({ shares });
    }
  );

  app.patch(
    '/api/v1/folders/:id/shares/:userId',
    {
      preHandler: auth,
      schema: { tags: ['Folders'], summary: 'Actualizar permiso de un miembro compartido', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(shareUserParamsSchema, request.params);
      const body = parseOrThrow(updateShareBodySchema, request.body);
      const share = await deps.sharesUseCases.updateSharePermission(
        params.id,
        request.principal!,
        params.userId,
        body.permission,
        request.ip
      );
      return reply.status(200).send({ share });
    }
  );

  app.delete(
    '/api/v1/folders/:id/shares/:userId',
    {
      preHandler: auth,
      schema: { tags: ['Folders'], summary: 'Revocar acceso compartido de un usuario', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(shareUserParamsSchema, request.params);
      const result = await deps.sharesUseCases.revokeShare(
        params.id,
        request.principal!,
        params.userId,
        request.ip
      );
      return reply.status(200).send(result);
    }
  );
}
