/** Reads dropped files or a project .zip into text files, skipping what can't hold readable secrets. */
import { unzipSync, strFromU8 } from 'fflate';

export interface SourceFile { path: string; text: string; size: number }
export interface Skipped { path: string; reason: string }

export const MAX_FILE = 2 * 1024 * 1024;
export const MAX_TOTAL = 60 * 1024 * 1024;

const SKIP_DIRS = /(^|\/)(node_modules|\.git|\.svn|\.hg|dist|build|out|target|bin|obj|vendor|\.venv|venv|__pycache__|\.next|\.nuxt|\.angular|\.cache|coverage|\.idea|\.gradle|Pods)\//;
const LOCK_FILES = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|Gemfile\.lock|poetry\.lock|Cargo\.lock|Pipfile\.lock|go\.sum|bun\.lockb)$/;
const BINARY_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|svgz|tiff?|heic|avif|psd|ai|pdf|docx?|xlsx?|pptx?|odt|ods|zip|gz|tgz|bz2|xz|7z|rar|jar|war|ear|class|exe|dll|so|dylib|a|o|obj|bin|dat|db|sqlite3?|woff2?|ttf|otf|eot|mp3|mp4|m4a|wav|ogg|webm|mov|avi|mkv|flac|wasm|pyc|p12|pfx|jks|keystore|kdbx|map|min\.js|min\.css)$/i;

/** Why a path is skipped before reading it, or '' to read it. */
export function skipReason(path: string, size: number): string {
  if (SKIP_DIRS.test(path)) return 'library or build folder';
  if (LOCK_FILES.test(path)) return 'lock file';
  if (BINARY_EXT.test(path)) return path.endsWith('.map') ? 'source map' : /\.min\.(js|css)$/.test(path) ? 'minified file' : 'not a text file';
  if (size > MAX_FILE) return `larger than ${MAX_FILE / 1024 / 1024} MB`;
  return '';
}

/** A NUL byte in the first 8 KB means binary. */
export function isBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 8192);
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return true;
  return false;
}

export function decode(bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: false }).decode(bytes); } catch { return strFromU8(bytes, true); }
}

/** Unpack a .zip in memory. Paths that would be skipped are never decompressed. */
export function readZip(data: Uint8Array, prefix = ''): { files: SourceFile[]; skipped: Skipped[]; keyFiles: string[] } {
  const skipped: Skipped[] = [];
  const keyFiles: string[] = [];
  let total = 0;
  const entries = unzipSync(data, {
    filter: f => {
      if (f.name.endsWith('/')) return false;
      const why = skipReason(f.name, f.originalSize);
      // Key stores are binary but still worth reporting by name.
      if (why && /\.(p12|pfx|jks|keystore|kdbx)$/i.test(f.name)) keyFiles.push(prefix + f.name);
      if (why) { if (!SKIP_DIRS.test(f.name)) skipped.push({ path: prefix + f.name, reason: why }); return false; }
      if (total + f.originalSize > MAX_TOTAL) { skipped.push({ path: prefix + f.name, reason: 'over the 60 MB limit for one check' }); return false; }
      total += f.originalSize;
      return true;
    },
  });
  const files: SourceFile[] = [];
  for (const [name, bytes] of Object.entries(entries)) {
    if (isBinary(bytes)) { skipped.push({ path: prefix + name, reason: 'not a text file' }); continue; }
    files.push({ path: prefix + name, text: decode(bytes), size: bytes.length });
  }
  return { files: files.sort((a, b) => a.path.localeCompare(b.path)), skipped, keyFiles };
}

/** How many entries were inside skipped library folders (shown as one line, not thousands). */
export function countSkippedDirs(data: Uint8Array): number {
  let n = 0;
  unzipSync(data, { filter: f => { if (!f.name.endsWith('/') && SKIP_DIRS.test(f.name)) n++; return false; } });
  return n;
}
