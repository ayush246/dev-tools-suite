/**
 * Minimal DER (ASN.1) reader for certificates, CSRs, keys and PKCS#7. Strict enough to refuse
 * garbage (lengths must fit), lenient about the rest. Pure, no dependencies.
 */

export interface Node {
  cls: number;        // 0 universal, 1 application, 2 context, 3 private
  cons: boolean;      // constructed
  tag: number;
  start: number;      // offset of the tag byte
  hlen: number;       // header length
  len: number;        // content length
  end: number;        // start + hlen + len
  bytes: Uint8Array;  // the whole buffer
  children?: Node[];
}

export class Asn1Error extends Error {}

/** Parse one element at `pos`. Constructed elements are parsed recursively. */
export function parse(bytes: Uint8Array, pos = 0, limit = bytes.length, depth = 0): Node {
  if (depth > 40) throw new Asn1Error('Too deeply nested');
  if (pos + 2 > limit) throw new Asn1Error('Unexpected end of data');
  const b0 = bytes[pos];
  const cls = b0 >> 6, cons = !!(b0 & 0x20);
  let tag = b0 & 0x1f, p = pos + 1;
  if (tag === 0x1f) {
    tag = 0;
    for (let i = 0; ; i++) {
      if (p >= limit || i > 4) throw new Asn1Error('Bad tag');
      const b = bytes[p++]; tag = tag * 128 + (b & 0x7f);
      if (!(b & 0x80)) break;
    }
  }
  if (p >= limit) throw new Asn1Error('Unexpected end of data');
  let len = bytes[p++];
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4) throw new Asn1Error('Unsupported length');
    len = 0;
    for (let i = 0; i < n; i++) { if (p >= limit) throw new Asn1Error('Unexpected end of data'); len = len * 256 + bytes[p++]; }
  }
  const hlen = p - pos, end = p + len;
  if (end > limit) throw new Asn1Error('Length runs past the end of the data');
  const node: Node = { cls, cons, tag, start: pos, hlen, len, end, bytes };
  if (cons) {
    node.children = [];
    let q = p;
    while (q < end) { const c = parse(bytes, q, end, depth + 1); node.children.push(c); q = c.end; }
  }
  return node;
}

/** Parse a whole buffer that must be exactly one element. */
export function parseDer(bytes: Uint8Array): Node {
  const n = parse(bytes);
  if (n.end !== bytes.length) throw new Asn1Error('Extra data after the end');
  return n;
}

export const content = (n: Node) => n.bytes.subarray(n.start + n.hlen, n.end);
export const raw = (n: Node) => n.bytes.subarray(n.start, n.end);
export const kids = (n: Node) => n.children ?? [];
export const isCtx = (n: Node | undefined, tag: number) => !!n && n.cls === 2 && n.tag === tag;

/** Parse an element's content as DER (for OCTET STRING / BIT STRING wrappers and implicit tags). */
export function inner(n: Node): Node {
  const c = n.tag === 3 && n.cls === 0 ? content(n).subarray(1) : content(n);
  return parseDer(c.slice());
}

/** Universal tags. */
export const T = { BOOL: 1, INT: 2, BIT: 3, OCTET: 4, NULL: 5, OID: 6, UTF8: 12, SEQ: 16, SET: 17, PRINT: 19, T61: 20, IA5: 22, UTC: 23, GEN: 24, VIS: 26, UNI: 28, BMP: 30 };

export function oid(n: Node): string {
  const c = content(n);
  if (!c.length) return '';
  const parts: number[] = [];
  let v = 0;
  for (let i = 0; i < c.length; i++) {
    v = v * 128 + (c[i] & 0x7f);
    if (!(c[i] & 0x80)) {
      if (!parts.length) { const a = v < 80 ? Math.floor(v / 40) : 2; parts.push(a, v - a * 40); }
      else parts.push(v);
      v = 0;
    }
  }
  return parts.join('.');
}

export function hex(b: Uint8Array, sep = ''): string {
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join(sep);
}

/** INTEGER as unsigned bytes without the sign-padding zero. */
export function intBytes(n: Node): Uint8Array {
  let c = content(n);
  while (c.length > 1 && c[0] === 0) c = c.subarray(1);
  return c;
}

export function intNumber(n: Node): number {
  const c = content(n);
  let v = 0;
  for (const b of c) v = v * 256 + b;
  return c[0] & 0x80 ? v - 2 ** (8 * c.length) : v;
}

export function bitLength(b: Uint8Array): number {
  let i = 0;
  while (i < b.length && b[i] === 0) i++;
  if (i === b.length) return 0;
  return (b.length - i - 1) * 8 + (32 - Math.clz32(b[i]));
}

