import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AppError,
  getHttpStatusTitle,
  type InvalidParam,
  type ProblemDetails,
} from '../../core/domain/errors/app-error.js';

function mapFastifyValidation(err: FastifyError): ProblemDetails | null {
  if (!err.validation || err.validation.length === 0) return null;

  const invalidParams: InvalidParam[] = err.validation.map((v) => ({
    name: v.instancePath ? v.instancePath.replace(/^\//, '').replace(/\//g, '.') : (v.keyword ?? 'input'),
    reason: v.message ?? 'Valor inválido',
  }));

  return {
    type: 'https://httpstatuses.com/400',
    title: 'Bad Request',
    status: 400,
    detail: invalidParams[0]?.reason ?? 'Los parámetros de entrada no son válidos.',
    code: 'VALIDATION_ERROR',
    invalidParams,
  };
}

function mapPrismaError(err: unknown): AppError | null {
  const code = (err as { code?: string })?.code;
  if (code === 'P2002') {
    return AppError.conflict('El registro ya existe (violación de unicidad).', 'UNIQUE_CONFLICT');
  }
  if (code === 'P2025') {
    return AppError.notFound('Recurso no encontrado.', 'NOT_FOUND');
  }
  if (code === 'P2003') {
    return AppError.badRequest(
      'Referencia inválida: la entidad relacionada no existe.',
      'FOREIGN_KEY_VIOLATION'
    );
  }
  return null;
}

export function registerErrorHandler(
  app: FastifyInstance,
  nodeEnv: 'development' | 'production' | 'test'
): void {
  app.setErrorHandler((err: FastifyError | AppError | Error, request: FastifyRequest, reply: FastifyReply) => {
    const instance = request.url;

    if (err instanceof AppError) {
      return reply
        .status(err.status)
        .type('application/problem+json')
        .send(err.toProblemDetails(instance));
    }

    const prismaMapped = mapPrismaError(err);
    if (prismaMapped) {
      return reply
        .status(prismaMapped.status)
        .type('application/problem+json')
        .send(prismaMapped.toProblemDetails(instance));
    }

    const fastifyErr = err as FastifyError;
    const validationProblem = mapFastifyValidation(fastifyErr);
    if (validationProblem) {
      return reply
        .status(400)
        .type('application/problem+json')
        .send({ ...validationProblem, instance });
    }

    if (
      fastifyErr.code === 'FST_REQ_FILE_TOO_LARGE' ||
      fastifyErr.code === 'FST_PARTS_LIMIT' ||
      fastifyErr.code === 'FST_FILES_LIMIT'
    ) {
      const problem = AppError.payloadTooLarge(
        'El archivo excede el tamaño o límite permitido.',
        fastifyErr.code
      ).toProblemDetails(instance);
      return reply.status(413).type('application/problem+json').send(problem);
    }

    if (typeof fastifyErr.statusCode === 'number' && fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 500) {
      const status = fastifyErr.statusCode;
      const problem: ProblemDetails = {
        type: `https://httpstatuses.com/${status}`,
        title: getHttpStatusTitle(status),
        status,
        detail: fastifyErr.message || getHttpStatusTitle(status),
        code: typeof fastifyErr.code === 'string' ? fastifyErr.code : 'CLIENT_ERROR',
        instance,
      };
      return reply.status(status).type('application/problem+json').send(problem);
    }

    request.log.error({ err, url: instance }, 'Error interno no controlado');

    const detail =
      nodeEnv === 'production'
        ? 'Ocurrió un error interno inesperado.'
        : err.message || 'Ocurrió un error interno inesperado.';

    const problem = AppError.internal(detail).toProblemDetails(instance);
    return reply.status(500).type('application/problem+json').send(problem);
  });
}
