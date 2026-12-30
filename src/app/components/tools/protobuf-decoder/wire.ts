/**
 * Protobuf wire-format decoder that works without a schema (and uses one when given).
 *
 * Every field is decoded into a PbNode that remembers its exact byte range, how it was
 * read (`as`), what else it could be read as (`options` / `alts`) and its JSON value.
 * Decoding never throws: when bytes stop making sense, what was read so far is kept and
 * the place where it stopped is reported. Pure, browser-only.
 */
import { EnumDef, FieldDef, MessageDef, Schema, WRAPPERS } from './schema';
import { setOwn } from '../../../lib/safe-keys';
import { toBase64, toHex as hex } from '../../../lib/bytes';

export type As =
  | 'uint' | 'int' | 'sint' | 'bool' | 'date' | 'hex' | 'float' | 'double' | 'enum'
  | 'message' | 'group' | 'string' | 'bytes'
  | 'packed:uint' | 'packed:int' | 'packed:sint' | 'packed:fixed32' | 'packed:float' | 'packed:fixed64' | 'packed:double';

export const AS_LABEL: Record<As, string> = {
  uint: 'Unsigned number', int: 'Signed number', sint: 'Signed (zigzag)', bool: 'True / false', date: 'Date (epoch)',
  hex: 'Hex number', float: 'Decimal (float)', double: 'Decimal (double)', enum: 'Enum name',
  message: 'Nested message', group: 'Group', string: 'Text', bytes: 'Raw bytes',
  'packed:uint': 'List of numbers', 'packed:int': 'List of signed numbers', 'packed:sint': 'List of zigzag numbers',
  'packed:fixed32': 'List of 32-bit numbers', 'packed:float': 'List of floats',
  'packed:fixed64': 'List of 64-bit numbers', 'packed:double': 'List of doubles',
};

/** Short badge text. */
export const AS_BADGE: Record<As, string> = {
  uint: 'number', int: 'number', sint: 'sint', bool: 'bool', date: 'date', hex: 'hex', float: 'float', double: 'double', enum: 'enum',
  message: 'message', group: 'group', string: 'string', bytes: 'bytes',
  'packed:uint': 'list', 'packed:int': 'list', 'packed:sint': 'list', 'packed:fixed32': 'list', 'packed:float': 'list',
  'packed:fixed64': 'list', 'packed:double': 'list',
};

export const WIRE_NAME = ['varint', 'fixed64', 'length-delimited', 'group start', 'group end', 'fixed32'];

export interface Alt { label: string; value: string }
export interface Stop { offset: number; message: string }

export interface PbNode {
  /** Unique within the result (used for expand/select state). */
  key: string;
  /** Field-number path, e.g. "2.1" — the same for every repeat; names and overrides hang off it. */
  path: string;
  field: number;
  /** -1 for a frame (a whole message in a stream). */
  wire: number;
  /** Byte offsets in the decoded buffer: tag, length prefix (wire 2), value. */
  start: number;
  tagEnd: number;
  valueStart: number;
  end: number;
  as: As;
  auto: As;
  options: As[];
  /** From the schema or the user's label. */
  name?: string;
  /** Schema type, e.g. "string", "Customer". */
  type?: string;
  repeated?: boolean;
  map?: boolean;
  /** One-line display value. */
  value: string;
  /** Full value for the detail bar (strings / bytes). */
  full?: string;
  /** Muted hint after the value, e.g. "looks like 2026-12-22T…". */
  hint?: string;
  alts: Alt[];
  /** JSON value for leaves and special messages; messages build theirs from children. */
  json?: unknown;
  children?: PbNode[];
  /** Where decoding the children stopped, if it did. */
  error?: Stop;
  /** Schema mismatch / not in schema. */
  note?: string;
  /** For frames in a stream. */
  frame?: { label: string; compressed?: boolean; trailer?: boolean };
}

export interface Hints {
  /** path → how to read it. */
  as: Record<string, As>;
  /** path → name. */
  labels: Record<string, string>;
}

interface Ctx {
  buf: Uint8Array;
  hints: Hints;
  schema: Schema | null;
  score: { matched: number; mismatched: number; unknown: number };
}

const MAX_DEPTH = 48;
/** Auto-detected messages with field numbers above this are almost always random bytes. */
const MAX_AUTO_FIELD = 20_000;
const EMPTY_HINTS: Hints = { as: {}, labels: {} };

// ── Small helpers ────────────────────────────────────────────────────────────

export { toBase64 };
export const toHex = (b: Uint8Array, sep = ' ') => hex(b, sep);

function readVarint(b: Uint8Array, pos: number, end: number): [bigint, number] | null {
  let result = 0n, shift = 0n;
  for (let i = pos; i < end; i++) {
    const byte = b[i];
    result |= BigInt(byte & 0x7f) << shift;
    if (!(byte & 0x80)) return [result & 0xffffffffffffffffn, i + 1];
    shift += 7n;
    if (shift > 63n) return null;
  }
  return null;
}

