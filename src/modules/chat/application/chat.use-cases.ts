import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { LRUCache } from 'lru-cache';
import type { EnvConfig } from '../../../core/config/env.js';
import { FolderAccessPolicy } from '../../../core/domain/authorization/folder-access.policy.js';
import type { Principal, VisibilityScope } from '../../../core/domain/authorization/principal.js';
import { AppError } from '../../../core/domain/errors/app-error.js';
import { isValidUuid } from '../../../core/domain/validation/uuid.js';
import type { EventBusPort } from '../../../core/ports/event-bus.port.js';
import type { FileStoragePort } from '../../../core/ports/file-storage.port.js';
import type {
  ChatRepositoryPort,
  ChatResponse,
  ChatSourceCitation,
  LlmProviderPort,
} from '../domain/chat.ports.js';
import {
  buildPdfExtractiveFallback,
  escapePromptContext,
  searchPdfPagesForQuery,
  type PdfPassageHit,
} from '../domain/pdf-rag.engine.js';
import { matchTableRowsForQuery, type TabularMatchResult } from '../domain/tabular-rag.engine.js';

const gunzipAsync = promisify(zlib.gunzip);

export interface ChatUseCasesDeps {
  chatRepo: ChatRepositoryPort;
  fileStorage: FileStoragePort;
  llmProvider: LlmProviderPort;
  eventBus: EventBusPort;
  env: Pick<EnvConfig, 'AI_MANAGER_USERNAME' | 'AI_CHAT_CACHE_TTL_MS' | 'AI_CHAT_CACHE_MAX_ITEMS'>;
}

export class ChatUseCases {
  private readonly cache: LRUCache<string, ChatResponse>;
  private unsubscribers: Array<() => void> = [];

  constructor(private readonly deps: ChatUseCasesDeps) {
    this.cache = new LRUCache<string, ChatResponse>({
      max: deps.env.AI_CHAT_CACHE_MAX_ITEMS,
      ttl: deps.env.AI_CHAT_CACHE_TTL_MS,
    });
  }

  public registerCacheInvalidation(): void {
    this.unregisterCacheInvalidation();
    const clear = () => this.cache.clear();
    this.unsubscribers = [
      this.deps.eventBus.on('table.mutated', clear),
      this.deps.eventBus.on('pdf.mutated', clear),
      this.deps.eventBus.on('folder.deleted', clear),
      this.deps.eventBus.on('folder.share.revoked', clear),
    ];
  }

  public unregisterCacheInvalidation(): void {
    for (const off of this.unsubscribers) off();
    this.unsubscribers = [];
  }

  private async resolvePublicScope(): Promise<VisibilityScope> {
    const aiUserId = await this.deps.chatRepo.findAiManagerUserId(
      this.deps.env.AI_MANAGER_USERNAME
    );
    if (!aiUserId) {
      throw AppError.notFound('Espacio público de conocimiento IA no configurado.', 'AI_SCOPE_MISSING');
    }
    return { kind: 'MANAGER', userId: aiUserId };
  }

  public async askInternal(
    input: { question: string; folderId?: string; shortCode?: string },
    principal: Principal
  ): Promise<ChatResponse> {
    const scope = FolderAccessPolicy.buildVisibilityScope(principal);
    const scopeKey =
      scope.kind === 'ALL' ? 'ALL' : `${scope.kind}:${scope.userId}`;
    return this.executeAsk(input.question, scope, scopeKey, input.folderId, input.shortCode);
  }

  public async askPublic(input: {
    question: string;
    folderId?: string;
    shortCode?: string;
  }): Promise<ChatResponse> {
    const scope = await this.resolvePublicScope();
    return this.executeAsk(input.question, scope, 'PUBLIC', input.folderId, input.shortCode);
  }

