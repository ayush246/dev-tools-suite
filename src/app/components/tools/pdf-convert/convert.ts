/** PDF Converter: reading, shrinking and stamping PDFs in the browser. */
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { PDFRawStream as RawStream } from 'pdf-lib';
import type { Lang } from '../ocr/ocr-engine';
import type { Item } from './layout';
import { LOCALE } from '../../../lib/locale';

export type Progress = (done: number, total: number, what?: string) => void;

export class LockedError extends Error {}

export async function openPdf(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist');
  if (!GlobalWorkerOptions.workerSrc) GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
  try {
    return await getDocument({ data: bytes.slice(), standardFontDataUrl: '/pdfjs/standard_fonts/', cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, isEvalSupported: false }).promise;
  } catch (e) {
    if ((e as Error)?.name === 'PasswordException') throw new LockedError('This PDF has a password.');
    throw new Error('This PDF couldn\'t be read. It may be damaged.');
  }
}

export async function pageItems(page: PDFPageProxy): Promise<Item[]> {
  const vp = page.getViewport({ scale: 1 }), tc = await page.getTextContent();
  await page.getOperatorList();                                              // loads the fonts, so their names can be read
  const { Util } = await import('pdfjs-dist');
  const names = new Map<string, string>(), out: Item[] = [];
  const name = (id: string) => {
    if (!names.has(id)) { let n = ''; try { n = (page.commonObjs.get(id) as { name?: string })?.name ?? ''; } catch { /* unknown font */ } names.set(id, n); }
    return names.get(id)!;
  };
  for (const it of tc.items) {
    if (!('str' in it) || !it.str) continue;
    const m = Util.transform(vp.transform, it.transform) as number[], size = Math.hypot(m[2], m[3]);
    // Sideways text (watermarks, margin notes) would scramble the rows.
    if (Math.abs(m[1]) > Math.abs(m[0]) * 0.2) continue;
    const n = name(it.fontName);
    out.push({ s: it.str, x: m[4], y: m[5], w: it.width, size, bold: /bold|black|heavy|semibd/i.test(n), italic: /italic|oblique/i.test(n) });
  }
  return out;
}

export async function renderPage(page: PDFPageProxy, scale: number): Promise<HTMLCanvasElement> {
  const vp = page.getViewport({ scale }), c = document.createElement('canvas');
  c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: g, viewport: vp, canvas: c } as Parameters<typeof page.render>[0]).promise;
  return c;
}
export const toBlob = (c: HTMLCanvasElement, type: string, q?: number) => new Promise<Blob>((ok, bad) => c.toBlob(b => (b ? ok(b) : bad(new Error('This page is too large for the browser.'))), type, q));

/** Read a scanned page. Positions come back in PDF points, like real text. */
export async function readScan(page: PDFPageProxy, lang: Lang, progress: (p: number) => void): Promise<Item[]> {
  const { getWorker, recognize } = await import('../ocr/ocr-engine');
  const base = page.getViewport({ scale: 1 }), scale = Math.min(300 / 72, 4000 / Math.max(base.width, base.height));
  const c = await renderPage(page, scale), w = await getWorker(lang, (p, s) => { if (/recognizing/.test(s)) progress(p); });
  const r = await recognize(w, c, 1);
  return r.paras.flat().flatMap(line => {
    const ws = line.map(i => r.words[i]).filter(x => x.conf > 25), hs = ws.map(x => x.y1 - x.y0).sort((a, b) => a - b), h = (hs[hs.length >> 1] ?? 0) * 1.15 / scale;
    const bottoms = ws.map(x => x.y1).sort((a, b) => a - b), y = (bottoms[bottoms.length >> 1] ?? 0) / scale;
    return ws.map((x): Item => ({ s: x.text, x: x.x0 / scale, y, w: (x.x1 - x.x0) / scale, size: h, bold: false, italic: false }));
  });
}
export const stopReading = async () => (await import('../ocr/ocr-engine')).stopWorker();

