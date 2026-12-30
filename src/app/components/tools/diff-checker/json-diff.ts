/**
 * JSON diff engine for the Diff Checker.
 *
 *  - normalize():   apply comparison options (sort keys, sort arrays, drop ignored keys)
 *  - diffValues():  structural diff → list of changes with JSON paths
 *  - toJsonPatch(): RFC 6902 patch turning A into B
 *  - formatLines(): JSON.stringify(v, null, 2) output, one entry per line, each tagged with its path
 *  - diffLines():   Myers line diff → side-by-side rows with intra-line highlights
 */
import { toJson } from '../../../lib/json';

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type PathSeg = string | number;

export interface DiffOptions {
  ignoreKeyOrder: boolean;
  ignoreArrayOrder: boolean;
  ignoreKeys: Set<string>;
}

type Op = '=' | '-' | '+';

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v: unknown): v is Record<string, Json> => v !== null && typeof v === 'object' && !Array.isArray(v);
const kindOf = (v: Json) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'bigint' ? 'number' : typeof v);

/** JSON with keys sorted at every level: a canonical form for equality and sorting. */
export function stableStringify(v: Json): string {
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  if (isObj(v)) return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
  return toJson(v);
}

export function deepEqual(a: Json, b: Json): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every(k => has(b, k) && deepEqual(a[k], b[k]));
  }
  return false;
}

export function normalize(v: Json, o: DiffOptions): Json {
  if (Array.isArray(v)) {
    const arr = v.map(x => normalize(x, o));
    if (!o.ignoreArrayOrder) return arr;
    return arr
      .map(x => [stableStringify(x), x] as const)
      .sort((p, q) => (p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : 0))
      .map(p => p[1]);
  }
  if (isObj(v)) {
    const keys = Object.keys(v).filter(k => !o.ignoreKeys.has(k));
    if (o.ignoreKeyOrder) keys.sort();
    // Null prototype so a "__proto__" key stays an ordinary property.
    const out: Record<string, Json> = Object.create(null);
    for (const k of keys) out[k] = normalize(v[k], o);
    return out;
  }
  return v;
}

// ── Paths ───────────────────────────────────────────────────────────────────

