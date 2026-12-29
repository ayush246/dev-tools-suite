import { PATTERNS } from '../data-masker/detectors';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';

/**
 * All mark coordinates are in PDF user space of the page they sit on (points, y up),
 * exactly what pdf-lib draws in — so export needs no conversion and rotation is free.
 */
export type Tool = 'select' | 'text' | 'edit' | 'erase' | 'highlight' | 'draw' | 'sign' | 'redact';

export interface Source {
  id: string;
  name: string;
  bytes: Uint8Array;
  doc: PDFDocumentProxy;
  hasForm: boolean;
}

export interface PageItem {
  id: string;
  src: string;
  index: number;          // 0-based page index in the source
  base: number;           // the page's own /Rotate
  rot: number;            // extra rotation added here (0/90/180/270)
  view: [number, number, number, number]; // pdf.js page.view (crop ∩ media box)
}

interface MarkBase { id: string; page: string }
export type FontFace = 'sans' | 'serif' | 'mono';
export type Align = 'left' | 'center' | 'right';
export interface TextMark extends MarkBase {
  kind: 'text'; x: number; y: number; size: number; color: string; text: string; rot: number;
  font?: FontFace; bold?: boolean; italic?: boolean; underline?: boolean; align?: Align;
}
/** The look of a text mark, as copied by "Match text" and kept as the Add text default. */
export interface TextStyle { color: string; size: number; font: FontFace; bold: boolean; italic: boolean; underline: boolean; align: Align }
/** highlight: translucent; redact: black, burned in on save; erase: opaque cover in the page's colour. */
export interface RectMark extends MarkBase { kind: 'highlight' | 'redact' | 'erase'; x: number; y: number; w: number; h: number; color: string }
export interface InkMark extends MarkBase { kind: 'ink'; strokes: number[][]; color: string; width: number; sign?: boolean }
export type Mark = TextMark | RectMark | InkMark;

export type Box = [number, number, number, number]; // x0, y0, x1, y1 (normalised)

export const total = (p: PageItem) => (p.base + p.rot) % 360;

export const uid = () => Math.random().toString(36).slice(2, 10);

/** Page size in points as displayed (after rotation). */
export function displaySize(p: PageItem): [number, number] {
  const w = p.view[2] - p.view[0], h = p.view[3] - p.view[1];
  return total(p) % 180 ? [h, w] : [w, h];
}

// ── Text measuring (display and export use the same Helvetica metrics closely enough) ──

export const FONT_CSS: Record<FontFace, string> = {
  sans: 'Helvetica, Arial, sans-serif',
  serif: '"Times New Roman", Times, serif',
  mono: '"Courier New", Courier, monospace',
};
export const fontCss = (m: TextMark) => FONT_CSS[m.font ?? 'sans'];

/** Left offset of each line inside the block (local frame), for centre / right alignment. */
export const lineW = (m: TextMark, l: string) => measure(l, m.size, fontCss(m), m.bold, m.italic);

export function lineOffsets(m: TextMark, width = (l: string) => lineW(m, l)): number[] {
  const ws = m.text.split('\n').map(width);
  const W = Math.max(4, ...ws);
  const f = m.align === 'center' ? 0.5 : m.align === 'right' ? 1 : 0;
  return ws.map(w => (W - w) * f);
}

