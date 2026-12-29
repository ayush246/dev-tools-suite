/**
 * Tesseract.js, self-hosted: the worker, WebAssembly core and language data are served by this
 * app (see angular.json assets), so no image or text is sent anywhere.
 */
import type { Worker as TWorker, Block } from 'tesseract.js';

export type Lang = 'eng' | 'spa' | 'fra' | 'deu' | 'ita' | 'por' | 'hin';
/** To add one: install @tesseract.js-data/<id>, list it here and add it to the assets in angular.json. */
export const LANGS: { id: Lang; label: string }[] = [
  { id: 'eng', label: 'English' }, { id: 'spa', label: 'Español (Spanish)' }, { id: 'fra', label: 'Français (French)' }, { id: 'deu', label: 'Deutsch (German)' },
  { id: 'ita', label: 'Italiano (Italian)' }, { id: 'por', label: 'Português (Portuguese)' }, { id: 'hin', label: 'हिन्दी (Hindi)' },
];
/** The person's own language when we can read it, otherwise English. */
export const ownLang = (): Lang => LANGS.find(l => l.id === ({ es: 'spa', fr: 'fra', de: 'deu', it: 'ita', pt: 'por', hi: 'hin' } as Record<string, string>)[navigator.language.slice(0, 2)])?.id ?? 'eng';
export type Layout = 'lines' | 'paragraphs';

export interface WordBox { text: string; conf: number; x0: number; y0: number; x1: number; y1: number; start: number; end: number }
export interface Rect { x: number; y: number; w: number; h: number }

export interface OcrResult {
  /** Words with boxes in source-image pixels. */
  words: WordBox[];
  /** Paragraphs → lines → word indexes, used to rebuild text in either layout. */
  paras: number[][][];
  confidence: number;
}

let worker: TWorker | null = null;
let workerLang: Lang | null = null;
let starting: Promise<TWorker> | null = null;
let progressCb: ((p: number, status: string) => void) | null = null;

const asset = (p: string) => new URL(p, document.baseURI).href.replace(/\/$/, '');

export async function getWorker(lang: Lang, onProgress: (p: number, status: string) => void): Promise<TWorker> {
  progressCb = onProgress;
  if (worker && workerLang === lang) return worker;
  if (starting && workerLang === lang) return starting;
  if (worker) { const w = worker; worker = null; await w.terminate(); }
  workerLang = lang;
  starting = (async () => {
    // CommonJS package: the functions sit on `default` when bundled.
    const mod = await import('tesseract.js');
    const { createWorker } = ((mod as unknown as { default?: typeof mod }).default ?? mod);
    const w = await createWorker(lang === 'hin' ? ['eng', 'hin'] : [lang], 1 /* OEM.LSTM_ONLY */, {
      workerPath: asset('tesseract/worker.min.js'),
      corePath: asset('tesseract/core/'),
      langPath: asset('tesseract/lang'),
      workerBlobURL: false,
      gzip: true,
      logger: m => progressCb?.(m.progress ?? 0, m.status ?? ''),
    });
    worker = w;
    return w;
  })();
  try { return await starting; } finally { starting = null; }
}

export async function stopWorker() {
  starting = null;
  const w = worker;
  worker = null;
  workerLang = null;
  if (w) await w.terminate();
}

/**
 * Prepare an image for reading: small pictures are enlarged, colour is removed and contrast is
 * stretched (dark text on a grey or tinted background reads much better). Returns the canvas and
 * the scale from source pixels to canvas pixels.
 */
export function prepare(img: CanvasImageSource & { width: number; height: number }, enhance: boolean): { canvas: HTMLCanvasElement; scale: number } {
  const longest = Math.max(img.width, img.height);
  const scale = enhance && longest < 1600 ? Math.min(3, 2400 / longest) : longest > 5000 ? 5000 / longest : 1;
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  if (!enhance) return { canvas: c, scale };
  const data = ctx.getImageData(0, 0, c.width, c.height);
  const d = data.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const y = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0;
    d[i] = y;
    hist[y]++;
  }
  // Stretch between the 1st and 99th percentile.
  const total = d.length / 4;
  let lo = 0, hi = 255, acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > total * 0.01) { lo = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > total * 0.01) { hi = v; break; } }
  const range = Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.max(0, Math.min(255, ((d[i] - lo) * 255) / range));
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(data, 0, 0);
  return { canvas: c, scale };
}

