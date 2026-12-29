/** Opens what Beanstalk gives you: the full bundle (.zip, with rotated .gz logs inside) or single log files. */
import { gunzipSync, unzipSync } from 'fflate';
import { decode, isBinary } from '../secrets-finder/project';
import { LogFile, splitTail } from './parse';

export interface Skipped { path: string; reason: string }
export interface ReadResult { files: LogFile[]; skipped: Skipped[] }

const MB = 1024 * 1024;
export const MAX_FILE = 30 * MB;
export const MAX_TOTAL = 80 * MB;
const TOO_BIG = `larger than ${MAX_FILE / MB} MB`;
const OVER = `over the ${MAX_TOTAL / MB} MB limit for one go`;

/** Main logs first, then current ones before rotated ones, so a limit drops the least useful files. */
function rank(p: string): number {
  return (/eb-engine|nginx\/|httpd\/|web\.std|stdouterr|catalina|puma/i.test(p) ? 0 : 2) + (/rotated|\.gz$|\.\d+$|-\d{8,}/i.test(p) ? 1 : 0);
}

/** `used` = bytes of text already loaded. */
export function readUpload(name: string, data: Uint8Array, used: number): ReadResult {
  const files: LogFile[] = [], skipped: Skipped[] = [];
  let total = used;

  const add = (path: string, bytes: Uint8Array, source: string) => {
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      // The last 4 bytes hold the unpacked size: check it before unpacking.
      const size = new DataView(bytes.buffer, bytes.byteOffset + bytes.length - 4, 4).getUint32(0, true);
      if (size > MAX_FILE) { skipped.push({ path, reason: TOO_BIG }); return; }
      try { bytes = gunzipSync(bytes); } catch { skipped.push({ path, reason: 'could not be unpacked' }); return; }
      path = path.replace(/\.gz$/i, '');
    }
    if (!bytes.length) return;
    if (bytes.length > MAX_FILE) { skipped.push({ path, reason: TOO_BIG }); return; }
    if (total + bytes.length > MAX_TOTAL) { skipped.push({ path, reason: OVER }); return; }
    if (isBinary(bytes)) { skipped.push({ path, reason: 'not a text file' }); return; }
    total += bytes.length;
    const text = decode(bytes).replace(/^\uFEFF/, '');
    const parts = splitTail(text);
    for (const f of parts ?? [{ path, text }]) if (f.text.trim()) files.push({ ...f, source });
  };

  const source = name.replace(/\.(zip|txt|log|gz)$/i, '');
  if (data[0] !== 0x50 || data[1] !== 0x4b) { add(name, data, source); return { files, skipped }; }

  const unzip = (zip: Uint8Array, src: string, depth: number) => {
    const list: { name: string; size: number }[] = [];
    unzipSync(zip, { filter: f => { if (!f.name.endsWith('/')) list.push({ name: f.name, size: f.originalSize }); return false; } });
    list.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
    for (const f of list) {
      const inner = /\.zip$/i.test(f.name);
      if (f.size > (inner ? MAX_TOTAL : MAX_FILE)) { skipped.push({ path: f.name, reason: TOO_BIG }); continue; }
      if (!inner && total + f.size > MAX_TOTAL) { skipped.push({ path: f.name, reason: OVER }); continue; }
      const bytes = unzipSync(zip, { filter: x => x.name === f.name })[f.name];
      if (!bytes) continue;
      // Several servers' bundles zipped together.
      if (inner && depth < 2) unzip(bytes, f.name.split('/').pop()!.replace(/\.zip$/i, ''), depth + 1);
      else add(f.name, bytes, src);
    }
  };
  unzip(data, source, 0);
  return { files, skipped };
}
