/**
 * Photo details (EXIF, XMP, IPTC, comments) in JPEG, PNG and WebP: report them, and remove
 * them losslessly — the picture data itself is copied byte for byte, never re-encoded.
 */
import { unzlibSync } from 'fflate';
import { orientationTiff, parseExif } from './exif';
import { MetaField, MetaReport } from './meta-types';
import { pad2 } from '../../../lib/values';

const latin1 = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
const utf8 = (b: Uint8Array) => new TextDecoder('utf-8').decode(b);
const asciiAt = (b: Uint8Array, s: string, at: number) => [...s].every((c, i) => b[at + i] === c.charCodeAt(0));

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

function addField(fields: MetaField[], f: MetaField) {
  if (f.value && !fields.some(x => x.label === f.label)) fields.push(f);
}

/** A few XMP properties that identify people or places. */
function xmpFields(xml: string, fields: MetaField[]) {
  const get = (tag: string) => {
    const attr = xml.match(new RegExp(`${tag}="([^"]+)"`));
    if (attr) return attr[1];
    const el = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
    if (!el) return '';
    const items = [...el[1].matchAll(/<rdf:li[^>]*>([^<]*)<\/rdf:li>/g)].map(m => m[1].trim()).filter(Boolean);
    return (items.length ? items.join(', ') : el[1].replace(/<[^>]+>/g, '')).trim();
  };
  addField(fields, { label: 'Author', value: get('dc:creator'), risk: 'high' });
  addField(fields, { label: 'Edited with', value: get('xmp:CreatorTool'), risk: 'normal' });
  addField(fields, { label: 'Description', value: get('dc:description'), risk: 'high' });
  addField(fields, { label: 'Place (city)', value: [get('photoshop:City'), get('photoshop:State'), get('photoshop:Country')].filter(Boolean).join(', '), risk: 'high' });
  addField(fields, { label: 'Edit history', value: /<xmpMM:History>|stEvt:action/.test(xml) ? 'present' : '', risk: 'normal', note: 'A record of how the picture was edited.' });
  addField(fields, { label: 'Original file ID', value: get('xmpMM:OriginalDocumentID') || get('xmpMM:DocumentID'), risk: 'normal' });
}

function iptcFields(b: Uint8Array, fields: MetaField[]) {
  const names: Record<number, [string, MetaField['risk']]> = { 80: ['Photographer', 'high'], 116: ['Copyright', 'normal'], 120: ['Caption', 'high'], 90: ['Place (city)', 'high'], 101: ['Country', 'normal'], 25: ['Keywords', 'normal'], 122: ['Caption writer', 'high'], 110: ['Credit', 'normal'] };
  const vals = new Map<number, string[]>();
  for (let i = 0; i + 5 < b.length; i++) {
    if (b[i] !== 0x1c || b[i + 1] !== 2) continue;
    const tag = b[i + 2], len = (b[i + 3] << 8) | b[i + 4];
    if (len > 2000 || i + 5 + len > b.length) continue;
    if (names[tag]) vals.set(tag, [...(vals.get(tag) ?? []), utf8(b.subarray(i + 5, i + 5 + len)).trim()]);
    i += 4 + len;
  }
  for (const [tag, v] of vals) addField(fields, { label: names[tag][0], value: v.filter(Boolean).join(', '), risk: names[tag][1] });
  if (!vals.size) addField(fields, { label: 'Caption and credit details', value: 'present', risk: 'normal', note: 'Technical name: IPTC / Photoshop block.' });
}

// ── JPEG ─────────────────────────────────────────────────────────────────────

interface Seg { marker: number; start: number; end: number; data: Uint8Array }

/**
 * Where the picture that starts at `p` (its first scan) ends. Phones add more after that point: a second
 * picture, a depth map, even a short video, and none of it shows in a viewer.
 */
