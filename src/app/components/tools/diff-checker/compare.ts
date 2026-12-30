/**
 * API-response comparison on top of json-diff:
 *  - match list items by an ID field (auto-detected per list, overridable), so moved items aren't changes
 *  - ignore fields by name or path glob (meta.*, **.updatedAt)
 *  - number tolerance, loose "5" vs 5, null vs missing
 *  - differences the rules hid are kept separately so they can be shown on demand
 */
import { Json, PathSeg, alignArrays, stableStringify, pathToString } from './json-diff';
import { toJson } from '../../../lib/json';

export interface CompareOptions {
  ignoreKeyOrder: boolean;
  /** Lists without an ID match are compared as sets. */
  ignoreArrayOrder: boolean;
  /** Field names (any depth, case-insensitive) or path globs. */
  ignore: string[];
  matchByKey: boolean;
  /** List pattern ($.data.orders, $.data.orders[*].addons) → ID field, or '' for "by position". */
  matchOverrides: Record<string, string>;
  tolerance: number;
  looseTypes: boolean;
  nullIsMissing: boolean;
}

export const DEFAULT_OPTIONS: CompareOptions = {
  ignoreKeyOrder: true, ignoreArrayOrder: false, ignore: [], matchByKey: true, matchOverrides: {},
  tolerance: 0, looseTypes: false, nullIsMissing: false,
};

/** Fields that differ on every call: one click adds them all. */
export const CHANGING_FIELDS = [
  'timestamp', 'time', 'createdAt', 'updatedAt', 'modifiedAt', 'lastModified', 'last-modified', 'serverTime', 'responseTime',
  'traceId', 'requestId', 'correlationId', 'spanId', 'x-request-id', 'x-amzn-requestid', 'x-amzn-trace-id',
  'etag', '__v', 'version', 'nonce', 'signature', 'token', 'accessToken', 'expiresAt', 'expires',
];
export const MONGO_ID_FIELDS = ['_id', '$oid'];

export type ChangeKind = 'added' | 'removed' | 'changed';
export interface Diff {
  kind: ChangeKind;
  /** Path in normalised B (A for removed items). */
  path: PathSeg[];
  pathA: PathSeg[];
  /** Readable path; list items matched by ID read like orders[orderId=ORD-1]. */
  label: string;
  before?: Json;
  after?: Json;
}

export interface ListMatch {
  pattern: string;
  /** ID field used, or null when compared by position. */
  key: string | null;
  auto: boolean;
  candidates: string[];
  /** Items whose position differs but were matched (not reported as changes). */
  moved: number;
}

export interface CompareResult {
  normA: Json;
  normB: Json;
  changes: Diff[];
  ignored: Diff[];
  matches: ListMatch[];
  /** B was reordered to line up with A (a JSON Patch of the normalised pair wouldn't apply to the real B). */
  reordered: boolean;
}

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v: unknown): v is Record<string, Json> => v !== null && typeof v === 'object' && !Array.isArray(v);
const IDENT = /^[A-Za-z_$][\w$]*$/;
const ID_LIKE = /^(id|_id|uuid|guid|key|code)$|(Id|ID|_id|Uuid|Code|Number|No|Ref)$/;

// ── Ignore rules ────────────────────────────────────────────────────────────

type Rule = { name: string } | { segs: string[] };

export function compileRules(rules: string[]): Rule[] {
  return rules.map(r => r.trim()).filter(Boolean).map(r => {
    const s = r.replace(/^\$\.?/, '').replace(/\[(\*|\d+)\]/g, '.$1').replace(/\["([^"]*)"\]/g, '.$1').replace(/^\./, '');
    return /[.*]/.test(s) ? { segs: s.split('.').filter(Boolean).map(x => x.toLowerCase()) } : { name: s.toLowerCase() };
  });
}