/** "1-3, 5" → page numbers. Null when it makes no sense. */
export function pageList(s: string, total: number): number[] | null {
  if (!s.trim()) return Array.from({ length: total }, (_, i) => i + 1);
  const out = new Set<number>();
  for (const part of s.split(/[,;]+/).map(x => x.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:\s*(?:-|–|to)\s*(\d+))?$/.exec(part);
    if (!m) return null;
    const a = +m[1], b = +(m[2] ?? m[1]);
    if (a < 1 || b > total || a > b) return null;
    for (let i = a; i <= b; i++) out.add(i);
  }
  return out.size ? [...out].sort((a, b) => a - b) : null;
}

// ── Smaller ────────────────────────────────────────────────────────────────

/** Shrinks the pictures inside a PDF and leaves the text alone. */
export async function shrink(bytes: Uint8Array, maxSide: number, quality: number, progress: Progress): Promise<Uint8Array> {
  const { PDFDocument, PDFRawStream, PDFName, PDFNumber, PDFArray, PDFRef, PDFDict, decodePDFRawStream } = await import('pdf-lib');
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }), ctx = doc.context, N = PDFName.of;
  const objects = ctx.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && o.dict.get(N('Subtype')) === N('Image'));
  const masks = new Set(objects.map(([, o]) => (o as RawStream).dict.get(N('SMask'))).filter(m => m instanceof PDFRef).map(String));
  let done = 0;
  for (const [ref, obj] of objects) {
    progress(done++, objects.length);
    const s = obj as RawStream, d = s.dict;
    const n = (k: string) => { const v = ctx.lookup(d.get(N(k))); return v instanceof PDFNumber ? v.asNumber() : 0; };
    const w = n('Width'), h = n('Height');
    if (s.contents.length < 12_000 || masks.has(String(ref)) || w * h < 10_000 || d.has(N('Decode')) || d.has(N('ImageMask')) || d.get(N('Mask')) instanceof PDFArray) continue;
    const f = ctx.lookup(d.get(N('Filter'))), filter = f instanceof PDFArray ? (f.size() === 1 ? String(f.get(0)) : '') : String(f);
    let cs = ctx.lookup(d.get(N('ColorSpace'))), parts = 0;
    if (cs instanceof PDFArray && cs.get(0) === N('ICCBased')) { const p = ctx.lookup(cs.get(1)); const k = p instanceof PDFRawStream ? ctx.lookup(p.dict.get(N('N'))) : null; parts = k instanceof PDFNumber ? k.asNumber() : 0; }
    else if (cs === N('DeviceRGB') || cs instanceof PDFArray && cs.get(0) === N('CalRGB')) parts = 3;
    else if (cs === N('DeviceGray') || cs instanceof PDFArray && cs.get(0) === N('CalGray')) parts = 1;
    if (parts !== 1 && parts !== 3) continue;                                // print colours and palettes are left as they are
    try {
      let img: ImageBitmap | HTMLCanvasElement;
      if (filter === '/DCTDecode') img = await createImageBitmap(new Blob([s.contents as BlobPart], { type: 'image/jpeg' }), { colorSpaceConversion: 'none' });
      else if (filter === '/FlateDecode' && n('BitsPerComponent') === 8) {
        const parms = ctx.lookup(d.get(N('DecodeParms'))), pred = parms instanceof PDFDict ? ctx.lookup(parms.get(N('Predictor'))) : undefined;
        const px = unfilter(decodePDFRawStream(s).decode(), w, h, parts, pred instanceof PDFNumber ? pred.asNumber() : 1);
        if (!px) continue;
        const im = new ImageData(w, h);
        for (let i = 0; i < w * h; i++) { for (let k = 0; k < 3; k++) im.data[i * 4 + k] = px[i * parts + (parts === 3 ? k : 0)]; im.data[i * 4 + 3] = 255; }
        img = document.createElement('canvas'); img.width = w; img.height = h; img.getContext('2d')!.putImageData(im, 0, 0);
      } else continue;
      const z = Math.min(1, maxSide / Math.max(w, h)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * z)); c.height = Math.max(1, Math.round(h * z));
      const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
      const jpg = new Uint8Array(await (await toBlob(c, 'image/jpeg', quality)).arrayBuffer());
      if (jpg.length > s.contents.length * 0.9) continue;
      const nd = d.clone(ctx);
      for (const k of ['DecodeParms', 'Length']) nd.delete(N(k));
      nd.set(N('Filter'), N('DCTDecode')); nd.set(N('ColorSpace'), N('DeviceRGB')); nd.set(N('BitsPerComponent'), PDFNumber.of(8)); nd.set(N('Width'), PDFNumber.of(c.width)); nd.set(N('Height'), PDFNumber.of(c.height));
      ctx.assign(ref, PDFRawStream.of(nd, jpg));
    } catch { /* leave a picture that can't be read as it is */ }
  }
  progress(objects.length, objects.length);
  return doc.save({ useObjectStreams: true });
}

