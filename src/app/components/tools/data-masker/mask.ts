/**
 * Data Masker engine: detect the input format, find sensitive values (by field name and by
 * pattern), replace them consistently, and re-serialise in the same format with highlight
 * segments. Pure — no Angular — and synchronous.
 */
import { detectDelimiter, parseCsv } from '../csv-to-json/csv-json';
import { DETECTORS, DetectorId, Strategy, fieldKind, normKey, scan, wholeMatch } from './detectors';
import { Ctx, NameSource, REDACTED, hash53, replaceValue } from './replace';
import { setOwn } from '../../../lib/safe-keys';
import { parseJson, toJson } from '../../../lib/json';
import { csvCell } from '../../../lib/csv';

export type Format = 'json' | 'ndjson' | 'csv' | 'text';
export type FieldRule = Strategy | 'auto';

export interface Settings {
  enabled: Record<DetectorId, boolean>;
  strategy: Record<DetectorId, Strategy>;
  /** Extra field names to mask, e.g. orderId. */
  custom: string[];
  seed: string;
}

export function defaultSettings(): Settings {
  return {
    enabled: Object.fromEntries(DETECTORS.map(d => [d.id, !d.off])) as Record<DetectorId, boolean>,
    strategy: Object.fromEntries(DETECTORS.map(d => [d.id, d.strategy])) as Record<DetectorId, Strategy>,
    custom: [],
    seed: '',
  };
}

export interface Segment { text: string; det?: DetectorId }

export interface FieldInfo {
  /** Display path, e.g. orders[].customer.email or a CSV column name. */
  path: string;
  /** Detector chosen from the field name or because every value matched one pattern. */
  det: DetectorId | null;
  values: number;
  masked: number;
  /** Detectors found inside free-text values. */
  inText: DetectorId[];
}

export interface MapEntry { det: DetectorId; original: string; masked: string; count: number }

export interface MaskResult {
  format: Format;
  output: string;
  segments: Segment[];
  fields: FieldInfo[];
  /** Values found per detector (whatever the strategy). */
  found: Partial<Record<DetectorId, number>>;
  masked: number;
  mapping: MapEntry[];
  note?: string;
  delimiter?: string;
}

const MAX_MAPPING = 5000;

// ── Format detection ───────────────────────────────────────────────────────

