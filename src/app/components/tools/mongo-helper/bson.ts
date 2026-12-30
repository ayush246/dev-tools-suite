/**
 * Tolerant reader for MongoDB shell output (mongosh, legacy shell, Compass) and Extended JSON,
 * plus writers for plain JSON, Extended JSON (relaxed / canonical) and mongosh syntax.
 * Never evaluates input: it is tokenised and parsed by hand.
 */
import { fromHex, toBase64, hex2 } from '../../../lib/bytes';

export type BVal =
  | { k: 'null' }
  | { k: 'undefined' }
  | { k: 'bool'; v: boolean }
  | { k: 'str'; v: string }
  /** Plain number literal; raw text kept so big integers survive. */
  | { k: 'num'; raw: string }
  | { k: 'int'; raw: string }
  | { k: 'long'; raw: string }
  | { k: 'double'; raw: string }
  | { k: 'decimal'; raw: string }
  | { k: 'oid'; hex: string }
  | { k: 'date'; ms: number }
  | { k: 'ts'; t: number; i: number }
  | { k: 'bin'; sub: number; b64: string }
  | { k: 'uuid'; v: string }
  | { k: 'regex'; pattern: string; flags: string }
  | { k: 'minkey' }
  | { k: 'maxkey' }
  | { k: 'arr'; items: BVal[] }
  | { k: 'obj'; entries: [string, BVal][] };

export type Format = 'plain' | 'relaxed' | 'canonical' | 'shell';

export class ParseError extends Error {
  constructor(message: string, readonly line: number, readonly col: number) { super(message); }
}

export interface ParseStats { docs: number; oids: number; dates: number; longs: number; other: number }

// ── Builders (used by the SQL translator and pipeline tools too) ───────────

export const B = {
  str: (v: string): BVal => ({ k: 'str', v }),
  num: (n: number | string): BVal => ({ k: 'num', raw: String(n) }),
  bool: (v: boolean): BVal => ({ k: 'bool', v }),
  nul: (): BVal => ({ k: 'null' }),
  arr: (items: BVal[]): BVal => ({ k: 'arr', items }),
  obj: (entries: [string, BVal][]): BVal => ({ k: 'obj', entries }),
  regex: (pattern: string, flags = ''): BVal => ({ k: 'regex', pattern, flags }),
};

export function getKey(o: BVal, key: string): BVal | undefined {
  return o.k === 'obj' ? o.entries.find(e => e[0] === key)?.[1] : undefined;
}

// ── Tokeniser ──────────────────────────────────────────────────────────────

type TokType = 'str' | 'num' | 'ident' | 'punct' | 'regex' | 'eof';
interface Tok { t: TokType; v: string; pos: number; flags?: string }

const PUNCT = '{}[](),:';
const IDENT_START = /[A-Za-z_$]/;
const IDENT_PART = /[A-Za-z0-9_$.]/;