function readTag(b: Uint8Array, pos: number, end: number): [number, number] | null {
  let result = 0, mul = 1;
  for (let i = pos; i < end && i < pos + 5; i++) {
    const byte = b[i];
    result += (byte & 0x7f) * mul;
    if (!(byte & 0x80)) return result > 0xffffffff ? null : [result, i + 1];
    mul *= 128;
  }
  return null;
}

const signed64 = (v: bigint) => BigInt.asIntN(64, v);
const zigzag = (v: bigint) => (v >> 1n) ^ -(v & 1n);
const jsonNum = (v: bigint): number | string => (v >= -9007199254740991n && v <= 9007199254740991n ? Number(v) : v.toString());

const DAY_2000 = 946684800, DAY_2100 = 4102444800;
/** Epoch seconds / ms / µs in 2000–2100 → ISO string. */
function epochToIso(v: bigint): string | null {
  const n = Number(v);
  let ms: number | null = null;
  if (n >= DAY_2000 && n <= DAY_2100) ms = n * 1000;
  else if (n >= DAY_2000 * 1e3 && n <= DAY_2100 * 1e3) ms = n;
  else if (n >= DAY_2000 * 1e6 && n <= DAY_2100 * 1e6) ms = Math.floor(n / 1000);
  return ms == null ? null : iso(ms);
}
const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');

function sigDigits(x: number, precision: number): number {
  return String(+x.toPrecision(precision)).replace(/e.*$/, '').replace(/[-.]/g, '').replace(/^0+/, '').replace(/0+$/, '').length;
}
/** Does this look like a real decimal rather than integer bits seen as a float? */
const niceFloat = (f: number) => Number.isFinite(f) && f !== 0 && Math.abs(f) >= 1e-4 && Math.abs(f) < 1e8 && sigDigits(f, 7) <= 6;
const niceDouble = (d: number) => Number.isFinite(d) && d !== 0 && Math.abs(d) >= 1e-6 && Math.abs(d) < 1e15 && sigDigits(d, 15) <= 10;
/** The shortest number that is still exactly this 32-bit float: 0.1, not 0.10000000149011612. */
function float32(f: number): number {
  if (!Number.isFinite(f)) return f;
  for (let p = 6; p < 9; p++) { const s = +f.toPrecision(p); if (Math.fround(s) === f) return s; }
  return +f.toPrecision(9);
}
/** JSON has no NaN or Infinity; protobuf writes them as text. */
const jsonFloat = (x: number) => (Number.isFinite(x) ? x : String(x));

const UTF8 = new TextDecoder('utf-8', { fatal: true });
const LATIN1 = new TextDecoder('latin1');
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/;

function asText(b: Uint8Array): string | null {
  try {
    const s = UTF8.decode(b);
    return CONTROL.test(s) ? null : s;
  } catch { return null; }
}

export function quote(s: string, max = 0): string {
  const q = JSON.stringify(max && s.length > max ? s.slice(0, max) : s);
  return max && s.length > max ? q.slice(0, -1) + '…"' : q;
}

function hexPreview(b: Uint8Array, max = 32): string {
  return toHex(b.length > max ? b.subarray(0, max) : b) + (b.length > max ? ` … (${b.length} bytes)` : '');
}

// ── Decoding ─────────────────────────────────────────────────────────────────

interface Fields { nodes: PbNode[]; stop?: Stop; end: number }

function decodeFields(
  ctx: Ctx, from: number, to: number, parentPath: string, parentKey: string,
  def: MessageDef | null, depth: number, strict: boolean, group?: number,
): Fields {
  const b = ctx.buf;
  const nodes: PbNode[] = [];
  let pos = from;
  const stop = (offset: number, message: string): Fields => ({ nodes, stop: { offset, message }, end: offset });

  while (pos < to) {
    const start = pos;
    const t = readTag(b, pos, to);
    if (!t) return stop(start, 'The field header (tag) is cut off or too long');
    const [tag, tagEnd] = t;
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    if (field === 0) return stop(start, 'Field number 0 is not allowed — these bytes are probably not protobuf from here on');
    if (strict && field > MAX_AUTO_FIELD) return stop(start, 'Field number too large');
    if (wire === 4) {
      if (group === field) return { nodes, end: tagEnd };
      return stop(start, `Unexpected "end of group" for field ${field}`);
    }
    if (wire > 5) return stop(start, `Unknown wire type ${wire} for field ${field}`);

    const path = parentPath ? `${parentPath}.${field}` : String(field);
    const key = `${parentKey}/${nodes.length}`;
    const fdef = def?.fields.get(field) ?? null;
    const base = { key, path, field, wire, start, tagEnd, valueStart: tagEnd };
    let node: PbNode;

    if (wire === 0) {
      const v = readVarint(b, tagEnd, to);
      if (!v) return stop(start, `The number in field ${field} is cut off`);
      node = varintNode(ctx, base, v[0], v[1], fdef, !!def);
    } else if (wire === 1 || wire === 5) {
      const size = wire === 1 ? 8 : 4;
      if (tagEnd + size > to) return stop(start, `Field ${field} needs ${size} bytes but only ${to - tagEnd} are left`);
      node = fixedNode(ctx, base, size, fdef, !!def);
    } else if (wire === 2) {
      const l = readVarint(b, tagEnd, to);
      if (!l) return stop(start, `The length of field ${field} is cut off`);
      const len = Number(l[0]);
      if (l[1] + len > to) return stop(start, `Field ${field} says it is ${len} bytes long but only ${to - l[1]} are left`);
      node = lenNode(ctx, { ...base, valueStart: l[1] }, l[1] + len, fdef, !!def, depth);
    } else {
      // wire 3: group
      const gdef = fdef?.kind === 'group' ? ctx.schema?.messages.get(fdef.type) ?? null : null;
      if (depth > MAX_DEPTH) return stop(start, 'Nested too deeply');
      const inner = decodeFields(ctx, tagEnd, to, path, key, gdef, depth + 1, strict, field);
      if (inner.stop && strict) return stop(inner.stop.offset, inner.stop.message);
      node = { ...base, end: inner.end, as: 'group', auto: 'group', options: ['group'], value: '', alts: [], children: inner.nodes, error: inner.stop };
      node.value = summary(node.children!);
      if (inner.stop) { nodes.push(applyNames(ctx, node, fdef)); return { nodes, stop: inner.stop, end: inner.stop.offset }; }
    }
    nodes.push(applyNames(ctx, node, fdef));
    pos = node.end;
  }
  if (group !== undefined) return stop(to, `Group for field ${group} never ends`);
  return { nodes, end: pos };
}

