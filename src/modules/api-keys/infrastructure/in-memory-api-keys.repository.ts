import type { InMemoryDatabase } from '../../../infrastructure/database/in-memory-store.js';
import {
  toSafeApiKey,
  type ApiKeyEntity,
  type ApiKeysRepositoryPort,
  type CreateApiKeyRepoInput,
  type SafeApiKey,
  type UpdateApiKeyRepoInput,
} from '../domain/api-key.entity.js';

export class InMemoryApiKeysRepository implements ApiKeysRepositoryPort {
  constructor(private readonly db: InMemoryDatabase) {}

  public async create(input: CreateApiKeyRepoInput): Promise<ApiKeyEntity> {
    const record: ApiKeyEntity = {
      id: input.id,
      name: input.name,
      description: input.description,
      keyPrefix: input.keyPrefix,
      keyHash: input.keyHash,
      rateLimit: input.rateLimit,
      isActive: true,
      lastUsedAt: null,
      createdAt: new Date(),
    };
    this.db.apiClients.set(record.id, record);
    return { ...record };
  }

  public async findById(id: string): Promise<ApiKeyEntity | null> {
    const rec = this.db.apiClients.get(id);
    return rec ? { ...rec } : null;
  }

  public async findByKeyHash(keyHash: string): Promise<ApiKeyEntity | null> {
    for (const rec of this.db.apiClients.values()) {
      if (rec.keyHash === keyHash) return { ...rec };
    }
    return null;
  }

  public async findAll(pagination?: { page: number; limit: number }): Promise<SafeApiKey[]> {
    let items = Array.from(this.db.apiClients.values()).sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
    );
    if (pagination) {
      const start = (pagination.page - 1) * pagination.limit;
      items = items.slice(start, start + pagination.limit);
    }
    return items.map((c) => toSafeApiKey({ ...c }));
  }

  public async count(): Promise<number> {
    return this.db.apiClients.size;
  }

  public async update(id: string, input: UpdateApiKeyRepoInput): Promise<SafeApiKey> {
    const existing = this.db.apiClients.get(id);
    if (!existing) throw new Error('API Key no encontrada');
    if (input.name !== undefined) existing.name = input.name;
    if (input.description !== undefined) existing.description = input.description;
    if (input.rateLimit !== undefined) existing.rateLimit = input.rateLimit;
    if (input.isActive !== undefined) existing.isActive = input.isActive;
    return toSafeApiKey({ ...existing });
  }

  public async touchLastUsedAt(id: string, at: Date): Promise<void> {
    const existing = this.db.apiClients.get(id);
    if (existing) existing.lastUsedAt = at;
  }

  public async deleteById(id: string): Promise<void> {
    this.db.apiClients.delete(id);
  }
}