function globMatch(segs: string[], path: string[], i = 0, j = 0): boolean {
  if (i === segs.length) return j === path.length;
  if (segs[i] === '**') {
    for (let k = j; k <= path.length; k++) if (globMatch(segs, path, i + 1, k)) return true;
    return false;
  }
  if (j === path.length) return false;
  return (segs[i] === '*' || segs[i] === path[j]) && globMatch(segs, path, i + 1, j + 1);
}

export function isIgnored(rules: Rule[], path: PathSeg[]): boolean {
  if (!rules.length) return false;
  const key = String(path[path.length - 1]).toLowerCase();
  let low: string[] | null = null;
  return rules.some(r => {
    if ('name' in r) return typeof path[path.length - 1] === 'string' && key === r.name;
    low ??= path.map(p => String(p).toLowerCase());
    return globMatch(r.segs, low);
  });
}

// ── List matching ───────────────────────────────────────────────────────────

/** Identity of a value usable as an ID: strings, numbers, or Mongo {"$oid": …}. */
function idOf(v: Json | undefined): string | undefined {
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint') return typeof v + ':' + v;
  if (isObj(v) && Object.keys(v).length === 1 && typeof v['$oid'] === 'string') return 'oid:' + v['$oid'];
  return undefined;
}

function idText(v: Json | undefined): string {
  const t = isObj(v) ? String(v['$oid']) : String(v);
  return /^[\w.:@-]+$/.test(t) ? t : JSON.stringify(t);
}

/** Fields present in every item with a unique, ID-like value on each side. */
export function keyCandidates(A: Json[], B: Json[]): string[] {
  const all = [...A, ...B];
  if (!all.length || !all.every(isObj)) return [];
  const unique = (list: Json[], k: string) => new Set(list.map(o => idOf((o as Record<string, Json>)[k]))).size === list.length;
  const keys = Object.keys(all[0] as object).filter(k => all.every(o => idOf((o as Record<string, Json>)[k]) !== undefined));
  return keys.filter(k => unique(A, k) && unique(B, k));
}

function autoKey(A: Json[], B: Json[], cands: string[]): string | null {
  const ranked = cands.filter(k => ID_LIKE.test(k)).sort((x, y) => rank(x) - rank(y));
  for (const k of ranked) {
    if (!A.length || !B.length) return k;
    const ids = new Set(A.map(o => idOf((o as Record<string, Json>)[k])));
    if (B.some(o => ids.has(idOf((o as Record<string, Json>)[k])))) return k;
  }
  return null;
}
const rank = (k: string) => { const i = ['id', '_id', 'uuid', 'guid', 'key', 'code'].indexOf(k); return i < 0 ? 10 : i; };

/** Number of matched items that are out of order (count minus longest increasing run). */
function movedCount(seq: number[]): number {
  const tails: number[] = [];
  for (const x of seq) {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (tails[m] < x) lo = m + 1; else hi = m; }
    tails[lo] = x;
  }
  return seq.length - tails.length;
}

/** "$.data.orders[*].addons" for every instance of a list (indexes replaced). */
export function listPattern(path: PathSeg[]): string {
  return '$' + path.map(p => (typeof p === 'number' ? '[*]' : IDENT.test(p) ? `.${p}` : `[${JSON.stringify(p)}]`)).join('');
}

// ── Compare ─────────────────────────────────────────────────────────────────

class Run {
  rules: Rule[];
  /** Normalised list → ID field; normalised item → its ID label. */
  listKey = new WeakMap<Json[], string>();
  itemId = new WeakMap<object, string>();
  itemLabel = new WeakMap<object, string>();
  matches = new Map<string, ListMatch>();
  reordered = false;

  private o: CompareOptions;

  constructor(o: CompareOptions, withRules: boolean) {
    this.rules = withRules ? compileRules(o.ignore) : [];
    this.o = withRules ? o : { ...o, tolerance: 0, looseTypes: false, nullIsMissing: false };
  }

  private keys(v: Record<string, Json>, path: PathSeg[]) {
    const keys = Object.keys(v).filter(k => !isIgnored(this.rules, [...path, k]));
    return this.o.ignoreKeyOrder ? keys.sort() : keys;
  }