function applyNames(ctx: Ctx, n: PbNode, fdef: FieldDef | null): PbNode {
  const label = ctx.hints.labels[n.path];
  if (label) n.name = label;
  else if (fdef) n.name = fdef.name;
  if (fdef && !n.note) {
    n.repeated = fdef.repeated;
    n.map = fdef.map;
    if (!n.type) n.type = fdef.kind === 'scalar' ? fdef.type : shortName(fdef.type);
  }
  return n;
}

const shortName = (full: string) => full.slice(full.lastIndexOf('.') + 1);

type Base = Pick<PbNode, 'key' | 'path' | 'field' | 'wire' | 'start' | 'tagEnd' | 'valueStart'>;

const VARINT_TYPES: Record<string, As> = { int32: 'int', int64: 'int', uint32: 'uint', uint64: 'uint', sint32: 'sint', sint64: 'sint', bool: 'bool' };
const FIXED32_TYPES: Record<string, As> = { fixed32: 'uint', sfixed32: 'int', float: 'float' };
const FIXED64_TYPES: Record<string, As> = { fixed64: 'uint', sfixed64: 'int', double: 'double' };
const PACKED_TYPES: Record<string, As> = {
  int32: 'packed:int', int64: 'packed:int', uint32: 'packed:uint', uint64: 'packed:uint', sint32: 'packed:sint', sint64: 'packed:sint', bool: 'packed:uint',
  fixed32: 'packed:fixed32', sfixed32: 'packed:fixed32', float: 'packed:float', fixed64: 'packed:fixed64', sfixed64: 'packed:fixed64', double: 'packed:double',
};

function expectedWire(f: FieldDef): number {
  if (f.kind === 'enum') return 0;
  if (f.kind === 'message') return 2;
  if (f.kind === 'group') return 3;
  if (f.type in VARINT_TYPES) return 0;
  if (f.type in FIXED32_TYPES) return 5;
  if (f.type in FIXED64_TYPES) return 1;
  return 2;
}

/** Records how well the schema fits and returns a note when it doesn't. */
function schemaFit(ctx: Ctx, wire: number, fdef: FieldDef | null, hasDef: boolean): string | undefined {
  if (!hasDef) return undefined;
  if (!fdef) { ctx.score.unknown++; return 'Not in the schema'; }
  const want = expectedWire(fdef);
  const packedOk = wire === 2 && fdef.repeated && want !== 2 && want !== 3;
  if (want === wire || packedOk) { ctx.score.matched++; return undefined; }
  ctx.score.mismatched++;
  return `Schema says ${fdef.type}, but the bytes are ${WIRE_NAME[wire]}`;
}

function varintNode(ctx: Ctx, base: Base, v: bigint, end: number, fdef: FieldDef | null, hasDef: boolean): PbNode {
  const note = schemaFit(ctx, 0, fdef, hasDef);
  const fit = fdef && !note ? fdef : null;
  const enumDef = fit?.kind === 'enum' ? ctx.schema!.enums.get(fit.type) ?? null : null;
  const options: As[] = ['uint', 'int', 'sint', 'bool', 'date', 'hex'];
  if (enumDef) options.unshift('enum');
  const auto: As = signed64(v) < 0n ? 'int' : 'uint';
  const schemaAs = enumDef ? 'enum' : fit ? VARINT_TYPES[fit.type] : undefined;
  const as = pick(ctx.hints.as[base.path], options) ?? schemaAs ?? auto;

  const r = renderVarint(as, v, enumDef);
  const alts: Alt[] = [];
  const add = (label: string, value: string) => { if (value !== r.value && !alts.some(a => a.value === value)) alts.push({ label, value }); };
  add('Unsigned', v.toString());
  if (signed64(v) !== v) add('Signed', signed64(v).toString());
  add('Zigzag (sint)', zigzag(v).toString());
  if (v <= 1n) add('Bool', v ? 'true' : 'false');
  const date = epochToIso(v);
  if (date) add('Date', date);
  if (enumDef && as !== 'enum') { const nm = enumDef.values.get(Number(signed64(v))); if (nm) add('Enum', nm); }
  add('Hex', '0x' + v.toString(16));

  return { ...base, end, as, auto: schemaAs ?? auto, options, value: r.value, json: r.json, alts, note, type: enumDef ? shortName(enumDef.fullName) : undefined,
    hint: as !== 'date' && date && !fit ? `looks like ${date}` : undefined };
}