function unfilter(d: Uint8Array, w: number, h: number, n: number, predictor: number): Uint8Array | null {
  const row = w * n;
  if (predictor === 1) return d.length >= row * h ? d : null;
  if (predictor < 10 || d.length < (row + 1) * h) return null;
  const out = new Uint8Array(row * h);
  for (let y = 0; y < h; y++) {
    const f = d[y * (row + 1)], o = y * row;
    for (let i = 0; i < row; i++) {
      const a = i >= n ? out[o + i - n] : 0, b = y ? out[o + i - row] : 0, c = i >= n && y ? out[o + i - row - n] : 0;
      let p = 0;
      if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[o + i] = d[y * (row + 1) + 1 + i] + p;
    }
  }
  return out;
}

/** Every page as a picture: the smallest result, but the text can't be selected any more. */
export async function flatten(doc: PDFDocumentProxy, progress: Progress): Promise<Uint8Array> {
  const { PDFDocument } = await import('pdf-lib');
  const out = await PDFDocument.create();
  for (let i = 1; i <= doc.numPages; i++) {
    progress(i - 1, doc.numPages);
    const page = await doc.getPage(i), vp = page.getViewport({ scale: 1 });
    const c = await renderPage(page, Math.min(110 / 72, 3000 / Math.max(vp.width, vp.height)));
    const jpg = await out.embedJpg(await (await toBlob(c, 'image/jpeg', 0.55)).arrayBuffer());
    out.addPage([vp.width, vp.height]).drawImage(jpg, { x: 0, y: 0, width: vp.width, height: vp.height });
    page.cleanup();
  }
  return out.save();
}

// ── Stamps ─────────────────────────────────────────────────────────────────

export interface Stamp { numbers: boolean; place: 'left' | 'center' | 'right'; style: 'n' | 'of'; start: number; mark: string; strength: number }

export async function stamp(bytes: Uint8Array, s: Stamp, pages: number[]): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, degrees, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }), font = await doc.embedFont(StandardFonts.Helvetica);
  const marks = new Map<string, Awaited<ReturnType<typeof doc.embedPng>>>(), all = doc.getPages();
  for (const [k, no] of pages.entries()) {
    const p = all[no - 1], box = p.getCropBox(), rot = ((p.getRotation().angle % 360) + 360) % 360, side = rot % 180 !== 0;
    const W = side ? box.height : box.width, H = side ? box.width : box.height;
    // From "as seen on screen" (bottom left is 0, 0) to the page's own, possibly turned, directions.
    const at = (u: number, v: number) => { const [x, y] = rot === 90 ? [box.width - v, u] : rot === 180 ? [box.width - u, box.height - v] : rot === 270 ? [v, box.height - u] : [u, v]; return { x: box.x + x, y: box.y + y, rotate: degrees(rot) }; };
    if (s.mark.trim()) {
      const key = `${Math.round(W)}x${Math.round(H)}`;
      if (!marks.has(key)) marks.set(key, await doc.embedPng(await (await toBlob(markPicture(s.mark.trim(), W, H, s.strength), 'image/png')).arrayBuffer()));
      p.drawImage(marks.get(key)!, { ...at(0, 0), width: W, height: H });
    }
    if (s.numbers) {
      const n = s.start + k, t = s.style === 'of' ? `Page ${n} of ${s.start + pages.length - 1}` : String(n), tw = font.widthOfTextAtSize(t, 10);
      p.drawText(t, { ...at(s.place === 'left' ? 36 : s.place === 'right' ? W - 36 - tw : (W - tw) / 2, 22), size: 10, font, color: rgb(0.3, 0.3, 0.3) });
    }
  }
  return doc.save();
}

