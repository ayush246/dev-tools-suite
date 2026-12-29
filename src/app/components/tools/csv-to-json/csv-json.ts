/**
 * CSV ⇄ JSON conversion engine (pure functions, no Angular).
 *
 * - RFC 4180 parser: quoted fields, escaped quotes, newlines inside quotes, CRLF/CR/LF, BOM.
 * - Delimiter auto-detection (comma, semicolon, tab, pipe).
 * - Per-column type inference (number / boolean / JSON / text) with manual overrides —
 *   a column is only turned into numbers when *every* value is a clean number, so codes
 *   like "0042" or phone numbers stay text.
 * - Dotted headers (customer.name) can become nested objects; JSON → CSV flattens them back.
 */
import { getOwn, setOwn } from '../../../lib/safe-keys';

export type Delim = ',' | ';' | '\t' | '|';
export const DELIMS: { value: Delim; label: string; name: string }[] = [
  { value: ',', label: ',', name: 'Comma' },
  { value: ';', label: ';', name: 'Semicolon' },
  { value: '\t', label: 'Tab', name: 'Tab' },
  { value: '|', label: '|', name: 'Pipe' },
];
export const delimName = (d: Delim) => DELIMS.find(x => x.value === d)?.name ?? d;

export type ColType = 'text' | 'number' | 'boolean' | 'json';
export const COL_TYPES: ColType[] = ['text', 'number', 'boolean', 'json'];
export type Shape = 'objects' | 'arrays' | 'ndjson';

export interface CsvOptions {
  delimiter: 'auto' | Delim;
  header: boolean;
  types: boolean;
  trim: boolean;
  nest: boolean;
  shape: Shape;
}
export interface JsonOptions {
  delimiter: Delim;
  flatten: boolean;
  excelSafe: boolean;
}

export interface Column {
  name: string;
  inferred: ColType;
  type: ColType;
  overridden: boolean;
  included: boolean;
  empties: number;
}
export interface Issue { line: number; message: string; }
export interface Table {
  columns: Column[];
  /** Display strings for the first PREVIEW_ROWS rows, one entry per column (all columns). */
  rows: string[][];
  /** Source line of each preview row (CSV input only). */
  lines: number[];
  total: number;
}
export interface Conversion {
  output: string;
  table: Table;
  issues: Issue[];
  notes: string[];
  delimiter?: Delim;
  /** Fatal problem: no output could be produced. */
  error?: Issue | { line?: undefined; message: string };
}

export const PREVIEW_ROWS = 500;
const MAX_ISSUES = 200;

// ── CSV parsing ──────────────────────────────────────────────────────────────

export interface CsvRecord { fields: string[]; line: number; }

export function parseCsv(text: string, d: string, limit = Infinity): { records: CsvRecord[]; unclosedQuoteLine?: number } {
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let field = '';
  let inQ = false, sawQuote = false;
  let line = 1, recLine = 1, quoteLine = 0;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = text.length;

  const endRecord = () => {
    fields.push(field);
    // A blank line is a single empty, unquoted field — skip it.
    if (!(fields.length === 1 && field === '' && !sawQuote)) records.push({ fields, line: recLine });
    fields = []; field = ''; sawQuote = false;
  };

  for (; i < n; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else {
        if (ch === '\n' || (ch === '\r' && text[i + 1] !== '\n')) line++;
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '') { inQ = true; sawQuote = true; quoteLine = line; continue; }
    if (ch === d) { fields.push(field); field = ''; sawQuote = false; continue; }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRecord();
      line++; recLine = line;
      if (records.length >= limit) return { records };
      continue;
    }
    field += ch;
  }
  if (field !== '' || fields.length || sawQuote) endRecord();
  return { records, unclosedQuoteLine: inQ ? quoteLine : undefined };
}

/** Pick the delimiter that splits the first rows into the most consistent number of columns. */
export function detectDelimiter(text: string): Delim {
  const sample = text.slice(0, 64 * 1024);
  let best: Delim = ',', bestScore = 0;
  for (const { value } of DELIMS) {
    const recs = parseCsv(sample, value, 25).records;
    // The last record of a truncated sample may be cut short.
    const counted = recs.length > 2 && sample.length < text.length ? recs.slice(0, -1) : recs;
    if (!counted.length) continue;
    const first = counted[0].fields.length;
    if (first < 2) continue;
    const consistent = counted.filter(r => r.fields.length === first).length / counted.length;
    const score = consistent * 100 + Math.min(first, 40);
    if (score > bestScore) { bestScore = score; best = value; }
  }
  return best;
}