function lineCol(src: string, pos: number) {
  const before = src.slice(0, pos).split('\n');
  return { line: before.length, col: before[before.length - 1].length + 1 };
}

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const err = (msg: string, at = i): never => { const lc = lineCol(src, at); throw new ParseError(msg, lc.line, lc.col); };
  // A '/' starts a regex literal only where a value is expected.
  const valueExpected = () => {
    const p = out[out.length - 1];
    return !p || (p.t === 'punct' && ':[,('.includes(p.v));
  };
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 2; continue; }
    if (PUNCT.includes(c)) { out.push({ t: 'punct', v: c, pos: i }); i++; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const start = i++;
      let s = '';
      while (true) {
        if (i >= src.length) err('This text has an opening quote but no closing quote', start);
        const ch = src[i];
        if (ch === c) { i++; break; }
        if (ch === '\\') {
          const n = src[i + 1];
          const map: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', '0': '\0' };
          if (n === 'u') {
            const hex = src[i + 2] === '{' ? src.slice(i + 3, src.indexOf('}', i)) : src.slice(i + 2, i + 6);
            if (!/^[0-9a-f]{1,6}$/i.test(hex) || parseInt(hex, 16) > 0x10ffff) err('This \\u code is not finished');
            s += String.fromCodePoint(parseInt(hex, 16));
            i += src[i + 2] === '{' ? hex.length + 4 : 6;
            continue;
          }
          if (n === 'x') { s += String.fromCharCode(parseInt(src.slice(i + 2, i + 4), 16)); i += 4; continue; }
          s += map[n] ?? n;
          i += 2;
          continue;
        }
        s += ch;
        i++;
      }
      out.push({ t: 'str', v: s, pos: start });
      continue;
    }
    if (c === '/' && valueExpected()) {
      const start = i++;
      let p = '', inClass = false;
      while (true) {
        if (i >= src.length || src[i] === '\n') err('This regular expression has no closing /', start);
        const ch = src[i];
        if (ch === '\\') { p += ch + src[i + 1]; i += 2; continue; }
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) { i++; break; }
        p += ch;
        i++;
      }
      let flags = '';
      while (i < src.length && /[a-z]/i.test(src[i])) flags += src[i++];
      out.push({ t: 'regex', v: p, flags, pos: start });
      continue;
    }
    if (/[-+0-9.]/.test(c)) {
      const m = /^[-+]?(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|Infinity)/.exec(src.slice(i));
      if (m && m[0] !== '-' && m[0] !== '+') {
        let raw = m[0];
        i += raw.length;
        if (src[i] === 'n') i++; // BigInt literal 123n
        if (/^[-+]?0[xX]/.test(raw)) raw = (raw[0] === '-' ? '-' : '') + BigInt(raw.replace(/^[-+]/, ''));
        out.push({ t: 'num', v: raw.replace(/^\+/, ''), pos: i - m[0].length });
        continue;
      }
    }
    if (IDENT_START.test(c) || (c === '.' && IDENT_START.test(src[i + 1] ?? ''))) {
      const start = i++;
      while (i < src.length && IDENT_PART.test(src[i])) i++;
      out.push({ t: 'ident', v: src.slice(start, i), pos: start });
      continue;
    }
    err(`Unexpected character “${c}”`);
  }
  out.push({ t: 'eof', v: '', pos: src.length });
  return out;
}

// ── Parser ─────────────────────────────────────────────────────────────────

export interface ParseOptions {
  /** Turn {$oid: …}, {$date: …} and friends into typed values (Extended JSON input). Default true. */
  ejson?: boolean;
}

/** Remove shell chrome: prompts, "Type "it" for more", "Cursor id …" lines. */
export function stripShellNoise(text: string): string {
  return text
    .split('\n')
    .filter(l => !/^\s*Type "it" for more\s*$/i.test(l))
    .filter(l => !/^\s*(?:[\w.-]+(?: \[[^\]]*\])? )?[\w.-]+>\s*(?:db\.|use |show |it\s*$|$)/.test(l))
    .join('\n');
}

class Parser {
  private p = 0;
  stats: ParseStats = { docs: 0, oids: 0, dates: 0, longs: 0, other: 0 };
  constructor(private src: string, private toks: Tok[], private opts: ParseOptions) {}

  get tok() { return this.toks[this.p]; }
  atEnd() { return this.tok.t === 'eof'; }

  err(msg: string, at = this.tok.pos): never { const lc = lineCol(this.src, at); throw new ParseError(msg, lc.line, lc.col); }

  eat(v: string) {
    if (this.tok.t !== 'punct' || this.tok.v !== v) this.err(`Expected “${v}” here${this.tok.t === 'eof' ? ' but the text ended' : ''}`);
    this.p++;
  }

  maybe(v: string) {
    if (this.tok.t === 'punct' && this.tok.v === v) { this.p++; return true; }
    return false;
  }

