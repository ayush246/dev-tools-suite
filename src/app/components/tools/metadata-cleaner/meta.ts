/** Remove Hidden Info: picks the right reader/cleaner for each file by its bytes. */
import { unzipSync } from 'fflate';
import { cleanJpeg, cleanPng, cleanWebp, reportJpeg, reportPng, reportWebp } from './images';
import { CleanOptions, Kind, MetaReport } from './meta-types';
import { cleanOoxml, reportOoxml } from './ooxml-meta';

const sig = (b: Uint8Array, s: number[], at = 0) => s.every((v, i) => b[at + i] === v);
const asc = (b: Uint8Array, s: string, at = 0) => [...s].every((c, i) => b[at + i] === c.charCodeAt(0));

export function kindOf(b: Uint8Array): Kind {
  if (sig(b, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (sig(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (asc(b, 'RIFF') && asc(b, 'WEBP', 8)) return 'webp';
  if (asc(b, 'ftyp', 4) && /^(heic|heix|hevc|heim|heis|mif1|msf1|avif)$/.test(String.fromCharCode(...b.subarray(8, 12)))) return 'heic';
  for (let i = 0; i < Math.min(1024, b.length - 5); i++) if (b[i] === 0x25 && asc(b, '%PDF-', i)) return 'pdf';
  if (sig(b, [0x50, 0x4b, 3, 4])) {
    const all = listNames(b);
    if (all.includes('[Content_Types].xml')) {
      if (all.some(n => n.startsWith('word/'))) return 'docx';
      if (all.some(n => n.startsWith('xl/'))) return 'xlsx';
      if (all.some(n => n.startsWith('ppt/'))) return 'pptx';
    }
  }
  return 'other';
}

/** Entry names from the ZIP local headers (cheap; enough to tell Word/Excel/PowerPoint apart). */
function listNames(b: Uint8Array): string[] {
  const out: string[] = [];
  try { unzipSync(b, { filter: f => { out.push(f.name); return false; } }); } catch { /* ignore */ }
  return out;
}

const OTHER_REASON: Record<string, string> = {
  heic: 'iPhone HEIC photos can\'t be cleaned here. Convert it to JPG in Image Compressor first (that also removes its details), then check it here.',
  other: 'This type of file isn\'t supported. Supported: JPG, PNG, WebP pictures; Word, Excel and PowerPoint files; PDFs.',
};

export async function report(b: Uint8Array): Promise<MetaReport> {
  const kind = kindOf(b);
  switch (kind) {
    case 'jpeg': return reportJpeg(b);
    case 'png': return reportPng(b);
    case 'webp': return reportWebp(b);
    case 'docx': case 'xlsx': case 'pptx': return reportOoxml(b);
    case 'pdf': return (await import('./pdf-meta')).reportPdf(b);
    default: return { kind, fields: [], notes: [], cleanable: false, reason: OTHER_REASON[kind] ?? OTHER_REASON['other'] };
  }
}

export async function clean(b: Uint8Array, o: CleanOptions): Promise<Uint8Array> {
  switch (kindOf(b)) {
    case 'jpeg': return cleanJpeg(b);
    case 'png': return cleanPng(b);
    case 'webp': return cleanWebp(b);
    case 'docx': case 'xlsx': case 'pptx': return cleanOoxml(b, o);
    case 'pdf': return (await import('./pdf-meta')).cleanPdf(b, o);
    default: throw new Error('This type of file can\'t be cleaned.');
  }
}