/** BIT STRING bits as booleans (bit 0 = most significant bit of the first byte). */
export function bits(n: Node): boolean[] {
  const c = content(n), unused = c[0] ?? 0, out: boolean[] = [];
  for (let i = 1; i < c.length; i++) for (let k = 7; k >= 0; k--) out.push(!!(c[i] >> k & 1));
  return out.slice(0, Math.max(0, out.length - unused));
}

export const bitBytes = (n: Node) => content(n).subarray(1);

export function str(n: Node): string {
  const c = content(n);
  switch (n.tag) {
    case T.BMP: { let s = ''; for (let i = 0; i + 1 < c.length; i += 2) s += String.fromCharCode(c[i] << 8 | c[i + 1]); return s; }
    case T.UNI: { let s = ''; for (let i = 0; i + 3 < c.length; i += 4) s += String.fromCodePoint(((c[i] << 24) | (c[i + 1] << 16) | (c[i + 2] << 8) | c[i + 3]) >>> 0); return s; }
    case T.T61: return Array.from(c, x => String.fromCharCode(x)).join('');
    default: return new TextDecoder().decode(c);
  }
}

/** UTCTime / GeneralizedTime → Date. */
export function time(n: Node): Date {
  const s = new TextDecoder().decode(content(n));
  const m = n.tag === T.UTC
    ? s.match(/^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?Z$/)
    : s.match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?(?:\.\d+)?Z$/);
  if (!m) throw new Asn1Error('Bad time ' + s);
  let y = +m[1];
  if (n.tag === T.UTC) y += y < 50 ? 2000 : 1900;
  return new Date(Date.UTC(y, +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)));
}

const UNIVERSAL: Record<number, string> = {
  1: 'BOOLEAN', 2: 'INTEGER', 3: 'BIT STRING', 4: 'OCTET STRING', 5: 'NULL', 6: 'OBJECT IDENTIFIER', 10: 'ENUMERATED', 12: 'UTF8String',
  16: 'SEQUENCE', 17: 'SET', 19: 'PrintableString', 20: 'T61String', 22: 'IA5String', 23: 'UTCTime', 24: 'GeneralizedTime', 26: 'VisibleString',
  28: 'UniversalString', 30: 'BMPString',
};

/**
 * Human-readable dump, like `openssl asn1parse -i`. OCTET/BIT STRINGs that contain DER are
 * expanded. `names` maps OIDs to names. Stops after `max` lines.
 */
export function dump(root: Node, names: Record<string, string> = {}, max = 2000): string {
  const out: string[] = [];
  const walk = (n: Node, d: number) => {
    if (out.length >= max) return;
    const pad = '  '.repeat(d);
    const name = n.cls === 0 ? (UNIVERSAL[n.tag] ?? `[UNIVERSAL ${n.tag}]`) : `[${n.cls === 2 ? '' : ['UNIVERSAL ', 'APPLICATION ', '', 'PRIVATE '][n.cls]}${n.tag}]`;
    let val = '';
    if (n.cls === 0 && !n.cons) {
      try {
        if (n.tag === T.OID) { const o = oid(n); val = names[o] ? `${o} (${names[o]})` : o; }
        else if (n.tag === T.INT) { const c = content(n); val = c.length <= 6 ? String(intNumber(n)) : hex(c.subarray(0, 24), ':') + (c.length > 24 ? `… (${c.length} bytes)` : ''); }
        else if (n.tag === T.BOOL) val = content(n)[0] ? 'TRUE' : 'FALSE';
        else if (n.tag === T.UTC || n.tag === T.GEN) val = time(n).toISOString().replace('.000', '');
        else if ([T.UTF8, T.PRINT, T.T61, T.IA5, T.VIS, T.BMP, T.UNI].includes(n.tag)) val = JSON.stringify(str(n));
      } catch { /* leave blank */ }
    }
    out.push(`${pad}${name}${n.cons ? '' : ` (${n.len} bytes)`}${val ? ': ' + val : ''}`);
    if (n.children) n.children.forEach(c => walk(c, d + 1));
    else if (n.cls === 0 && (n.tag === T.OCTET || n.tag === T.BIT) && n.len > 2) {
      try { const sub = inner(n); if (sub.cons) walk(sub, d + 1); }
      catch {
        const c = n.tag === T.BIT ? bitBytes(n) : content(n);
        out.push(`${pad}  ${hex(c.subarray(0, 32), ':')}${c.length > 32 ? '…' : ''}`);
      }
    }
  };
  walk(root, 0);
  if (out.length >= max) out.push('… (truncated)');
  return out.join('\n');
}
