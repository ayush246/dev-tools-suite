/**
 * Base64 engine for the converter (pure, browser-only): tolerant decoding with precise
 * errors, encoding variants, text charsets and "what are these bytes?" sniffing.
 */

export type Charset = 'utf-8' | 'latin1' | 'utf-16le';
export type Wrap = 0 | 64 | 76;

export interface EncodeOptions { urlSafe: boolean; pad: boolean; wrap: Wrap }

export const CHARSET_LABEL: Record<Charset, string> = { 'utf-8': 'UTF-8', latin1: 'Latin-1', 'utf-16le': 'UTF-16 LE' };

export class B64Error extends Error {
  constructor(msg: string, readonly index = -1) { super(msg); }
}

// ── Encoding ─────────────────────────────────────────────────────────────────

const STD = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const URL_ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function encode(bytes: Uint8Array, o: EncodeOptions): string {
  const abc = o.urlSafe ? URL_ABC : STD;
  const parts: string[] = [];
  let chunk = '';
  const n = bytes.length;
  for (let i = 0; i < n; i += 3) {
    const a = bytes[i], b = i + 1 < n ? bytes[i + 1] : 0, c = i + 2 < n ? bytes[i + 2] : 0;
    const t = (a << 16) | (b << 8) | c;
    chunk += abc[t >> 18] + abc[(t >> 12) & 63] + (i + 1 < n ? abc[(t >> 6) & 63] : o.pad ? '=' : '') + (i + 2 < n ? abc[t & 63] : o.pad ? '=' : '');
    if (chunk.length >= 8192) { parts.push(chunk); chunk = ''; }
  }
  parts.push(chunk);
  const s = parts.join('');
  if (!o.wrap) return s;
  const lines: string[] = [];
  for (let i = 0; i < s.length; i += o.wrap) lines.push(s.slice(i, i + o.wrap));
  return lines.join('\n');
}

export function textToBytes(text: string, cs: Charset): Uint8Array {
  if (cs === 'utf-8') return new TextEncoder().encode(text);
  if (cs === 'latin1') {
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c > 255) throw new B64Error(`"${text[i]}" (position ${i + 1}) can't be written in Latin-1 — use UTF-8`, i);
      out[i] = c;
    }
    return out;
  }
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); out[i * 2] = c & 255; out[i * 2 + 1] = c >> 8; }
  return out;
}

/** Text in the charset, or null if the bytes aren't valid text in it. */
export function bytesToText(b: Uint8Array, cs: Charset): string | null {
  try {
    if (cs === 'utf-16le' && b.length % 2) return null;
    return new TextDecoder(cs === 'latin1' ? 'latin1' : cs, { fatal: true }).decode(b);
  } catch { return null; }
}

// ── Decoding ─────────────────────────────────────────────────────────────────

export interface Decoded {
  bytes: Uint8Array;
  /** Things we fixed or noticed while reading, e.g. "URL-safe alphabet". */
  notes: string[];
  /** MIME type from a data: URI. */
  mime?: string;
}

const LOOKUP = (() => {
  const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < 64; i++) t[STD.charCodeAt(i)] = i;
  t['-'.charCodeAt(0)] = 62; t['_'.charCodeAt(0)] = 63;
  return t;
})();

