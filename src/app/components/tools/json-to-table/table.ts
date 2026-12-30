/**
 * JSON to Table — pure engine: find tables inside a JSON document, derive columns, read/write
 * cells by path, column statistics, sorting/filtering and exports. No Angular in here.
 *
 * The document (`root`) is the single source of truth. A "view" is a path into it:
 *  - an array of objects  → one row per item, columns = union of keys (optionally flattened);
 *  - an array of values   → one "value" column;
 *  - an object            → a record: one row per key, columns "key" and "value".
 * Every cell therefore has an absolute path, so edits always go back into the original JSON.
 */
import { getOwn, setOwn } from '../../../lib/safe-keys';
import { parseJson, toJson } from '../../../lib/json';
import { csvRows, tsvRows } from '../../../lib/csv';

export type Seg = string | number;
export type Path = Seg[];
export type Kind = 'string' | 'number' | 'boolean' | 'null' | 'array' | 'object' | 'missing';

export type ColType = 'text' | 'number' | 'boolean' | 'date' | 'list' | 'object' | 'mixed' | 'empty';

export interface Col {
  /** Stable id, e.g. "customer.name"; "#key" / "#value" for record and value views. */
  id: string;
  /** Header text. */
  label: string;
  /** Path relative to the row's base path. */
  rel: Path;
  type: ColType;
  /** Record views: the key column is not a value in the JSON and can't be edited as one. */
  isKey?: boolean;
}

export interface Row {
  /** Absolute path of the row (item or record entry). */
  base: Path;
  /** Index in the array, or the key in a record. */
  id: Seg;
}

export type ViewKind = 'objects' | 'values' | 'record';

export interface View {
  path: Path;
  kind: ViewKind;
  rows: Row[];
  cols: Col[];
}

export interface Candidate { path: Path; rows: number; cols: number }

// ── Basics ─────────────────────────────────────────────────────────────────

export const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

export function kindOf(v: unknown): Kind {
  if (v === undefined) return 'missing';
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'object') return 'object';
  if (typeof v === 'bigint') return 'number';
  return typeof v as Kind;
}

export function getAt(root: unknown, path: Path): unknown {
  let cur: unknown = root;
  for (const s of path) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = Array.isArray(cur) ? cur[s as number] : getOwn(cur, String(s));
  }
  return cur;
}

/** Set a value in place, creating intermediate objects for missing keys. Returns the old value. */
export function setAt(root: unknown, path: Path, value: unknown): unknown {
  let cur = root as Record<string, unknown>;
  // Own properties only, so a "__proto__" key in the data can't lead onto Object.prototype.
  const get = (o: Record<string, unknown>, k: string | number) => (Array.isArray(o) ? o[k as number] : getOwn(o, String(k)));
  const put = (o: Record<string, unknown>, k: string | number, v: unknown) => { if (Array.isArray(o)) o[k as number] = v; else setOwn(o, String(k), v); };
  for (let i = 0; i < path.length - 1; i++) {
    let next = get(cur, path[i]);
    if (next === null || typeof next !== 'object') {
      next = {};
      put(cur, path[i], next);
    }
    cur = next as Record<string, unknown>;
  }
  const last = path[path.length - 1];
  const old = get(cur, last);
  if (value === undefined) delete cur[last as string]; else put(cur, last, value);
  return old;
}

const IDENT = /^[A-Za-z_$][\w$]*$/;

/** `$.data.items[4]["first name"]` */
export function pathString(path: Path): string {
  return '$' + path.map(s => typeof s === 'number' ? `[${s}]` : IDENT.test(s) ? `.${s}` : `[${JSON.stringify(s)}]`).join('');
}

// ── Parsing ────────────────────────────────────────────────────────────────

export interface ParseResult { value?: unknown; error?: string; line?: number; col?: number; ndjson?: boolean }