let ctx: CanvasRenderingContext2D | null = null;
export function measure(text: string, size: number, family = FONT_CSS.sans, bold = false, italic = false): number {
  ctx ??= document.createElement('canvas').getContext('2d');
  if (!ctx) return text.length * size * 0.5;
  ctx.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${size}px ${family}`;
  return ctx.measureText(text).width;
}

export const LINE = 1.2;
export const ASCENT = 0.8;
export const DESCENT = 0.25;

/** Axis-aligned box of a mark in PDF space. */
export function markBox(m: Mark): Box {
  if (m.kind === 'ink') {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of m.strokes) for (let i = 0; i < s.length; i += 2) {
      x0 = Math.min(x0, s[i]); x1 = Math.max(x1, s[i]); y0 = Math.min(y0, s[i + 1]); y1 = Math.max(y1, s[i + 1]);
    }
    const pad = m.width / 2;
    return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
  }
  if (m.kind !== 'text') return [m.x, m.y, m.x + m.w, m.y + m.h];
  const lines = m.text.split('\n');
  const w = Math.max(4, ...lines.map(l => lineW(m, l)));
  // Local frame: x right, y up, origin at the first baseline.
  const local: [number, number][] = [[0, m.size * ASCENT], [w, m.size * ASCENT], [0, -m.size * DESCENT - (lines.length - 1) * m.size * LINE], [w, -m.size * DESCENT - (lines.length - 1) * m.size * LINE]];
  const r = (m.rot * Math.PI) / 180, c = Math.round(Math.cos(r)), s = Math.round(Math.sin(r));
  const pts = local.map(([x, y]) => [m.x + x * c - y * s, m.y + x * s + y * c]);
  return [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
}

export function moveMark(m: Mark, dx: number, dy: number) {
  if (m.kind === 'ink') m.strokes = m.strokes.map(s => s.map((v, i) => v + (i % 2 ? dy : dx)));
  else { m.x += dx; m.y += dy; }
}

/** Uniform scale about a point (rotation-safe because it is uniform). */
export function scaleInk(m: InkMark, k: number, ox: number, oy: number) {
  m.strokes = m.strokes.map(s => s.map((v, i) => (i % 2 ? oy + (v - oy) * k : ox + (v - ox) * k)));
  m.width = Math.max(0.5, m.width * k);
}

export const cloneMark = (m: Mark): Mark => (m.kind === 'ink' ? { ...m, strokes: m.strokes.map(s => s.slice()) } : { ...m });

// ── Text content (for snapping highlights/redactions and Find & redact) ────────

export interface TextRun { str: string; x: number; y: number; w: number; h: number; family: string; font: string }
export interface PageText { runs: TextRun[]; text: string; starts: number[] }

/** Horizontal text runs of a page in PDF space; rotated runs are skipped. */
export async function pageText(page: PDFPageProxy): Promise<PageText> {
  const tc = await page.getTextContent();
  const runs: TextRun[] = [];
  const parts: string[] = [];
  const starts: number[] = [];
  let len = 0;
  for (const it of tc.items) {
    if (!('str' in it)) continue;
    const [a, b, c, d, e, f] = it.transform as number[];
    if (Math.abs(b) > 0.01 || Math.abs(c) > 0.01 || a <= 0 || !it.str) {
      if ('hasEOL' in it && it.hasEOL) { parts.push('\n'); len += 1; }
      continue;
    }
    const family = (tc.styles[it.fontName]?.fontFamily as string) || 'sans-serif';
    runs.push({ str: it.str, x: e, y: f, w: it.width, h: Math.abs(d) || it.height, family, font: it.fontName });
    starts.push(len);
    const sep = it.hasEOL ? '\n' : '';
    parts.push(it.str + sep);
    len += it.str.length + sep.length;
  }
  return { runs, text: parts.join(''), starts };
}

/** PDF-space box of characters [from, to) inside one run, measured proportionally. */
export function runBox(r: TextRun, from: number, to: number): Box {
  const full = measure(r.str, 100, r.family) || 1;
  const x0 = r.x + (measure(r.str.slice(0, from), 100, r.family) / full) * r.w;
  const x1 = r.x + (measure(r.str.slice(0, to), 100, r.family) / full) * r.w;
  return [x0 - 0.5, r.y - r.h * 0.28, x1 + 0.5, r.y + r.h * 0.95];
}

/** Boxes covering a character range of the page text (may span runs). */
export function rangeBoxes(t: PageText, from: number, to: number): Box[] {
  const out: Box[] = [];
  t.runs.forEach((r, k) => {
    const s = t.starts[k], e = s + r.str.length;
    const a = Math.max(from, s), b = Math.min(to, e);
    if (a < b) out.push(runBox(r, a - s, b - s));
  });
  return out;
}

/** The run under a point, and the word in it (or null). */
export function wordAt(t: PageText, x: number, y: number): { run: TextRun; box: Box; line: Box } | null {
  for (const r of t.runs) {
    const line = runBox(r, 0, r.str.length);
    if (x < line[0] || x > line[2] || y < line[1] || y > line[3]) continue;
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(r.str))) {
      const b = runBox(r, m.index, m.index + m[0].length);
      if (x >= b[0] - 1 && x <= b[2] + 1) return { run: r, box: b, line };
    }
    return { run: r, box: line, line };
  }
  return null;
}

/**
 * The line of text under a point, for "Edit text": the clicked run joined with its neighbours
 * on the same baseline and size, as long as the gaps between them look like word spacing.
 */
export function lineAt(t: PageText, x: number, y: number): { text: string; runs: TextRun[]; box: Box; first: TextRun } | null {
  const hit = wordAt(t, x, y)?.run;
  if (!hit) return null;
  const same = t.runs
    .filter(r => r.str.trim() && Math.abs(r.y - hit.y) < hit.h * 0.2 && Math.abs(r.h - hit.h) < hit.h * 0.15)
    .sort((a, b) => a.x - b.x);
  const i = same.indexOf(hit);
  let a = i, b = i;
  const near = (l: TextRun, r: TextRun) => r.x - (l.x + l.w) < hit.h * 1.6;
  while (a > 0 && near(same[a - 1], same[a])) a--;
  while (b < same.length - 1 && near(same[b], same[b + 1])) b++;
  const runs = same.slice(a, b + 1);
  let text = '';
  runs.forEach((r, k) => {
    if (k) {
      const gap = r.x - (runs[k - 1].x + runs[k - 1].w);
      if (gap > hit.h * 0.15 && !/\s$/.test(text) && !/^\s/.test(r.str)) text += ' ';
    }
    text += r.str;
  });
  const boxes = runs.map(r => runBox(r, 0, r.str.length));
  const box: Box = [Math.min(...boxes.map(q => q[0])) - 1, Math.min(...boxes.map(q => q[1])) - 0.5, Math.max(...boxes.map(q => q[2])) + 1, Math.max(...boxes.map(q => q[3])) + 0.5];
  return { text: text.replace(/\s+$/, ''), runs, box, first: runs[0] };
}

/** Guess serif / mono / sans from a pdf.js font name, then its family. */
export function faceOf(family: string, name = ''): FontFace {
  for (const raw of [name, family]) {
    const s = raw.toLowerCase();
    if (!s) continue;
    if (/mono|courier|consol/.test(s)) return 'mono';
    if (/sans|helvet|arial|roboto|verdana|calibri|segoe|tahoma/.test(s)) return 'sans';
    if (/serif|times|georgia|garamond|cambria|minion|palatino|book/.test(s)) return 'serif';
  }
  return 'sans';
}

/** Boxes for the text on the line through y between x0 and x1 (a horizontal swipe). */
export function lineSpan(t: PageText, x0: number, x1: number, y: number): Box[] {
  const out: Box[] = [];
  for (const r of t.runs) {
    const line = runBox(r, 0, r.str.length);
    if (y < line[1] || y > line[3] || line[2] < x0 || line[0] > x1) continue;
    out.push([Math.max(line[0], x0), line[1], Math.min(line[2], x1), line[3]]);
  }
  return out;
}

// ── Find & redact ────────────────────────────────────────────────────────────

export const FINDERS: { key: string; label: string; re: RegExp }[] = [
  { key: 'email', label: 'Email addresses', re: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g },
  { key: 'phone', label: 'Phone numbers', re: /(?:\+\d{1,3}[\s-]?)?(?:\(?\d{2,5}\)?[\s-]?)?\d{3,5}[\s-]?\d{4,5}\b/g },
  { key: 'card', label: 'Card-like numbers', re: /\b(?:\d[ -]?){12,18}\d\b/g },
  { key: 'iban', label: 'Bank accounts (IBAN)', re: PATTERNS.iban },
  { key: 'natid', label: 'US and UK ID numbers', re: new RegExp(`${PATTERNS.ssn.source}|${PATTERNS.nino.source}`, 'g') },
  { key: 'india', label: 'Indian ID numbers', re: /\b(?:[A-Z]{5}\d{4}[A-Z]|\d{4}[ -]?\d{4}[ -]?\d{4})\b/g },
];

export function findIn(t: PageText, query: string, finder: string): { from: number; to: number; text: string }[] {
  let re: RegExp;
  if (finder) re = new RegExp(FINDERS.find(f => f.key === finder)!.re.source, 'g');
  else if (query.trim()) re = new RegExp(query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'gi');
  else return [];
  const out: { from: number; to: number; text: string }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(t.text))) {
    if (!m[0].length) { re.lastIndex++; continue; }
    if (finder === 'phone' && m[0].replace(/\D/g, '').length < 10) continue;
    out.push({ from: m.index, to: m.index + m[0].length, text: m[0] });
  }
  return out;
}

// ── Colours ──────────────────────────────────────────────────────────────────

export const INK_COLORS = ['#1a1a1a', '#1e5bd6', '#d32f2f', '#2e7d32', '#7b1fa2'];
export const HL_COLORS = ['#ffe94d', '#9be39f', '#8fc8ff', '#ff9ec7'];