  private depth = 0;
  value(): BVal {
    if (this.depth > 500) this.err('This is nested more than 500 levels deep');
    this.depth++;
    const v = this.read();
    this.depth--;
    return v;
  }
  private read(): BVal {
    const t = this.tok;
    switch (t.t) {
      case 'str': this.p++; return { k: 'str', v: t.v };
      case 'num': this.p++; return { k: 'num', raw: t.v };
      case 'regex': this.p++; return { k: 'regex', pattern: t.v, flags: t.flags ?? '' };
      case 'punct':
        if (t.v === '{') return this.object();
        if (t.v === '[') return this.array();
        if (t.v === '(') { this.p++; const v = this.value(); this.eat(')'); return v; }
        return this.err(`Expected a value but found “${t.v}”`);
      case 'ident': return this.identValue();
      default: return this.err('Expected a value but the text ended');
    }
  }

  object(): BVal {
    const start = this.tok.pos;
    this.eat('{');
    const entries: [string, BVal][] = [];
    while (!this.maybe('}')) {
      if (this.tok.t === 'eof') this.err('This { is never closed', start);
      const kt = this.tok;
      let key: string;
      if (kt.t === 'str' || kt.t === 'ident' || kt.t === 'num') { key = kt.v; this.p++; }
      else this.err(`Expected a field name but found “${kt.v}”`);
      this.eat(':');
      entries.push([key!, this.value()]);
      if (!this.maybe(',') && !(this.tok.t === 'punct' && this.tok.v === '}')) this.err('Expected “,” or “}” after this value');
    }
    const o: BVal = { k: 'obj', entries };
    return this.opts.ejson === false ? o : this.fromEjson(o);
  }

  array(): BVal {
    const start = this.tok.pos;
    this.eat('[');
    const items: BVal[] = [];
    while (!this.maybe(']')) {
      if (this.tok.t === 'eof') this.err('This [ is never closed', start);
      if (this.maybe(',')) continue; // tolerate holes / double commas
      items.push(this.value());
      if (!this.maybe(',') && !(this.tok.t === 'punct' && this.tok.v === ']')) this.err('Expected “,” or “]” after this value');
    }
    return { k: 'arr', items };
  }

  /** Arguments of Name( … ). */
  args(): BVal[] {
    const out: BVal[] = [];
    this.eat('(');
    while (!this.maybe(')')) {
      out.push(this.value());
      if (!this.maybe(',') && !(this.tok.t === 'punct' && this.tok.v === ')')) this.err('Expected “,” or “)”');
    }
    return out;
  }

