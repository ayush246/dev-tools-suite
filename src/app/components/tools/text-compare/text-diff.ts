/**
 * Text diff engine for the Text Compare tool.
 *
 * - Myers O((N+M)·D) diff with common prefix/suffix trimming (fast on large, mostly-similar texts).
 * - Line diff → rows for side-by-side / unified views, with word- or character-level highlights
 *   inside changed lines, whitespace-only detection and moved-line detection.
 * - Unified patch (`diff -u` style) export.
 */

// ── Generic sequence diff (Myers) ─────────────────────────────────────────

/** 0 = same (a, b), 1 = delete a, 2 = insert b */
export interface Op { t: 0 | 1 | 2; a: number; b: number; }

const MAX_D = 3000;

export function diffSeq<T>(a: T[], b: T[], eq: (x: T, y: T) => boolean = (x, y) => x === y): { ops: Op[]; approximate: boolean } {
  let pre = 0;
  while (pre < a.length && pre < b.length && eq(a[pre], b[pre])) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && eq(a[a.length - 1 - suf], b[b.length - 1 - suf])) suf++;

  const A = a.slice(pre, a.length - suf), B = b.slice(pre, b.length - suf);
  const core = myers(A, B, eq);
  const ops: Op[] = [];
  for (let i = 0; i < pre; i++) ops.push({ t: 0, a: i, b: i });
  for (const o of core.ops) ops.push({ t: o.t, a: o.a + pre, b: o.b + pre });
  for (let i = 0; i < suf; i++) ops.push({ t: 0, a: a.length - suf + i, b: b.length - suf + i });
  return { ops, approximate: core.approximate };
}

function myers<T>(A: T[], B: T[], eq: (x: T, y: T) => boolean): { ops: Op[]; approximate: boolean } {
  const N = A.length, M = B.length;
  const allDel = () => A.map((_, i) => ({ t: 1 as const, a: i, b: -1 }));
  const allIns = () => B.map((_, j) => ({ t: 2 as const, a: -1, b: j }));
  if (N === 0) return { ops: allIns(), approximate: false };
  if (M === 0) return { ops: allDel(), approximate: false };

  const max = N + M;
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  // trace[d] = snapshot of v[k] for k ∈ [-(d+1), d+1] taken at the start of round d
  const trace: Int32Array[] = [];

  for (let d = 0; d <= max; d++) {
    if (d > MAX_D) return { ops: [...allDel(), ...allIns()], approximate: true };
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < N && y < M && eq(A[x], B[y])) { x++; y++; }
      v[off + k] = x;
      if (x >= N && y >= M) return { ops: backtrack(trace, N, M), approximate: false };
    }
  }
  return { ops: [...allDel(), ...allIns()], approximate: true };
}

function backtrack(trace: Int32Array[], N: number, M: number): Op[] {
  const out: Op[] = [];
  let x = N, y = M;
  for (let d = trace.length - 1; d >= 0; d--) {
    const snap = trace[d];
    const at = (k: number) => snap[k + d + 1];
    const k = x - y;
    const prevK = (k === -d || (k !== d && at(k - 1) < at(k + 1))) ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : at(prevK);
    const prevY = d === 0 ? 0 : prevX - prevK;
    while (x > prevX && y > prevY) { out.push({ t: 0, a: x - 1, b: y - 1 }); x--; y--; }
    if (d > 0) {
      if (x === prevX) out.push({ t: 2, a: -1, b: y - 1 });
      else out.push({ t: 1, a: x - 1, b: -1 });
    }
    x = prevX; y = prevY;
  }
  return out.reverse();
}

// ── Line diff → rows ─────────────────────────────────────────────────────

export type Granularity = 'word' | 'char';

export interface DiffOptions {
  ignoreCase: boolean;
  ignoreWhitespace: boolean;
  ignoreBlank: boolean;
  sortLines: boolean;
  granularity: Granularity;
}

/** A run of text inside a line; `ch` = part of the change. */
export interface Seg { text: string; ch: boolean; }

