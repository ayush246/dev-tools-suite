/**
 * Small .proto parser (proto2 / proto3 / editions syntax) — enough to put names and
 * types on decoded fields. Services, options and imports are read past, not used.
 */

export type Scalar =
  | 'double' | 'float' | 'int32' | 'int64' | 'uint32' | 'uint64' | 'sint32' | 'sint64'
  | 'fixed32' | 'fixed64' | 'sfixed32' | 'sfixed64' | 'bool' | 'string' | 'bytes';

export const SCALARS = new Set<string>([
  'double', 'float', 'int32', 'int64', 'uint32', 'uint64', 'sint32', 'sint64',
  'fixed32', 'fixed64', 'sfixed32', 'sfixed64', 'bool', 'string', 'bytes',
]);

export interface FieldDef {
  name: string;
  number: number;
  /** Scalar name, or the resolved full name of a message / enum. */
  type: string;
  kind: 'scalar' | 'message' | 'enum' | 'group';
  repeated: boolean;
  /** For map<K, V> fields: the synthetic entry message is `type`. */
  map?: boolean;
}

export interface MessageDef {
  fullName: string;
  name: string;
  fields: Map<number, FieldDef>;
  /** Synthetic map entry. */
  mapEntry?: boolean;
}

export interface EnumDef { fullName: string; name: string; values: Map<number, string> }

export interface Schema {
  messages: Map<string, MessageDef>;
  enums: Map<string, EnumDef>;
  /** Top-level and nested messages in file order, map entries left out. */
  order: string[];
}

// ── Well-known types (google/protobuf/*.proto), so users don't need to paste them ──

const WKT = `
package google.protobuf;
message Timestamp { int64 seconds = 1; int32 nanos = 2; }
message Duration { int64 seconds = 1; int32 nanos = 2; }
message Empty {}
message FieldMask { repeated string paths = 1; }
message DoubleValue { double value = 1; }
message FloatValue { float value = 1; }
message Int64Value { int64 value = 1; }
message UInt64Value { uint64 value = 1; }
message Int32Value { int32 value = 1; }
message UInt32Value { uint32 value = 1; }
message BoolValue { bool value = 1; }
message StringValue { string value = 1; }
message BytesValue { bytes value = 1; }
message Any { string type_url = 1; bytes value = 2; }
`;

export const WRAPPERS = new Set([
  'google.protobuf.DoubleValue', 'google.protobuf.FloatValue', 'google.protobuf.Int64Value', 'google.protobuf.UInt64Value',
  'google.protobuf.Int32Value', 'google.protobuf.UInt32Value', 'google.protobuf.BoolValue', 'google.protobuf.StringValue', 'google.protobuf.BytesValue',
]);

// ── Tokenizer ────────────────────────────────────────────────────────────────

interface Tok { t: string; line: number }

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0, line = 1;
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; }
      i += 2; continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== c) { if (src[j] === '\\') s += src[j++]; s += src[j++]; }
      // The quote stays on, so a "}" in some text is never taken for a real one.
      out.push({ t: c + s, line }); i = j + 1; continue;
    }
    const m = /^[A-Za-z_.][\w.]*|^-?(0x[0-9a-f]+|\d+(\.\d*)?(e[+-]?\d+)?)/i.exec(src.slice(i, i + 200));
    if (m) { out.push({ t: m[0], line }); i += m[0].length; continue; }
    out.push({ t: c, line }); i++;
  }
  return out;
}

export class SchemaError extends Error {
  constructor(msg: string, readonly line: number) { super(`Line ${line}: ${msg}`); }
}

// ── Parser ───────────────────────────────────────────────────────────────────

interface RawField { name: string; number: number; type: string; repeated: boolean; map?: boolean; group?: boolean; line: number }
interface RawMsg { fullName: string; name: string; scope: string; fields: RawField[]; mapEntry?: boolean }

