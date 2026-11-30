import { extractText, getDocumentProxy } from 'unpdf';
import { validatePdfBuffer } from '../../../infrastructure/security/file-guard.js';
import type { ParsedPdfResult, PdfPageText, PdfParserPort } from '../domain/pdf.entity.js';

export class UnpdfParserAdapter implements PdfParserPort {
  public async parse(buffer: Buffer, filename: string): Promise<ParsedPdfResult> {
    await validatePdfBuffer(buffer);

    const fallbackTitle = filename.replace(/\.pdf$/i, '').trim() || 'Documento PDF';
    try {
      const proxy = await getDocumentProxy(new Uint8Array(buffer));
      const extracted = await extractText(proxy, { mergePages: false });
      const rawPages = Array.isArray(extracted.text) ? extracted.text : [String(extracted.text ?? '')];
      const pages: PdfPageText[] = rawPages.map((text, idx) => ({
        pageNumber: idx + 1,
        text: String(text ?? '').trim(),
      }));
      const totalChars = pages.reduce((acc, p) => acc + p.text.length, 0);
      const pageCount = extracted.totalPages || pages.length || 1;
      const isScanned = totalChars < 30;

      return {
        pageCount,
        isScanned,
        pages,
        metadataCard: {
          title: fallbackTitle,
          description: pages[0]?.text.slice(0, 240) ?? '',
          tags: [],
          pageCount,
          isScanned,
        },
      };
    } catch {
      return {
        pageCount: 1,
        isScanned: true,
        pages: [{ pageNumber: 1, text: '' }],
        metadataCard: {
          title: fallbackTitle,
          description: '',
          tags: [],
          pageCount: 1,
          isScanned: true,
        },
      };
    }
  }
}