/** Drawn as a picture so any language works. */
function markPicture(t: string, W: number, H: number, strength: number): HTMLCanvasElement {
  const c = document.createElement('canvas'), z = 1400 / Math.max(W, H);
  c.width = Math.round(W * z); c.height = Math.round(H * z);
  const g = c.getContext('2d')!, long = Math.hypot(c.width, c.height) * 0.72;
  g.font = '700 100px "Inter Variable", Arial, sans-serif';
  const size = Math.min(100 * long / g.measureText(t).width, c.width * 0.2);
  g.font = `700 ${size}px "Inter Variable", Arial, sans-serif`;
  g.translate(c.width / 2, c.height / 2); g.rotate(-Math.atan2(c.height, c.width));
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = `rgba(110,110,110,${strength / 100})`; g.fillText(t, 0, 0);
  return c;
}

/** A made-up bank statement, so people can try the tool without a file. */
export async function samplePdf(): Promise<File> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create(), p = doc.addPage([595, 842]), f = await doc.embedFont(StandardFonts.Helvetica), b = await doc.embedFont(StandardFonts.HelveticaBold);
  const X = [50, 130, 370, 450, 545], put = (s: string, c: number, y: number, bold = false) => { const w = (bold ? b : f).widthOfTextAtSize(s, 10); p.drawText(s, { x: c > 1 ? X[c] - w : X[c], y, size: 10, font: bold ? b : f }); };
  p.drawRectangle({ x: 0, y: 760, width: 595, height: 82, color: rgb(0.88, 0.91, 1) });
  p.drawText('Sample Bank', { x: 50, y: 800, size: 20, font: b }); p.drawText('Account statement for November 2026', { x: 50, y: 780, size: 10, font: f });
  ['Date', 'Details', 'Paid out', 'Paid in', 'Balance'].forEach((h, i) => put(h, i, 725, true));
  const money = (n: number) => n.toLocaleString(LOCALE, { minimumFractionDigits: 2 });
  let bal = 250000;
  const rows: [string, number][] = [['Office supplies', -18400], ['Card settlement', 64250], ['Electricity bill', -32780.5], ['Card settlement', 58900], ['Grocery store', -9640], ['Online store payout', 112300], ['Staff advance', -15000], ['Card settlement', 71480], ['Equipment repair', -12500], ['Bank charges', -236], ['Online store payout', 98750], ['Cleaning service', -21360]];
  rows.forEach(([t, n], i) => { const y = 700 - i * 22; bal += n; p.drawLine({ start: { x: 50, y: y + 15 }, end: { x: 545, y: y + 15 }, thickness: 0.5, color: rgb(0.85, 0.85, 0.85) }); put(`${String(i * 2 + 2).padStart(2, '0')}/11/2026`, 0, y); put(t, 1, y); put(money(Math.abs(n)), n < 0 ? 2 : 3, y); put(money(bal), 4, y); });
  return new File([(await doc.save()) as BlobPart], 'Sample statement.pdf', { type: 'application/pdf' });
}