function renderVarint(as: As, v: bigint, enumDef: EnumDef | null): { value: string; json: unknown } {
  switch (as) {
    case 'int': { const s = signed64(v); return { value: s.toString(), json: jsonNum(s) }; }
    case 'sint': { const z = zigzag(v); return { value: z.toString(), json: jsonNum(z) }; }
    case 'bool': return v <= 1n ? { value: v ? 'true' : 'false', json: v === 1n } : { value: `${v} (not 0 or 1)`, json: jsonNum(v) };
    case 'date': { const d = epochToIso(v); return d ? { value: d, json: d } : { value: `${v} (not a date in 2000–2100)`, json: jsonNum(v) }; }
    case 'hex': return { value: '0x' + v.toString(16), json: '0x' + v.toString(16) };
    case 'enum': {
      const n = Number(signed64(v));
      const nm = enumDef?.values.get(n);
      return { value: nm ? `${nm} (${n})` : `${n} (unknown value)`, json: nm ?? n };
    }
    default: return { value: v.toString(), json: jsonNum(v) };
  }
}

function fixedNode(ctx: Ctx, base: Base, size: 4 | 8, fdef: FieldDef | null, hasDef: boolean): PbNode {
  const b = ctx.buf;
  const view = new DataView(b.buffer, b.byteOffset + base.tagEnd, size);
  const end = base.tagEnd + size;
  const wire = size === 8 ? 1 : 5;
  const note = schemaFit(ctx, wire, fdef, hasDef);
  const fit = fdef && !note ? fdef : null;
  const hex = '0x' + toHex(b.subarray(base.tagEnd, end).slice().reverse(), '');

  if (size === 4) {
    const u = view.getUint32(0, true), i = view.getInt32(0, true), f = float32(view.getFloat32(0, true));
    const options: As[] = ['uint', 'int', 'float', 'hex'];
    const auto: As = niceFloat(f) ? 'float' : i < 0 && i > -1e7 ? 'int' : 'uint';
    const schemaAs = fit ? FIXED32_TYPES[fit.type] : undefined;
    const as = pick(ctx.hints.as[base.path], options) ?? schemaAs ?? auto;
    const vals: Record<string, [string, unknown]> = { uint: [String(u), u], int: [String(i), i], float: [String(f), jsonFloat(f)], hex: [hex, hex] };
    const [value, json] = vals[as];
    const alts = altList(value, [['Unsigned', String(u)], ['Signed', String(i)], ['Float', String(f)], ['Hex', hex]]);
    return { ...base, end, as, auto: schemaAs ?? auto, options, value, json, alts, note };
  }

  const u = view.getBigUint64(0, true), i = view.getBigInt64(0, true), d = view.getFloat64(0, true);
  const options: As[] = ['uint', 'int', 'double', 'date', 'hex'];
  const auto: As = niceDouble(d) ? 'double' : i < 0n && i > -10_000_000n ? 'int' : 'uint';
  const schemaAs = fit ? FIXED64_TYPES[fit.type] : undefined;
  const as = pick(ctx.hints.as[base.path], options) ?? schemaAs ?? auto;
  const date = epochToIso(u);
  const vals: Record<string, [string, unknown]> = {
    uint: [u.toString(), jsonNum(u)], int: [i.toString(), jsonNum(i)], double: [String(d), jsonFloat(d)], hex: [hex, hex],
    date: date ? [date, date] : [`${u} (not a date in 2000–2100)`, jsonNum(u)],
  };
  const [value, json] = vals[as];
  const alts = altList(value, [['Unsigned', u.toString()], ['Signed', i.toString()], ['Double', String(d)], ...(date ? [['Date', date] as [string, string]] : []), ['Hex', hex]]);
  return { ...base, end, as, auto: schemaAs ?? auto, options, value, json, alts, note, hint: as !== 'date' && date && !fit ? `looks like ${date}` : undefined };
}

function altList(current: string, list: [string, string][]): Alt[] {
  const out: Alt[] = [];
  for (const [label, value] of list) if (value !== current && !out.some(a => a.value === value)) out.push({ label, value });
  return out;
}

const LEN_OPTIONS: As[] = ['message', 'string', 'bytes', 'packed:uint', 'packed:int', 'packed:sint', 'packed:fixed32', 'packed:float', 'packed:fixed64', 'packed:double'];

function pick(as: As | undefined, options: As[]): As | undefined {
  return as && options.includes(as) ? as : undefined;
}