export type RowKind = 'same' | 'changed' | 'removed' | 'added' | 'moved';

export interface Row {
  kind: RowKind;
  aNo?: number;
  bNo?: number;
  aText?: string;
  bText?: string;
  a?: Seg[];
  b?: Seg[];
  /** Changed only by whitespace. */
  wsOnly?: boolean;
  /** Changed only by letter case. */
  caseOnly?: boolean;
  /** For moved rows: the line number on the other side. */
  movedTo?: number;
  movedFrom?: number;
}

export interface DiffStats {
  same: number; changed: number; removed: number; added: number; moved: number;
  wordsAdded: number; wordsRemoved: number;
  wsOnly: number; caseOnly: number;
  similarity: number;
}

export interface DiffResult { rows: Row[]; stats: DiffStats; approximate: boolean; }

interface Line { text: string; no: number; key: string; }

const WORD_RE = /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;
const tokenize = (s: string, g: Granularity) => (g === 'char' ? Array.from(s) : s.match(WORD_RE) ?? []);
const isWord = (s: string) => /[\p{L}\p{N}]/u.test(s);

export function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Diff two lines at word/char level. Returns segments for both sides plus a 0–1 similarity. */
export function inlineDiff(a: string, b: string, opt: DiffOptions): { a: Seg[]; b: Seg[]; sim: number; sameChars: number } {
  const ta = tokenize(a, opt.granularity), tb = tokenize(b, opt.granularity);
  const norm = (s: string) => {
    let r = opt.ignoreCase ? s.toLowerCase() : s;
    if (opt.ignoreWhitespace && /^\s+$/.test(r)) r = ' ';
    return r;
  };
  const { ops } = diffSeq(ta.map(norm), tb.map(norm));
  const A: Seg[] = [], B: Seg[] = [];
  const push = (arr: Seg[], text: string, ch: boolean) => {
    const last = arr[arr.length - 1];
    if (last && last.ch === ch) last.text += text; else arr.push({ text, ch });
  };
  let same = 0;
  for (const o of ops) {
    if (o.t === 0) { push(A, ta[o.a], false); push(B, tb[o.b], false); same += ta[o.a].length; }
    else if (o.t === 1) push(A, ta[o.a], true);
    else push(B, tb[o.b], true);
  }
  const total = a.length + b.length;
  return { a: A, b: B, sim: total ? (2 * same) / total : 1, sameChars: same };
}

