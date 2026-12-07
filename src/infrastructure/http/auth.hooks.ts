import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../../core/domain/errors/app-error.js';
import type { Principal, UserRole } from '../../core/domain/authorization/principal.js';
import type { TokenServicePort } from '../../core/ports/security.ports.js';

declare module 'fastify' {
  interface FastifyRequest {
    principal?: Principal;
  }
}

export interface AuthUserLookupRecord {
  id: string;
  username: string;
  role: UserRole;
  tokenVersion: number;
  isActive: boolean;
}

export interface AuthApiClientLookupRecord {
  id: string;
  name: string;
  rateLimit: number;
  isActive: boolean;
}

export interface AuthHooksDeps {
  tokenService: TokenServicePort;
  findUserById: (id: string) => Promise<AuthUserLookupRecord | null>;
  findApiClientByHash: (keyHash: string) => Promise<AuthApiClientLookupRecord | null>;
  touchApiClientLastUsed: (id: string, at: Date) => Promise<void>;
}

export interface AuthHooks {
  authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  authenticateOptional: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  authenticateJwtOnly: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  requireHumanAdmin: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  requireHumanUser: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  requireRoles: (
    roles: readonly UserRole[],
    options?: { allowApiKey?: boolean }
  ) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
}

export function createAuthHooks(deps: AuthHooksDeps): AuthHooks {
  const verifyBearer = async (request: FastifyRequest): Promise<void> => {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw AppError.unauthorized('Cabecera Authorization: Bearer <token> requerida.', 'UNAUTHORIZED');
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw AppError.unauthorized('Token Bearer vacío.', 'UNAUTHORIZED');
    }

    const payload = deps.tokenService.verifyAccessToken(token);
    const user = await deps.findUserById(payload.sub);

    if (!user || !user.isActive) {
      throw AppError.unauthorized('Usuario no encontrado o inactivo.', 'UNAUTHORIZED');
    }

    if (payload.tokenVersion !== user.tokenVersion) {
      throw AppError.unauthorized('Sesión revocada o cerrada.', 'SESSION_REVOKED');
    }

    request.principal = {
      kind: 'USER',
      id: user.id,
      username: user.username,
      role: user.role,
    };
  };

  const verifyApiKey = async (request: FastifyRequest): Promise<void> => {
    const rawKey = request.headers['x-api-key'];
    const apiKey = Array.isArray(rawKey) ? rawKey[0] : rawKey;
    if (!apiKey || apiKey.trim() === '') {
      throw AppError.unauthorized('Cabecera X-API-Key requerida.', 'UNAUTHORIZED');
    }

    const keyHash = deps.tokenService.hashOpaqueToken(apiKey.trim());
    const client = await deps.findApiClientByHash(keyHash);
    if (!client || !client.isActive) {
      throw AppError.unauthorized('API Key inválida o inactiva.', 'UNAUTHORIZED');
    }

    await deps.touchApiClientLastUsed(client.id, new Date()).catch(() => {});

    request.principal = {
      kind: 'API_KEY',
      clientId: client.id,
      name: client.name,
      rateLimit: client.rateLimit,
    };
  };

  const authenticate = async (request: FastifyRequest): Promise<void> => {
    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      await verifyBearer(request);
      return;
    }

    if (request.headers['x-api-key']) {
      await verifyApiKey(request);
      return;
    }

    throw AppError.unauthorized(
      'Autenticación requerida (Authorization: Bearer <token> o X-API-Key).',
      'UNAUTHORIZED'
    );
  };

  const authenticateOptional = async (request: FastifyRequest): Promise<void> => {
    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        await verifyBearer(request);
      } catch {
        request.principal = undefined;
      }
      return;
    }
    if (request.headers['x-api-key']) {
      try {
        await verifyApiKey(request);
      } catch {
        request.principal = undefined;
      }
    }
  };

  const authenticateJwtOnly = async (request: FastifyRequest): Promise<void> => {
    await verifyBearer(request);
  };

  const requireHumanAdmin = async (request: FastifyRequest): Promise<void> => {
    const p = request.principal;
    if (!p || p.kind !== 'USER' || p.role !== 'ADMIN') {
      throw AppError.forbidden(
        'Acceso denegado: esta operación requiere un administrador humano autenticado.',
        'FORBIDDEN'
      );
    }
  };

  const requireHumanUser = async (request: FastifyRequest): Promise<void> => {
    const p = request.principal;
    if (!p || p.kind !== 'USER') {
      throw AppError.forbidden(
        'Acceso denegado: esta operación solo está disponible para cuentas de usuario.',
        'FORBIDDEN'
      );
    }
  };

  const requireRoles =
    (roles: readonly UserRole[], options?: { allowApiKey?: boolean }) =>
    async (request: FastifyRequest): Promise<void> => {
      const p = request.principal;
      if (!p) {
        throw AppError.unauthorized('Autenticación requerida.', 'UNAUTHORIZED');
      }
      if (p.kind === 'API_KEY') {
        if (options?.allowApiKey) return;
        throw AppError.forbidden('Acceso denegado para clientes API Key.', 'FORBIDDEN');
      }
      if (!roles.includes(p.role)) {
        throw AppError.forbidden('Acceso denegado: rol insuficiente para esta operación.', 'FORBIDDEN');
      }
    };

  return {
    authenticate,
    authenticateOptional,
    authenticateJwtOnly,
    requireHumanAdmin,
    requireHumanUser,
    requireRoles,
  };
}