  private sortSet(arr: Json[]) {
    return arr.map(x => [stableStringify(x), x] as const).sort((p, q) => (p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : 0)).map(p => p[1]);
  }

  /** Normalise one side on its own. */
  one(v: Json, path: PathSeg[]): Json {
    if (Array.isArray(v)) {
      const arr = v.map((x, i) => this.one(x, [...path, i]));
      return this.o.ignoreArrayOrder ? this.sortSet(arr) : arr;
    }
    if (isObj(v)) {
      const out: Record<string, Json> = Object.create(null);
      for (const k of this.keys(v, path)) out[k] = this.one(v[k], [...path, k]);
      return out;
    }
    return v;
  }

  /** Normalise both sides together so lists can be lined up by ID. */
  both(a: Json, b: Json, path: PathSeg[]): [Json, Json] {
    if (Array.isArray(a) && Array.isArray(b)) return this.lists(a, b, path);
    if (isObj(a) && isObj(b)) {
      const oa: Record<string, Json> = Object.create(null), ob: Record<string, Json> = Object.create(null);
      const shared = new Map<string, Json>();
      for (const k of this.keys(a, path)) {
        if (has(b, k)) { const [p, q] = this.both(a[k], b[k], [...path, k]); oa[k] = p; shared.set(k, q); }
        else oa[k] = this.one(a[k], [...path, k]);
      }
      for (const k of this.keys(b, path)) ob[k] = shared.has(k) ? shared.get(k)! : this.one(b[k], [...path, k]);
      return [oa, ob];
    }
    return [this.one(a, path), this.one(b, path)];
  }

  private lists(a: Json[], b: Json[], path: PathSeg[]): [Json, Json] {
    const pattern = listPattern(path);
    const cands = keyCandidates(a, b);
    const ov = this.o.matchOverrides[pattern];
    const key = ov !== undefined ? (ov && cands.includes(ov) ? ov : null) : this.o.matchByKey ? autoKey(a, b, cands) : null;
    let na: Json[], nb: Json[];

    if (key) {
      const byId = new Map(b.map((y, j) => [idOf((y as Record<string, Json>)[key])!, j]));
      const used = new Set<number>(), order: number[] = [];
      na = []; nb = [];
      a.forEach((x, i) => {
        const id = idOf((x as Record<string, Json>)[key])!;
        const j = byId.get(id);
        const label = `[${key}=${idText((x as Record<string, Json>)[key])}]`;
        if (j === undefined) { const p = this.one(x, [...path, i]); this.tag(p, id, label); na.push(p); return; }
        const [p, q] = this.both(x, b[j], [...path, i]);
        this.tag(p, id, label); this.tag(q, id, label);
        na.push(p); nb.push(q); used.add(j); order.push(j);
      });
      b.forEach((y, j) => {
        if (used.has(j)) return;
        const q = this.one(y, [...path, j]);
        this.tag(q, idOf((y as Record<string, Json>)[key])!, `[${key}=${idText((y as Record<string, Json>)[key])}]`);
        nb.push(q); order.push(j);
      });
      if (order.some((j, k) => j !== k)) this.reordered = true;
      this.listKey.set(na, key); this.listKey.set(nb, key);
      this.note(pattern, key, ov === undefined, cands, movedCount(order.slice(0, used.size)));
    } else {
      if (cands.length) this.note(pattern, null, ov === undefined, cands, 0);
      if (this.o.ignoreArrayOrder) {
        na = this.sortSet(a.map((x, i) => this.one(x, [...path, i])));
        nb = this.sortSet(b.map((y, j) => this.one(y, [...path, j])));
      } else {
        na = []; nb = [];
        const n = Math.max(a.length, b.length);
        for (let i = 0; i < n; i++) {
          if (i < a.length && i < b.length) { const [p, q] = this.both(a[i], b[i], [...path, i]); na.push(p); nb.push(q); }
          else if (i < a.length) na.push(this.one(a[i], [...path, i]));
          else nb.push(this.one(b[i], [...path, i]));
        }
      }
    }
    return [na, nb];
  }

