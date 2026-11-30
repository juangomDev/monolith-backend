import type { PrismaClient } from '@prisma/client';
import type { TransactionContext } from '../../../core/ports/transaction-manager.port.js';
import { resolvePrismaClient } from '../../../infrastructure/database/prisma-tx.js';
import type { RefreshTokenEntity } from '../domain/user.entity.js';
import type {
  CreateRefreshTokenInput,
  RefreshTokensRepositoryPort,
} from '../domain/users.ports.js';

export class PrismaRefreshTokensRepository implements RefreshTokensRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  public async create(
    input: CreateRefreshTokenInput,
    tx?: TransactionContext
  ): Promise<RefreshTokenEntity> {
    const db = resolvePrismaClient(this.prisma, tx);
    return db.refreshToken.create({
      data: {
        id: input.id,
        userId: input.userId,
        tokenHash: input.tokenHash,
        familyId: input.familyId,
        expiresAt: input.expiresAt,
      },
    });
  }

  public async findById(id: string, tx?: TransactionContext): Promise<RefreshTokenEntity | null> {
    const db = resolvePrismaClient(this.prisma, tx);
    return db.refreshToken.findUnique({ where: { id } });
  }

  public async findByTokenHash(
    tokenHash: string,
    tx?: TransactionContext
  ): Promise<RefreshTokenEntity | null> {
    const db = resolvePrismaClient(this.prisma, tx);
    return db.refreshToken.findUnique({ where: { tokenHash } });
  }

  public async markRotated(
    id: string,
    revokedAt: Date,
    replacedById: string,
    tx?: TransactionContext
  ): Promise<void> {
    const db = resolvePrismaClient(this.prisma, tx);
    await db.refreshToken.update({
      where: { id },
      data: { revokedAt, replacedById },
    });
  }

  public async revokeFamily(
    familyId: string,
    revokedAt: Date,
    tx?: TransactionContext
  ): Promise<void> {
    const db = resolvePrismaClient(this.prisma, tx);
    await db.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt },
    });
  }

  public async revokeAllForUser(
    userId: string,
    revokedAt: Date,
    tx?: TransactionContext
  ): Promise<void> {
    const db = resolvePrismaClient(this.prisma, tx);
    await db.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt },
    });
  }

  public async deleteExpired(before: Date): Promise<number> {
    const res = await this.prisma.refreshToken.deleteMany({
      where: { expiresAt: { lt: before } },
    });
    return res.count;
  }
}