function jpegEnd(b: Uint8Array, p: number): number {
  while (p + 4 <= b.length) {
    // A block with a length (scan header, or a table between two scans), then picture data up to the next marker.
    p += 2 + ((b[p + 2] << 8) | b[p + 3]);
    while (p + 1 < b.length && (b[p] !== 0xff || b[p + 1] === 0 || b[p + 1] === 0xff || (b[p + 1] >= 0xd0 && b[p + 1] <= 0xd7))) p++;
    if (b[p + 1] === 0xd9) return p + 2;
  }
  return b.length;
}

/** Segments up to SOS; `rest` is the compressed picture data, and `extra` how many bytes follow the picture. */
function jpegSegments(b: Uint8Array): { segs: Seg[]; rest: Uint8Array; extra: number } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const segs: Seg[] = [];
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) return null;
    let m = b[p + 1];
    while (m === 0xff && p + 2 < b.length) { p++; m = b[p + 1]; }
    if (m === 0xd9) return { segs, rest: b.subarray(p, p + 2), extra: 0 };
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { segs.push({ marker: m, start: p, end: p + 2, data: b.subarray(p + 2, p + 2) }); p += 2; continue; }
    const len = (b[p + 2] << 8) | b[p + 3];
    if (len < 2 || p + 2 + len > b.length) return null;
    if (m === 0xda) { const end = jpegEnd(b, p); return { segs, rest: b.subarray(p, end), extra: b.length - end }; }
    segs.push({ marker: m, start: p, end: p + 2 + len, data: b.subarray(p + 4, p + 2 + len) });
    p += 2 + len;
  }
  return null;
}

export function reportJpeg(b: Uint8Array): MetaReport {
  const r: MetaReport = { kind: 'jpeg', fields: [], notes: [], cleanable: true };
  const parsed = jpegSegments(b);
  if (!parsed) return { ...r, cleanable: false, reason: 'This JPEG looks damaged, so it can\'t be cleaned safely.' };
  for (const s of parsed.segs) {
    if (s.marker === 0xe1 && asciiAt(s.data, 'Exif\0', 0)) {
      const ex = parseExif(s.data, 6);
      ex.fields.forEach(f => addField(r.fields, f));
      if (ex.gps) r.gps = ex.gps;
    } else if (s.marker === 0xe1 && asciiAt(s.data, 'http://ns.adobe.com/xap/1.0/', 0)) {
      xmpFields(utf8(s.data), r.fields);
    } else if (s.marker === 0xe1 && asciiAt(s.data, 'http://ns.adobe.com/xmp/extension/', 0)) {
      addField(r.fields, { label: 'More hidden details', value: 'present', risk: 'normal', note: 'Technical name: XMP.' });
    } else if (s.marker === 0xed) {
      iptcFields(s.data, r.fields);
    } else if (s.marker === 0xfe) {
      addField(r.fields, { label: 'Comment', value: latin1(s.data).replace(/\0/g, '').trim().slice(0, 300), risk: 'high' });
    } else if (s.marker === 0xe2 && asciiAt(s.data, 'MPF\0', 0)) {
      addField(r.fields, { label: 'Extra pictures inside', value: 'present', risk: 'high', note: 'Some phones store extra images (depth maps, previews) in the same file. Technical name: MPF.' });
    } else if (s.marker >= 0xe3 && s.marker <= 0xef && s.marker !== 0xee) {
      addField(r.fields, { label: 'Camera maker details', value: 'present', risk: 'normal' });
    }
  }
  if (parsed.extra > 64) addField(r.fields, { label: 'Extra pictures inside', value: 'present', risk: 'high', note: 'More data is stored after the picture, such as a second photo, a depth map or a short video.' });
  if (parsed.segs.some(s => s.marker === 0xe2 && asciiAt(s.data, 'ICC_PROFILE\0', 0))) r.fields.push({ label: 'Colour profile', value: 'present', risk: 'normal', keep: true, note: 'Kept so colours look the same.' });
  return r;
}