const IDENT = /^[A-Za-z_$][\w$]*$/;
/** Display form: $.users[3].email, $["odd key"] */
export function pathToString(path: PathSeg[]): string {
  return '$' + path.map(p => (typeof p === 'number' ? `[${p}]` : IDENT.test(p) ? `.${p}` : `[${JSON.stringify(p)}]`)).join('');
}
/** RFC 6901 JSON Pointer: /users/3/email */
export function pathToPointer(path: PathSeg[]): string {
  return path.map(p => '/' + String(p).replace(/~/g, '~0').replace(/\//g, '~1')).join('');
}

// ── Structural diff ─────────────────────────────────────────────────────────

export type ChangeKind = 'added' | 'removed' | 'changed';
export interface Change {
  kind: ChangeKind;
  path: PathSeg[];
  /** Path of the value in A (differs from `path` for array items that moved). */
  pathA: PathSeg[];
  before?: Json;
  after?: Json;
}

/** Positional pairing of two arrays via a Myers diff on canonical element strings. */
export function alignArrays(a: string[], b: string[]): Array<{ op: Op; i: number; j: number }> {
  let i = 0, j = 0;
  return myers(a, b).map(op => (op === '=' ? { op, i: i++, j: j++ } : op === '-' ? { op, i: i++, j } : { op, i, j: j++ }));
}

export function diffValues(a: Json, b: Json, path: PathSeg[] = [], pathA: PathSeg[] = path, out: Change[] = []): Change[] {
  if (a === b) return out;
  const ka = kindOf(a), kb = kindOf(b);

  if (ka === 'object' && kb === 'object') {
    const A = a as Record<string, Json>, B = b as Record<string, Json>;
    for (const k of Object.keys(A)) {
      if (!has(B, k)) out.push({ kind: 'removed', path: [...pathA, k], pathA: [...pathA, k], before: A[k] });
      else diffValues(A[k], B[k], [...path, k], [...pathA, k], out);
    }
    for (const k of Object.keys(B)) if (!has(A, k)) out.push({ kind: 'added', path: [...path, k], pathA: [...pathA, k], after: B[k] });
    return out;
  }

  if (ka === 'array' && kb === 'array') {
    const A = a as Json[], B = b as Json[];
    const ops = alignArrays(A.map(stableStringify), B.map(stableStringify));
    // Walk the alignment; inside each gap pair removed/added items so edits show as "changed".
    let dels: number[] = [], adds: number[] = [];
    const flush = () => {
      const pairs = Math.min(dels.length, adds.length);
      for (let p = 0; p < pairs; p++) diffValues(A[dels[p]], B[adds[p]], [...path, adds[p]], [...pathA, dels[p]], out);
      for (const i of dels.slice(pairs)) out.push({ kind: 'removed', path: [...pathA, i], pathA: [...pathA, i], before: A[i] });
      for (const j of adds.slice(pairs)) out.push({ kind: 'added', path: [...path, j], pathA: [...pathA, j], after: B[j] });
      dels = []; adds = [];
    };
    for (const o of ops) {
      if (o.op === '=') flush();
      else if (o.op === '-') dels.push(o.i);
      else adds.push(o.j);
    }
    flush();
    return out;
  }

  if (ka !== kb || a !== b) out.push({ kind: 'changed', path, pathA, before: a, after: b });
  return out;
}

// ── JSON Patch ──────────────────────────────────────────────────────────────

export interface PatchOp { op: 'add' | 'remove' | 'replace'; path: string; value?: Json }

/** RFC 6902 patch from A to B. Arrays whose length changed are replaced whole, which keeps every op valid. */
export function toJsonPatch(a: Json, b: Json, path: PathSeg[] = [], out: PatchOp[] = []): PatchOp[] {
  if (deepEqual(a, b)) return out;
  if (isObj(a) && isObj(b)) {
    for (const k of Object.keys(a)) if (!has(b, k)) out.push({ op: 'remove', path: pathToPointer([...path, k]) });
    for (const k of Object.keys(b)) {
      if (!has(a, k)) out.push({ op: 'add', path: pathToPointer([...path, k]), value: b[k] });
      else toJsonPatch(a[k], b[k], [...path, k], out);
    }
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    a.forEach((x, i) => toJsonPatch(x, b[i], [...path, i], out));
    return out;
  }
  out.push({ op: 'replace', path: pathToPointer(path), value: b });
  return out;
}

// ── Formatting with paths ───────────────────────────────────────────────────

export interface FLine { text: string; path: string }

/** Same text as JSON.stringify(v, null, 2).split('\n'), with the JSON path each line belongs to. */
export function formatLines(v: Json): FLine[] {
  const out: FLine[] = [];
  const walk = (val: Json, indent: string, prefix: string, path: PathSeg[], comma: string) => {
    const p = pathToString(path);
    if (Array.isArray(val) || isObj(val)) {
      const arr = Array.isArray(val);
      const entries: Array<[PathSeg, Json]> = arr ? (val as Json[]).map((x, i) => [i, x]) : Object.keys(val).map(k => [k, (val as Record<string, Json>)[k]]);
      const [open, close] = arr ? ['[', ']'] : ['{', '}'];
      if (!entries.length) { out.push({ text: `${indent}${prefix}${open}${close}${comma}`, path: p }); return; }
      out.push({ text: `${indent}${prefix}${open}`, path: p });
      entries.forEach(([k, x], i) =>
        walk(x, indent + '  ', arr ? '' : JSON.stringify(k) + ': ', [...path, k], i < entries.length - 1 ? ',' : ''));
      out.push({ text: `${indent}${close}${comma}`, path: p });
    } else {
      out.push({ text: `${indent}${prefix}${toJson(val)}${comma}`, path: p });
    }
  };
  walk(v, '', '', [], '');
  return out;
}

// ── Line diff (Myers) ───────────────────────────────────────────────────────

/**
 * Myers O(ND) diff. Only in-bounds points are ever kept, and for each (d, k) we record
 * where the snake started and which move led there, so backtracking is exact.
 */
function myersCore(a: string[], b: string[]): Op[] | null {
  const n = a.length, m = b.length;
  if (!n) return Array(m).fill('+');
  if (!m) return Array(n).fill('-');
  const max = n + m, off = max, limit = 4000;
  const v = new Int32Array(2 * max + 3).fill(-1); // furthest x on each diagonal k; -1 = unreachable
  const starts: Int32Array[] = []; // starts[d][k + d] = x where the snake began (-1 = unreachable)
  const downs: Uint8Array[] = [];  // downs[d][k + d] = 1 if reached by a down move (insert from b)
  for (let d = 0; d <= max; d++) {
    if (d > limit) return null;
    const st = new Int32Array(2 * d + 1).fill(-1), dn = new Uint8Array(2 * d + 1);
    starts.push(st); downs.push(dn);
    const prev = v.slice(); // frontier of round d - 1
    for (let k = -d; k <= d; k += 2) {
      let x = -1, down = false;
      if (d === 0) x = 0;
      else {
        // Down move from diagonal k+1 keeps x; right move from k-1 adds one to x.
        if (k + 1 <= d - 1 && prev[off + k + 1] >= 0 && prev[off + k + 1] - k <= m) { x = prev[off + k + 1]; down = true; }
        if (k - 1 >= -(d - 1) && prev[off + k - 1] >= 0 && prev[off + k - 1] + 1 <= n && prev[off + k - 1] + 1 > x) { x = prev[off + k - 1] + 1; down = false; }
      }
      if (x < 0 || x - k < 0) { v[off + k] = -1; continue; }
      st[k + d] = x; dn[k + d] = down ? 1 : 0;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      v[off + k] = x;
      if (x === n && y === m) {
        const ops: Op[] = [];
        let cx = n, cy = m;
        for (let dd = d; dd >= 0; dd--) {
          const ck = cx - cy, sx = starts[dd][ck + dd];
          while (cx > sx) { ops.push('='); cx--; cy--; }
          if (dd === 0) break;
          if (downs[dd][ck + dd]) { ops.push('+'); cy--; } else { ops.push('-'); cx--; }
        }
        return ops.reverse();
      }
    }
  }
  return null;
}

function myers(a: string[], b: string[]): Op[] {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const A = a.slice(s, ea), B = b.slice(s, eb);
  const mid = myersCore(A, B) ?? [...Array(A.length).fill('-'), ...Array(B.length).fill('+')];
  return [...Array(s).fill('='), ...mid, ...Array(a.length - ea).fill('=')];
}

export interface Seg { t: string; hl: boolean }
export type RowKind = 'same' | 'add' | 'del' | 'mod';
export interface Row {
  kind: RowKind;
  aNo?: number; bNo?: number;
  aText?: string; bText?: string;
  aPath?: string; bPath?: string;
  aSeg?: Seg[]; bSeg?: Seg[];
  /** Index of the change block this row belongs to (unset for unchanged rows). */
  hunk?: number;
}

/** Highlight what differs between two similar lines (common prefix/suffix kept plain). */
function intraLine(a: string, b: string): [Seg[], Seg[]] | null {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  // Only worth it when the lines are mostly the same.
  if ((p + s) / Math.max(a.length, b.length) < 0.4) return null;
  const segs = (x: string): Seg[] => [
    { t: x.slice(0, p), hl: false },
    { t: x.slice(p, x.length - s), hl: true },
    { t: x.slice(x.length - s), hl: false },
  ].filter(g => g.t);
  return [segs(a), segs(b)];
}

export function diffLines(A: FLine[], B: FLine[]): { rows: Row[]; hunks: number } {
  const ops = myers(A.map(l => l.text), B.map(l => l.text));
  const rows: Row[] = [];
  let i = 0, j = 0, hunk = -1;
  let dels: number[] = [], adds: number[] = [];
  const flush = () => {
    if (!dels.length && !adds.length) return;
    hunk++;
    const n = Math.max(dels.length, adds.length);
    for (let k = 0; k < n; k++) {
      const di = dels[k], ai = adds[k];
      const r: Row = { kind: di !== undefined && ai !== undefined ? 'mod' : di !== undefined ? 'del' : 'add', hunk };
      if (di !== undefined) Object.assign(r, { aNo: di + 1, aText: A[di].text, aPath: A[di].path });
      if (ai !== undefined) Object.assign(r, { bNo: ai + 1, bText: B[ai].text, bPath: B[ai].path });
      if (r.kind === 'mod') {
        const segs = intraLine(r.aText!, r.bText!);
        if (segs) [r.aSeg, r.bSeg] = segs;
      }
      rows.push(r);
    }
    dels = []; adds = [];
  };
  for (const op of ops) {
    if (op === '=') {
      flush();
      rows.push({ kind: 'same', aNo: i + 1, bNo: j + 1, aText: A[i].text, bText: B[j].text, aPath: A[i].path, bPath: B[j].path });
      i++; j++;
    } else if (op === '-') dels.push(i++);
    else adds.push(j++);
  }
  flush();
  return { rows, hunks: hunk + 1 };
}