  identValue(): BVal {
    const t = this.tok;
    let name = t.v;
    this.p++;
    if (name === 'new' && this.tok.t === 'ident') { name = this.tok.v; this.p++; }
    switch (name) {
      case 'true': return { k: 'bool', v: true };
      case 'false': return { k: 'bool', v: false };
      case 'null': return { k: 'null' };
      case 'undefined': return { k: 'undefined' };
      case 'NaN': return { k: 'double', raw: 'NaN' };
      case 'Infinity': return { k: 'double', raw: 'Infinity' };
    }
    const hasArgs = this.tok.t === 'punct' && this.tok.v === '(';
    const args = hasArgs ? this.args() : [];
    const s = (i = 0) => {
      const a = args[i];
      if (!a) return '';
      if (a.k === 'str') return a.v;
      if (a.k === 'num' || a.k === 'long' || a.k === 'int' || a.k === 'double') return a.raw;
      return this.err(`${name}(…) expects a string or number`, t.pos);
    };
    const n = (i = 0) => Number(s(i));
    const hexB64 = (hex: string) => {
      try { return toBase64(fromHex(hex)); } catch { return this.err(`${name} needs pairs of 0-9 / a-f characters (got “${hex}”)`, t.pos); }
    };
    switch (name) {
      case 'ObjectId': case 'ObjectID': case 'BSON.ObjectId': {
        const hex = s().toLowerCase();
        if (!/^[0-9a-f]{24}$/.test(hex)) this.err(`An ObjectId must be 24 hex characters (got “${s()}”)`, t.pos);
        this.stats.oids++;
        return { k: 'oid', hex };
      }
      case 'ISODate': case 'Date': {
        this.stats.dates++;
        if (!args.length) return { k: 'date', ms: Date.now() };
        if (args.length > 1) {
          const p = args.map((_, i) => n(i));
          return { k: 'date', ms: Date.UTC(p[0], p[1], p[2] ?? 1, p[3] ?? 0, p[4] ?? 0, p[5] ?? 0, p[6] ?? 0) };
        }
        const a = args[0];
        const ms = a.k === 'str' ? parseDate(a.v) : Number(s());
        if (!Number.isFinite(ms)) this.err(`“${s()}” is not a date I can read`, t.pos);
        return { k: 'date', ms };
      }
      case 'NumberLong': case 'Long': case 'Int64': case 'Long.fromString': case 'Long.fromNumber': {
        this.stats.longs++;
        const raw = s();
        if (!/^-?\d+$/.test(raw)) this.err(`${name} needs a whole number (got “${raw}”)`, t.pos);
        return { k: 'long', raw };
      }
      case 'NumberInt': case 'Int32': this.stats.other++; return { k: 'int', raw: String(Math.trunc(n())) };
      case 'Double': this.stats.other++; return { k: 'double', raw: s() };
      case 'NumberDecimal': case 'Decimal128': case 'Decimal128.fromString': this.stats.other++; return { k: 'decimal', raw: s() };
      case 'Timestamp': {
        this.stats.other++;
        const a = args[0];
        if (a?.k === 'obj') {
          const tt = getKey(a, 't'), ii = getKey(a, 'i');
          return { k: 'ts', t: tt && 'raw' in tt ? Number(tt.raw) : 0, i: ii && 'raw' in ii ? Number(ii.raw) : 0 };
        }
        return { k: 'ts', t: n(0), i: n(1) };
      }
      case 'BinData': this.stats.other++; return { k: 'bin', sub: n(0), b64: s(1) };
      case 'HexData': this.stats.other++; return { k: 'bin', sub: n(0), b64: hexB64(s(1)) };
      case 'Binary.createFromBase64': this.stats.other++; return { k: 'bin', sub: args[1] ? n(1) : 0, b64: s(0) };
      case 'Binary.createFromHexString': this.stats.other++; return { k: 'bin', sub: args[1] ? n(1) : 0, b64: hexB64(s(0)) };
      case 'UUID': case 'BSON.UUID': this.stats.other++; return { k: 'uuid', v: s().toLowerCase() };
      case 'MinKey': return { k: 'minkey' };
      case 'MaxKey': return { k: 'maxkey' };
      case 'RegExp': case 'BSONRegExp': return { k: 'regex', pattern: s(0), flags: args[1] ? s(1) : '' };
      case 'DBRef': return { k: 'obj', entries: [['$ref', args[0] ?? B.str('')], ['$id', args[1] ?? B.nul()]] };
    }
    if (hasArgs) this.err(`I don't know the shell function ${name}(…)`, t.pos);
    // Bare identifier used as a value (e.g. a variable) — keep it as text.
    return { k: 'str', v: name };
  }

