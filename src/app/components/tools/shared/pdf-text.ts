/** Text on a new PDF, in any language: real text where the PDF's own fonts have the letters, and a sharp picture of the text elsewhere. */
import type { PDFDocument, PDFFont, PDFImage, PDFPage } from 'pdf-lib';

export interface TextStyle { size: number; bold?: boolean; color?: string; align?: 'left' | 'right' | 'center' }
const ZOOM = 5;

export class PdfText {
  private readonly pictures = new Map<string, Promise<PDFImage>>();
  private readonly pen = document.createElement('canvas').getContext('2d')!;
  private constructor(private readonly doc: PDFDocument, private readonly normal: PDFFont, private readonly heavy: PDFFont) {}

  static async on(doc: PDFDocument): Promise<PdfText> {
    const { StandardFonts } = await import('pdf-lib');
    return new PdfText(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold));
  }

  /** Same look, without the special spaces the PDF fonts don't have. */
  private clean(s: string) { return s.replace(/[\u00a0\u2007\u2009\u202f\t]/g, ' ').replace(/\u2212/g, '-').replace(/[\0-\x1f\u200b-\u200f\ufeff]/g, ''); }
  private real(s: string, font: PDFFont) { try { font.encodeText(s); return true; } catch { return false; } }
  private css(o: TextStyle) { return `${o.bold ? 700 : 400} ${o.size * ZOOM}px "Inter Variable", Arial, sans-serif`; }

  width(text: string, o: TextStyle): number {
    const s = this.clean(text), font = o.bold ? this.heavy : this.normal;
    if (this.real(s, font)) return font.widthOfTextAtSize(s, o.size);
    this.pen.font = this.css(o);
    return this.pen.measureText(s).width / ZOOM;
  }

  /** `y` is the line the letters stand on, from the bottom of the page. */
  async draw(page: PDFPage, text: string, x: number, y: number, o: TextStyle): Promise<void> {
    const s = this.clean(text), color = o.color ?? '#1b1d21';
    if (!s.trim()) return;
    const font = o.bold ? this.heavy : this.normal, w = this.width(s, o), left = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
    if (this.real(s, font)) {
      const { rgb } = await import('pdf-lib'), n = parseInt(color.slice(1), 16);
      page.drawText(s, { x: left, y, size: o.size, font, color: rgb((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255) });
      return;
    }
    const key = [s, o.size, o.bold, color].join('|'), up = o.size * 1.2, down = o.size * 0.5;
    if (!this.pictures.has(key)) this.pictures.set(key, this.picture(s, w, up, down, o, color));
    page.drawImage(await this.pictures.get(key)!, { x: left - 1, y: y - down, width: w + 2, height: up + down });
  }
  private async picture(s: string, w: number, up: number, down: number, o: TextStyle, color: string): Promise<PDFImage> {
    const c = document.createElement('canvas'), g = c.getContext('2d')!;
    c.width = Math.ceil((w + 2) * ZOOM); c.height = Math.ceil((up + down) * ZOOM);
    g.font = this.css(o); g.fillStyle = color; g.textBaseline = 'alphabetic';
    g.fillText(s, ZOOM, up * ZOOM);
    const png = await new Promise<Blob>((ok, bad) => c.toBlob(b => (b ? ok(b) : bad(new Error('No picture'))), 'image/png'));
    return this.doc.embedPng(await png.arrayBuffer());
  }

  /** Broken into lines that fit; a word too long for a line is cut. */
  wrap(text: string, max: number, o: TextStyle): string[] {
    const out: string[] = [];
    for (const row of text.split(/\r?\n/)) {
      let line = '';
      for (let word of row.split(/\s+/)) {
        if (line && this.width(line + ' ' + word, o) <= max) { line += ' ' + word; continue; }
        if (line) out.push(line);
        while (this.width(word, o) > max && word.length > 1) {
          let n = word.length - 1;
          while (n > 1 && this.width(word.slice(0, n), o) > max) n--;
          out.push(word.slice(0, n)); word = word.slice(n);
        }
        line = word;
      }
      out.push(line);
    }
    return out;
  }
  /** One line, ending in … when it had to be cut. */
  fit(text: string, max: number, o: TextStyle): string {
    if (this.width(text, o) <= max) return text;
    let n = text.length;
    while (n > 0 && this.width(text.slice(0, n) + '…', o) > max) n--;
    return text.slice(0, n).trimEnd() + '…';
  }
}
