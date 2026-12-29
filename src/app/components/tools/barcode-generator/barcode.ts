/** Barcodes and sheets of labels. The drawing itself is done by bwip-js, loaded when first needed. */
import type { PDFPage } from 'pdf-lib';
import { PdfText } from '../shared/pdf-text';

export type Kind = 'code128' | 'ean13' | 'upca' | 'ean8' | 'code39' | 'itf14' | 'gs1-128' | 'datamatrix';
export const KINDS: { id: Kind; label: string; about: string; sample: string }[] = [
  { id: 'code128', label: 'Code 128', about: 'Letters and numbers of any length. Best for your own stock, orders and parcels.', sample: 'ORD-24017' },
  { id: 'ean13', label: 'EAN-13', about: 'Products in shops worldwide. 12 digits, and the 13th is worked out.', sample: '590123412345' },
  { id: 'upca', label: 'UPC-A', about: 'Products in shops in North America. 11 digits, and the 12th is worked out.', sample: '03600029145' },
  { id: 'ean8', label: 'EAN-8', about: 'Small products. 7 digits, and the 8th is worked out.', sample: '9638507' },
  { id: 'code39', label: 'Code 39', about: 'Capital letters and numbers. For older scanners and badges.', sample: 'ITEM-0042' },
  { id: 'itf14', label: 'ITF-14', about: 'Cartons and outer boxes. 13 digits, and the 14th is worked out.', sample: '1540014128876' },
  { id: 'gs1-128', label: 'GS1-128', about: 'Shipping labels with several facts, each after a number in brackets.', sample: '(01)09521234543213(10)LOT42' },
  { id: 'datamatrix', label: 'Data Matrix', about: 'A small square for tiny labels and parts.', sample: 'PART-0042-A' },
];
const LENGTH: Partial<Record<Kind, number>> = { ean13: 13, upca: 12, ean8: 8, itf14: 14 };
export const isRetail = (k: Kind) => k in LENGTH;