export function computeDiff(textA: string, textB: string, opt: DiffOptions): DiffResult {
  const keyOf = (s: string) => {
    let k = opt.ignoreWhitespace ? s.trim().replace(/\s+/g, ' ') : s;
    if (opt.ignoreCase) k = k.toLowerCase();
    return k;
  };
  const prep = (text: string): Line[] => {
    let lines = splitLines(text).map((t, i) => ({ text: t, no: i + 1, key: keyOf(t) }));
    if (opt.ignoreBlank) lines = lines.filter(l => l.text.trim() !== '');
    if (opt.sortLines) lines = [...lines].sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
    return lines;
  };
  const LA = prep(textA), LB = prep(textB);

  // Intern keys to ints for a fast comparison.
  const ids = new Map<string, number>();
  const id = (k: string) => { let v = ids.get(k); if (v === undefined) { v = ids.size; ids.set(k, v); } return v; };
  const { ops, approximate } = diffSeq(LA.map(l => id(l.key)), LB.map(l => id(l.key)));

  const rows: Row[] = [];
  let sameChars = 0;

  const flush = (dels: Line[], ins: Line[]) => {
    const n = Math.min(dels.length, ins.length);
    for (let i = 0; i < n; i++) {
      const a = dels[i], b = ins[i];
      const d = inlineDiff(a.text, b.text, opt);
      const strip = (s: string) => s.replace(/\s+/g, '');
      const wsOnly = strip(a.text) === strip(b.text);
      const caseOnly = !wsOnly && a.text.toLowerCase() === b.text.toLowerCase();
      if (d.sim >= 0.35 || wsOnly || caseOnly) {
        rows.push({ kind: 'changed', aNo: a.no, bNo: b.no, aText: a.text, bText: b.text, a: d.a, b: d.b, wsOnly, caseOnly });
        sameChars += d.sameChars;
      } else {
        rows.push({ kind: 'changed', aNo: a.no, bNo: b.no, aText: a.text, bText: b.text,
          a: [{ text: a.text, ch: true }], b: [{ text: b.text, ch: true }] });
      }
    }
    for (let i = n; i < dels.length; i++) rows.push({ kind: 'removed', aNo: dels[i].no, aText: dels[i].text, a: [{ text: dels[i].text, ch: true }] });
    for (let i = n; i < ins.length; i++) rows.push({ kind: 'added', bNo: ins[i].no, bText: ins[i].text, b: [{ text: ins[i].text, ch: true }] });
  };

  let dels: Line[] = [], ins: Line[] = [];
  for (const o of ops) {
    if (o.t === 0) {
      if (dels.length || ins.length) { flush(dels, ins); dels = []; ins = []; }
      const a = LA[o.a], b = LB[o.b];
      rows.push({ kind: 'same', aNo: a.no, bNo: b.no, aText: a.text, bText: b.text, a: [{ text: a.text, ch: false }], b: [{ text: b.text, ch: false }] });
      sameChars += a.text.length;
    } else if (o.t === 1) dels.push(LA[o.a]);
    else ins.push(LB[o.b]);
  }
  flush(dels, ins);

  // Moved lines: a whole line removed in one place and added unchanged elsewhere.
  if (!opt.sortLines) {
    const addedByKey = new Map<string, Row[]>();
    for (const r of rows) if (r.kind === 'added') {
      const k = keyOf(r.bText!);
      if (k.trim().length < 4) continue;
      addedByKey.set(k, [...(addedByKey.get(k) ?? []), r]);
    }
    for (const r of rows) if (r.kind === 'removed') {
      const list = addedByKey.get(keyOf(r.aText!));
      const target = list?.shift();
      if (target) {
        r.kind = 'moved'; r.movedTo = target.bNo; r.a = [{ text: r.aText!, ch: false }];
        target.kind = 'moved'; target.movedFrom = r.aNo; target.b = [{ text: target.bText!, ch: false }];
        sameChars += r.aText!.length;
      }
    }
  }

  const stats: DiffStats = { same: 0, changed: 0, removed: 0, added: 0, moved: 0, wordsAdded: 0, wordsRemoved: 0, wsOnly: 0, caseOnly: 0, similarity: 100 };
  for (const r of rows) {
    if (r.kind === 'moved') { if (r.aNo != null) stats.moved++; continue; }
    stats[r.kind]++;
    if (r.wsOnly) stats.wsOnly++;
    if (r.caseOnly) stats.caseOnly++;
    if (r.kind !== 'same') {
      for (const s of r.a ?? []) if (s.ch) stats.wordsRemoved += (s.text.match(WORD_RE) ?? []).filter(isWord).length;
      for (const s of r.b ?? []) if (s.ch) stats.wordsAdded += (s.text.match(WORD_RE) ?? []).filter(isWord).length;
    }
  }
  const totalA = LA.reduce((n, l) => n + l.text.length, 0), totalB = LB.reduce((n, l) => n + l.text.length, 0);
  stats.similarity = totalA + totalB === 0 ? 100 : Math.min(100, Math.round((200 * sameChars) / (totalA + totalB)));
  if (rows.every(r => r.kind === 'same')) stats.similarity = 100;
  else stats.similarity = Math.min(99, stats.similarity); // never report 100% when something changed

  return { rows, stats, approximate };
}

// ── Unified patch export ─────────────────────────────────────────────────

