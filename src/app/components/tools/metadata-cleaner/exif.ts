/**
 * EXIF (TIFF-structured photo details) reader, and a writer for a minimal EXIF block that
 * keeps only the rotation so a cleaned photo still shows the right way up.
 */
import { MetaField } from './meta-types';

export interface ExifInfo {
  fields: MetaField[];
  orientation: number;
  gps?: { lat: number; lon: number };
}

interface Entry { tag: number; type: number; count: number; valueOffset: number }

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

export function parseExif(b: Uint8Array, start = 0, end = b.length): ExifInfo {
  const out: ExifInfo = { fields: [], orientation: 1 };
  if (end - start < 8) return out;
  const le = b[start] === 0x49 && b[start + 1] === 0x49;
  if (!le && !(b[start] === 0x4d && b[start + 1] === 0x4d)) return out;
  const u16 = (o: number) => o + 2 > end ? 0 : le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1];
  const u32 = (o: number) => o + 4 > end ? 0 : (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3])) >>> 0;
  const at = (rel: number) => start + rel;

  const readIfd = (rel: number): { entries: Entry[]; next: number } => {
    const o = at(rel);
    if (rel <= 0 || o + 2 > end) return { entries: [], next: 0 };
    const n = Math.min(u16(o), 500);
    const entries: Entry[] = [];
    for (let i = 0; i < n; i++) {
      const e = o + 2 + i * 12;
      if (e + 12 > end) break;
      const type = u16(e + 2), count = u32(e + 4);
      const size = (TYPE_SIZE[type] ?? 1) * count;
      entries.push({ tag: u16(e), type, count, valueOffset: size <= 4 ? e + 8 : at(u32(e + 8)) });
    }
    return { entries, next: u32(o + 2 + n * 12) };
  };
  const str = (e: Entry) => {
    const s = e.valueOffset, len = Math.min(e.count, 4096);
    if (s + len > end) return '';
    let n = 0;
    while (n < len && b[s + n]) n++;
    const bytes = b.subarray(s, s + n);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim(); } catch { return new TextDecoder('latin1').decode(bytes).trim(); }
  };
  const num = (e: Entry, i = 0): number => {
    const o = e.valueOffset + i * (TYPE_SIZE[e.type] ?? 1);
    switch (e.type) {
      case 1: case 7: return b[o];
      case 3: return u16(o);
      case 4: return u32(o);
      case 9: return u32(o) | 0;
      case 5: { const d = u32(o + 4); return d ? u32(o) / d : 0; }
      case 10: { const d = u32(o + 4) | 0; return d ? (u32(o) | 0) / d : 0; }
      default: return 0;
    }
  };
  const utf16 = (e: Entry) => {
    let t = '';
    for (let i = 0; i + 1 < e.count && e.valueOffset + i + 1 < end; i += 2) {
      const c = b[e.valueOffset + i] | (b[e.valueOffset + i + 1] << 8);
      if (!c) break;
      t += String.fromCharCode(c);
    }
    return t.trim();
  };
  const userComment = (e: Entry) => {
    if (e.count <= 8 || e.valueOffset + e.count > end) return '';
    const code = String.fromCharCode(...b.subarray(e.valueOffset, e.valueOffset + 8)).replace(/\0/g, '');
    const body = b.subarray(e.valueOffset + 8, e.valueOffset + Math.min(e.count, 4096));
    const t = code === 'UNICODE' ? new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(body) : new TextDecoder('latin1').decode(body);
    return t.replace(/\0/g, '').trim();
  };

  const add = (label: string, value: string, risk: MetaField['risk'] = 'normal', note?: string) => {
    if (value && !out.fields.some(f => f.label === label)) out.fields.push({ label, value, risk, note });
  };

  const ifd0 = readIfd(u32(at(4)));
  let make = '', model = '';
  let exifPtr = 0, gpsPtr = 0;
  for (const e of ifd0.entries) {
    switch (e.tag) {
      case 0x010f: make = str(e); break;
      case 0x0110: model = str(e); break;
      case 0x0112: out.orientation = num(e) || 1; break;
      case 0x0131: add('Edited with', str(e)); break;
      case 0x0132: add('Last changed', str(e)); break;
      case 0x013b: add('Author / owner', str(e), 'high'); break;
      case 0x8298: add('Copyright', str(e)); break;
      case 0x010e: add('Description', str(e), 'high'); break;
      case 0x9c9b: add('Title', utf16(e), 'high'); break;
      case 0x9c9c: add('Comment', utf16(e), 'high'); break;
      case 0x9c9d: add('Author (Windows)', utf16(e), 'high'); break;
      case 0x9c9e: add('Tags', utf16(e)); break;
      case 0x9c9f: add('Subject', utf16(e), 'high'); break;
      case 0x8769: exifPtr = num(e); break;
      case 0x8825: gpsPtr = num(e); break;
    }
  }
  if (make || model) add('Camera / phone', [make, model.startsWith(make) ? model.slice(make.length).trim() : model].filter(Boolean).join(' '), 'normal', 'Shows what device took the photo.');
  if (exifPtr) {
    for (const e of readIfd(exifPtr).entries) {
      switch (e.tag) {
        case 0x9003: add('Date taken', str(e)); break;
        case 0xa430: add('Camera owner', str(e), 'high'); break;
        case 0xa431: add('Camera serial number', str(e), 'high', 'Can link photos to one specific camera or phone.'); break;
        case 0xa434: add('Lens', str(e)); break;
        case 0xa420: add('Unique photo ID', str(e), 'high'); break;
        case 0x9286: add('Comment', userComment(e), 'high'); break;
      }
    }
  }
  if (gpsPtr) {
    let latRef = 'N', lonRef = 'E', lat: number | null = null, lon: number | null = null, alt: number | null = null, altRef = 0;
    const dms = (e: Entry) => e.count >= 3 ? num(e, 0) + num(e, 1) / 60 + num(e, 2) / 3600 : null;
    for (const e of readIfd(gpsPtr).entries) {
      switch (e.tag) {
        case 1: latRef = str(e) || 'N'; break;
        case 2: lat = dms(e); break;
        case 3: lonRef = str(e) || 'E'; break;
        case 4: lon = dms(e); break;
        case 5: altRef = num(e); break;
        case 6: alt = num(e); break;
      }
    }
    if (lat !== null && lon !== null && (lat !== 0 || lon !== 0)) {
      const la = latRef.toUpperCase().startsWith('S') ? -lat : lat;
      const lo = lonRef.toUpperCase().startsWith('W') ? -lon : lon;
      out.gps = { lat: la, lon: lo };
      out.fields.unshift({ label: 'Location where the photo was taken', value: `${la.toFixed(5)}, ${lo.toFixed(5)}${alt !== null ? ` · ${Math.round(altRef ? -alt : alt)} m altitude` : ''}`, risk: 'high', note: 'Anyone with the photo can see this place on a map.' });
    } else if (lat !== null || lon !== null) add('GPS details', 'present (no usable position)', 'high');
  }
  if (ifd0.next) {
    const ifd1 = readIfd(ifd0.next);
    const off = ifd1.entries.find(e => e.tag === 0x0201), len = ifd1.entries.find(e => e.tag === 0x0202);
    if (off && len && num(len) > 0) add('Small preview copy of the picture', `${Math.round(num(len) / 1024 * 10) / 10} KB`, 'high', 'Can show the picture as it was before it was cropped or edited.');
  }
  if (out.orientation !== 1) out.fields.push({ label: 'Rotation', value: ORIENT[out.orientation] ?? String(out.orientation), risk: 'normal', keep: true, note: 'Kept so the picture stays the right way up.' });
  return out;
}

const ORIENT: Record<number, string> = { 2: 'mirrored', 3: 'upside down', 4: 'upside down, mirrored', 5: 'turned, mirrored', 6: 'turned right', 7: 'turned, mirrored', 8: 'turned left' };

/** TIFF/EXIF block holding only the Orientation tag (big-endian). */
export function orientationTiff(orientation: number): Uint8Array {
  return Uint8Array.from([
    0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, // header, IFD0 at 8
    0, 1,                               // 1 entry
    0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation & 0xff, 0, 0, // Orientation SHORT 1
    0, 0, 0, 0,                         // no next IFD
  ]);
}
