import type { VisibilityScope } from '../../../core/domain/authorization/principal.js';
import type { InMemoryDatabase } from '../../../infrastructure/database/in-memory-store.js';
import type { ChatPdfRef, ChatRepositoryPort, ChatTableRef } from '../domain/chat.ports.js';

export class InMemoryChatRepository implements ChatRepositoryPort {
  constructor(private readonly db: InMemoryDatabase) {}

  public async findAiManagerUserId(username: string): Promise<string | null> {
    for (const u of this.db.users.values()) {
      if (u.username === username && u.isActive) return u.id;
    }
    return null;
  }

  public async listTablesInScope(
    scope: VisibilityScope,
    folderId?: string
  ): Promise<ChatTableRef[]> {
    return Array.from(this.db.tables.values())
      .filter((t) => this.db.isFolderVisibleToScope(t.folderId, scope))
      .filter((t) => (folderId ? t.folderId === folderId : true))
      .map((t) => ({
        id: t.id,
        shortCode: t.shortCode,
        tableName: t.tableName,
        rowCount: t.rowCount,
        columns: Array.isArray(t.columnsSchema) ? (t.columnsSchema as string[]) : [],
        metadataCard: t.metadataCard,
        folderId: t.folderId,
      }));
  }

  public async listPdfsInScope(scope: VisibilityScope, folderId?: string): Promise<ChatPdfRef[]> {
    return Array.from(this.db.pdfs.values())
      .filter((p) => this.db.isFolderVisibleToScope(p.folderId, scope))
      .filter((p) => (folderId ? p.folderId === folderId : true))
      .map((p) => ({
        id: p.id,
        shortCode: p.shortCode,
        originalName: p.originalName,
        textArtifactPath: p.textArtifactPath,
        pageCount: p.pageCount,
        metadataCard: p.metadataCard,
        folderId: p.folderId,
      }));
  }
}