function lenNode(ctx: Ctx, base: Base, end: number, fdef: FieldDef | null, hasDef: boolean, depth: number): PbNode {
  const b = ctx.buf;
  const s = base.valueStart;
  const data = b.subarray(s, end);
  const note = schemaFit(ctx, 2, fdef, hasDef);
  const fit = fdef && !note ? fdef : null;
  const subDef = fit && (fit.kind === 'message') ? ctx.schema!.messages.get(fit.type) ?? null : null;
  const enumDef = fit?.kind === 'enum' ? ctx.schema!.enums.get(fit.type) ?? null : null;

  let schemaAs: As | undefined;
  if (fit) {
    if (fit.kind === 'message') schemaAs = 'message';
    else if (fit.kind === 'enum') schemaAs = 'packed:int';
    else if (fit.type === 'string') schemaAs = 'string';
    else if (fit.type === 'bytes') schemaAs = 'bytes';
    else schemaAs = PACKED_TYPES[fit.type];
  }

  // Work out the best guess (needed for the "auto" badge even when the schema or user decides).
  let tried: Fields | null | undefined;
  const tryMsg = (): Fields | null => {
    if (tried !== undefined) return tried;
    if (depth >= MAX_DEPTH || !data.length) return tried = null;
    const saved = { ...ctx.score };
    const f = decodeFields(ctx, s, end, base.path, base.key, null, depth + 1, true);
    ctx.score = saved;
    tried = !f.stop && f.nodes.length ? f : null;
    return tried;
  };
  const text = asText(data);
  let auto: As;
  if (!data.length) auto = 'string';
  else {
    const m = tryMsg();
    if (m && text !== null) auto = preferString(text, m.nodes) ? 'string' : 'message';
    else if (m) auto = 'message';
    else if (text !== null) auto = 'string';
    else if (data.length >= 2 && packedVarints(data)) auto = 'packed:uint';
    else auto = 'bytes';
  }

  const as = pick(ctx.hints.as[base.path], LEN_OPTIONS) ?? schemaAs ?? auto;
  const node: PbNode = { ...base, end, as, auto: schemaAs ?? auto, options: LEN_OPTIONS, value: '', alts: [], note };

  // Alternatives (cheap ones only).
  const alts: Alt[] = [];
  if (text !== null && as !== 'string') alts.push({ label: 'Text', value: quote(text, 200) });
  if (as !== 'bytes') alts.push({ label: 'Hex', value: hexPreview(data, 64) });
  alts.push({ label: 'Base64', value: data.length > 96 ? toBase64(data.subarray(0, 96)) + '…' : toBase64(data) });
  if (as === 'bytes' && text === null && data.length) {
    const lossy = new TextDecoder().decode(data);
    if (/[\p{L}\p{N}]{3,}/u.test(lossy)) alts.push({ label: 'Text (with invalid bytes)', value: quote(lossy, 200) });
  }

  if (as === 'message') {
    const f = subDef
      ? decodeFields(ctx, s, end, base.path, base.key, subDef, depth + 1, false)
      : tryMsg() ?? decodeFields(ctx, s, end, base.path, base.key, null, depth + 1, false);
    node.children = f.nodes;
    node.error = f.stop;
    node.value = summary(f.nodes);
    if (subDef) special(node, subDef);
    else if (!fit) {
      const ts = timestampLike(f.nodes);
      if (ts) node.hint = `looks like a Timestamp: ${ts}`;
    }
  } else if (as === 'string') {
    const str = text ?? new TextDecoder().decode(data);
    node.value = data.length ? quote(str, 300) : '""';
    node.full = str;
    node.json = str;
    if (text === null) node.note = 'Not valid UTF-8 text — invalid bytes shown as �';
  } else if (as === 'bytes') {
    node.value = data.length ? hexPreview(data) : '(empty)';
    node.full = toHex(data);
    node.json = toBase64(data);
  } else {
    const items = unpack(data, as, enumDef, fit?.type);
    if (!items) {
      node.value = hexPreview(data);
      node.full = toHex(data);
      node.json = toBase64(data);
      node.note = `These ${data.length} bytes don't split into a ${AS_LABEL[as].toLowerCase()}`;
    } else {
      const shown = items.map(i => i.value);
      node.value = `[${shown.slice(0, 12).join(', ')}${shown.length > 12 ? `, … ${shown.length} items` : ''}]`;
      node.full = `[${shown.join(', ')}]`;
      node.json = items.map(i => i.json);
      node.hint = `${items.length} item${items.length === 1 ? '' : 's'}`;
    }
  }
  if (fit?.kind === 'enum') node.type = shortName(fit.type);
  node.alts = alts;
  return node;
}

/** Both read fine: is this short printable text, or a real nested message? */
function preferString(text: string, nodes: PbNode[]): boolean {
  // A nested message whose bytes are all printable is rare; text that parses as a message is common for short text.
  const deep = nodes.some(n => n.wire === 2 || n.wire === 3);
  if (!deep) return true;
  const letters = (text.match(/[\p{L}\p{N} ]/gu) ?? []).length;
  return letters / text.length > 0.85 && nodes.length > 3;
}