/** Strip wrappers people paste around Base64: data: URIs, PEM armour, quotes, JSON strings. */
function unwrap(raw: string, notes: string[]): { body: string; offset: number; mime?: string } {
  let s = raw;
  let offset = 0;
  let mime: string | undefined;
  const lead = s.length - s.trimStart().length;
  s = s.trim(); offset += lead;

  const data = /^data:([^;,]*)(;[^,]*)?,/i.exec(s);
  if (data) {
    if (!/;base64/i.test(data[2] ?? '')) throw new B64Error('This data: URI is not Base64-encoded (no ";base64")');
    mime = data[1] || undefined;
    notes.push(`data: URI${mime ? ` (${mime})` : ''}`);
    offset += data[0].length; s = s.slice(data[0].length);
  }
  const pem = /^-----BEGIN ([^-]+)-----([\s\S]*?)-----END \1-----$/.exec(s);
  if (pem) {
    notes.push(`PEM block: ${pem[1]}`);
    offset += s.indexOf(pem[2]);
    // Drop PEM headers like "Proc-Type: 4,ENCRYPTED".
    s = pem[2].replace(/^[\w-]+:.*$/gm, '');
  }
  const q = /^(["'`])([\s\S]*)\1,?$/.exec(s);
  if (q) { notes.push('Quotes removed'); offset += 1; s = q[2].replace(/\\n|\\r|\\\//g, m => (m === '\\/' ? '/' : '')); }
  return { body: s, offset, mime };
}

export function decode(raw: string): Decoded {
  const notes: string[] = [];
  const { body, offset, mime } = unwrap(raw, notes);
  const clean: number[] = [];
  let urlSafe = false, std = false, ws = false, padAt = -1, pads = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    const code = body.charCodeAt(i);
    if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t') { ws = true; continue; }
    if (ch === '=') { if (padAt < 0) padAt = i; pads++; continue; }
    const v = code < 128 ? LOOKUP[code] : -1;
    if (v < 0) {
      const at = offset + i;
      const shown = code < 32 ? `\\x${code.toString(16).padStart(2, '0')}` : ch;
      throw new B64Error(`"${shown}" at position ${at + 1} isn't a Base64 character`, at);
    }
    if (padAt >= 0) throw new B64Error(`Padding "=" in the middle (position ${offset + padAt + 1}) — is this two values joined together?`, offset + padAt);
    if (ch === '-' || ch === '_') urlSafe = true;
    if (ch === '+' || ch === '/') std = true;
    clean.push(v);
  }
  if (!clean.length) throw new B64Error('Nothing to decode');
  if (urlSafe && std) notes.push('Mixed standard and URL-safe characters');
  else if (urlSafe) notes.push('URL-safe alphabet');
  if (ws) notes.push('Line breaks / spaces ignored');
  if (clean.length % 4 === 1) throw new B64Error(`Length is off by one character (${clean.length} characters) — the value may be cut off`, offset + body.length);
  const expectPad = (4 - (clean.length % 4)) % 4;
  if (pads > 2) throw new B64Error('Too many "=" at the end');
  if (!pads && expectPad) notes.push('Padding was missing');
  else if (pads && pads !== expectPad) notes.push('Padding didn\'t match the length');

  const out = new Uint8Array(Math.floor(clean.length * 3 / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = clean[i], b = clean[i + 1], c = clean[i + 2] ?? 0, d = clean[i + 3] ?? 0;
    const t = (a << 18) | (b << 12) | (c << 6) | d;
    out[o++] = t >> 16;
    if (i + 2 < clean.length) out[o++] = (t >> 8) & 255;
    if (i + 3 < clean.length) out[o++] = t & 255;
  }
  return { bytes: out, notes, mime };
}

/** Is this text very likely Base64 rather than prose? Used to auto-switch to Decode on paste. */
export function looksLikeBase64(text: string): boolean {
  const t = text.trim();
  if (/^data:[^,]*;base64,/i.test(t) || /^-----BEGIN [^-]+-----/.test(t)) return true;
  const s = t.replace(/\s+/g, '');
  if (s.length < 8 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(s) || s.length % 4 === 1) return false;
  if (/^[a-z]+$/i.test(s) || /^\d+$/.test(s)) return false;
  // Real Base64 mixes cases and digits; ordinary words rarely do.
  if (!(/[a-z]/.test(s) && /[A-Z]/.test(s)) && !/\d/.test(s)) return false;
  try {
    const d = decode(t);
    return sniff(d.bytes).kind !== 'binary' || d.bytes.length >= 16;
  } catch { return false; }
}

// ── What are these bytes? ────────────────────────────────────────────────────

export type Kind = 'json' | 'text' | 'png' | 'jpeg' | 'gif' | 'webp' | 'svg' | 'ico' | 'bmp' | 'avif' | 'pdf' | 'zip' | 'gzip' | 'protobuf' | 'binary' | 'empty';

export interface Sniff { kind: Kind; label: string; mime: string; ext: string; image?: boolean }

const MAGIC: [number[], Sniff][] = [
  [[0x89, 0x50, 0x4e, 0x47], { kind: 'png', label: 'PNG image', mime: 'image/png', ext: 'png', image: true }],
  [[0xff, 0xd8, 0xff], { kind: 'jpeg', label: 'JPEG image', mime: 'image/jpeg', ext: 'jpg', image: true }],
  [[0x47, 0x49, 0x46, 0x38], { kind: 'gif', label: 'GIF image', mime: 'image/gif', ext: 'gif', image: true }],
  [[0x42, 0x4d], { kind: 'bmp', label: 'BMP image', mime: 'image/bmp', ext: 'bmp', image: true }],
  [[0x00, 0x00, 0x01, 0x00], { kind: 'ico', label: 'Icon', mime: 'image/x-icon', ext: 'ico', image: true }],
  [[0x25, 0x50, 0x44, 0x46], { kind: 'pdf', label: 'PDF document', mime: 'application/pdf', ext: 'pdf' }],
  [[0x50, 0x4b, 0x03, 0x04], { kind: 'zip', label: 'ZIP archive (or .docx / .xlsx)', mime: 'application/zip', ext: 'zip' }],
  [[0x1f, 0x8b], { kind: 'gzip', label: 'gzip-compressed data', mime: 'application/gzip', ext: 'gz' }],
];

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

export function sniff(b: Uint8Array): Sniff {
  if (!b.length) return { kind: 'empty', label: 'Empty', mime: 'application/octet-stream', ext: 'bin' };
  for (const [sig, s] of MAGIC) if (startsWith(b, sig)) return s;
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return { kind: 'webp', label: 'WebP image', mime: 'image/webp', ext: 'webp', image: true };
  if (ascii(b, 4, 12) === 'ftypavif') return { kind: 'avif', label: 'AVIF image', mime: 'image/avif', ext: 'avif', image: true };
  const text = bytesToText(b, 'utf-8');
  if (text !== null && printable(text)) {
    const t = text.trim();
    if (/^<svg[\s>]|^<\?xml[^>]*>\s*(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(t)) return { kind: 'svg', label: 'SVG image', mime: 'image/svg+xml', ext: 'svg', image: true };
    if (/^[[{]/.test(t)) { try { JSON.parse(t); return { kind: 'json', label: 'JSON', mime: 'application/json', ext: 'json' }; } catch { /* not JSON */ } }
    return { kind: 'text', label: 'Text', mime: 'text/plain', ext: 'txt' };
  }
  return { kind: 'binary', label: 'Binary data', mime: 'application/octet-stream', ext: 'bin' };
}

/** Mostly printable text (allows newlines/tabs). */
export function printable(s: string): boolean {
  if (!s) return true;
  let bad = 0;
  const n = Math.min(s.length, 100_000);
  for (let i = 0; i < n; i++) {
    const c = s.charCodeAt(i);
    if ((c < 32 && c !== 9 && c !== 10 && c !== 13) || c === 0x7f || c === 0xfffd) bad++;
  }
  return bad / n < 0.01;
}

export async function gunzip(b: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([b as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// ── Formatting helpers ───────────────────────────────────────────────────────

export function hexDump(b: Uint8Array, max = 4096): string {
  const lines: string[] = [];
  const n = Math.min(b.length, max);
  for (let off = 0; off < n; off += 16) {
    const row = b.subarray(off, Math.min(off + 16, n));
    let hex = '', asc = '';
    for (let i = 0; i < 16; i++) {
      hex += i < row.length ? row[i].toString(16).padStart(2, '0') + ' ' : '   ';
      if (i === 7) hex += ' ';
      if (i < row.length) asc += row[i] >= 0x20 && row[i] < 0x7f ? String.fromCharCode(row[i]) : '.';
    }
    lines.push(`${off.toString(16).padStart(8, '0')}  ${hex} ${asc}`);
  }
  if (b.length > max) lines.push(`… ${(b.length - max).toLocaleString()} more bytes`);
  return lines.join('\n');
}

export type EncodeAs = 'plain' | 'datauri' | 'css' | 'html' | 'json';

export const ENCODE_AS_LABEL: Record<EncodeAs, string> = {
  plain: 'Base64', datauri: 'Data URI', css: 'CSS url()', html: 'HTML <img>', json: 'JSON string',
};

export function wrapOutput(b64: string, as: EncodeAs, mime: string): string {
  const uri = `data:${mime};base64,${b64.replace(/\n/g, '')}`;
  switch (as) {
    case 'datauri': return uri;
    case 'css': return `background-image: url("${uri}");`;
    case 'html': return `<img src="${uri}" alt="">`;
    case 'json': return JSON.stringify(b64.replace(/\n/g, ''));
    default: return b64;
  }
}