const HEADER_CELL = /^[\p{L}\p{N}_ .()#/\-]{1,40}$/u;

export function detectFormat(text: string): { format: Format; note?: string } {
  const t = text.trim();
  if (!t) return { format: 'text' };
  let jsonErr = '';
  if (t[0] === '{' || t[0] === '[') {
    try { JSON.parse(t); return { format: 'json' }; } catch (e) { jsonErr = (e as Error).message; }
  }
  const lines = t.split(/\r?\n/).filter(l => l.trim());
  if (lines.length >= 2 && lines.every(l => { const s = l.trim(); if (s[0] !== '{' && s[0] !== '[') return false; try { JSON.parse(s); return true; } catch { return false; } })) {
    return { format: 'ndjson' };
  }
  if (jsonErr) return { format: 'text', note: `Looks like JSON but doesn't parse (${jsonErr}) — masked as plain text.` };
  if (lines.length >= 2) {
    const d = detectDelimiter(t);
    const recs = parseCsv(lines.slice(0, 30).join('\n'), d).records;
    const n = recs[0]?.fields.length ?? 0;
    const consistent = recs.filter(r => r.fields.length === n).length / Math.max(1, recs.length);
    const header = recs[0]?.fields ?? [];
    if (n >= 2 && consistent >= 0.9 && header.every(h => HEADER_CELL.test(h.trim()) && !/^\d+([.:-]\d+)*$/.test(h.trim()))) return { format: 'csv' };
  }
  return { format: 'text' };
}

// ── The run ────────────────────────────────────────────────────────────────

class Masked { v: unknown; det: DetectorId; constructor(v: unknown, det: DetectorId) { this.v = v; this.det = det; } }
const REMOVE = Symbol('remove');

interface Run {
  ctx: Ctx;
  s: Settings;
  rules: Record<string, FieldRule>;
  custom: Set<string>;
  fields: Map<string, FieldInfo>;
  found: Partial<Record<DetectorId, number>>;
  masked: number;
  mapping: Map<string, MapEntry>;
}

const on = (run: Run) => (d: DetectorId) => run.s.enabled[d];

function note(run: Run, det: DetectorId, original: string, masked: string) {
  run.found[det] = (run.found[det] ?? 0) + 1;
  if (masked === original) return;
  run.masked++;
  const k = det + '\u0000' + original;
  const e = run.mapping.get(k);
  if (e) e.count++;
  else if (run.mapping.size < MAX_MAPPING) run.mapping.set(k, { det, original, masked, count: 1 });
}

function field(run: Run, path: string): FieldInfo {
  let f = run.fields.get(path);
  if (!f) run.fields.set(path, f = { path, det: null, values: 0, masked: 0, inText: [] });
  return f;
}

/** Mask the sensitive parts of free text. Returns the new text and its segments. */
function maskText(run: Run, text: string, onHit?: (det: DetectorId) => void): { text: string; segs: Segment[] } {
  const hits = scan(text, on(run));
  if (!hits.length) return { text, segs: [{ text }] };
  const segs: Segment[] = [];
  let at = 0, out = '';
  for (const h of hits) {
    if (h.start > at) { segs.push({ text: text.slice(at, h.start) }); out += text.slice(at, h.start); }
    const orig = text.slice(h.start, h.end);
    const strat = run.s.strategy[h.detector];
    const rep = strat === 'keep' ? orig : replaceValue(run.ctx, h.detector, strat === 'remove' ? 'redact' : strat, orig);
    note(run, h.detector, orig, rep);
    onHit?.(h.detector);
    segs.push(rep === orig ? { text: orig } : { text: rep, det: h.detector });
    out += rep;
    at = h.end;
  }
  if (at < text.length) { segs.push({ text: text.slice(at) }); out += text.slice(at); }
  return { text: out, segs };
}

function partOf(key: string): 'first' | 'last' | 'pin' | undefined {
  const k = normKey(key);
  if (/^(first|given|f)name$/.test(k)) return 'first';
  if (/^(last|family|sur|l)name$|^surname$/.test(k)) return 'last';
  if (/^(pin|pincode|zip|zipcode|postcode|postalcode)$/.test(k)) return 'pin';
  return undefined;
}

/**
 * One leaf value (string or number) of a JSON object / CSV cell.
 * Returns the new value: unchanged, a Masked wrapper, or REMOVE.
 */
function leaf(run: Run, path: string, key: string, ancestors: string[], siblings: string[], value: string | number): unknown {
  const f = field(run, path);
  f.values++;
  const text = String(value);
  if (text === '') return value;
  const rule = run.rules[path] ?? 'auto';
  if (rule === 'keep') return value;

  let det = fieldKind(key, ancestors, siblings, run.custom);
  if (det && !run.s.enabled[det]) det = null;
  if (!det) det = wholeMatch(text, on(run));
  if (det && det !== 'custom' && !f.det) f.det = det;
  if (det === 'custom') f.det = 'custom';

  let strat: Strategy | null = rule !== 'auto' ? rule : det ? run.s.strategy[det] : null;
  if (strat === 'remove') { if (det) note(run, det, text, REDACTED); f.masked++; return REMOVE; }

  if (strat && (det || rule !== 'auto')) {
    const d = det ?? 'custom';
    if (strat === 'keep') { note(run, d, text, text); return value; }
    const rep = replaceValue(run.ctx, d, strat, text, partOf(key));
    note(run, d, text, rep);
    if (rep === text) return value;
    f.masked++;
    const asNum = typeof value === 'number' && /^-?[1-9]\d{0,14}$/.test(rep) ? Number(rep) : rep;
    return new Masked(asNum, d);
  }

  // No field-level match: look for sensitive parts inside the text.
  if (typeof value !== 'string' || value.length < 6) return value;
  let changed = false;
  const r = maskText(run, value, d => { changed = true; if (!f.inText.includes(d)) f.inText.push(d); });
  if (!changed || r.text === value) return value;
  f.masked++;
  return new Masked(r.text, r.segs.find(s => s.det)?.det ?? 'custom');
}

function walk(run: Run, v: unknown, path: string, key: string, ancestors: string[], siblings: string[]): unknown {
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    for (const x of v) { const r = walk(run, x, path + '[]', key, ancestors, siblings); if (r !== REMOVE) out.push(r); }
    return out;
  }
  if (v !== null && typeof v === 'object') {
    const obj = v as Record<string, unknown>;
    const keys = Object.keys(obj);
    const out: Record<string, unknown> = {};
    const anc = key ? [...ancestors, key] : ancestors;
    for (const k of keys) {
      const r = walk(run, obj[k], path ? `${path}.${k}` : k, k, anc, keys);
      if (r !== REMOVE) setOwn(out, k, r);
    }
    return out;
  }
  if (typeof v === 'string' || typeof v === 'number') return leaf(run, path || '(value)', key, ancestors, siblings, v);
  if (typeof v === 'bigint') { const r = leaf(run, path || '(value)', key, ancestors, siblings, String(v)); return typeof r === 'string' ? v : r; }
  return v;
}

// ── Serialising with highlight segments ────────────────────────────────────

class Writer {
  segs: Segment[] = [];
  private buf = '';
  plain(s: string) { this.buf += s; }
  mark(s: string, det: DetectorId) { this.flush(); this.segs.push({ text: s, det }); }
  flush() { if (this.buf) { this.segs.push({ text: this.buf }); this.buf = ''; } }
  done() { this.flush(); return this.segs; }
}