export function cleanJpeg(b: Uint8Array): Uint8Array {
  const parsed = jpegSegments(b);
  if (!parsed) throw new Error('This JPEG looks damaged, so it can\'t be cleaned safely.');
  let orientation = 1;
  const keep: Uint8Array[] = [];
  for (const s of parsed.segs) {
    const isExif = s.marker === 0xe1 && asciiAt(s.data, 'Exif\0', 0);
    if (isExif) orientation = parseExif(s.data, 6).orientation;
    const icc = s.marker === 0xe2 && asciiAt(s.data, 'ICC_PROFILE\0', 0);
    const drop = s.marker === 0xe1 || s.marker === 0xed || s.marker === 0xfe || (s.marker === 0xe2 && !icc) || (s.marker >= 0xe3 && s.marker <= 0xef && s.marker !== 0xee);
    if (!drop) keep.push(b.subarray(s.start, s.end));
  }
  const parts: Uint8Array[] = [Uint8Array.from([0xff, 0xd8])];
  let i = 0;
  if (keep[0] && keep[0][1] === 0xe0) parts.push(keep[i++]); // JFIF first
  if (orientation !== 1) {
    const tiff = orientationTiff(orientation);
    const len = 2 + 6 + tiff.length;
    parts.push(Uint8Array.from([0xff, 0xe1, len >> 8, len & 0xff, 0x45, 0x78, 0x69, 0x66, 0, 0]), tiff);
  }
  parts.push(...keep.slice(i), parsed.rest);
  return concat(parts);
}

// ── PNG ──────────────────────────────────────────────────────────────────────

interface Chunk { type: string; start: number; end: number; data: Uint8Array }
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_DROP = new Set(['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME', 'caBX']);

function pngChunks(b: Uint8Array): Chunk[] | null {
  if (!PNG_SIG.every((v, i) => b[i] === v)) return null;
  const out: Chunk[] = [];
  let p = 8;
  while (p + 12 <= b.length) {
    const len = ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
    if (p + 12 + len > b.length) return null;
    const type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
    out.push({ type, start: p, end: p + 12 + len, data: b.subarray(p + 8, p + 8 + len) });
    p += 12 + len;
    if (type === 'IEND') break;
  }
  return out;
}

const PNG_LABEL: Record<string, [string, MetaField['risk']]> = {
  Author: ['Author', 'high'], Title: ['Title', 'high'], Description: ['Description', 'high'], Comment: ['Comment', 'high'],
  Copyright: ['Copyright', 'normal'], Software: ['Made with', 'normal'], 'Creation Time': ['Created', 'normal'], Source: ['Device', 'normal'],
  parameters: ['AI image settings (prompt)', 'high'], prompt: ['AI image settings (prompt)', 'high'], workflow: ['AI image workflow', 'normal'],
};

export function reportPng(b: Uint8Array): MetaReport {
  const r: MetaReport = { kind: 'png', fields: [], notes: [], cleanable: true };
  const chunks = pngChunks(b);
  if (!chunks) return { ...r, cleanable: false, reason: 'This PNG looks damaged, so it can\'t be cleaned safely.' };
  for (const c of chunks) {
    if (c.type === 'tEXt' || c.type === 'zTXt' || c.type === 'iTXt') {
      const nul = c.data.indexOf(0);
      if (nul < 1) continue;
      const key = latin1(c.data.subarray(0, nul));
      let text = '';
      try {
        if (c.type === 'tEXt') text = latin1(c.data.subarray(nul + 1));
        else if (c.type === 'zTXt') text = latin1(unzlibSync(c.data.subarray(nul + 2)));
        else {
          const comp = c.data[nul + 1];
          let q = nul + 3;
          q = c.data.indexOf(0, q) + 1; // language
          q = c.data.indexOf(0, q) + 1; // translated keyword
          const body = c.data.subarray(q);
          text = utf8(comp ? unzlibSync(body) : body);
        }
      } catch { text = '(unreadable)'; }
      if (key === 'XML:com.adobe.xmp') { xmpFields(text, r.fields); continue; }
      const [label, risk] = PNG_LABEL[key] ?? [`Text note “${key}”`, 'normal' as const];
      addField(r.fields, { label, value: text.trim().slice(0, 300), risk });
    } else if (c.type === 'eXIf') {
      const ex = parseExif(c.data);
      ex.fields.forEach(f => addField(r.fields, { ...f, keep: false, note: f.label === 'Rotation' ? 'Removed (PNG viewers usually ignore it).' : f.note }));
      if (ex.gps) r.gps = ex.gps;
    } else if (c.type === 'tIME') {
      const d = c.data;
      addField(r.fields, { label: 'Last changed', value: `${(d[0] << 8) | d[1]}-${pad2(d[2])}-${pad2(d[3])} ${pad2(d[4])}:${pad2(d[5])}`, risk: 'normal' });
    }
  }
  return r;
}