export function parseInput(text: string): ParseResult {
  const t = text.trim();
  if (!t) return { error: 'Nothing to parse' };
  try {
    return { value: parseJson(t) };
  } catch (e) {
    // NDJSON / JSON Lines: one value per line.
    const lines = t.split(/\r?\n/).filter(l => l.trim());
    if (lines.length > 1 && lines.every(l => /^\s*[[{]/.test(l))) {
      try { return { value: lines.map(parseJson), ndjson: true }; } catch { /* fall through */ }
    }
    const msg = e instanceof Error ? e.message : String(e);
    const m = /position (\d+)/.exec(msg);
    let line: number | undefined, col: number | undefined;
    if (m) {
      const before = t.slice(0, +m[1]);
      line = before.split('\n').length;
      col = +m[1] - before.lastIndexOf('\n');
    } else {
      const lc = /line (\d+) column (\d+)/.exec(msg);
      if (lc) { line = +lc[1]; col = +lc[2]; }
    }
    return { error: msg.replace(/^JSON\.parse: /, ''), line, col };
  }
}

// ── Finding tables ─────────────────────────────────────────────────────────

const objectShare = (arr: unknown[]) => arr.length ? arr.filter(isObj).length / arr.length : 0;

/** Arrays of objects anywhere in the document (first 4 levels), biggest first; the root wins if it is one. */
export function findTables(root: unknown): Candidate[] {
  const out: Candidate[] = [];
  const walk = (v: unknown, path: Path, depth: number) => {
    if (depth > 4 || v === null || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      if (v.length && objectShare(v) >= 0.6) {
        const keys = new Set<string>();
        for (const item of v.slice(0, 200)) if (isObj(item)) Object.keys(item).forEach(k => keys.add(k));
        out.push({ path, rows: v.length, cols: keys.size });
      }
      // Look inside the first few items only — tables nested in every row are reached by drilling.
      v.slice(0, 3).forEach((item, i) => walk(item, [...path, i], depth + 1));
      return;
    }
    for (const [k, child] of Object.entries(v)) walk(child, [...path, k], depth + 1);
  };
  walk(root, [], 0);
  return out.sort((a, b) => (a.path.length === 0 ? -1 : b.path.length === 0 ? 1 : b.rows - a.rows));
}

/** Where to open a document: the root if it is a table, else the biggest table inside, else the root as a record. */
export function initialPath(root: unknown): Path {
  if (Array.isArray(root)) return [];
  const t = findTables(root).find(c => c.path.every(s => typeof s === 'string'));
  return t?.path ?? [];
}

// ── Building a view ────────────────────────────────────────────────────────

export const MAX_COLS = 300;
const FLATTEN_DEPTH = 3;

function classify(values: unknown[]): ColType {
  const seen = new Set<string>();
  for (const v of values) {
    const k = kindOf(v);
    if (k === 'missing' || k === 'null' || v === '') continue;
    if (k === 'string') seen.add(ISO_DATE.test(v as string) ? 'date' : 'text');
    else if (k === 'array') seen.add('list');
    else if (k === 'number' || k === 'boolean' || k === 'object') seen.add(k);
    if (seen.size > 1) break;
  }
  if (!seen.size) return 'empty';
  if (seen.size > 1) return seen.has('text') && seen.has('date') && seen.size === 2 ? 'text' : 'mixed';
  return [...seen][0] as ColType;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

export function buildView(root: unknown, path: Path, flatten: boolean): View {
  const data = getAt(root, path);

  if (Array.isArray(data) && objectShare(data) >= 0.6) {
    const rows: Row[] = data.map((_, i) => ({ base: [...path, i], id: i }));
    // Union of (flattened) keys in first-seen order.
    const ids = new Map<string, Path>();
    const visit = (obj: Record<string, unknown>, rel: string[], depth: number) => {
      for (const [k, v] of Object.entries(obj)) {
        const p = [...rel, k];
        if (flatten && isObj(v) && depth < FLATTEN_DEPTH && Object.keys(v).length) visit(v, p, depth + 1);
        else {
          let id = p.join('.');
          // A key that itself holds a dot ("a.b") is not the same column as b inside a.
          const same = ids.get(id);
          if (same && (same.length !== p.length || same.some((x, i) => x !== p[i]))) id = pathString(p).slice(1);
          if (!ids.has(id) && ids.size < MAX_COLS) ids.set(id, p);
        }
      }
    };
    for (const item of data) if (isObj(item)) visit(item, [], 0);
    const cols: Col[] = [...ids].map(([id, rel]) => ({
      id, label: id, rel, type: classify(data.slice(0, 500).map(item => getAt(item, rel))),
    }));
    if (data.some(item => !isObj(item))) cols.unshift({ id: '#value', label: '(value)', rel: [], type: 'mixed' });
    return { path, kind: 'objects', rows, cols };
  }

  if (Array.isArray(data)) {
    return {
      path, kind: 'values',
      rows: data.map((_, i) => ({ base: [...path, i], id: i })),
      cols: [{ id: '#value', label: 'value', rel: [], type: classify(data.slice(0, 500)) }],
    };
  }

  const obj = isObj(data) ? data : {};
  return {
    path, kind: 'record',
    rows: Object.keys(obj).map(k => ({ base: [...path, k], id: k })),
    cols: [
      { id: '#key', label: 'key', rel: [], type: 'text', isKey: true },
      { id: '#value', label: 'value', rel: [], type: classify(Object.values(obj)) },
    ],
  };
}

/** Absolute path of a cell. */
export const cellPath = (row: Row, col: Col): Path => [...row.base, ...col.rel];

export function cellValue(root: unknown, row: Row, col: Col): unknown {
  return col.isKey ? row.id : getAt(root, cellPath(row, col));
}

/** One-line text for a cell (also what search and sort look at). */
export function cellText(v: unknown): string {
  switch (kindOf(v)) {
    case 'missing': return '';
    case 'null': return 'null';
    case 'array': { const n = (v as unknown[]).length; return n === 1 ? '1 item' : `${n} items`; }
    case 'object': { const n = Object.keys(v as object).length; return n === 1 ? '1 field' : `${n} fields`; }
    default: return String(v);
  }
}

// ── Editing ────────────────────────────────────────────────────────────────

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/**
 * Turn typed text into a JSON value. The previous value's type wins where the text allows it,
 * so a string column keeps "007" as text while a number column turns "12" into 12.
 */
export function parseEdit(text: string, prev: unknown, colType?: ColType): unknown {
  const t = text.trim();
  const k = kindOf(prev);
  if (k === 'string') return text;
  if (t === 'null') return null;
  if (t === '' && (k === 'missing' || k === 'null')) return k === 'null' ? null : undefined;
  // An empty cell in a text/date column takes text, so ids like "007" keep their zeros.
  if ((k === 'missing' || k === 'null') && (colType === 'text' || colType === 'date')) return text;
  if (t === 'true' || t === 'false') {
    if (k === 'boolean' || k === 'null' || k === 'missing' || k === 'number') return t === 'true';
  }
  if (NUMBER.test(t) && (k === 'number' || k === 'null' || k === 'missing' || k === 'boolean')) return parseJson(t);
  if (/^[[{]/.test(t)) { try { return parseJson(t); } catch { /* keep as text */ } }
  if (k === 'number' && t === '') return null;
  return text;
}

/** Text placed in the cell editor. */
export function editText(v: unknown): string {
  const k = kindOf(v);
  if (k === 'missing' || k === 'null') return '';
  if (k === 'string') return v as string;
  if (k === 'array' || k === 'object') return toJson(v);
  return String(v);
}

/** A new item shaped like its neighbours: same keys, values null (nested objects kept as objects). */
export function blankLike(sample: unknown): unknown {
  if (!isObj(sample)) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(sample)) setOwn(out, k, isObj(v) ? blankLike(v) : Array.isArray(v) ? [] : null);
  return out;
}

// ── Sort, filter, stats ────────────────────────────────────────────────────

export interface Filter { colId: string; label: string; test: (text: string, v: unknown) => boolean }

/** Made once: setting it up again for every comparison makes a long sort crawl. */
const ORDER = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function compareValues(a: unknown, b: unknown): number {
  const ka = kindOf(a), kb = kindOf(b);
  const emptyA = ka === 'missing' || ka === 'null', emptyB = kb === 'missing' || kb === 'null';
  if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? 1 : -1; // empties last
  if (ka === 'number' && kb === 'number') return (a as number) < (b as number) ? -1 : (a as number) > (b as number) ? 1 : 0;
  if (ka === 'array' && kb === 'array') return (a as unknown[]).length - (b as unknown[]).length;
  return ORDER.compare(cellText(a), cellText(b));
}

export interface ColStats {
  count: number;
  empty: number;
  unique: number;
  top: Array<{ text: string; count: number }>;
  min?: number; max?: number; avg?: number; sum?: number;
  minDate?: string; maxDate?: string;
  kinds: Array<{ kind: Kind; count: number }>;
}

export function colStats(root: unknown, rows: Row[], col: Col): ColStats {
  const counts = new Map<string, number>();
  const kinds = new Map<Kind, number>();
  let empty = 0, n = 0, sum = 0, min = Infinity, max = -Infinity;
  let minDate: string | undefined, maxDate: string | undefined;
  for (const r of rows) {
    const v = cellValue(root, r, col);
    const k = kindOf(v);
    kinds.set(k, (kinds.get(k) ?? 0) + 1);
    if (k === 'missing' || k === 'null' || v === '') { empty++; continue; }
    const t = cellText(v);
    counts.set(t, (counts.get(t) ?? 0) + 1);
    if (k === 'number') { const x = Number(v); n++; sum += x; min = Math.min(min, x); max = Math.max(max, x); }
    if (k === 'string' && ISO_DATE.test(v as string)) {
      if (!minDate || (v as string) < minDate) minDate = v as string;
      if (!maxDate || (v as string) > maxDate) maxDate = v as string;
    }
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([text, count]) => ({ text, count }));
  return {
    count: rows.length, empty, unique: counts.size, top, minDate, maxDate,
    ...(n ? { min, max, sum, avg: sum / n } : {}),
    kinds: [...kinds.entries()].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count),
  };
}

// ── Export ─────────────────────────────────────────────────────────────────

export type ExportFormat = 'json' | 'csv' | 'tsv' | 'md';

function plain(v: unknown): string {
  const k = kindOf(v);
  if (k === 'missing' || k === 'null') return '';
  if (k === 'array' || k === 'object') return toJson(v);
  return String(v);
}

export function exportRows(root: unknown, view: View, rows: Row[], cols: Col[], fmt: ExportFormat): string {
  if (fmt === 'json') {
    if (view.kind === 'record') return toJson(Object.fromEntries(rows.map(r => [r.id, getAt(root, r.base)])), 2);
    return toJson(rows.map(r => getAt(root, r.base)), 2);
  }
  const head = cols.map(c => c.label);
  const body = rows.map(r => cols.map(c => plain(cellValue(root, r, c))));
  if (fmt === 'md') {
    const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
    return [
      `| ${head.map(esc).join(' | ')} |`,
      `| ${cols.map(c => c.type === 'number' ? '---:' : '---').join(' | ')} |`,
      ...body.map(r => `| ${r.map(esc).join(' | ')} |`),
    ].join('\n');
  }
  return fmt === 'tsv' ? tsvRows([head, ...body]) : csvRows([head, ...body]);
}

/** Rows for a spreadsheet: header + typed cells (numbers stay numbers). */
export function sheetRows(root: unknown, rows: Row[], cols: Col[]): unknown[][] {
  return [cols.map(c => c.label), ...rows.map(r => cols.map(c => {
    const v = cellValue(root, r, c);
    const k = kindOf(v);
    // A spreadsheet number holds 15 digits, so longer ones go in as text.
    return (k === 'number' && typeof v !== 'bigint') || k === 'boolean' ? v : plain(v);
  }))];
}

// ── Sample ─────────────────────────────────────────────────────────────────

export const SAMPLE = {
  status: 'ok',
  page: { number: 1, size: 5, total: 5 },
  data: {
    orders: [
      { id: 'ORD-24017', customer: { name: 'Emma Clark', email: 'emma@example.com', tier: 'Gold' }, store: 'North Store', orderDate: '2026-12-22', quantity: 2, total: 6720, paid: true, addons: [{ code: 'GIFT', price: 350 }] },
      { id: 'ORD-24018', customer: { name: 'Lucas Silva', email: 'lucas.s@example.com', tier: 'Silver' }, store: 'South Store', orderDate: '2026-12-23', quantity: 3, total: 14160, paid: false, addons: [] },
      { id: 'ORD-24019', customer: { name: 'Mei Tanaka', email: 'mei@example.com', tier: null }, store: 'Online Store', orderDate: '2026-12-23', quantity: 1, total: 3136, paid: true, addons: [{ code: 'EXPRESS', price: 500 }, { code: 'INSURE', price: 200 }] },
      { id: 'ORD-24020', customer: { name: 'Omar Haddad', email: 'omar.h@example.com', tier: 'Gold' }, store: 'North Store', orderDate: '2026-12-24', quantity: 4, total: 13440, paid: true, addons: [] },
      { id: 'ORD-24021', customer: { name: 'Priya Patel', email: 'priya.p@example.com', tier: 'Silver' }, store: 'Online Store', orderDate: '2026-12-26', quantity: 2, total: 6272, paid: false, addons: [{ code: 'GIFT', price: 350 }] },
    ],
  },
};
