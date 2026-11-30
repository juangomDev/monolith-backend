import type { InMemoryDatabase } from '../../../infrastructure/database/in-memory-store.js';
import type { RefreshTokenEntity } from '../domain/user.entity.js';
import type {
  CreateRefreshTokenInput,
  RefreshTokensRepositoryPort,
} from '../domain/users.ports.js';

export class InMemoryRefreshTokensRepository implements RefreshTokensRepositoryPort {
  constructor(private readonly db: InMemoryDatabase) {}

  public async create(input: CreateRefreshTokenInput): Promise<RefreshTokenEntity> {
    const record: RefreshTokenEntity = {
      id: input.id,
      userId: input.userId,
      tokenHash: input.tokenHash,
      familyId: input.familyId,
      expiresAt: input.expiresAt,
      revokedAt: null,
      replacedById: null,
      createdAt: new Date(),
    };
    this.db.refreshTokens.set(record.id, record);
    return { ...record };
  }

  public async findById(id: string): Promise<RefreshTokenEntity | null> {
    const rec = this.db.refreshTokens.get(id);
    return rec ? { ...rec } : null;
  }

  public async findByTokenHash(tokenHash: string): Promise<RefreshTokenEntity | null> {
    for (const rec of this.db.refreshTokens.values()) {
      if (rec.tokenHash === tokenHash) return { ...rec };
    }
    return null;
  }

  public async markRotated(id: string, revokedAt: Date, replacedById: string): Promise<void> {
    const rec = this.db.refreshTokens.get(id);
    if (rec) {
      rec.revokedAt = revokedAt;
      rec.replacedById = replacedById;
    }
  }

  public async revokeFamily(familyId: string, revokedAt: Date): Promise<void> {
    for (const rec of this.db.refreshTokens.values()) {
      if (rec.familyId === familyId && rec.revokedAt === null) {
        rec.revokedAt = revokedAt;
      }
    }
  }

  public async revokeAllForUser(userId: string, revokedAt: Date): Promise<void> {
    for (const rec of this.db.refreshTokens.values()) {
      if (rec.userId === userId && rec.revokedAt === null) {
        rec.revokedAt = revokedAt;
      }
    }
  }

  public async deleteExpired(before: Date): Promise<number> {
    let count = 0;
    for (const [id, rec] of this.db.refreshTokens) {
      if (rec.expiresAt.getTime() < before.getTime()) {
        this.db.refreshTokens.delete(id);
        count += 1;
      }
    }
    return count;
  }
}