  /** Extended JSON wrappers → typed values. */
  private fromEjson(o: BVal & { k: 'obj' }): BVal {
    const e = o.entries;
    if (!e.length || !e[0][0].startsWith('$')) return o;
    const one = e.length === 1 ? e[0] : null;
    const sv = (v: BVal | undefined) => v?.k === 'str' ? v.v : v && 'raw' in v ? v.raw : undefined;
    if (one) {
      const [key, v] = one;
      switch (key) {
        case '$oid': if (v.k === 'str' && /^[0-9a-f]{24}$/i.test(v.v)) { this.stats.oids++; return { k: 'oid', hex: v.v.toLowerCase() }; } break;
        case '$date': {
          const inner = v.k === 'obj' ? sv(getKey(v, '$numberLong')) : undefined;
          const ms = inner !== undefined ? Number(inner) : v.k === 'str' ? parseDate(v.v) : v.k === 'num' ? Number(v.raw) : v.k === 'long' ? Number(v.raw) : NaN;
          if (Number.isFinite(ms)) { this.stats.dates++; return { k: 'date', ms }; }
          break;
        }
        case '$numberLong': if (sv(v) !== undefined) { this.stats.longs++; return { k: 'long', raw: sv(v)! }; } break;
        case '$numberInt': if (sv(v) !== undefined) return { k: 'int', raw: sv(v)! }; break;
        case '$numberDouble': if (sv(v) !== undefined) return { k: 'double', raw: sv(v)! }; break;
        case '$numberDecimal': if (sv(v) !== undefined) return { k: 'decimal', raw: sv(v)! }; break;
        case '$timestamp': if (v.k === 'obj') return { k: 'ts', t: Number(sv(getKey(v, 't')) ?? 0), i: Number(sv(getKey(v, 'i')) ?? 0) }; break;
        case '$binary': if (v.k === 'obj') return { k: 'bin', sub: parseInt(sv(getKey(v, 'subType')) ?? '0', 16), b64: sv(getKey(v, 'base64')) ?? '' }; break;
        case '$uuid': if (v.k === 'str') return { k: 'uuid', v: v.v.toLowerCase() }; break;
        case '$regularExpression': if (v.k === 'obj') return { k: 'regex', pattern: sv(getKey(v, 'pattern')) ?? '', flags: sv(getKey(v, 'options')) ?? '' }; break;
        case '$minKey': return { k: 'minkey' };
        case '$maxKey': return { k: 'maxkey' };
        case '$undefined': return { k: 'undefined' };
      }
      return o;
    }
    const keys = e.map(x => x[0]).sort().join(',');
    if (keys === '$binary,$type') return { k: 'bin', sub: parseInt(sv(getKey(o, '$type')) ?? '0', 16), b64: sv(getKey(o, '$binary')) ?? '' };
    if (keys === '$options,$regex' && getKey(o, '$regex')?.k === 'str') return { k: 'regex', pattern: sv(getKey(o, '$regex'))!, flags: sv(getKey(o, '$options')) ?? '' };
    return o;
  }
}

function parseDate(s: string): number {
  const t = s.trim();
  // Date-only → midnight UTC (Date() would do that too, but be explicit); no zone → UTC like ISODate.
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return Date.parse(t + 'T00:00:00Z');
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(t)) return Date.parse(t.replace(' ', 'T') + 'Z');
  return Date.parse(t);
}

export interface ParseResult { values: BVal[]; stats: ParseStats }

/** Parse one or more values (documents back to back, optionally comma separated). */
export function parseShell(text: string, opts: ParseOptions = {}): ParseResult {
  const src = stripShellNoise(text);
  const p = new Parser(src, tokenize(src), opts);
  const values: BVal[] = [];
  while (!p.atEnd()) {
    if (p.maybe(',')) continue;
    values.push(p.value());
  }
  if (!values.length) throw new ParseError('Nothing to read', 1, 1);
  // A single array of documents counts as its documents.
  p.stats.docs = values.length === 1 && values[0].k === 'arr' ? values[0].items.length : values.length;
  return { values, stats: p.stats };
}

