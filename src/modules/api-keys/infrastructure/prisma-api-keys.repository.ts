import type { PrismaClient } from '@prisma/client';
import {
  toSafeApiKey,
  type ApiKeyEntity,
  type ApiKeysRepositoryPort,
  type CreateApiKeyRepoInput,
  type SafeApiKey,
  type UpdateApiKeyRepoInput,
} from '../domain/api-key.entity.js';

export class PrismaApiKeysRepository implements ApiKeysRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  public async create(input: CreateApiKeyRepoInput): Promise<ApiKeyEntity> {
    return this.prisma.apiClient.create({
      data: {
        id: input.id,
        name: input.name,
        description: input.description,
        keyPrefix: input.keyPrefix,
        keyHash: input.keyHash,
        rateLimit: input.rateLimit,
      },
    });
  }

  public async findById(id: string): Promise<ApiKeyEntity | null> {
    return this.prisma.apiClient.findUnique({ where: { id } });
  }

  public async findByKeyHash(keyHash: string): Promise<ApiKeyEntity | null> {
    return this.prisma.apiClient.findUnique({ where: { keyHash } });
  }

  public async findAll(pagination?: { page: number; limit: number }): Promise<SafeApiKey[]> {
    const records = await this.prisma.apiClient.findMany({
      orderBy: { createdAt: 'desc' },
      ...(pagination
        ? { skip: (pagination.page - 1) * pagination.limit, take: pagination.limit }
        : {}),
    });
    return records.map(toSafeApiKey);
  }

  public async count(): Promise<number> {
    return this.prisma.apiClient.count();
  }

  public async update(id: string, input: UpdateApiKeyRepoInput): Promise<SafeApiKey> {
    const updated = await this.prisma.apiClient.update({
      where: { id },
      data: input,
    });
    return toSafeApiKey(updated);
  }

  public async touchLastUsedAt(id: string, at: Date): Promise<void> {
    await this.prisma.apiClient.update({
      where: { id },
      data: { lastUsedAt: at },
    });
  }

  public async deleteById(id: string): Promise<void> {
    await this.prisma.apiClient.delete({ where: { id } });
  }
}