/** The last digit of a product number, which guards against typing mistakes. */
export function checkDigit(digits: string): number {
  const sum = [...digits].reverse().reduce((n, d, i) => n + +d * (i % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10;
}

/** The value as it goes into the barcode, or what is wrong with it in plain words. */
export function clean(kind: Kind, raw: string): { value: string } | { error: string } {
  const s = raw.trim(), full = LENGTH[kind];
  if (!s) return { error: 'Type what the barcode should say.' };
  if (full) {
    const d = s.replace(/[\s-]/g, '');
    if (/\D/.test(d)) return { error: 'This kind can only hold digits. For letters, use Code 128.' };
    if (d.length !== full && d.length !== full - 1) return { error: `This kind needs ${full - 1} or ${full} digits; this has ${d.length}.` };
    const want = checkDigit(d.slice(0, full - 1));
    if (d.length === full && +d[full - 1] !== want) return { error: `The last digit should be ${want}. Check the number for a typing mistake.` };
    return { value: d.slice(0, full - 1) + want };
  }
  if (kind === 'code39') return /^[0-9A-Z \-.$/+%]+$/.test(s.toUpperCase()) ? { value: s.toUpperCase() } : { error: 'This kind can hold only A to Z, digits, spaces and - . $ / + %' };
  if (kind === 'gs1-128') return /^(\(\d{2,4}\)[^()]+)+$/.test(s) ? { value: s } : { error: 'Start each part with its number in brackets, such as (01)09521234543213(10)LOT42.' };
  if (/[^\x20-\x7e]/.test(s)) return { error: 'Barcodes hold plain letters without accents, digits and signs. For other text, use a QR code.' };
  if (s.length > (kind === 'datamatrix' ? 300 : 60)) return { error: 'That is too long for a barcode that scans well. Use a QR code.' };
  return { value: s };
}

/**
 * Excel drops the zeros at the front of product numbers. This gives the length to fill a whole column back up to:
 * with the last (check) digit when every number then proves right, and without it otherwise.
 */
export function fullLength(kind: Kind, values: string[]): number {
  const full = LENGTH[kind], digits = values.filter(v => /^\d+$/.test(v));
  if (!full || !digits.length) return 0;
  return digits.every(v => v.length <= full && (p => +p[full - 1] === checkDigit(p.slice(0, -1)))(v.padStart(full, '0'))) ? full : full - 1;
}

export interface Look { height: number; text: boolean }
export interface Drawing { svg: string; width: number; height: number; paths: { d: string; line: number }[] }

/** Lines and shapes, sized in the narrowest bar = 1 (or 2 when bars have half steps). `value` must come from clean(). */
export async function draw(kind: Kind, value: string, look: Look): Promise<Drawing> {
  const { toSVG } = await import('bwip-js/browser');
  const square = kind === 'datamatrix';
  let svg: string;
  try {
    svg = toSVG({ bcid: kind, text: value, scale: square ? 4 : 2, ...(square ? {} : { height: look.height }), includetext: look.text && !square, textxalign: 'center', ...(kind in LENGTH ? {} : { textyoffset: -2 }), backgroundcolor: 'FFFFFF', paddingwidth: square ? 2 : 10, paddingheight: 2 });
  } catch (e) {
    const m = String((e as Error)?.message ?? e).replace(/^.*?#\d+:\s*/, '');
    throw new Error(m || 'This can\'t be made into a barcode.');
  }
  const [, w, h] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)!;
  // The first path is the white background when it has a white fill.
  const paths = [...svg.matchAll(/<path ([^>]*?)\/?>/g)].map(m => ({ d: /\bd="([^"]*)"/.exec(m[1])?.[1] ?? '', line: +(/stroke-width="([\d.]+)"/.exec(m[1])?.[1] ?? 0), white: /fill="#?f{3,6}"/i.test(m[1]) }));
  return { svg, width: +w, height: +h, paths: paths.filter(p => p.d && !p.white) };
}

/** `wide`: width in pixels. */
export async function png(d: Drawing, wide: number): Promise<Blob> {
  // Whole pixels for every bar, so edges stay sharp.
  const z = Math.max(1, Math.round(wide / d.width)), c = document.createElement('canvas'), g = c.getContext('2d')!;
  c.width = Math.round(d.width * z); c.height = Math.round(d.height * z);
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.scale(z, z); g.fillStyle = g.strokeStyle = '#000';
  for (const p of d.paths) { const path = new Path2D(p.d); if (p.line) { g.lineWidth = p.line; g.stroke(path); } else g.fill(path); }
  return new Promise((ok, bad) => c.toBlob(b => (b ? ok(b) : bad(new Error('The picture is too big.'))), 'image/png'));
}

// ── Label sheets ─────────────────────────────────────────────────────────────

/** Sizes in millimeters. */
export interface Paper { id: string; label: string; page: [number, number]; cols: number; rows: number; w: number; h: number; left: number; top: number; gap: number }
const A4: [number, number] = [210, 297], US: [number, number] = [215.9, 279.4];
export const PAPERS: Paper[] = [
  { id: 'a4-24', label: 'A4, 24 labels (70 × 37 mm)', page: A4, cols: 3, rows: 8, w: 70, h: 37, left: 0, top: 0.5, gap: 0 },
  { id: 'a4-21', label: 'A4, 21 labels (63.5 × 38.1 mm)', page: A4, cols: 3, rows: 7, w: 63.5, h: 38.1, left: 7.25, top: 15.15, gap: 2.5 },
  { id: 'a4-40', label: 'A4, 40 labels (52.5 × 29.7 mm)', page: A4, cols: 4, rows: 10, w: 52.5, h: 29.7, left: 0, top: 0, gap: 0 },
  { id: 'a4-65', label: 'A4, 65 labels (38.1 × 21.2 mm)', page: A4, cols: 5, rows: 13, w: 38.1, h: 21.2, left: 4.75, top: 10.7, gap: 2.5 },
  { id: 'us-30', label: 'Letter, 30 labels (2⅝ × 1 in)', page: US, cols: 3, rows: 10, w: 66.675, h: 25.4, left: 4.76, top: 12.7, gap: 3.175 },
  { id: 'us-20', label: 'Letter, 20 labels (4 × 1 in)', page: US, cols: 2, rows: 10, w: 101.6, h: 25.4, left: 3.97, top: 12.7, gap: 4.76 },
  { id: 'us-80', label: 'Letter, 80 labels (1¾ × ½ in)', page: US, cols: 4, rows: 20, w: 44.45, h: 12.7, left: 7.14, top: 12.7, gap: 7.94 },
  { id: 'roll-50', label: 'Label printer, 50 × 25 mm', page: [50, 25], cols: 1, rows: 1, w: 50, h: 25, left: 0, top: 0, gap: 0 },
  { id: 'roll-57', label: 'Label printer, 57 × 32 mm', page: [57, 32], cols: 1, rows: 1, w: 57, h: 32, left: 0, top: 0, gap: 0 },
  { id: 'roll-100', label: 'Label printer, 100 × 50 mm', page: [100, 50], cols: 1, rows: 1, w: 100, h: 50, left: 0, top: 0, gap: 0 },
];
export interface Label { value: string; above: string; below: string }

/** A ready-to-print PDF. Bars are drawn as lines, not pictures, so they stay sharp on any printer. `skip` = labels already used on the first sheet. */
export async function labelPdf(labels: Label[], kind: Kind, paper: Paper, text: boolean, skip: number, step: (n: number) => Promise<void>): Promise<Uint8Array> {
  const { PDFDocument, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create(), pen = await PdfText.on(doc), mm = 72 / 25.4, per = paper.cols * paper.rows, black = rgb(0, 0, 0);
  doc.setTitle('Barcode labels');
  const [pw, ph] = [paper.page[0] * mm, paper.page[1] * mm], w = paper.w * mm, h = paper.h * mm;
  const pad = Math.min(8, h * 0.08), size = Math.max(5, Math.min(9, h * 0.1)), cache = new Map<string, Drawing>();
  let page: PDFPage | null = null, sheet = -1;
  for (const [i, l] of labels.entries()) {
    if (i % 50 === 0) await step(i);
    const at = i + skip, s = Math.floor(at / per), k = at % per;
    if (!page || s !== sheet) { page = doc.addPage([pw, ph]); sheet = s; }
    const x = (paper.left + (k % paper.cols) * (paper.w + paper.gap)) * mm, y = ph - (paper.top + Math.floor(k / paper.cols) * paper.h) * mm;
    const style = { size, color: '#000000', align: 'center' as const }, line = size * 1.25;
    const roomW = w - 2 * pad, roomH = h - 2 * pad - (l.above ? line : 0) - (l.below ? line : 0);
    const first = cache.get(l.value) ?? await draw(kind, l.value, { height: 10, text });
    let d = first;
    if (kind !== 'datamatrix' && !cache.has(l.value)) {
      // Make the bars as tall as the space allows, between a third and all of the usual shape.
      const want = (roomH / roomW) * first.width, bars = Math.min(30, Math.max(4, 10 + (want - first.height) / (2 * 2.835)));
      d = await draw(kind, l.value, { height: bars, text });
    }
    cache.set(l.value, d);
    const z = Math.min(roomW / d.width, roomH / d.height), dw = d.width * z, dh = d.height * z;
    const block = dh + (l.above ? line : 0) + (l.below ? line : 0);
    let top = y - (h - block) / 2;
    if (l.above) { await pen.draw(page, pen.fit(l.above, roomW, style), x + w / 2, top - size, { ...style, bold: true }); top -= line; }
    for (const p of d.paths) page.drawSvgPath(p.d, { x: x + (w - dw) / 2, y: top, scale: z, ...(p.line ? { borderColor: black, borderWidth: p.line } : { color: black }) });
    if (l.below) await pen.draw(page, pen.fit(l.below, roomW, style), x + w / 2, top - dh - size, style);
  }
  return doc.save();
}