export function parseSchema(src: string): Schema {
  const rawMsgs: RawMsg[] = [];
  const enums = new Map<string, EnumDef>();
  for (const text of [WKT, src]) parseFile(text, rawMsgs, enums, text === WKT);
  return resolve(rawMsgs, enums);
}

function parseFile(src: string, rawMsgs: RawMsg[], enums: Map<string, EnumDef>, builtin: boolean) {
  const toks = tokenize(src);
  let p = 0;
  let pkg = '';
  const peek = (o = 0) => toks[p + o]?.t;
  const line = () => toks[Math.min(p, toks.length - 1)]?.line ?? 1;
  const err = (msg: string): never => { throw new SchemaError(msg, line()); };
  const next = () => (p < toks.length ? toks[p++].t : err('Unexpected end of file'));
  const expect = (t: string) => { const got = next(); if (got !== t) err(`Expected "${t}" but found "${got}"`); };
  const skipStatement = () => { let depth = 0; while (p < toks.length) { const t = next(); if (t === '{') depth++; else if (t === '}') { if (--depth <= 0) return; } else if (t === ';' && depth === 0) return; } };
  const skipBlock = () => { while (p < toks.length && peek() !== '{') next(); expect('{'); let d = 1; while (d > 0) { const t = next(); if (t === '{') d++; else if (t === '}') d--; } };
  const skipBrackets = () => { if (peek() !== '[') return; let d = 0; do { const t = next(); if (t === '[') d++; else if (t === ']') d--; } while (d > 0); };
  const num = () => { const t = next(); const n = Number(t); if (!Number.isInteger(n)) err(`Expected a number but found "${t}"`); return n; };
  const join = (scope: string, name: string) => (scope ? `${scope}.${name}` : name);

  const parseEnum = (scope: string) => {
    const name = next();
    const fullName = join(scope, name);
    const values = new Map<number, string>();
    expect('{');
    while (peek() !== '}') {
      if (peek() === ';') { next(); continue; }
      if (peek() === 'option' || peek() === 'reserved') { skipStatement(); continue; }
      const vName = next();
      expect('=');
      const n = num();
      skipBrackets();
      expect(';');
      if (!values.has(n)) values.set(n, vName);
    }
    next();
    enums.set(fullName, { fullName, name, values });
  };

  const parseField = (msg: RawMsg, label: string | null) => {
    const ln = line();
    let type = next();
    if (type === 'group') {
      // proto2: repeated group Result = 1 { ... }
      const gName = next();
      expect('=');
      const n = num();
      skipBrackets();
      const sub: RawMsg = { fullName: join(msg.fullName, gName), name: gName, scope: msg.fullName, fields: [] };
      rawMsgs.push(sub);
      parseBody(sub);
      msg.fields.push({ name: gName.toLowerCase(), number: n, type: gName, repeated: label === 'repeated', group: true, line: ln });
      return;
    }
    if (type === 'map') {
      expect('<'); const k = next(); expect(','); const v = next(); expect('>');
      const name = next(); expect('='); const n = num(); skipBrackets(); expect(';');
      const entryName = name.replace(/(^|_)(\w)/g, (_, __, ch: string) => ch.toUpperCase()) + 'Entry';
      const entry: RawMsg = { fullName: join(msg.fullName, entryName), name: entryName, scope: msg.fullName, mapEntry: true, fields: [
        { name: 'key', number: 1, type: k, repeated: false, line: ln },
        { name: 'value', number: 2, type: v, repeated: false, line: ln },
      ] };
      rawMsgs.push(entry);
      msg.fields.push({ name, number: n, type: entryName, repeated: true, map: true, line: ln });
      return;
    }
    if (type === 'stream') type = next();
    const name = next();
    expect('=');
    const n = num();
    skipBrackets();
    expect(';');
    msg.fields.push({ name, number: n, type, repeated: label === 'repeated', line: ln });
  };

  const parseBody = (msg: RawMsg) => {
    expect('{');
    while (peek() !== '}') {
      if (p >= toks.length) err(`Missing "}" for message ${msg.name}`);
      const t = peek();
      if (t === ';') { next(); continue; }
      if (t === 'message') { next(); parseMessage(msg.fullName); continue; }
      if (t === 'enum') { next(); parseEnum(msg.fullName); continue; }
      if (t === 'option' || t === 'reserved' || t === 'extensions') { skipStatement(); continue; }
      if (t === 'extend') { skipBlock(); continue; }
      if (t === 'oneof') {
        next(); next(); expect('{');
        while (peek() !== '}') {
          if (peek() === ';') { next(); continue; }
          if (peek() === 'option') { skipStatement(); continue; }
          parseField(msg, null);
        }
        next();
        continue;
      }
      let label: string | null = null;
      if (t === 'repeated' || t === 'optional' || t === 'required') label = next();
      parseField(msg, label);
    }
    next();
  };

  const parseMessage = (scope: string) => {
    const name = next();
    const msg: RawMsg = { fullName: join(scope, name), name, scope, fields: [] };
    rawMsgs.push(msg);
    parseBody(msg);
  };

  while (p < toks.length) {
    const t = next();
    if (t === ';') continue;
    if (t === 'syntax' || t === 'edition' || t === 'import' || t === 'option') { p--; skipStatement(); continue; }
    if (t === 'package') { pkg = next(); expect(';'); continue; }
    if (t === 'message') { parseMessage(pkg); continue; }
    if (t === 'enum') { parseEnum(pkg); continue; }
    if (t === 'service' || t === 'extend') { skipBlock(); continue; }
    if (!builtin) err(`Unexpected "${t}" — expected message, enum, package or import`);
  }
}

