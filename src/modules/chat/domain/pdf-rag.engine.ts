import type { ChatResponse } from './chat.ports.js';
import { tokenizeSpanishQuery } from './tabular-rag.engine.js';

export interface PdfPassageHit {
  documentId?: string;
  documentName: string;
  shortCode: string;
  pageNumber: number;
  snippet: string;
  score?: number;
}

export function escapePromptContext(raw: string): string {
  return raw.replace(/<\/?\s*verified_data_context\s*>/gi, '[context_tag_escaped]');
}

export function searchPdfPagesForQuery(
  doc: { id: string; originalName: string; shortCode: string },
  pages: Array<{ pageNumber: number; text: string }>,
  question: string
): PdfPassageHit[] {
  const tokens = tokenizeSpanishQuery(question);
  if (tokens.length === 0) return [];

  const hits: PdfPassageHit[] = [];
  for (const page of pages) {
    const rawText = String(page.text ?? '').trim();
    if (!rawText) continue;

    const normalized = rawText
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    let score = 0;
    let firstPos = -1;
    for (const token of tokens) {
      const idx = normalized.indexOf(token);
      if (idx !== -1) {
        score += 2;
        if (firstPos === -1 || idx < firstPos) firstPos = idx;
      }
    }

    if (score > 0) {
      const start = Math.max(0, firstPos - 80);
      const snippet = rawText.slice(start, start + 360).replace(/\s+/g, ' ').trim();
      hits.push({
        documentId: doc.id,
        documentName: doc.originalName,
        shortCode: doc.shortCode,
        pageNumber: page.pageNumber,
        snippet: escapePromptContext(snippet),
        score,
      });
    }
  }

  return hits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 4);
}

export function buildPdfExtractiveFallback(
  _question: string,
  hits: PdfPassageHit[]
): ChatResponse {
  if (hits.length === 0) {
    return {
      answer: 'No se encontró información relacionada en los documentos disponibles.',
      foundInSystem: false,
      usedAi: false,
      cached: false,
      sources: [],
    };
  }

  const lines = hits.map(
    (h) => `• ${h.documentName} (pág. ${h.pageNumber}): "${escapePromptContext(h.snippet)}"`
  );

  return {
    answer: `Resultados encontrados en la documentación del sistema:\n${lines.join('\n')}`,
    foundInSystem: true,
    usedAi: false,
    cached: false,
    sources: hits.map((h) => ({
      type: 'PDF',
      id: h.documentId ?? h.shortCode,
      name: h.documentName,
      shortCode: h.shortCode,
      pageNumber: h.pageNumber,
      excerpt: escapePromptContext(h.snippet),
    })),
  };
}