/** Same output as JSON.stringify(v, null, indent), with masked values as marked segments. */
function writeJson(w: Writer, v: unknown, indent: string, depth: number) {
  if (v instanceof Masked) { w.mark(JSON.stringify(v.v), v.det); return; }
  const nl = indent ? '\n' + indent.repeat(depth + 1) : '';
  const end = indent ? '\n' + indent.repeat(depth) : '';
  const sep = indent ? ': ' : ':';
  if (Array.isArray(v)) {
    if (!v.length) { w.plain('[]'); return; }
    w.plain('[');
    v.forEach((x, i) => { w.plain((i ? ',' : '') + nl); writeJson(w, x === undefined ? null : x, indent, depth + 1); });
    w.plain(end + ']');
    return;
  }
  if (v !== null && typeof v === 'object') {
    const keys = Object.keys(v).filter(k => (v as Record<string, unknown>)[k] !== undefined);
    if (!keys.length) { w.plain('{}'); return; }
    w.plain('{');
    keys.forEach((k, i) => { w.plain((i ? ',' : '') + nl + JSON.stringify(k) + sep); writeJson(w, (v as Record<string, unknown>)[k], indent, depth + 1); });
    w.plain(end + '}');
    return;
  }
  w.plain(v === undefined ? 'null' : toJson(v));
}

// ── Entry point ────────────────────────────────────────────────────────────

export interface MaskOptions {
  settings: Settings;
  /** Per-field strategy overrides, keyed by FieldInfo.path. */
  rules?: Record<string, FieldRule>;
  format?: Format | 'auto';
  names?: NameSource | null;
  /** Used when settings.seed is empty (per page load). */
  sessionSeed: string;
}

export function mask(input: string, o: MaskOptions): MaskResult {
  const seed = o.settings.seed.trim() || o.sessionSeed;
  const h = hash53(seed + '\u0000dob');
  const shift = (30 + (h % 671)) * (h % 2 ? 1 : -1);
  const run: Run = {
    ctx: { seed, names: o.names ?? null, dateShift: shift },
    s: o.settings, rules: o.rules ?? {},
    custom: new Set(o.settings.custom.map(normKey).filter(Boolean)),
    fields: new Map(), found: {}, masked: 0, mapping: new Map(),
  };
  const auto = detectFormat(input);
  const format = !o.format || o.format === 'auto' ? auto.format : o.format;
  let noteText = o.format && o.format !== 'auto' ? undefined : auto.note;
  const w = new Writer();
  let delimiter: string | undefined;

  try {
    if (format === 'json') {
      const value = parseJson(input);
      const ind = /\n([ \t]+)\S/.exec(input)?.[1] ?? (input.trim().includes('\n') ? '  ' : '');
      writeJson(w, walk(run, value, '', '', [], []), ind, 0);
      if (/\n$/.test(input)) w.plain('\n');
    } else if (format === 'ndjson') {
      const lines = input.split(/(\r?\n)/);
      for (const part of lines) {
        if (/^\r?\n$/.test(part) || !part.trim()) { w.plain(part); continue; }
        writeJson(w, walk(run, parseJson(part), '', '', [], []), '', 0);
      }
    } else if (format === 'csv') {
      delimiter = detectDelimiter(input);
      const eol = input.includes('\r\n') ? '\r\n' : '\n';
      const recs = parseCsv(input, delimiter).records;
      const header = recs[0]?.fields ?? [];
      const rows = recs.slice(1).map(r => r.fields.map((cell, c) => leaf(run, header[c] ?? `column ${c + 1}`, header[c] ?? '', [], header, cell)));
      const keepCol = header.map((_, c) => !rows.some(r => r[c] === REMOVE));
      w.plain(header.filter((_, c) => keepCol[c]).map(x => csvCell(x, delimiter!)).join(delimiter) + eol);
      rows.forEach((r, ri) => {
        let first = true;
        r.forEach((cell, c) => {
          if (!keepCol[c]) return;
          if (!first) w.plain(delimiter!);
          first = false;
          if (cell instanceof Masked) w.mark(csvCell(String(cell.v), delimiter!), cell.det);
          else w.plain(csvCell(String(cell), delimiter!));
        });
        if (ri < rows.length - 1 || /\r?\n$/.test(input)) w.plain(eol);
      });
    } else {
      const r = maskText(run, input);
      for (const s of r.segs) s.det ? w.mark(s.text, s.det) : w.plain(s.text);
    }
  } catch (e) {
    const r = maskText(run, input);
    for (const s of r.segs) s.det ? w.mark(s.text, s.det) : w.plain(s.text);
    noteText = `Couldn't read it as ${format.toUpperCase()} (${(e as Error).message}) — masked as plain text.`;
    return finish(run, 'text', w, noteText);
  }
  return finish(run, format, w, noteText, delimiter);
}

function finish(run: Run, format: Format, w: Writer, note?: string, delimiter?: string): MaskResult {
  const segments = w.done();
  return {
    format, segments, output: segments.map(s => s.text).join(''),
    fields: [...run.fields.values()].filter(f => f.det || f.inText.length || run.rules[f.path]),
    found: run.found, masked: run.masked, mapping: [...run.mapping.values()], note, delimiter,
  };
}