function resolve(raw: RawMsg[], enums: Map<string, EnumDef>): Schema {
  const names = new Set(raw.map(m => m.fullName));
  const lookup = (type: string, scope: string): { full: string; kind: 'message' | 'enum' } | null => {
    if (type.startsWith('.')) {
      const full = type.slice(1);
      return names.has(full) ? { full, kind: 'message' } : enums.has(full) ? { full, kind: 'enum' } : null;
    }
    let s = scope;
    for (;;) {
      const full = s ? `${s}.${type}` : type;
      if (names.has(full)) return { full, kind: 'message' };
      if (enums.has(full)) return { full, kind: 'enum' };
      if (!s) return null;
      s = s.includes('.') ? s.slice(0, s.lastIndexOf('.')) : '';
    }
  };

  const messages = new Map<string, MessageDef>();
  const order: string[] = [];
  for (const m of raw) {
    const fields = new Map<number, FieldDef>();
    for (const f of m.fields) {
      if (SCALARS.has(f.type)) { fields.set(f.number, { name: f.name, number: f.number, type: f.type, kind: 'scalar', repeated: f.repeated }); continue; }
      // Fields are resolved from inside their message, so nested types are found first.
      const r = lookup(f.type, m.fullName);
      if (!r) throw new SchemaError(`Unknown type "${f.type}" in ${m.name}.${f.name}`, f.line);
      fields.set(f.number, { name: f.name, number: f.number, type: r.full, kind: f.group ? 'group' : r.kind, repeated: f.repeated, map: f.map });
    }
    messages.set(m.fullName, { fullName: m.fullName, name: m.name, fields, mapEntry: m.mapEntry });
    if (!m.mapEntry && !m.fullName.startsWith('google.protobuf.')) order.push(m.fullName);
  }
  return { messages, enums, order };
}

/** "3 messages · 1 enum" */
export function describeSchema(s: Schema): string {
  const userEnums = [...s.enums.keys()].length;
  const m = s.order.length;
  return `${m} message${m === 1 ? '' : 's'}${userEnums ? ` · ${userEnums} enum${userEnums === 1 ? '' : 's'}` : ''}`;
}