/** Parse a `db.coll.method(args).chain(args)` call, returning each call's name and arguments. */
export interface Call { name: string; args: BVal[] }
export function parseCalls(text: string, opts: ParseOptions = {}): { target: string; calls: Call[] } | null {
  const src = stripShellNoise(text).trim().replace(/;\s*$/, '').replace(/^db\s*\.\s*/, 'db.');
  if (!src.startsWith('db.')) return null;
  const toks = tokenize(src);
  const p = new Parser(src, toks, opts);
  // db.getCollection('x') or db.x
  let target = '';
  const calls: Call[] = [];
  while (!p.atEnd()) {
    const t = p.tok;
    if (t.t !== 'ident') p.err(`Expected a method name, found “${t.v}”`);
    p['p']++;
    const hasArgs = p.tok.t === 'punct' && p.tok.v === '(';
    const args = hasArgs ? p.args() : [];
    // Identifier tokens include dots: "db.bookings.aggregate" or ".sort".
    const parts = t.v.split('.').filter(Boolean);
    if (!target) {
      if (parts[0] !== 'db') p.err('Expected db.<collection>…');
      if (parts[1] === 'getCollection') { target = args[0]?.k === 'str' ? args[0].v : '?'; parts.splice(0, 2); }
      else { target = parts[1] ?? ''; parts.splice(0, 2); }
      if (!hasArgs && parts.length === 0) continue;
      if (parts.length) calls.push({ name: parts[parts.length - 1], args: hasArgs ? args : [] });
    } else {
      calls.push({ name: parts[parts.length - 1], args });
    }
  }
  return { target, calls };
}

// ── Writers ────────────────────────────────────────────────────────────────

