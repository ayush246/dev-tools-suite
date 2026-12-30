/** List cleaning and two-list matching. Pure functions, no DOM. */
import { maxOf } from '../../../lib/values';

export type CaseMode = 'none' | 'title' | 'sentence' | 'upper' | 'lower';
export type SortMode = 'none' | 'az' | 'za' | 'num' | 'len';
export type Extract = 'none' | 'emails' | 'phones' | 'numbers' | 'urls';

export interface CleanOpts {
  trim: boolean;
  removeEmpty: boolean;
  dedupe: boolean;
  ignoreCase: boolean;
  stripBullets: boolean;
  caseMode: CaseMode;
  sort: SortMode;
  extract: Extract;
  splitCommas: boolean;
}

export interface CleanResult {
  items: string[];
  input: number;
  emptyRemoved: number;
  dupesRemoved: number;
  dupes: { value: string; count: number }[];
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// 7+ digits with optional + and separators; trimmed of trailing separators afterwards.
const PHONE = /\+?\d[\d\s().-]{6,}\d/g;
// The dashes in 2026-12-29 are not minus signs.
const NUMBER = /(?:(?<![\w)])-)?\d+(?:,\d{2,3})*(?:\.\d+)?/g;
const URL_RE = /\bhttps?:\/\/[^\s<>"')\]]+/gi;
const BULLET = /^\s*(?:[-*•·▪◦‣>]+|\(?\d{1,4}[.)\]:]|\(?[a-zA-Z][.)]|\d{1,4}\s*-)\s+/;

export const splitLines = (text: string) => text.split(/\r\n|\r|\n/);