  private tag(v: Json, id: string, label: string) {
    if (v !== null && typeof v === 'object') { this.itemId.set(v, id); this.itemLabel.set(v, label); }
  }

  private note(pattern: string, key: string | null, auto: boolean, candidates: string[], moved: number) {
    const m = this.matches.get(pattern);
    if (m) { m.moved += moved; return; }
    this.matches.set(pattern, { pattern, key, auto, candidates, moved });
  }

  // ── Diff ──────────────────────────────────────────────────────────────────

  private same(a: Json, b: Json): boolean {
    if (a === b) return true;
    const { tolerance: tol, looseTypes } = this.o;
    const near = (x: unknown, y: unknown) => typeof x === 'number' && typeof y === 'number' && tol > 0 && Math.abs(x - y) <= tol + 1e-12;
    if (near(a, b)) return true;
    if (!looseTypes) return false;
    const coerce = (x: Json): Json => {
      if (typeof x !== 'string' || !x.trim()) return x;
      if (x === 'true' || x === 'false') return x === 'true';
      if (/^-?\d{16,}$/.test(x.trim()) && !Number.isSafeInteger(+x)) return BigInt(x.trim()) as unknown as Json;
      return Number.isFinite(+x) ? +x : x;
    };
    const p = coerce(a), q = coerce(b);
    return p === q || near(p, q);
  }

  diff(a: Json, b: Json, path: PathSeg[], pathA: PathSeg[], lab: string, labA: string, out: Diff[]): Diff[] {
    if (a === b) return out;
    if (isObj(a) && isObj(b)) {
      const seg = (k: string) => (IDENT.test(k) ? `.${k}` : `[${JSON.stringify(k)}]`);
      for (const k of Object.keys(a)) {
        if (!has(b, k)) {
          if (!(this.o.nullIsMissing && a[k] === null)) out.push({ kind: 'removed', path: [...pathA, k], pathA: [...pathA, k], label: labA + seg(k), before: a[k] });
        } else this.diff(a[k], b[k], [...path, k], [...pathA, k], lab + seg(k), labA + seg(k), out);
      }
      for (const k of Object.keys(b)) {
        if (!has(a, k) && !(this.o.nullIsMissing && b[k] === null)) out.push({ kind: 'added', path: [...path, k], pathA: [...pathA, k], label: lab + seg(k), after: b[k] });
      }
      return out;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      const key = this.listKey.get(a);
      if (key && this.listKey.get(b) === key) return this.keyed(a, b, path, pathA, lab, labA, out);
      return this.positional(a, b, path, pathA, lab, labA, out);
    }
    if (!this.same(a, b)) out.push({ kind: 'changed', path, pathA, label: lab, before: a, after: b });
    return out;
  }

  private keyed(a: Json[], b: Json[], path: PathSeg[], pathA: PathSeg[], lab: string, labA: string, out: Diff[]) {
    const jOf = new Map<string, number>();
    b.forEach((y, j) => jOf.set(this.itemId.get(y as object)!, j));
    const seen = new Set<number>();
    a.forEach((x, i) => {
      const id = this.itemId.get(x as object)!, l = this.itemLabel.get(x as object)!;
      const j = jOf.get(id);
      if (j === undefined) out.push({ kind: 'removed', path: [...pathA, i], pathA: [...pathA, i], label: labA + l, before: x });
      else { seen.add(j); this.diff(x, b[j], [...path, j], [...pathA, i], lab + l, labA + l, out); }
    });
    b.forEach((y, j) => {
      if (!seen.has(j)) out.push({ kind: 'added', path: [...path, j], pathA: [...pathA, j], label: lab + this.itemLabel.get(y as object)!, after: y });
    });
    return out;
  }