// ── Values ───────────────────────────────────────────────────────────────────

/** Strict number: no leading zeros (keeps codes/PINs as text), no thousands separators. */
const NUM = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;
const BOOL = /^(true|false)$/i;
const TRUE_LOOSE = /^(true|yes|y|1)$/i;
const FALSE_LOOSE = /^(false|no|n|0)$/i;

export const isNum = (v: string) => NUM.test(v) && Number.isFinite(+v) && (v.includes('.') || /e/i.test(v) || Number.isSafeInteger(+v));
const isJsonCell = (v: string) => {
  const c = v[0];
  if (c !== '[' && c !== '{') return false;
  try { JSON.parse(v); return true; } catch { return false; }
};

function cast(v: string, t: ColType, types: boolean): unknown {
  if (v === '') return types ? null : '';
  switch (t) {
    case 'number': {
      if (isNum(v)) return Number(v);
      const loose = Number(v.replace(/[,\s_]/g, ''));
      return v.trim() && Number.isFinite(loose) ? loose : null;
    }
    case 'boolean': return TRUE_LOOSE.test(v) ? true : FALSE_LOOSE.test(v) ? false : null;
    case 'json': try { return JSON.parse(v); } catch { return v; }
    default: return v;
  }
}

function setPath(obj: Record<string, unknown>, key: string, value: unknown) {
  const parts = key.split('.');
  // Own properties only: a header like "__proto__.x" must not reach Object.prototype.
  if (parts.length < 2 || parts.some(p => !p)) { setOwn(obj, key, value); return; }
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    const next = getOwn(cur, p);
    if (next === undefined) { const o = {}; setOwn(cur, p, o); cur = o; }
    else if (next && typeof next === 'object' && !Array.isArray(next)) cur = next as Record<string, unknown>;
    else { setOwn(obj, key, value); return; } // conflicts with a plain value — keep the flat key
  }
  const last = parts[parts.length - 1];
  const there = getOwn(cur, last);
  if (there && typeof there === 'object') { setOwn(obj, key, value); return; }
  setOwn(cur, last, value);
}

function uniqueNames(raw: string[], notes: string[]): string[] {
  const seen = new Map<string, number>();
  let blanks = 0, dupes = 0;
  const out = raw.map((h, i) => {
    let name = h.trim();
    if (!name) { name = `column_${i + 1}`; blanks++; }
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    if (n) { dupes++; let k = n + 1; while (seen.has(`${name}_${k}`)) k++; name = `${name}_${k}`; seen.set(name, 1); }
    return name;
  });
  if (blanks) notes.push(`${blanks} blank header${blanks > 1 ? 's' : ''} named column_N`);
  if (dupes) notes.push(`${dupes} duplicate header${dupes > 1 ? 's' : ''} renamed with _2, _3…`);
  return out;
}

// ── CSV → JSON ───────────────────────────────────────────────────────────────