export async function recognize(w: TWorker, canvas: HTMLCanvasElement, scale: number, region?: Rect): Promise<OcrResult> {
  const rectangle = region ? { left: Math.round(region.x * scale), top: Math.round(region.y * scale), width: Math.round(region.w * scale), height: Math.round(region.h * scale) } : undefined;
  const { data } = await w.recognize(canvas, rectangle ? { rectangle } : {}, { blocks: true, text: false });
  const words: WordBox[] = [];
  const paras: number[][][] = [];
  for (const b of (data.blocks ?? []) as Block[]) {
    for (const p of b.paragraphs) {
      const lines: number[][] = [];
      for (const l of p.lines) {
        const idx: number[] = [];
        for (const wd of l.words) {
          const t = wd.text.trim();
          if (!t) continue;
          idx.push(words.length);
          words.push({ text: t, conf: wd.confidence, x0: wd.bbox.x0 / scale, y0: wd.bbox.y0 / scale, x1: wd.bbox.x1 / scale, y1: wd.bbox.y1 / scale, start: 0, end: 0 });
        }
        if (idx.length) lines.push(idx);
      }
      if (lines.length) paras.push(lines);
    }
  }
  const confidence = words.length ? words.reduce((s, x) => s + x.conf * x.text.length, 0) / words.reduce((s, x) => s + x.text.length, 0) : 0;
  return { words, paras, confidence };
}

/** Build the text in the chosen layout and record where each word sits in it (mutates start/end). */
export function buildText(r: OcrResult, layout: Layout): string {
  let out = '';
  r.paras.forEach((lines, pi) => {
    if (pi) out += layout === 'lines' ? '\n\n' : '\n\n';
    lines.forEach((line, li) => {
      if (li) {
        const prev = r.words[lines[li - 1][lines[li - 1].length - 1]];
        if (layout === 'lines') out += '\n';
        else if (prev.text.endsWith('-') && /\p{Ll}/u.test(r.words[line[0]].text[0] ?? '')) {
          // Word split across lines with a hyphen: glue it back together.
          out = out.slice(0, -1);
          prev.end -= 1;
        } else out += ' ';
      }
      line.forEach((wi, k) => {
        if (k) out += ' ';
        const w = r.words[wi];
        w.start = out.length;
        out += w.text;
        w.end = out.length;
      });
    });
  });
  return out;
}

// ── Inputs ────────────────────────────────────────────────────────────────

export interface PageSrc { name: string; blob: Blob }

/** Render each PDF page to a PNG at ~300 dpi (what OCR likes). */
export async function pdfPages(f: File, onPage: (done: number, total: number) => void): Promise<PageSrc[]> {
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist');
  if (!GlobalWorkerOptions.workerSrc) GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
  const doc = await getDocument({ data: new Uint8Array(await f.arrayBuffer()), standardFontDataUrl: '/pdfjs/standard_fonts/', cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, isEvalSupported: false }).promise;
  const out: PageSrc[] = [];
  const n = Math.min(doc.numPages, 50);
  for (let i = 1; i <= n; i++) {
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(300 / 72, 4000 / Math.max(base.width, base.height));
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width);
    c.height = Math.round(vp.height);
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas: c } as Parameters<typeof page.render>[0]).promise;
    const blob = await new Promise<Blob>((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('render'))), 'image/png'));
    out.push({ name: `${f.name} · page ${i}`, blob });
    onPage(i, n);
    page.cleanup();
  }
  await doc.destroy();
  return out;
}

export async function loadImage(blob: Blob): Promise<ImageBitmap> {
  try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
  catch {
    const { heicTo } = await import('heic-to/csp');
    return heicTo({ blob, type: 'bitmap' });
  }
}

export async function rotated(blob: Blob, quarterTurns: number): Promise<Blob> {
  const bmp = await loadImage(blob);
  const t = ((quarterTurns % 4) + 4) % 4;
  const c = document.createElement('canvas');
  c.width = t % 2 ? bmp.height : bmp.width;
  c.height = t % 2 ? bmp.width : bmp.height;
  const ctx = c.getContext('2d')!;
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((t * Math.PI) / 2);
  ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
  bmp.close();
  return new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('rotate'))), 'image/png'));
}