  private positional(A: Json[], B: Json[], path: PathSeg[], pathA: PathSeg[], lab: string, labA: string, out: Diff[]) {
    const ops = alignArrays(A.map(stableStringify), B.map(stableStringify));
    let dels: number[] = [], adds: number[] = [];
    const flush = () => {
      const pairs = Math.min(dels.length, adds.length);
      for (let p = 0; p < pairs; p++) this.diff(A[dels[p]], B[adds[p]], [...path, adds[p]], [...pathA, dels[p]], `${lab}[${adds[p]}]`, `${labA}[${dels[p]}]`, out);
      for (const i of dels.slice(pairs)) out.push({ kind: 'removed', path: [...pathA, i], pathA: [...pathA, i], label: `${labA}[${i}]`, before: A[i] });
      for (const j of adds.slice(pairs)) out.push({ kind: 'added', path: [...path, j], pathA: [...pathA, j], label: `${lab}[${j}]`, after: B[j] });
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
}

export function compare(a: Json, b: Json, o: CompareOptions): CompareResult {
  const strict = new Run(o, true);
  const [normA, normB] = strict.both(a, b, []);
  const changes = strict.diff(normA, normB, [], [], '$', '$', []);

  // Same comparison without the ignore rules / tolerance / loose types: whatever is extra was hidden by them.
  const relaxedOn = o.ignore.length || o.tolerance > 0 || o.looseTypes || o.nullIsMissing;
  let ignored: Diff[] = [];
  if (relaxedOn) {
    const relaxed = new Run(o, false);
    const [ra, rb] = relaxed.both(a, b, []);
    const seen = new Set(changes.map(c => c.kind + c.label));
    ignored = relaxed.diff(ra, rb, [], [], '$', '$', []).filter(c => !seen.has(c.kind + c.label));
  }
  return { normA, normB, changes, ignored, matches: [...strict.matches.values()], reordered: strict.reordered };
}

// ── Report ──────────────────────────────────────────────────────────────────

export function summaryText(changes: Diff[]): string {
  const n = (k: ChangeKind) => changes.filter(c => c.kind === k).length;
  const parts = [`${n('changed')} changed`, `${n('added')} added`, `${n('removed')} removed`];
  return parts.join(', ');
}

/** Markdown report for Jira / a PR description. */
export function markdownReport(r: CompareResult, nameA: string, nameB: string, rules: string[], limit = 200): string {
  const cell = (v: Json | undefined) => {
    if (v === undefined) return '';
    const s = toJson(v);
    return '`' + (s.length > 80 ? s.slice(0, 79) + '…' : s).replace(/\|/g, '\\|').replace(/`/g, "'") + '`';
  };
  const lines = [`### API compare: ${nameA} vs ${nameB}`, ''];
  lines.push(r.changes.length ? `**${summaryText(r.changes)}**` : '**No differences**');
  const notes: string[] = [];
  if (r.ignored.length) notes.push(`${r.ignored.length} differences ignored by rules`);
  if (rules.length) notes.push(`ignored fields: ${rules.slice(0, 8).map(x => '`' + x + '`').join(', ')}${rules.length > 8 ? ` and ${rules.length - 8} more` : ''}`);
  for (const m of r.matches) if (m.key) notes.push(`\`${m.pattern}\` matched by \`${m.key}\`${m.moved ? ` (${m.moved} moved)` : ''}`);
  if (notes.length) lines.push('', notes.map(x => `- ${x}`).join('\n'));
  if (r.changes.length) {
    lines.push('', `| Change | Path | ${nameA} | ${nameB} |`, '|---|---|---|---|');
    for (const c of r.changes.slice(0, limit)) {
      const kind = c.kind === 'added' ? 'Added' : c.kind === 'removed' ? 'Removed' : 'Changed';
      lines.push(`| ${kind} | \`${c.label.replace(/\|/g, '\\|')}\` | ${cell(c.before)} | ${cell(c.after)} |`);
    }
    if (r.changes.length > limit) lines.push('', `…and ${r.changes.length - limit} more.`);
  }
  return lines.join('\n');
}

export { pathToString };
