export type UserRole = 'ADMIN' | 'MANAGER' | 'COLLABORATOR';
export type FolderType = 'CONTAINER' | 'IMAGE' | 'TABLE' | 'PDF';
export type FolderPermission = 'READ' | 'RESOLVE' | 'EDIT';
export type EffectivePermission = 'ADMIN' | 'EDIT' | 'RESOLVE' | 'READ';

export interface UserPrincipal {
  readonly kind: 'USER';
  readonly id: string;
  readonly username: string;
  readonly role: UserRole;
}

export interface ApiKeyPrincipal {
  readonly kind: 'API_KEY';
  readonly clientId: string;
  readonly name: string;
  readonly rateLimit: number;
}

export type Principal = UserPrincipal | ApiKeyPrincipal;

export type VisibilityScope =
  | { readonly kind: 'ALL' }
  | { readonly kind: 'MANAGER'; readonly userId: string }
  | { readonly kind: 'COLLABORATOR'; readonly userId: string };

export function isUserPrincipal(principal: Principal): principal is UserPrincipal {
  return principal.kind === 'USER';
}

export function isApiKeyPrincipal(principal: Principal): principal is ApiKeyPrincipal {
  return principal.kind === 'API_KEY';
}

export function getPrincipalActorInfo(principal: Principal): {
  actorId: string | null;
  actorUsername: string;
} {
  if (principal.kind === 'USER') {
    return { actorId: principal.id, actorUsername: principal.username };
  }
  return { actorId: null, actorUsername: `apikey:${principal.name}`.slice(0, 50) };
}
