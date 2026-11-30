import type { FastifyInstance } from 'fastify';
import type { AuthHooks } from '../../../infrastructure/http/auth.hooks.js';
import { parseOrThrow } from '../../../infrastructure/http/validation.js';
import type { FoldersUseCases } from '../application/folders.use-cases.js';
import type { MoveResourceUseCase } from '../application/move-resource.use-case.js';
import {
  createFolderBodySchema,
  folderIdParamsSchema,
  listFoldersQuerySchema,
  moveResourceBodySchema,
  updateFolderBodySchema,
} from './folders.schemas.js';

export interface FoldersRoutesDeps {
  foldersUseCases: FoldersUseCases;
  moveResourceUseCase: MoveResourceUseCase;
  authHooks: AuthHooks;
}

export function registerFoldersRoutes(app: FastifyInstance, deps: FoldersRoutesDeps): void {
  const auth = [deps.authHooks.authenticate];
  const sec: ReadonlyArray<Record<string, readonly string[]>> = [{ bearerAuth: [] }, { apiKeyAuth: [] }];

  app.get(
    '/api/v1/folders',
    {
      preHandler: auth,
      schema: { tags: ['Folders'], summary: 'Listar carpetas visibles con filtros y paginación', security: sec },
    },
    async (request, reply) => {
      const query = parseOrThrow(listFoldersQuerySchema, request.query ?? {});
      const result = await deps.foldersUseCases.listFolders(request.principal!, query);
      return reply.status(200).send(result);
    }
  );

  app.get(
    '/api/v1/folders/tree',
    {
      preHandler: auth,
      schema: { tags: ['Folders'], summary: 'Obtener árbol jerárquico de carpetas (hasta 3 niveles)', security: sec },
    },
    async (request, reply) => {
      const result = await deps.foldersUseCases.getFolderTree(request.principal!);
      return reply.status(200).send(result);
    }
  );

  app.post(
    '/api/v1/folders',
    {
      preHandler: auth,
      schema: { tags: ['Folders'], summary: 'Crear nueva carpeta', security: sec },
    },
    async (request, reply) => {
      const body = parseOrThrow(createFolderBodySchema, request.body);
      const folder = await deps.foldersUseCases.createFolder(body, request.principal!, request.ip);
      return reply.status(201).send({ folder });
    }
  );

  app.get(
    '/api/v1/folders/:id',
    {
      preHandler: auth,
      schema: { tags: ['Folders'], summary: 'Obtener detalle de una carpeta por UUID', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(folderIdParamsSchema, request.params);
      const folder = await deps.foldersUseCases.getFolderById(params.id, request.principal!);
      return reply.status(200).send({ folder });
    }
  );

  app.patch(
    '/api/v1/folders/:id',
    {
      preHandler: auth,
      schema: { tags: ['Folders'], summary: 'Actualizar propiedades o reubicar carpeta', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(folderIdParamsSchema, request.params);
      const body = parseOrThrow(updateFolderBodySchema, request.body);
      const folder = await deps.foldersUseCases.updateFolder(
        params.id,
        body,
        request.principal!,
        request.ip
      );
      return reply.status(200).send({ folder });
    }
  );

  app.delete(
    '/api/v1/folders/:id',
    {
      preHandler: auth,
      schema: { tags: ['Folders'], summary: 'Eliminar carpeta y todo su subárbol en cascada', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(folderIdParamsSchema, request.params);
      const result = await deps.foldersUseCases.deleteFolder(
        params.id,
        request.principal!,
        request.ip
      );
      return reply.status(200).send(result);
    }
  );

  app.patch(
    '/api/v1/images/:id/folder',
    {
      preHandler: auth,
      schema: { tags: ['Images', 'Folders'], summary: 'Reasignar imagen a otra carpeta IMAGE', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(folderIdParamsSchema, request.params);
      const body = parseOrThrow(moveResourceBodySchema, request.body);
      const image = await deps.moveResourceUseCase.moveImageToFolder(
        params.id,
        body.folderId,
        request.principal!,
        request.ip
      );
      return reply.status(200).send({ image });
    }
  );

  app.patch(
    '/api/v1/tables/:id/folder',
    {
      preHandler: auth,
      schema: { tags: ['Tables', 'Folders'], summary: 'Reasignar tabla a otra carpeta TABLE', security: sec },
    },
    async (request, reply) => {
      const params = parseOrThrow(folderIdParamsSchema, request.params);
      const body = parseOrThrow(moveResourceBodySchema, request.body);
      const table = await deps.moveResourceUseCase.moveTableToFolder(
        params.id,
        body.folderId,
        request.principal!,
        request.ip
      );
      return reply.status(200).send({ table });
    }
  );
}