function packedVarints(d: Uint8Array): boolean {
  if (d[d.length - 1] & 0x80) return false;
  let run = 0;
  for (const byte of d) { run = byte & 0x80 ? run + 1 : 0; if (run >= 10) return false; }
  return true;
}

function unpack(d: Uint8Array, as: As, enumDef: EnumDef | null, type = ''): { value: string; json: unknown }[] | null {
  const out: { value: string; json: unknown }[] = [];
  const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  if (as === 'packed:uint' || as === 'packed:int' || as === 'packed:sint') {
    let p = 0;
    while (p < d.length) {
      const r = readVarint(d, p, d.length);
      if (!r) return null;
      const v = as === 'packed:sint' ? zigzag(r[0]) : as === 'packed:int' ? signed64(r[0]) : r[0];
      const nm = enumDef?.values.get(Number(v));
      out.push(type === 'bool' && v <= 1n ? { value: v ? 'true' : 'false', json: v === 1n } : nm ? { value: nm, json: nm } : { value: v.toString(), json: jsonNum(v) });
      p = r[1];
    }
    return out;
  }
  const size = as === 'packed:fixed32' || as === 'packed:float' ? 4 : 8;
  if (d.length % size) return null;
  for (let p = 0; p < d.length; p += size) {
    if (as === 'packed:fixed32') { const u = type === 'sfixed32' ? view.getInt32(p, true) : view.getUint32(p, true); out.push({ value: String(u), json: u }); }
    else if (as === 'packed:float') { const f = float32(view.getFloat32(p, true)); out.push({ value: String(f), json: jsonFloat(f) }); }
    else if (as === 'packed:fixed64') { const u = type === 'sfixed64' ? view.getBigInt64(p, true) : view.getBigUint64(p, true); out.push({ value: u.toString(), json: jsonNum(u) }); }
    else { const f = view.getFloat64(p, true); out.push({ value: String(f), json: jsonFloat(f) }); }
  }
  return out;
}

function summary(nodes: PbNode[]): string {
  return nodes.length ? `{ ${nodes.length} field${nodes.length === 1 ? '' : 's'} }` : '{ } (empty)';
}

function timestampLike(nodes: PbNode[]): string | null {
  const secs = nodes.find(n => n.field === 1);
  const nanos = nodes.find(n => n.field === 2);
  if (!secs || secs.wire !== 0 || nodes.length > 2 || (nodes.length === 2 && (!nanos || nanos.wire !== 0))) return null;
  const s = Number(secs.json), ns = nanos ? Number(nanos.json) : 0;
  if (!(s >= DAY_2000 && s <= DAY_2100) || !(ns >= 0 && ns < 1e9)) return null;
  return new Date(s * 1000 + Math.floor(ns / 1e6)).toISOString();
}

/** Well-known types read like their JSON form. */
function special(node: PbNode, def: MessageDef) {
  const ch = node.children ?? [];
  const num = (f: number) => { const n = ch.find(c => c.field === f); return n ? Number(n.json) : 0; };
  if (def.fullName === 'google.protobuf.Timestamp') {
    const s = num(1), ns = num(2);
    const d = new Date(s * 1000 + Math.floor(ns / 1e6));
    if (!isNaN(d.getTime())) { node.value = d.toISOString(); node.json = node.value; }
  } else if (def.fullName === 'google.protobuf.Duration') {
    const s = num(1), ns = num(2);
    node.value = `${s === 0 && ns < 0 ? '-' : ''}${s}${ns ? '.' + String(Math.abs(ns)).padStart(9, '0').replace(/0+$/, '') : ''}s`;
    node.json = node.value;
  } else if (WRAPPERS.has(def.fullName)) {
    const v = ch.find(c => c.field === 1);
    const zero: unknown = /String/.test(def.name) ? '' : /Bool/.test(def.name) ? false : /Bytes/.test(def.name) ? '' : 0;
    node.json = v ? v.json : zero;
    node.value = v ? v.value : JSON.stringify(zero);
  }
}

// ── Public API ───────────────────────────────────────────────────────────────

/** Strict check: do these bytes read as one complete, plausible message? */
export function tryDecode(bytes: Uint8Array): boolean {
  if (!bytes.length) return false;
  const ctx: Ctx = { buf: bytes, hints: EMPTY_HINTS, schema: null, score: { matched: 0, mismatched: 0, unknown: 0 } };
  const f = decodeFields(ctx, 0, bytes.length, '', 'r', null, 0, true);
  return !f.stop && f.nodes.length > 0;
}

export interface FrameIn { start: number; bodyStart: number; end: number; compressed?: boolean; trailer?: boolean }

export interface Decoded {
  roots: PbNode[];
  /** Root-level stop for a single message. */
  stop?: Stop;
  /** How well the schema matched (for picking the best root message). */
  score: { matched: number; mismatched: number; unknown: number };
}

/**
 * Decode the buffer. With one frame covering the whole input the fields are the roots;
 * with several, each frame becomes a "Message N" root.
 */
