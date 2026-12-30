/** Opening PDFs for reading and showing. */
import type { PDFDocumentProxy } from 'pdfjs-dist';

export class LockedError extends Error {}

/** `bytes` stay usable: PDF.js gets its own copy. */
export async function openPdf(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist');
  GlobalWorkerOptions.workerSrc ||= '/pdf.worker.min.mjs';
  try {
    return await getDocument({ data: bytes.slice(), standardFontDataUrl: '/pdfjs/standard_fonts/', cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, isEvalSupported: false }).promise;
  } catch (e) {
    if ((e as Error)?.name === 'PasswordException') throw new LockedError('This PDF has a password.');
    throw new Error('This PDF couldn\'t be read. It may be damaged.');
  }
}
