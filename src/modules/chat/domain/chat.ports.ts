import type { VisibilityScope } from '../../../core/domain/authorization/principal.js';

export interface ChatTableRef {
  id: string;
  shortCode: string;
  tableName: string;
  rowCount: number;
  columns: string[];
  metadataCard: Record<string, unknown> | null;
  folderId: string | null;
}

export interface ChatPdfRef {
  id: string;
  shortCode: string;
  originalName: string;
  textArtifactPath: string;
  pageCount: number;
  metadataCard: Record<string, unknown> | null;
  folderId: string | null;
}

export interface ChatSourceCitation {
  type: 'TABLE' | 'PDF';
  id: string;
  name: string;
  shortCode: string;
  excerpt?: string;
  pageNumber?: number;
}

export interface ChatResponse {
  answer: string;
  foundInSystem: boolean;
  usedAi: boolean;
  cached: boolean;
  sources: ChatSourceCitation[];
}

export interface ChatRepositoryPort {
  findAiManagerUserId(username: string): Promise<string | null>;
  listTablesInScope(scope: VisibilityScope, folderId?: string): Promise<ChatTableRef[]>;
  listPdfsInScope(scope: VisibilityScope, folderId?: string): Promise<ChatPdfRef[]>;
}

export interface LlmProviderPort {
  generateAnswer(question: string, verifiedContext: string): Promise<string>;
}