export function unifiedPatch(rows: Row[], nameA = 'original', nameB = 'changed', context = 3): string {
  type E = { op: ' ' | '-' | '+'; text: string; aNo?: number; bNo?: number };
  const entries: E[] = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].kind === 'same') { const r = rows[i++]; entries.push({ op: ' ', text: r.aText!, aNo: r.aNo, bNo: r.bNo }); continue; }
    const block: Row[] = [];
    while (i < rows.length && rows[i].kind !== 'same') block.push(rows[i++]);
    for (const r of block) if (r.aNo != null) entries.push({ op: '-', text: r.aText!, aNo: r.aNo });
    for (const r of block) if (r.bNo != null) entries.push({ op: '+', text: r.bText!, bNo: r.bNo });
  }

  const changes = entries.map((e, k) => (e.op !== ' ' ? k : -1)).filter(k => k >= 0);
  if (!changes.length) return '';

  const out = [`--- ${nameA}`, `+++ ${nameB}`];
  let h = 0;
  while (h < changes.length) {
    let start = Math.max(0, changes[h] - context);
    let endChange = changes[h];
    while (h + 1 < changes.length && changes[h + 1] - endChange <= 2 * context) endChange = changes[++h];
    const end = Math.min(entries.length, endChange + context + 1);
    h++;
    const slice = entries.slice(start, end);
    const aLines = slice.filter(e => e.op !== '+'), bLines = slice.filter(e => e.op !== '-');
    const lastBefore = (key: 'aNo' | 'bNo') => { for (let k = start - 1; k >= 0; k--) if (entries[k][key] != null) return entries[k][key]!; return 0; };
    const aStart = aLines.length ? aLines[0].aNo! : lastBefore('aNo');
    const bStart = bLines.length ? bLines[0].bNo! : lastBefore('bNo');
    out.push(`@@ -${aStart}${aLines.length === 1 ? '' : ',' + aLines.length} +${bStart}${bLines.length === 1 ? '' : ',' + bLines.length} @@`);
    for (const e of slice) out.push(e.op + e.text);
    start = end;
  }
  return out.join('\n') + '\n';
}

// ── Insights about the raw inputs ────────────────────────────────────────

const INVISIBLE_RE = /[\u00A0\u00AD\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

export function lineEnding(text: string): 'CRLF' | 'LF' | 'CR' | 'Mixed' | 'None' {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/(?<!\r)\n/g) ?? []).length;
  const cr = (text.match(/\r(?!\n)/g) ?? []).length;
  const kinds = [crlf && 'CRLF', lf && 'LF', cr && 'CR'].filter(Boolean) as ('CRLF' | 'LF' | 'CR')[];
  return kinds.length === 0 ? 'None' : kinds.length > 1 ? 'Mixed' : kinds[0];
}

export function invisibleChars(text: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const ch of text.match(INVISIBLE_RE) ?? []) {
    const code = 'U+' + ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');
    m.set(code, (m.get(code) ?? 0) + 1);
  }
  return m;
}

const INVISIBLE_NAMES: Record<string, string> = {
  'U+00A0': 'NBSP', 'U+00AD': 'SHY', 'U+200B': 'ZWSP', 'U+200C': 'ZWNJ', 'U+200D': 'ZWJ', 'U+200E': 'LRM', 'U+200F': 'RLM',
  'U+2060': 'WJ', 'U+FEFF': 'BOM', 'U+202E': 'RLO', 'U+202D': 'LRO', 'U+2028': 'LS', 'U+2029': 'PS',
};
export const invisibleName = (code: string) => INVISIBLE_NAMES[code] ?? code;

const FRIENDLY: Record<string, string> = {
  'U+00A0': 'hidden space', 'U+202F': 'hidden space', 'U+200B': 'invisible space', 'U+FEFF': 'invisible mark', 'U+00AD': 'soft hyphen',
};

/** Make whitespace and invisible characters visible for display, with plain names. */
export function revealText(s: string, showWs: boolean): string {
  let r = s.replace(INVISIBLE_RE, ch => `⟨${FRIENDLY['U+' + ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')] ?? 'hidden character'}⟩`);
  if (showWs) r = r.replace(/\t/g, '→   ').replace(/ /g, '·');
  return r;
}