const IDENT_KEY = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const q = (s: string) => JSON.stringify(s);
const sq = (s: string) => "'" + s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  .replace(/[\0-\x1f\u2028\u2029]/g, c => (c === '\n' ? '\\n' : c === '\r' ? '\\r' : c === '\t' ? '\\t' : '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))) + "'";
/** /…/ with any bare slash escaped. Nothing between the slashes would start a comment. */
const regexLit = (p: string, flags: string) => `/${p.replace(/\\[\s\S]|\//g, m => (m === '/' ? '\\/' : m)).replace(/\n/g, '\\n') || '(?:)'}/${flags}`;

function isoOf(ms: number) {
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? String(ms) : d.toISOString();
}

/** A JSON number literal for raw text, or null if it isn't one (NaN, Infinity, 1., .5). */
function jsonNum(raw: string): string | null {
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?$/.test(raw)) return raw;
  const n = Number(raw);
  return Number.isFinite(n) ? String(n) : null;
}

const isInt = (raw: string) => /^-?\d+$/.test(raw);
const isInt32 = (raw: string) => isInt(raw) && Math.abs(Number(raw)) <= 2147483647;

/** Scalar → text, or null for containers. */
function scalar(v: BVal, f: Format): string | null {
  switch (v.k) {
    case 'null': return 'null';
    case 'undefined': return f === 'shell' ? 'undefined' : f === 'plain' ? 'null' : '{ "$undefined": true }';
    case 'bool': return String(v.v);
    case 'str': return f === 'shell' ? sq(v.v) : q(v.v);
    case 'num': {
      if (f === 'canonical') {
        if (isInt32(v.raw)) return `{ "$numberInt": "${v.raw}" }`;
        if (isInt(v.raw)) return `{ "$numberLong": "${v.raw}" }`;
        return `{ "$numberDouble": "${Number(v.raw)}" }`;
      }
      return jsonNum(v.raw) ?? (f === 'shell' ? v.raw : q(v.raw));
    }
    case 'int': return f === 'canonical' ? `{ "$numberInt": "${v.raw}" }` : f === 'shell' ? `Int32(${v.raw})` : v.raw;
    case 'long':
      if (f === 'shell') return `Long(${sq(v.raw)})`;
      if (f === 'canonical') return `{ "$numberLong": "${v.raw}" }`;
      if (f === 'relaxed') return Number.isSafeInteger(Number(v.raw)) ? v.raw : `{ "$numberLong": "${v.raw}" }`;
      return Number.isSafeInteger(Number(v.raw)) ? v.raw : q(v.raw);
    case 'double': {
      const j = jsonNum(v.raw);
      if (f === 'canonical') return `{ "$numberDouble": "${v.raw}" }`;
      if (f === 'shell') return j ?? v.raw;
      if (f === 'relaxed') return j ?? `{ "$numberDouble": "${v.raw}" }`;
      return j ?? q(v.raw);
    }
    case 'decimal': return f === 'shell' ? `Decimal128(${sq(v.raw)})` : f === 'plain' ? (jsonNum(v.raw) ?? q(v.raw)) : `{ "$numberDecimal": "${v.raw}" }`;
    case 'oid': return f === 'shell' ? `ObjectId(${sq(v.hex)})` : f === 'plain' ? q(v.hex) : `{ "$oid": "${v.hex}" }`;
    case 'date': {
      if (f === 'shell') return `ISODate(${sq(isoOf(v.ms))})`;
      if (f === 'plain') return q(isoOf(v.ms));
      const y = new Date(v.ms).getUTCFullYear();
      if (f === 'relaxed' && y >= 1970 && y <= 9999) return `{ "$date": "${isoOf(v.ms)}" }`;
      return `{ "$date": { "$numberLong": "${v.ms}" } }`;
    }
    case 'ts': return f === 'shell' ? `Timestamp({ t: ${v.t}, i: ${v.i} })` : f === 'plain' ? `{ "t": ${v.t}, "i": ${v.i} }` : `{ "$timestamp": { "t": ${v.t}, "i": ${v.i} } }`;
    case 'bin': {
      const sub = hex2(v.sub);
      return f === 'shell' ? `Binary.createFromBase64(${sq(v.b64)}, ${v.sub})` : f === 'plain' ? q(v.b64) : `{ "$binary": { "base64": "${v.b64}", "subType": "${sub}" } }`;
    }
    case 'uuid': return f === 'shell' ? `UUID(${sq(v.v)})` : f === 'plain' ? q(v.v) : `{ "$uuid": "${v.v}" }`;
    case 'regex':
      if (f === 'shell') return regexLit(v.pattern, v.flags);
      if (f === 'plain') return q(`/${v.pattern}/${v.flags}`);
      return `{ "$regularExpression": { "pattern": ${q(v.pattern)}, "options": "${v.flags}" } }`;
    case 'minkey': return f === 'shell' ? 'MinKey()' : f === 'plain' ? '"MinKey"' : '{ "$minKey": 1 }';
    case 'maxkey': return f === 'shell' ? 'MaxKey()' : f === 'plain' ? '"MaxKey"' : '{ "$maxKey": 1 }';
    default: return null;
  }
}

/** Pretty-print. Small containers that fit on one line stay inline. */
export function write(v: BVal, f: Format, indent = 2, width = 80): string {
  const key = (k: string) => f === 'shell' && IDENT_KEY.test(k) ? k : f === 'shell' ? sq(k) : q(k);
  const flat = (x: BVal): string => {
    const s = scalar(x, f);
    if (s !== null) return s;
    if (x.k === 'arr') return x.items.length ? `[ ${x.items.map(flat).join(', ')} ]` : '[]';
    if (x.k === 'obj') return x.entries.length ? `{ ${x.entries.map(([k, val]) => `${key(k)}: ${flat(val)}`).join(', ')} }` : '{}';
    return '';
  };
  const go = (x: BVal, pad: string, used: number): string => {
    const s = scalar(x, f);
    if (s !== null) return s;
    const one = flat(x);
    if (one.length + used <= width && !one.includes('\n')) return one;
    const inner = pad + ' '.repeat(indent);
    if (x.k === 'arr') return `[\n${x.items.map(i => inner + go(i, inner, inner.length)).join(',\n')}\n${pad}]`;
    if (x.k === 'obj') return `{\n${x.entries.map(([k, val]) => { const kk = key(k) + ': '; return inner + kk + go(val, inner, inner.length + kk.length); }).join(',\n')}\n${pad}}`;
    return '';
  };
  return go(v, '', 0);
}

/** Write several documents: one array for JSON formats, one per block for the shell. */
export function writeAll(values: BVal[], f: Format): string {
  if (values.length === 1) return write(values[0], f);
  if (f === 'shell') return values.map(v => write(v, f)).join('\n');
  return write({ k: 'arr', items: values }, f);
}

/** Collapse whitespace when printing compactly (for one-liners). */
export function writeInline(v: BVal, f: Format = 'shell'): string {
  return write(v, f, 2, 100000);
}