export function csvToJson(
  text: string, opts: CsvOptions, overrides: Record<string, ColType>, excluded: Set<string>,
): Conversion {
  const delimiter = opts.delimiter === 'auto' ? detectDelimiter(text) : opts.delimiter;
  const { records, unclosedQuoteLine } = parseCsv(text, delimiter);
  const issues: Issue[] = [];
  const notes: string[] = [];
  const empty: Table = { columns: [], rows: [], lines: [], total: 0 };
  if (unclosedQuoteLine) {
    issues.push({ line: unclosedQuoteLine, message: 'A quote opened here is never closed, so everything after it was read as one cell' });
  }
  if (!records.length) return { output: '', table: empty, issues, notes, delimiter, error: { message: 'No rows found' } };

  const body = opts.header ? records.slice(1) : records;
  const width = opts.header ? records[0].fields.length : Math.max(...records.map(r => r.fields.length));
  const names = opts.header
    ? uniqueNames(records[0].fields, notes)
    : Array.from({ length: width }, (_, i) => `column_${i + 1}`);
  if (opts.header && !body.length) notes.push('Only a header row — no data rows yet');

  let ragged = 0;
  const raw: string[][] = body.map(r => {
    if (r.fields.length !== width) {
      ragged++;
      if (issues.length < MAX_ISSUES) {
        issues.push({
          line: r.line,
          message: r.fields.length > width
            ? `${r.fields.length} fields, expected ${width} — the extra ${r.fields.length - width === 1 ? 'one was' : 'ones were'} dropped`
            : `${r.fields.length} field${r.fields.length === 1 ? '' : 's'}, expected ${width} — missing cells left empty`,
        });
      }
    }
    const row = new Array<string>(width);
    for (let c = 0; c < width; c++) {
      const v = r.fields[c] ?? '';
      row[c] = opts.trim ? v.trim() : v;
    }
    return row;
  });
  issues.sort((a, b) => a.line - b.line);
  if (ragged > MAX_ISSUES) notes.push(`${ragged} rows have the wrong number of fields (first ${MAX_ISSUES} listed)`);

  const columns: Column[] = names.map((name, c) => {
    let num = true, bool = true, json = true, empties = 0;
    for (const row of raw) {
      const v = row[c];
      if (v === '') { empties++; continue; }
      if (num && !isNum(v)) num = false;
      if (bool && !BOOL.test(v)) bool = false;
      if (json && !isJsonCell(v)) json = false;
    }
    const inferred: ColType = empties === raw.length ? 'text' : num ? 'number' : bool ? 'boolean' : json ? 'json' : 'text';
    const ov = overrides[name];
    return {
      name, inferred, empties,
      type: ov ?? (opts.types ? inferred : 'text'),
      overridden: !!ov,
      included: !excluded.has(name),
    };
  });

  const keep = columns.map((col, i) => ({ col, i })).filter(x => x.col.included);
  const toObject = (row: string[]) => {
    const o: Record<string, unknown> = {};
    for (const { col, i } of keep) {
      const v = cast(row[i], col.type, opts.types);
      if (opts.nest) setPath(o, col.name, v); else setOwn(o, col.name, v);
    }
    return o;
  };

  let output: string;
  if (opts.shape === 'arrays') {
    const lines = raw.map(row => JSON.stringify(keep.map(({ col, i }) => cast(row[i], col.type, opts.types))));
    if (opts.header) lines.unshift(JSON.stringify(keep.map(k => k.col.name)));
    output = lines.length ? '[\n  ' + lines.join(',\n  ') + '\n]' : '[]';
  } else if (opts.shape === 'ndjson') {
    output = raw.map(row => JSON.stringify(toObject(row))).join('\n');
  } else {
    output = JSON.stringify(raw.map(toObject), null, 2);
  }

  return {
    output, issues, notes, delimiter,
    table: { columns, rows: raw.slice(0, PREVIEW_ROWS), lines: body.slice(0, PREVIEW_ROWS).map(r => r.line), total: raw.length },
  };
}

// ── JSON → CSV ───────────────────────────────────────────────────────────────

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function flatten(obj: Record<string, unknown>, prefix = '', out: Record<string, unknown> = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (isPlainObject(v) && Object.keys(v).length) flatten(v, key, out);
    else setOwn(out, key, v);
  }
  return out;
}

const toCell = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v);

