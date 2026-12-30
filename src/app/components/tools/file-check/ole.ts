/**
 * Old Office / OLE2 "Compound File" reader: just enough to list the stream and storage
 * names (WordDocument, Workbook, _VBA_PROJECT, …) and the root CLSID (identifies MSI).
 */
import { hex2 } from '../../../lib/bytes';

export interface OleInfo {
  names: string[];
  rootClsid: string;
  /** Directory could not be walked; names come from a byte search instead. */
  fallback: boolean;
}

const SIG = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
export const isOle = (b: Uint8Array) => b.length >= 512 && SIG.every((v, i) => b[i] === v);

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;

function clsid(b: Uint8Array, o: number): string {
  const h = (i: number) => hex2(b[o + i]);
  const p1 = [3, 2, 1, 0].map(h).join(''), p2 = [5, 4].map(h).join(''), p3 = [7, 6].map(h).join('');
  const p4 = [8, 9].map(h).join(''), p5 = [10, 11, 12, 13, 14, 15].map(h).join('');
  return `${p1}-${p2}-${p3}-${p4}-${p5}`.toUpperCase();
}

export function readOle(b: Uint8Array): OleInfo {
  try {
    const shift = u16(b, 30);
    if (shift !== 9 && shift !== 12) throw new Error('sector size');
    const ss = 1 << shift;
    const sector = (n: number) => 512 + n * ss;
    // DIFAT: 109 entries in the header, then a chain of DIFAT sectors.
    const fatSectors: number[] = [];
    for (let i = 0; i < 109; i++) {
      const s = u32(b, 76 + i * 4);
      if (s === FREESECT || s === ENDOFCHAIN) break;
      fatSectors.push(s);
    }
    let difat = u32(b, 68), guard = 0;
    while (difat !== ENDOFCHAIN && difat !== FREESECT && guard++ < 10000) {
      const o = sector(difat);
      if (o + ss > b.length) break;
      for (let i = 0; i < ss / 4 - 1; i++) {
        const s = u32(b, o + i * 4);
        if (s !== FREESECT && s !== ENDOFCHAIN) fatSectors.push(s);
      }
      difat = u32(b, o + ss - 4);
    }
    const perSector = ss / 4;
    const fat = (n: number) => {
      const fs = fatSectors[Math.floor(n / perSector)];
      if (fs === undefined) return ENDOFCHAIN;
      const o = sector(fs) + (n % perSector) * 4;
      return o + 4 <= b.length ? u32(b, o) : ENDOFCHAIN;
    };
    const names: string[] = [];
    let rootClsid = '';
    let s = u32(b, 48);
    const seen = new Set<number>();
    while (s !== ENDOFCHAIN && s !== FREESECT && !seen.has(s) && seen.size < 100000) {
      seen.add(s);
      const o = sector(s);
      if (o + ss > b.length) break;
      for (let e = 0; e < ss / 128; e++) {
        const d = o + e * 128;
        const len = u16(b, d + 64);
        const type = b[d + 66];
        if (!type || len < 2 || len > 64) continue;
        let name = '';
        for (let i = 0; i < len - 2; i += 2) name += String.fromCharCode(u16(b, d + i));
        if (type === 5) rootClsid = clsid(b, d + 80);
        names.push(name);
      }
      s = fat(s);
    }
    if (!names.length) throw new Error('empty');
    return { names, rootClsid, fallback: false };
  } catch {
    return { names: searchNames(b), rootClsid: '', fallback: true };
  }
}

/** Fallback: look for well-known stream names written as UTF-16LE anywhere in the file. */
function searchNames(b: Uint8Array): string[] {
  const want = ['_VBA_PROJECT', 'VBA', 'Macros', 'WordDocument', 'Workbook', 'Book', 'PowerPoint Document', 'EncryptedPackage', 'Ole10Native', 'ObjectPool'];
  const text = utf16Ascii(b);
  return want.filter(w => text.includes('\u0000' + w) || text.includes(w + '\u0000'));
}

function utf16Ascii(b: Uint8Array): string {
  // Keep only the even bytes where the odd byte is 0: turns UTF-16LE ASCII into plain text, others into NULs.
  const out = new Array<string>(Math.floor(b.length / 2));
  for (let i = 0, j = 0; i + 1 < b.length; i += 2, j++) out[j] = b[i + 1] === 0 && b[i] >= 32 && b[i] < 127 ? String.fromCharCode(b[i]) : '\u0000';
  return out.join('');
}