  private async executeAsk(
    rawQuestion: string,
    scope: VisibilityScope,
    scopeKey: string,
    folderId?: string,
    shortCode?: string
  ): Promise<ChatResponse> {
    if (folderId && !isValidUuid(folderId)) {
      throw AppError.badRequest('folderId debe ser un UUID válido.', 'INVALID_ID');
    }
    const question = rawQuestion.trim();
    const normalizedCode = shortCode?.trim() || undefined;
    const cacheKey = `${scopeKey}|${folderId ?? '*'}|${normalizedCode ?? '*'}|${question.toLowerCase()}`;
    const cached = this.cache.get(cacheKey);
    if (cached) {
      return { ...cached, cached: true };
    }

    const [rawTables, rawPdfs] = await Promise.all([
      this.deps.chatRepo.listTablesInScope(scope, folderId),
      this.deps.chatRepo.listPdfsInScope(scope, folderId),
    ]);
    // Filtrado por shortCode SIEMPRE después del aislamiento RBAC
    const tables = normalizedCode
      ? rawTables.filter((t) => t.shortCode === normalizedCode)
      : rawTables;
    const pdfs = normalizedCode
      ? rawPdfs.filter((p) => p.shortCode === normalizedCode)
      : rawPdfs;

    const tableMatches: TabularMatchResult[] = [];
    for (const tbl of tables.slice(0, 15)) {
      const gzPath = `tables/${tbl.shortCode}.data.json.gz`;
      if (!(await this.deps.fileStorage.exists(gzPath))) continue;
      try {
        const gz = await this.deps.fileStorage.readBuffer(gzPath);
        const data = JSON.parse((await gunzipAsync(gz)).toString('utf8')) as {
          columns?: string[];
          data?: Record<string, unknown>[];
        };
        const match = matchTableRowsForQuery(
          {
            id: tbl.id,
            tableName: tbl.tableName,
            shortCode: tbl.shortCode,
            columns: data.columns ?? tbl.columns,
          },
          data.data ?? [],
          question
        );
        if (match) tableMatches.push(match);
      } catch {
        // Ignorar artefacto corrupto o no legible
      }
    }
    tableMatches.sort((a, b) => b.score - a.score);

    const pdfHits: PdfPassageHit[] = [];
    for (const pdf of pdfs.slice(0, 15)) {
      if (!(await this.deps.fileStorage.exists(pdf.textArtifactPath))) continue;
      try {
        const gz = await this.deps.fileStorage.readBuffer(pdf.textArtifactPath);
        const artifact = JSON.parse((await gunzipAsync(gz)).toString('utf8')) as {
          pages?: Array<{ pageNumber: number; text: string }>;
        };
        const hits = searchPdfPagesForQuery(pdf, artifact.pages ?? [], question);
        pdfHits.push(...hits);
      } catch {
        // Ignorar artefacto ilegible
      }
    }
    pdfHits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

    const topTables = tableMatches.slice(0, 3);
    const topPdfs = pdfHits.slice(0, 5);

    if (topTables.length === 0 && topPdfs.length === 0) {
      const emptyResp: ChatResponse = {
        answer: 'No se encontró información relacionada en los recursos disponibles.',
        foundInSystem: false,
        usedAi: false,
        cached: false,
        sources: [],
      };
      this.cache.set(cacheKey, emptyResp);
      return emptyResp;
    }

    const sources: ChatSourceCitation[] = [
      ...topTables.map((t) => ({
        type: 'TABLE' as const,
        id: t.tableId,
        name: t.tableName,
        shortCode: t.shortCode,
      })),
      ...topPdfs.map((p) => ({
        type: 'PDF' as const,
        id: p.documentId ?? p.shortCode,
        name: p.documentName,
        shortCode: p.shortCode,
        pageNumber: p.pageNumber,
        excerpt: p.snippet,
      })),
    ];

    const contextBlocks = [
      ...topTables.map((t) => escapePromptContext(t.summaryText)),
      ...topPdfs.map(
        (p) => `[PDF ${p.documentName} pág.${p.pageNumber}]: ${escapePromptContext(p.snippet)}`
      ),
    ].join('\n\n---\n\n');

    try {
      const llmAnswer = await this.deps.llmProvider.generateAnswer(question, contextBlocks);
      const response: ChatResponse = {
        answer: llmAnswer,
        foundInSystem: true,
        usedAi: true,
        cached: false,
        sources,
      };
      this.cache.set(cacheKey, response);
      return response;
    } catch {
      // NUNCA cachear fallos transitorios del LLM: devolver fallback determinístico real
      if (topPdfs.length > 0 && topTables.length === 0) {
        return buildPdfExtractiveFallback(question, topPdfs);
      }
      const fallbackParts = [
        ...topTables.map((t) => t.summaryText.split('\n').slice(0, 2).join(' ')),
        ...topPdfs.map((p) => `${p.documentName} (pág. ${p.pageNumber}): ${p.snippet}`),
      ];
      return {
        answer: `Datos verificados en el sistema:\n${fallbackParts.join('\n')}`,
        foundInSystem: true,
        usedAi: false,
        cached: false,
        sources,
      };
    }
  }

  public async getInternalSuggestions(principal: Principal, folderId?: string) {
    const scope = FolderAccessPolicy.buildVisibilityScope(principal);
    return this.buildSuggestions(scope, folderId);
  }

  public async getPublicSuggestions(folderId?: string) {
    const scope = await this.resolvePublicScope();
    return this.buildSuggestions(scope, folderId);
  }

  private async buildSuggestions(scope: VisibilityScope, folderId?: string) {
    if (folderId && !isValidUuid(folderId)) {
      throw AppError.badRequest('folderId debe ser un UUID válido.', 'INVALID_ID');
    }
    const [tables, pdfs] = await Promise.all([
      this.deps.chatRepo.listTablesInScope(scope, folderId),
      this.deps.chatRepo.listPdfsInScope(scope, folderId),
    ]);

    const suggestions: string[] = [];
    for (const t of tables.slice(0, 4)) {
      suggestions.push(`¿Qué datos y estadísticas contiene "${t.tableName}"?`);
    }
    for (const p of pdfs.slice(0, 4)) {
      suggestions.push(`¿Cuál es el resumen principal de "${p.originalName}"?`);
    }

    return { suggestions: suggestions.slice(0, 6) };
  }
}