/** Where JSON.parse failed, as a 1-based line (V8 messages give "line X column Y" or "position N"). */
function jsonErrorLine(message: string, text: string): number | undefined {
  const lc = /line (\d+) column \d+/.exec(message);
  if (lc) return +lc[1];
  const pos = /position (\d+)/.exec(message);
  if (!pos) return undefined;
  let line = 1;
  for (let i = 0, end = Math.min(+pos[1], text.length); i < end; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function tryNdjson(text: string): unknown[] | null {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return null;
  try { return lines.map(l => JSON.parse(l)); } catch { return null; }
}

/** Does this text look like JSON (rather than CSV)? */
export function looksLikeJson(text: string): boolean {
  const t = text.trimStart();
  return t[0] === '[' || t[0] === '{';
}

export function jsonToCsv(text: string, opts: JsonOptions, excluded: Set<string>): Conversion {
  const notes: string[] = [];
  const empty: Table = { columns: [], rows: [], lines: [], total: 0 };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    const nd = tryNdjson(text);
    if (!nd) {
      const message = (e as Error).message.replace(/^JSON\.parse: /, '');
      const line = jsonErrorLine(message, text);
      return { output: '', table: empty, issues: [], notes, error: line ? { line, message } : { message } };
    }
    data = nd;
    notes.push('Read as JSON Lines (one object per line)');
  }

  let items: unknown[];
  if (Array.isArray(data)) items = data;
  else if (isPlainObject(data)) {
    // { "data": [...] } style envelopes: use the single array inside.
    const arrays = Object.entries(data).filter(([, v]) => Array.isArray(v) && v.length && v.every(isPlainObject));
    if (arrays.length === 1) { items = arrays[0][1] as unknown[]; notes.push(`Used the "${arrays[0][0]}" array inside the object`); }
    else { items = [data]; notes.push('Single object — written as one row'); }
  } else items = [data];

  let records: Record<string, unknown>[];
  if (items.length && items.every(Array.isArray)) {
    const rows = items as unknown[][];
    const hasHeader = rows.length > 1 && rows[0].every(h => typeof h === 'string');
    const width = Math.max(...rows.map(r => r.length));
    const names = hasHeader
      ? uniqueNames([...(rows[0] as string[]), ...Array(Math.max(0, width - rows[0].length)).fill('')], notes)
      : Array.from({ length: width }, (_, i) => `column_${i + 1}`);
    if (hasHeader) notes.push('First inner array used as the header row');
    records = (hasHeader ? rows.slice(1) : rows).map(r => Object.fromEntries(names.map((n, i) => [n, r[i]])));
  } else {
    let wrapped = 0;
    records = items.map(it => {
      if (isPlainObject(it)) return opts.flatten ? flatten(it) : it;
      wrapped++;
      return { value: it };
    });
    if (wrapped) notes.push(`${wrapped} non-object item${wrapped > 1 ? 's' : ''} put in a "value" column`);
  }

  // Union of keys in first-seen order — rows don't all need the same fields.
  const seen = new Set<string>();
  for (const r of records) for (const k of Object.keys(r)) seen.add(k);
  const names = [...seen];

  const columns: Column[] = names.map(name => {
    let t: ColType | null = null, mixed = false, empties = 0;
    for (const r of records) {
      const v = r[name];
      if (v === null || v === undefined || v === '') { empties++; continue; }
      const vt: ColType = typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : typeof v === 'object' ? 'json' : 'text';
      if (t === null) t = vt; else if (t !== vt) mixed = true;
    }
    const inferred: ColType = !t || mixed ? 'text' : t;
    return { name, inferred, type: inferred, overridden: false, included: !excluded.has(name), empties };
  });

  const d = opts.delimiter;
  const guard = (s: string) => opts.excelSafe && /^[=+\-@\t\r]/.test(s) && !isNum(s) ? "'" + s : s;
  const esc = (s: string) => {
    s = guard(s);
    return s.includes(d) || s.includes('"') || s.includes('\n') || s.includes('\r') || /^\s|\s$/.test(s)
      ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const keep = columns.filter(c => c.included).map(c => c.name);
  const cells = records.map(r => names.map(n => toCell(r[n])));
  const idx = keep.map(n => names.indexOf(n));
  const lines = [keep.map(esc).join(d), ...cells.map(row => idx.map(i => esc(row[i])).join(d))];
  const output = keep.length ? lines.join('\n') : '';

  return {
    output, issues: [], notes, delimiter: d,
    table: { columns, rows: cells.slice(0, PREVIEW_ROWS), lines: [], total: records.length },
  };
}

// ── Misc ─────────────────────────────────────────────────────────────────────

/** Synthetic sample — no real customer data. */
export const SAMPLE_CSV = [
  'orderId,customer.name,customer.tier,store,orderDate,quantity,unitPrice,giftWrap,pickupCode,notes',
  'ORD-1001,Sample Customer A,gold,North Store,2026-12-20,3,54.50,true,0042,"Deliver late, after 6pm"',
  'ORD-1002,Sample Customer B,silver,South Store,2026-12-21,1,32,false,1187,',
  'ORD-1003,Sample Customer C,,North Store,2026-12-22,2,54.50,true,0915,"Label as ""fragile"""',
  'ORD-1004,Sample Customer D,gold,Online Store,2026-12-24,4,61,true,2203,"Anniversary —',
  'cake on arrival"',
].join('\n');