export function decode(buf: Uint8Array, frames: FrameIn[], hints: Hints, schema: Schema | null, root: string | null): Decoded {
  const rootDef = schema && root ? schema.messages.get(root) ?? null : null;
  const ctx: Ctx = { buf, hints, schema: rootDef ? schema : null, score: { matched: 0, mismatched: 0, unknown: 0 } };
  if (frames.length === 1 && frames[0].start === 0 && frames[0].bodyStart === 0 && frames[0].end === buf.length) {
    const f = decodeFields(ctx, 0, buf.length, '', 'r', rootDef, 0, false);
    return { roots: f.nodes, stop: f.stop, score: ctx.score };
  }
  let count = 0;
  const roots = frames.map((fr, i): PbNode => {
    const label = fr.trailer ? 'Trailers' : `Message ${++count}`;
    const node: PbNode = {
      key: `m${i}`, path: '', field: 0, wire: -1, start: fr.start, tagEnd: fr.bodyStart, valueStart: fr.bodyStart, end: fr.end,
      as: 'message', auto: 'message', options: [], value: '', alts: [], frame: { label, compressed: fr.compressed, trailer: fr.trailer },
    };
    const body = buf.subarray(fr.bodyStart, fr.end);
    if (fr.trailer) {
      node.as = 'string';
      node.full = LATIN1.decode(body).trim();
      node.value = node.full.replace(/\r?\n/g, ' · ');
      node.json = Object.fromEntries(node.full.split(/\r?\n/).filter(Boolean).map(l => { const k = l.indexOf(':'); return [l.slice(0, k).trim(), l.slice(k + 1).trim()]; }));
    } else if (fr.compressed) {
      node.as = 'bytes';
      node.value = `Compressed (${body.length} bytes) — decompress it first, e.g. with gzip`;
      node.json = toBase64(body);
    } else {
      const f = decodeFields(ctx, fr.bodyStart, fr.end, '', node.key, rootDef, 0, false);
      node.children = f.nodes;
      node.error = f.stop;
      node.value = summary(f.nodes);
    }
    return node;
  });
  return { roots, score: ctx.score };
}

/** Try each message in the schema as the root and return the one that fits the bytes best (null if none really fits). */
export function bestRoot(buf: Uint8Array, frames: FrameIn[], schema: Schema): string | null {
  let best: string | null = null, bestScore = -Infinity, bestFit = false;
  const candidates = schema.order.slice(0, 300);
  for (const name of candidates) {
    const d = decode(buf, frames, EMPTY_HINTS, schema, name);
    const { matched, mismatched, unknown } = d.score;
    const score = matched * 2 - mismatched * 4 - unknown - (d.stop ? 5 : 0);
    if (score > bestScore) { bestScore = score; best = name; bestFit = matched > 0 && mismatched * 2 < matched; }
  }
  return bestFit ? best : null;
}

// ── Output ───────────────────────────────────────────────────────────────────

const keyOf = (n: PbNode) => n.name ?? `field_${n.field}`;

