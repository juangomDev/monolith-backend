export interface ApiKeyEntity {
  id: string;
  name: string;
  description: string | null;
  keyPrefix: string;
  keyHash: string;
  rateLimit: number;
  isActive: boolean;
  lastUsedAt: Date | null;
  createdAt: Date;
}

export type SafeApiKey = Omit<ApiKeyEntity, 'keyHash'>;

export interface CreateApiKeyRepoInput {
  id: string;
  name: string;
  description: string | null;
  keyPrefix: string;
  keyHash: string;
  rateLimit: number;
}

export interface UpdateApiKeyRepoInput {
  name?: string;
  description?: string | null;
  rateLimit?: number;
  isActive?: boolean;
}

export interface ApiKeysRepositoryPort {
  create(input: CreateApiKeyRepoInput): Promise<ApiKeyEntity>;
  findById(id: string): Promise<ApiKeyEntity | null>;
  findByKeyHash(keyHash: string): Promise<ApiKeyEntity | null>;
  findAll(pagination?: { page: number; limit: number }): Promise<SafeApiKey[]>;
  count(): Promise<number>;
  update(id: string, input: UpdateApiKeyRepoInput): Promise<SafeApiKey>;
  touchLastUsedAt(id: string, at: Date): Promise<void>;
  deleteById(id: string): Promise<void>;
}

export function toSafeApiKey(entity: ApiKeyEntity): SafeApiKey {
  const { keyHash: _ignored, ...safe } = entity;
  return safe;
}
