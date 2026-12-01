import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuthHooks } from '../../../infrastructure/http/auth.hooks.js';
import { parseOrThrow } from '../../../infrastructure/http/validation.js';
import type { ChatUseCases } from '../application/chat.use-cases.js';

const askChatBodySchema = z.object({
  question: z.string().trim().min(2, 'La pregunta es demasiado corta').max(250, 'Máximo 250 caracteres'),
  folderId: z.string().uuid('folderId debe ser un UUID válido').optional(),
  shortCode: z.string().trim().min(1).max(64).optional(),
});

const suggestionsQuerySchema = z.object({
  folderId: z.string().uuid('folderId debe ser un UUID válido').optional(),
});

export interface ChatRoutesDeps {
  useCases: ChatUseCases;
  authHooks: AuthHooks;
}

export function registerChatRoutes(app: FastifyInstance, deps: ChatRoutesDeps): void {
  const auth = [deps.authHooks.authenticate];
  const sec: ReadonlyArray<Record<string, readonly string[]>> = [{ bearerAuth: [] }, { apiKeyAuth: [] }];

  app.post(
    '/api/v1/chat/ask',
    {
      preHandler: auth,
      schema: { tags: ['Chat IA'], summary: 'Consulta interna RAG con aislamiento RBAC', security: sec },
    },
    async (request, reply) => {
      const body = parseOrThrow(askChatBodySchema, request.body);
      const result = await deps.useCases.askInternal(body, request.principal!);
      return reply.status(200).send(result);
    }
  );

  app.post(
    '/api/v1/public/chat/ask',
    {
      config: { rateLimit: { max: 30, timeWindow: 60_000 } },
      schema: { tags: ['Chat IA'], summary: 'Consulta pública RAG sobre el espacio de conocimiento IA' },
    },
    async (request, reply) => {
      const body = parseOrThrow(askChatBodySchema, request.body);
      const result = await deps.useCases.askPublic(body);
      return reply.status(200).send(result);
    }
  );

  app.get(
    '/api/v1/chat/suggestions',
    {
      preHandler: auth,
      schema: { tags: ['Chat IA'], summary: 'Sugerencias internas basadas en recursos visibles', security: sec },
    },
    async (request, reply) => {
      const query = parseOrThrow(suggestionsQuerySchema, request.query ?? {});
      const result = await deps.useCases.getInternalSuggestions(request.principal!, query.folderId);
      return reply.status(200).send(result);
    }
  );

  app.get(
    '/api/v1/public/chat/suggestions',
    {
      config: { rateLimit: { max: 30, timeWindow: 60_000 } },
      schema: { tags: ['Chat IA'], summary: 'Sugerencias públicas del widget de chat' },
    },
    async (request, reply) => {
      const query = parseOrThrow(suggestionsQuerySchema, request.query ?? {});
      const result = await deps.useCases.getPublicSuggestions(query.folderId);
      return reply.status(200).send(result);
    }
  );
}
