import type { PrismaClient } from '@prisma/client';
import type { VisibilityScope } from '../../../core/domain/authorization/principal.js';
import { buildPrismaAssetFolderWhere } from '../../folders/infrastructure/prisma-folder-scope.js';
import type { ChatPdfRef, ChatRepositoryPort, ChatTableRef } from '../domain/chat.ports.js';

export class PrismaChatRepository implements ChatRepositoryPort {
  constructor(private readonly prisma: PrismaClient) {}

  public async findAiManagerUserId(username: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { username },
      select: { id: true, isActive: true },
    });
    return user && user.isActive ? user.id : null;
  }

  public async listTablesInScope(
    scope: VisibilityScope,
    folderId?: string
  ): Promise<ChatTableRef[]> {
    const rows = await this.prisma.tableRegistry.findMany({
      where: {
        ...buildPrismaAssetFolderWhere(scope),
        ...(folderId ? { folderId } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      take: 30,
    });
    return rows.map((t) => ({
      id: t.id,
      shortCode: t.shortCode,
      tableName: t.tableName,
      rowCount: t.rowCount,
      columns: Array.isArray(t.columnsSchema) ? (t.columnsSchema as string[]) : [],
      metadataCard: (t.metadataCard as Record<string, unknown> | null) ?? null,
      folderId: t.folderId,
    }));
  }

  public async listPdfsInScope(scope: VisibilityScope, folderId?: string): Promise<ChatPdfRef[]> {
    const rows = await this.prisma.pdfRegistry.findMany({
      where: {
        ...buildPrismaAssetFolderWhere(scope),
        ...(folderId ? { folderId } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      take: 30,
    });
    return rows.map((p) => ({
      id: p.id,
      shortCode: p.shortCode,
      originalName: p.originalName,
      textArtifactPath: p.textArtifactPath,
      pageCount: p.pageCount,
      metadataCard: (p.metadataCard as Record<string, unknown> | null) ?? null,
      folderId: p.folderId,
    }));
  }
}