const smallWords = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'via']);
export function caseOf(s: string, mode: CaseMode): string {
  switch (mode) {
    case 'upper': return s.toLocaleUpperCase();
    case 'lower': return s.toLocaleLowerCase();
    case 'sentence': { const l = s.toLocaleLowerCase(); return l.replace(/\p{L}/u, c => c.toLocaleUpperCase()); }
    case 'title':
      return s.toLocaleLowerCase().replace(/[\p{L}\p{N}][\p{L}\p{N}'’]*/gu, (w, i: number) =>
        i > 0 && smallWords.has(w) ? w : w[0].toLocaleUpperCase() + w.slice(1));
    default: return s;
  }
}

export function cleanList(text: string, o: CleanOpts): CleanResult {
  let raw = splitLines(text);
  if (o.splitCommas) raw = raw.flatMap(l => l.split(/[,;]/));
  const input = raw.filter(l => l.trim()).length;
  let items: string[];
  if (o.extract !== 'none') {
    const re = { emails: EMAIL, phones: PHONE, numbers: NUMBER, urls: URL_RE }[o.extract];
    items = raw.flatMap(l => (l.match(re) ?? []).map(m => (o.extract === 'urls' ? m.replace(/[.,;:]+$/, '') : m.trim())));
    if (o.extract === 'emails') items = items.map(e => e.toLowerCase());
  } else {
    items = raw.map(l => {
      let s = l;
      if (o.stripBullets) s = s.replace(BULLET, '');
      if (o.trim) s = s.replace(/[\s\u00a0]+/g, ' ').trim();
      return caseOf(s, o.caseMode);
    });
  }
  const before = items.length;
  if (o.removeEmpty) items = items.filter(s => s.trim() !== '');
  const emptyRemoved = before - items.length;

  const counts = new Map<string, { value: string; count: number }>();
  for (const s of items) {
    if (!s.trim()) continue;
    const k = o.ignoreCase ? s.toLocaleLowerCase() : s;
    const c = counts.get(k);
    if (c) c.count++; else counts.set(k, { value: s, count: 1 });
  }
  const dupes = [...counts.values()].filter(c => c.count > 1).sort((a, b) => b.count - a.count);
  let dupesRemoved = 0;
  if (o.dedupe) {
    const seen = new Set<string>();
    items = items.filter(s => {
      if (!s.trim()) return true;
      const k = o.ignoreCase ? s.toLocaleLowerCase() : s;
      if (seen.has(k)) { dupesRemoved++; return false; }
      seen.add(k);
      return true;
    });
  }
  items = sortItems(items, o.sort);
  return { items, input, emptyRemoved, dupesRemoved, dupes };
}

const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export function sortItems(items: string[], mode: SortMode): string[] {
  if (mode === 'none') return items;
  const a = [...items];
  if (mode === 'az') a.sort(coll.compare);
  else if (mode === 'za') a.sort((x, y) => coll.compare(y, x));
  else if (mode === 'len') a.sort((x, y) => x.length - y.length || coll.compare(x, y));
  else {
    const n = (s: string) => { const m = s.replace(/,/g, '').match(/(?:(?<!\w)-)?\d+(\.\d+)?/); return m ? +m[0] : Infinity; };
    a.sort((x, y) => n(x) - n(y) || coll.compare(x, y));
  }
  return a;
}

// ── Tables (pasted from Excel, CSV, or plain lines) ─────────────────────────

export interface Table { rows: string[][]; cols: number }

/** Pasted text → rows. Excel pastes tab-separated; CSV is detected when most lines have commas and quoting/columns are consistent. */
export function parseTable(text: string): Table {
  const lines = joinQuoted(splitLines(text)).filter(l => l.trim() !== '');
  if (!lines.length) return { rows: [], cols: 0 };
  const tabs = lines.filter(l => l.includes('\t')).length;
  let rows: string[][];
  if (tabs >= lines.length * 0.6) rows = lines.map(l => l.split('\t'));
  else {
    const csv = lines.map(splitCsvLine);
    const widths = csv.map(r => r.length);
    const common = mode(widths);
    rows = common > 1 && widths.filter(w => w === common).length >= lines.length * 0.8 ? csv : lines.map(l => [l]);
  }
  rows = rows.map(r => r.map(c => c.trim()));
  return { rows, cols: maxOf(rows, r => r.length) };
}

/** A quoted cell can hold line breaks: put its lines back together. A quote that never closes is just a quote. */
function joinQuoted(lines: string[]): string[] {
  const open = lines.map(l => /(?:^|[,\t])\s*"/.test(l) && l.split('"').length % 2 === 0), odd = lines.map(l => l.split('"').length % 2 === 0);
  const out: string[] = [];
  let close = 0;
  for (let i = 0; i < lines.length; i++) {
    if (open[i]) {
      if (close <= i) { close = i + 1; while (close < lines.length && !odd[close]) close++; }
      if (close < lines.length) { out.push(lines.slice(i, close + 1).join('\n')); i = close; continue; }
    }
    out.push(lines[i]);
  }
  return out;
}

function mode(a: number[]) {
  const m = new Map<number, number>();
  for (const x of a) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m.entries()].sort((x, y) => y[1] - x[1])[0][0];
}

function splitCsvLine(l: string): string[] {
  const out: string[] = [];
  let cur = '', q = false;
  for (let i = 0; i < l.length; i++) {
    const ch = l[i];
    if (q) {
      if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"' && cur.trim() === '') { q = true; cur = ''; }
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Guess whether the first row is a header: all text, and some later row in a column looks different (numbers / emails). */
export function looksLikeHeader(t: Table): boolean {
  if (t.rows.length < 2) return false;
  const [h, ...rest] = t.rows;
  if (h.some(c => /\d{3,}|@/.test(c))) return false;
  const known = /^(s\.?\s*no\.?|sr\.?\s*no\.?|#|id|name|email|e-?mail|phone|mobile|contact|code|sku|order|product|customer|booking|invoice|amount|date|city|status|employee|emp|vendor|item|qty|quantity|price|total|description)\b/i;
  if (h.some(c => known.test(c))) return true;
  return h.some((c, i) => rest.slice(0, 20).some(r => r[i] && /\d{3,}|@/.test(r[i])));
}

// ── Matching ────────────────────────────────────────────────────────────────

export interface MatchOpts { ignoreCase: boolean; ignoreSpaces: boolean; ignorePunct: boolean; digitsOnly: boolean }

export function keyOf(s: string, o: MatchOpts): string {
  let k = s.normalize('NFKC');
  if (o.digitsOnly) {
    const d = k.replace(/\D/g, '');
    // Phone numbers: compare the last 10 digits so +44 / 0 prefixes still match.
    return d.length > 10 ? d.slice(-10) : d;
  }
  if (o.ignoreCase) k = k.toLocaleLowerCase();
  if (o.ignorePunct) k = k.replace(/[^\p{L}\p{N}\s]/gu, '');
  k = o.ignoreSpaces ? k.replace(/\s+/g, '') : k.replace(/\s+/g, ' ').trim();
  return k;
}

export interface Side { rows: string[][]; header: string[] | null; key: number }

export interface Compared {
  onlyA: string[][];
  onlyB: string[][];
  both: { a: string[]; b: string[] }[];
  fuzzy: { a: string[]; b: string[]; score: number }[];
  dupesA: number;
  dupesB: number;
  blankA: number;
  blankB: number;
  fuzzySkipped: boolean;
}

export function compare(A: Side, B: Side, o: MatchOpts, fuzzy: boolean): Compared {
  const index = (s: Side) => {
    const m = new Map<string, string[]>();
    let dupes = 0, blank = 0;
    for (const r of s.rows) {
      const k = keyOf(r[s.key] ?? '', o);
      if (!k) { blank++; continue; }
      if (m.has(k)) dupes++; else m.set(k, r);
    }
    return { m, dupes, blank };
  };
  const ia = index(A), ib = index(B);
  const onlyA: string[][] = [], onlyB: string[][] = [], both: { a: string[]; b: string[] }[] = [];
  for (const [k, r] of ia.m) { const b = ib.m.get(k); if (b) both.push({ a: r, b }); else onlyA.push(r); }
  for (const [k, r] of ib.m) if (!ia.m.has(k)) onlyB.push(r);

  const fz: Compared['fuzzy'] = [];
  let fuzzySkipped = false;
  if (fuzzy && onlyA.length && onlyB.length) {
    if (onlyA.length * onlyB.length > 4_000_000) fuzzySkipped = true;
    else {
      const loose: MatchOpts = { ignoreCase: true, ignoreSpaces: false, ignorePunct: true, digitsOnly: o.digitsOnly };
      const kb = onlyB.map(r => keyOf(r[B.key] ?? '', loose));
      const usedB = new Set<number>();
      for (const ra of onlyA) {
        const ka = keyOf(ra[A.key] ?? '', loose);
        if (ka.length < 3 || ka.length > 120) continue;
        let best = -1, bestScore = 0;
        for (let j = 0; j < kb.length; j++) {
          if (usedB.has(j) || Math.abs(kb[j].length - ka.length) > Math.max(2, ka.length * 0.25)) continue;
          const sc = similarity(ka, kb[j], bestScore);
          if (sc > bestScore) { bestScore = sc; best = j; }
        }
        if (best >= 0 && bestScore >= 0.8) { usedB.add(best); fz.push({ a: ra, b: onlyB[best], score: bestScore }); }
      }
      fz.sort((x, y) => y.score - x.score);
    }
  }
  return { onlyA, onlyB, both, fuzzy: fz, dupesA: ia.dupes, dupesB: ib.dupes, blankA: ia.blank, blankB: ib.blank, fuzzySkipped };
}

/** 1 − edit distance / longer length; word order ignored as a second try ("Smith Anna" ≈ "Anna Smith"). */
export function similarity(a: string, b: string, floor = 0): number {
  if (a === b) return 1;
  const direct = 1 - lev(a, b) / Math.max(a.length, b.length);
  if (direct >= 0.99 || !a.includes(' ')) return direct;
  const sa = a.split(' ').sort().join(' '), sb = b.split(' ').sort().join(' ');
  if (sa === sb) return 0.97;
  return Math.max(direct, floor > direct ? 0 : 1 - lev(sa, sb) / Math.max(sa.length, sb.length));
}

function lev(a: string, b: string): number {
  if (a.length < b.length) [a, b] = [b, a];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

// ── Output ──────────────────────────────────────────────────────────────────

export { safeCsv as toCsv, tsvRows as toTsv } from '../../../lib/csv';