export function messageJson(nodes: PbNode[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const counts = new Map<string, number>();
  for (const n of nodes) counts.set(keyOf(n), (counts.get(keyOf(n)) ?? 0) + 1);
  for (const n of nodes) {
    const k = keyOf(n);
    if (n.map && n.children) {
      const kv = messageJson(n.children);
      if (!Object.hasOwn(out, k)) setOwn(out, k, {});
      setOwn(out[k] as object, String(kv['key'] ?? ''), kv['value']);
      continue;
    }
    const v = nodeJson(n);
    const packed = n.as.startsWith('packed:') && Array.isArray(v);
    if (n.repeated || (counts.get(k) ?? 0) > 1) {
      if (!Object.hasOwn(out, k) || !Array.isArray(out[k])) setOwn(out, k, []);
      const arr = out[k] as unknown[];
      if (packed) arr.push(...(v as unknown[])); else arr.push(v);
    } else setOwn(out, k, v);
  }
  return out;
}

export function nodeJson(n: PbNode): unknown {
  if (n.json !== undefined) return n.json;
  if (n.children) return messageJson(n.children);
  return null;
}

/** JSON for the whole result: one object, or an array of messages for streams. */
export function resultJson(roots: PbNode[]): unknown {
  if (roots.length && roots[0].frame) return roots.map(r => nodeJson(r));
  return messageJson(roots);
}

/** protoc --decode_raw style text, with names where known. */
export function resultText(roots: PbNode[]): string {
  const lines: string[] = [];
  const walk = (nodes: PbNode[], ind: string) => {
    for (const n of nodes) {
      const k = n.name ?? String(n.field);
      if (n.children) {
        lines.push(`${ind}${k} {`);
        walk(n.children, ind + '  ');
        if (n.error) lines.push(`${ind}  # stopped at byte ${n.error.offset}: ${n.error.message}`);
        lines.push(`${ind}}`);
      } else if (n.as.startsWith('packed:') && Array.isArray(n.json)) {
        for (const v of n.json as unknown[]) lines.push(`${ind}${k}: ${String(v)}`);
      } else if (n.as === 'string') lines.push(`${ind}${k}: ${quote(n.full ?? '')}`);
      else if (n.as === 'bytes') lines.push(`${ind}${k}: "${escapeBytes(n.full ?? '')}"`);
      else if (n.as === 'enum') lines.push(`${ind}${k}: ${String(n.json)}`);
      else if (n.as === 'date' && typeof n.json === 'string') lines.push(`${ind}${k}: ${quote(n.json)}`);
      else lines.push(`${ind}${k}: ${n.value}`);
    }
  };
  if (roots.length && roots[0].frame) {
    roots.forEach((r, i) => {
      if (i) lines.push('');
      lines.push(`# ${r.frame!.label}`);
      if (r.children) walk(r.children, '');
      else lines.push(r.full ?? r.value);
    });
  } else walk(roots, '');
  return lines.join('\n');
}

function escapeBytes(hex: string): string {
  return hex.split(' ').filter(Boolean).map(h => {
    const c = parseInt(h, 16);
    return c >= 0x20 && c < 0x7f && c !== 0x22 && c !== 0x5c ? String.fromCharCode(c) : '\\' + c.toString(8).padStart(3, '0');
  }).join('');
}

// ── .proto draft from what was decoded ───────────────────────────────────────

const PROTO_TYPE: Record<string, string> = {
  'w0:uint': 'uint64', 'w0:int': 'int64', 'w0:sint': 'sint64', 'w0:bool': 'bool', 'w0:date': 'int64', 'w0:hex': 'uint64', 'w0:enum': 'int32',
  'w5:uint': 'fixed32', 'w5:int': 'sfixed32', 'w5:float': 'float', 'w5:hex': 'fixed32',
  'w1:uint': 'fixed64', 'w1:int': 'sfixed64', 'w1:double': 'double', 'w1:date': 'fixed64', 'w1:hex': 'fixed64',
  'w2:string': 'string', 'w2:bytes': 'bytes',
  'w2:packed:uint': 'uint64', 'w2:packed:int': 'int64', 'w2:packed:sint': 'sint64', 'w2:packed:fixed32': 'fixed32',
  'w2:packed:float': 'float', 'w2:packed:fixed64': 'fixed64', 'w2:packed:double': 'double',
};

interface Shape { fields: Map<number, { name?: string; types: Set<string>; repeated: boolean; child?: Shape; path: string }> }

const pascal = (s: string) => s.replace(/(^|[_\s-]+)(\w)/g, (_, __, c: string) => c.toUpperCase()).replace(/\W/g, '');
const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[\s-]+/g, '_').replace(/\W/g, '').toLowerCase();

/** Draft a .proto from the decoded structure, using the user's names and type choices. */
export function draftProto(roots: PbNode[], rootName = 'Message'): string {
  const shape: Shape = { fields: new Map() };
  const add = (into: Shape, nodes: PbNode[]) => {
    const seen = new Map<number, number>();
    for (const n of nodes) seen.set(n.field, (seen.get(n.field) ?? 0) + 1);
    for (const n of nodes) {
      let f = into.fields.get(n.field);
      if (!f) into.fields.set(n.field, f = { types: new Set(), repeated: false, path: n.path });
      if (n.name) f.name = n.name;
      if ((seen.get(n.field) ?? 0) > 1 || n.as.startsWith('packed:')) f.repeated = true;
      if (n.children && (n.as === 'message' || n.as === 'group')) {
        f.types.add('message');
        f.child ??= { fields: new Map() };
        add(f.child, n.children);
      } else f.types.add(PROTO_TYPE[`w${n.wire}:${n.as}`] ?? 'bytes');
    }
  };
  if (roots.length && roots[0].frame) for (const r of roots) { if (r.children) add(shape, r.children); }
  else add(shape, roots);

  const out: string[] = ['syntax = "proto3";', '', '// Drafted by DevTools Suite from decoded bytes — check the types before using it.', ''];
  const emit = (name: string, s: Shape, ind: string) => {
    out.push(`${ind}message ${name} {`);
    const nested: [string, Shape][] = [];
    const used = new Set<string>();
    for (const [num, f] of [...s.fields.entries()].sort((a, b) => a[0] - b[0])) {
      let fname = f.name ? snake(f.name) : `field_${num}`;
      if (!/^[a-z_]/.test(fname) || used.has(fname)) fname = `field_${num}`;
      used.add(fname);
      let type: string;
      const notes: string[] = [];
      if (f.child) {
        type = f.name ? pascal(f.name) : `Field${f.path.replace(/\./g, '_')}`;
        if (type === name) type += 'Item';
        nested.push([type, f.child]);
        if (f.types.size > 1) notes.push(`also seen as ${[...f.types].filter(t => t !== 'message').join(', ')}`);
      } else {
        const types = [...f.types];
        type = types[0];
        if (types.length > 1) notes.push(`also seen as ${types.slice(1).join(', ')}`);
      }
      out.push(`${ind}  ${f.repeated ? 'repeated ' : ''}${type} ${fname} = ${num};${notes.length ? ' // ' + notes.join('; ') : ''}`);
    }
    for (const [n, child] of nested) { out.push(''); emit(n, child, ind + '  '); }
    out.push(`${ind}}`);
  };
  emit(pascal(rootName) || 'Message', shape, '');
  return out.join('\n') + '\n';
}