export function cleanPng(b: Uint8Array): Uint8Array {
  const chunks = pngChunks(b);
  if (!chunks) throw new Error('This PNG looks damaged, so it can\'t be cleaned safely.');
  return concat([b.subarray(0, 8), ...chunks.filter(c => !PNG_DROP.has(c.type)).map(c => b.subarray(c.start, c.end))]);
}

// ── WebP ─────────────────────────────────────────────────────────────────────

function webpChunks(b: Uint8Array): Chunk[] | null {
  if (!asciiAt(b, 'RIFF', 0) || !asciiAt(b, 'WEBP', 8)) return null;
  const out: Chunk[] = [];
  let p = 12;
  while (p + 8 <= b.length) {
    const type = String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
    const len = (b[p + 4] | (b[p + 5] << 8) | (b[p + 6] << 16) | (b[p + 7] << 24)) >>> 0;
    const end = p + 8 + len + (len & 1);
    if (p + 8 + len > b.length) return null;
    out.push({ type, start: p, end: Math.min(end, b.length), data: b.subarray(p + 8, p + 8 + len) });
    p = end;
  }
  return out;
}

export function reportWebp(b: Uint8Array): MetaReport {
  const r: MetaReport = { kind: 'webp', fields: [], notes: [], cleanable: true };
  const chunks = webpChunks(b);
  if (!chunks) return { ...r, cleanable: false, reason: 'This WebP looks damaged, so it can\'t be cleaned safely.' };
  for (const c of chunks) {
    if (c.type === 'EXIF') {
      const off = asciiAt(c.data, 'Exif\0\0', 0) ? 6 : 0;
      const ex = parseExif(c.data, off);
      ex.fields.forEach(f => addField(r.fields, { ...f, keep: false, note: f.label === 'Rotation' ? 'Removed (WebP pictures are stored the right way up).' : f.note }));
      if (ex.gps) r.gps = ex.gps;
    } else if (c.type === 'XMP ') xmpFields(utf8(c.data), r.fields);
  }
  return r;
}

export function cleanWebp(b: Uint8Array): Uint8Array {
  const chunks = webpChunks(b);
  if (!chunks) throw new Error('This WebP looks damaged, so it can\'t be cleaned safely.');
  const parts: Uint8Array[] = [];
  for (const c of chunks) {
    if (c.type === 'EXIF' || c.type === 'XMP ') continue;
    const bytes = b.slice(c.start, c.end);
    if (c.type === 'VP8X' && bytes.length > 8) bytes[8] &= ~(0x08 | 0x04);
    parts.push(bytes);
  }
  const body = concat(parts);
  const out = new Uint8Array(12 + body.length);
  out.set(b.subarray(0, 12));
  out.set(body, 12);
  const size = out.length - 8;
  out[4] = size & 0xff; out[5] = (size >> 8) & 0xff; out[6] = (size >> 16) & 0xff; out[7] = (size >>> 24) & 0xff;
  return out;
}
