/**
 * ZIP reading without extracting everything: the central directory lists every entry
 * (name, sizes, encrypted flag), and single small entries can be inflated on demand.
 */
import { inflateSync } from 'fflate';

export interface ZipEntry {
  name: string;
  compressed: number;
  size: number;
  method: number;
  encrypted: boolean;
  dir: boolean;
  /** Offset of the local file header. */
  offset: number;
}

export interface ZipListing {
  entries: ZipEntry[];
  /** True when the directory could not be read completely (damaged or cut-off file). */
  partial: boolean;
}

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u64 = (b: Uint8Array, o: number) => u32(b, o) + u32(b, o + 4) * 2 ** 32;

const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';
function decodeName(b: Uint8Array, utf8: boolean): string {
  if (utf8) return new TextDecoder('utf-8').decode(b);
  let s = '';
  for (const c of b) s += c < 128 ? String.fromCharCode(c) : CP437[c - 128];
  // Many tools write UTF-8 without setting the flag; prefer it when it decodes cleanly.
  if (b.some(c => c >= 128)) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { /* keep CP437 */ }
  }
  return s;
}

/** Finds the end-of-central-directory record, or -1. */
function findEocd(b: Uint8Array): number {
  const stop = Math.max(0, b.length - 65557);
  for (let i = b.length - 22; i >= stop; i--) {
    if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 0x05 && b[i + 3] === 0x06) return i;
  }
  return -1;
}

export function isZip(b: Uint8Array): boolean {
  return b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5 || b[2] === 7) && (b[3] === 4 || b[3] === 6 || b[3] === 8);
}

export function listZip(b: Uint8Array, max = 20000): ZipListing {
  const eocd = findEocd(b);
  if (eocd < 0) return scanLocalHeaders(b, max);
  let count = u16(b, eocd + 10);
  let cdOffset = u32(b, eocd + 16);
  // ZIP64: the real values live in the ZIP64 end record, found through its locator.
  if ((count === 0xffff || cdOffset === 0xffffffff) && eocd >= 20 && u32(b, eocd - 20) === 0x07064b50) {
    const z64 = u64(b, eocd - 12);
    if (z64 + 56 <= b.length && u32(b, z64) === 0x06064b50) {
      count = u64(b, z64 + 32);
      cdOffset = u64(b, z64 + 48);
    }
  }
  const entries: ZipEntry[] = [];
  let p = cdOffset;
  let partial = false;
  for (let i = 0; i < count && entries.length < max; i++) {
    if (p + 46 > b.length || u32(b, p) !== 0x02014b50) { partial = true; break; }
    const flags = u16(b, p + 8);
    const method = u16(b, p + 10);
    let compressed = u32(b, p + 20);
    let size = u32(b, p + 24);
    const nLen = u16(b, p + 28), xLen = u16(b, p + 30), cLen = u16(b, p + 32);
    let offset = u32(b, p + 42);
    const name = decodeName(b.subarray(p + 46, p + 46 + nLen), (flags & 0x800) !== 0);
    // ZIP64 extra field holds the sizes/offset that overflowed.
    let x = p + 46 + nLen;
    const xEnd = x + xLen;
    while (x + 4 <= xEnd) {
      const id = u16(b, x), len = u16(b, x + 2);
      if (id === 0x0001) {
        let q = x + 4;
        if (size === 0xffffffff) { size = u64(b, q); q += 8; }
        if (compressed === 0xffffffff) { compressed = u64(b, q); q += 8; }
        if (offset === 0xffffffff) { offset = u64(b, q); }
      }
      x += 4 + len;
    }
    entries.push({ name, compressed, size, method, encrypted: (flags & 1) !== 0, dir: name.endsWith('/'), offset });
    p = xEnd + cLen;
  }
  if (entries.length < count && entries.length < max) partial = true;
  return { entries, partial };
}

/** Fallback for files with a missing or damaged directory: walk the local headers instead. */
function scanLocalHeaders(b: Uint8Array, max: number): ZipListing {
  const entries: ZipEntry[] = [];
  let p = 0;
  while (p + 30 <= b.length && u32(b, p) === 0x04034b50 && entries.length < max) {
    const flags = u16(b, p + 6), method = u16(b, p + 8);
    const compressed = u32(b, p + 18), size = u32(b, p + 22);
    const nLen = u16(b, p + 26), xLen = u16(b, p + 28);
    const name = decodeName(b.subarray(p + 30, p + 30 + nLen), (flags & 0x800) !== 0);
    entries.push({ name, compressed, size, method, encrypted: (flags & 1) !== 0, dir: name.endsWith('/'), offset: p });
    if (flags & 8) break; // sizes follow the data: can't skip safely
    p += 30 + nLen + xLen + compressed;
  }
  return { entries, partial: true };
}

/** Reads one entry's bytes (stored or deflated). Returns null for encrypted, unsupported or oversized entries. */
export function readEntry(b: Uint8Array, e: ZipEntry, maxSize = 32 * 1024 * 1024): Uint8Array | null {
  if (e.encrypted || e.dir || e.size > maxSize) return null;
  const p = e.offset;
  if (p + 30 > b.length || u32(b, p) !== 0x04034b50) return null;
  const start = p + 30 + u16(b, p + 26) + u16(b, p + 28);
  const data = b.subarray(start, start + e.compressed);
  try {
    if (e.method === 0) return data.slice();
    if (e.method === 8) return inflateSync(data, { out: new Uint8Array(e.size) });
  } catch { /* damaged */ }
  return null;
}

export function readText(b: Uint8Array, e: ZipEntry | undefined, maxSize?: number): string | null {
  if (!e) return null;
  const d = readEntry(b, e, maxSize);
  return d ? new TextDecoder('utf-8').decode(d) : null;
}
