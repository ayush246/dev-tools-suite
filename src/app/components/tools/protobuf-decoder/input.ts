/**
 * Turns whatever the user pasted into bytes, and splits the bytes into messages
 * (single message, varint length-delimited stream, or gRPC frames). Pure, browser-only.
 */
import { tryDecode } from './wire';
export { toHex, toBase64 } from './wire';

export type Format = 'hex' | 'base64' | 'array' | 'escaped' | 'text';
export type FormatChoice = 'auto' | Format;

export const FORMAT_LABEL: Record<Format, string> = {
  hex: 'Hex',
  base64: 'Base64',
  array: 'Byte array',
  escaped: 'Escaped string',
  text: 'Plain text',
};

export interface Parsed { bytes: Uint8Array; format: Format }

const HEX_SEP = /0x|\\x|[\s,:;\-[\]{}()]/gi;

/** Which formats the text could be read as, most likely first. */
export function candidates(raw: string): Format[] {
  const t = raw.trim();
  if (!t) return [];
  const out: Format[] = [];
  if (isArray(t)) out.push('array');
  if (/\\x[0-9a-f]{2}|\\[0-7]{3}|^b?['"].*['"]$/is.test(t) && !isArray(t)) out.push('escaped');
  const hex = t.replace(HEX_SEP, '');
  if (hex.length >= 2 && hex.length % 2 === 0 && /^[0-9a-f]+$/i.test(hex)) out.push('hex');
  const b64 = t.replace(/\s+/g, '');
  if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(b64) && b64.length % 4 !== 1) out.push('base64');
  out.push('text');
  return out;
}

/** Comma/space separated decimals, optionally in brackets — Java's Arrays.toString gives signed bytes. */
function isArray(t: string): boolean {
  const inner = t.replace(/^(new\s+byte\s*\[\s*\]\s*)?[[{(]|[\]})]$/g, '');
  if (inner === t && !/,/.test(t)) return false;
  const parts = inner.split(/[\s,]+/).filter(Boolean);
  return parts.length > 0 && parts.every(p => /^-?\d{1,3}$/.test(p) && +p >= -128 && +p <= 255);
}

export function parseAs(raw: string, format: Format): Uint8Array {
  const t = raw.trim();
  switch (format) {
    case 'hex': {
      const hex = t.replace(HEX_SEP, '');
      if (hex.length % 2 || /[^0-9a-f]/i.test(hex)) throw new Error('Not valid hex — expected pairs of 0-9 / a-f.');
      const out = new Uint8Array(hex.length / 2);
      for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
      return out;
    }
    case 'base64': {
      let s = t.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
      s += '='.repeat((4 - s.length % 4) % 4);
      let bin: string;
      try { bin = atob(s); } catch { throw new Error('Not valid Base64.'); }
      return Uint8Array.from(bin, c => c.charCodeAt(0));
    }
    case 'array': {
      const inner = t.replace(/^(new\s+byte\s*\[\s*\]\s*)?[[{(]|[\]})]$/g, '');
      const parts = inner.split(/[\s,]+/).filter(Boolean);
      if (!parts.every(p => /^-?\d+$/.test(p) && +p >= -128 && +p <= 255)) throw new Error('Byte array values must be numbers from -128 to 255.');
      return Uint8Array.from(parts, p => +p & 0xff);
    }
    case 'escaped': return unescape(t);
    case 'text': return new TextEncoder().encode(raw);
  }
}

/** Parse with the chosen format, or try each likely format and keep the one that decodes best. */
export function parseInput(raw: string, choice: FormatChoice): Parsed {
  if (choice !== 'auto') return { bytes: parseAs(raw, choice), format: choice };
  const list = candidates(raw);
  if (!list.length) throw new Error('No input.');
  // Ambiguous text (e.g. "0a0b0c0d" is both hex and base64): prefer the one that decodes as protobuf.
  let best: Parsed | null = null;
  let bestScore = -1;
  for (const f of list) {
    let bytes: Uint8Array;
    try { bytes = parseAs(raw, f); } catch { continue; }
    const score = (f === 'text' ? 0 : 1) + (decodesCleanly(bytes) ? 2 : 0);
    if (score > bestScore) { best = { bytes, format: f }; bestScore = score; }
    if (score >= 3) break;
  }
  return best ?? { bytes: parseAs(raw, 'text'), format: 'text' };
}

function decodesCleanly(b: Uint8Array): boolean {
  if (!b.length) return false;
  if (tryDecode(b)) return true;
  return !!splitDelimited(b) || !!splitGrpc(b);
}

/** Python/C style: b'\n\x03foo', "\022\005hello". */
function unescape(t: string): Uint8Array {
  let s = t;
  const m = /^b?(['"])([\s\S]*)\1$/.exec(s);
  if (m) s = m[2];
  const out: number[] = [];
  const enc = new TextEncoder();
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== '\\') {
      const cp = s.codePointAt(i)!;
      if (cp < 0x80) out.push(cp);
      else { out.push(...enc.encode(String.fromCodePoint(cp))); if (cp > 0xffff) i++; }
      continue;
    }
    const n = s[++i];
    const simple: Record<string, number> = { n: 10, r: 13, t: 9, '0': 0, a: 7, b: 8, f: 12, v: 11, '\\': 92, "'": 39, '"': 34 };
    if (n === 'x' && /^[0-9a-f]{2}$/i.test(s.substr(i + 1, 2))) { out.push(parseInt(s.substr(i + 1, 2), 16)); i += 2; }
    else if (/[0-7]/.test(n) && /^[0-7]{3}$/.test(s.substr(i, 3))) { out.push(parseInt(s.substr(i, 3), 8) & 0xff); i += 2; }
    else if (n in simple) out.push(simple[n]);
    else if (n !== undefined) out.push(92, n.charCodeAt(0));
  }
  return Uint8Array.from(out);
}

// ── Framing ──────────────────────────────────────────────────────────────────

export type Framing = 'single' | 'delimited' | 'grpc';
export type FramingChoice = 'auto' | Framing;

export const FRAMING_LABEL: Record<Framing, string> = {
  single: 'Single message',
  delimited: 'Length-delimited stream',
  grpc: 'gRPC frames',
};

export interface Frame {
  /** Byte offsets of the whole frame (prefix included). */
  start: number;
  /** Offset where the message body starts / ends. */
  bodyStart: number;
  end: number;
  /** gRPC only. */
  compressed?: boolean;
  trailer?: boolean;
}

/** Varint length prefix before each message (Java writeDelimitedTo / parseDelimitedFrom). */
export function splitDelimited(b: Uint8Array): Frame[] | null {
  const frames: Frame[] = [];
  let pos = 0;
  while (pos < b.length) {
    let len = 0, shift = 0, p = pos;
    for (;;) {
      if (p >= b.length || shift > 28) return null;
      const byte = b[p++];
      len += (byte & 0x7f) * 2 ** shift;
      if (!(byte & 0x80)) break;
      shift += 7;
    }
    if (p + len > b.length) return null;
    frames.push({ start: pos, bodyStart: p, end: p + len });
    pos = p + len;
  }
  return frames.length ? frames : null;
}

/** gRPC / gRPC-Web: 1 flag byte + 4-byte big-endian length per frame. */
export function splitGrpc(b: Uint8Array): Frame[] | null {
  const frames: Frame[] = [];
  let pos = 0;
  while (pos < b.length) {
    if (pos + 5 > b.length) return null;
    const flag = b[pos];
    if (flag & ~0x81) return null;
    const len = ((b[pos + 1] << 24) >>> 0) + (b[pos + 2] << 16) + (b[pos + 3] << 8) + b[pos + 4];
    if (pos + 5 + len > b.length) return null;
    frames.push({ start: pos, bodyStart: pos + 5, end: pos + 5 + len, compressed: !!(flag & 1), trailer: !!(flag & 0x80) });
    pos += 5 + len;
  }
  return frames.length ? frames : null;
}

/** Work out how the bytes are framed. A clean single message wins unless a framing explains the bytes better. */
export function frame(b: Uint8Array, choice: FramingChoice): { framing: Framing; frames: Frame[] } {
  const single = { framing: 'single' as const, frames: [{ start: 0, bodyStart: 0, end: b.length }] };
  if (choice === 'single') return single;
  if (choice === 'grpc') return { framing: 'grpc', frames: splitGrpc(b) ?? fail('These bytes are not gRPC frames (1 flag byte + 4-byte length each).') };
  if (choice === 'delimited') return { framing: 'delimited', frames: splitDelimited(b) ?? fail('A length prefix points past the end of the input.') };

  // gRPC frames start with 0x00/0x01/0x80 — byte 0x00 can never start a valid message, so this is unambiguous enough.
  const g = splitGrpc(b);
  if (g && (b[0] === 0 || b[0] === 0x80) && g.every(f => f.trailer || f.compressed || f.end === f.bodyStart || tryDecode(b.subarray(f.bodyStart, f.end)))) {
    return { framing: 'grpc', frames: g };
  }
  if (tryDecode(b)) return single;
  const d = splitDelimited(b);
  if (d && d.length > 1 && d.every(f => f.end > f.bodyStart && tryDecode(b.subarray(f.bodyStart, f.end)))) return { framing: 'delimited', frames: d };
  return single;
}

function fail(msg: string): never { throw new Error(msg); }
