/**
 * Password-based encryption for messages and files. Pure: WebCrypto + Blob only (works in the
 * browser and in Node 20+ for tests).
 *
 * Format v1 (all integers big-endian):
 *   0  "BLCK"            magic
 *   4  u8  version       = 1
 *   5  u8  kind          1 = message (UTF-8 text), 2 = files (container, see below)
 *   6  u32 iterations    PBKDF2-SHA256 rounds
 *   10 16B salt
 *   26 12B base nonce
 *   38 u32 chunk size    plaintext bytes per chunk
 *   42 …  chunks         each = AES-256-GCM(chunk) incl. 16-byte tag; all but the last are full
 *
 * Chunk i: IV = base nonce with its last 4 bytes XOR i. AAD = header (42 bytes) ‖ u32 i ‖ u8 final.
 * The final flag means a file cut at a chunk boundary fails to decrypt (truncation detected), and
 * the header (iterations, kind…) cannot be changed without failing either.
 *
 * Files container (the plaintext of kind 2): u32 manifest length ‖ manifest JSON ‖ file bytes, one
 * after another. Manifest: [{ name, type, size, lastModified }].
 */

export const MAGIC = [0x42, 0x4c, 0x43, 0x4b]; // "BLCK"
export const VERSION = 1;
export const ITERATIONS = 600_000;
export const CHUNK = 4 * 1024 * 1024;
const HEADER = 42;
const TAG = 16;
const ARMOR_BEGIN = '-----BEGIN ENCRYPTED MESSAGE-----';
const ARMOR_END = '-----END ENCRYPTED MESSAGE-----';
// Reading also accepts a word before "ENCRYPTED", which older versions of this tool wrote.
const ARMOR_BEGIN_RE = /-----BEGIN (?:[A-Z]+ )?ENCRYPTED MESSAGE-----/;
const ARMOR_END_RE = /-----END (?:[A-Z]+ )?ENCRYPTED MESSAGE-----/;

export type Kind = 'message' | 'files';
export interface FileEntry { name: string; type: string; size: number; lastModified: number }
export interface Progress { (done: number, total: number): void }
export interface LockOptions { iterations?: number; chunkSize?: number; onProgress?: Progress }

/** A failure the UI can explain in plain words. */
export class LockError extends Error {
  constructor(public code: 'password' | 'damaged' | 'truncated' | 'format' | 'version', message: string) { super(message); }
}

const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', enc.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

function ivFor(base: Uint8Array, i: number): Uint8Array {
  const iv = base.slice();
  const v = new DataView(iv.buffer);
  v.setUint32(8, (v.getUint32(8) ^ i) >>> 0);
  return iv;
}

function aadFor(header: Uint8Array, i: number, final: boolean): Uint8Array {
  const a = new Uint8Array(HEADER + 5);
  a.set(header);
  const v = new DataView(a.buffer);
  v.setUint32(HEADER, i);
  a[HEADER + 4] = final ? 1 : 0;
  return a;
}

function makeHeader(kind: Kind, iterations: number, salt: Uint8Array, nonce: Uint8Array, chunk: number): Uint8Array {
  const h = new Uint8Array(HEADER);
  const v = new DataView(h.buffer);
  h.set(MAGIC, 0);
  h[4] = VERSION;
  h[5] = kind === 'message' ? 1 : 2;
  v.setUint32(6, iterations);
  h.set(salt, 10);
  h.set(nonce, 26);
  v.setUint32(38, chunk);
  return h;
}

export interface Header { kind: Kind; iterations: number; salt: Uint8Array; nonce: Uint8Array; chunk: number; raw: Uint8Array }

export function readHeader(b: Uint8Array): Header {
  if (b.length < HEADER || MAGIC.some((m, i) => b[i] !== m)) throw new LockError('format', 'This is not a file or message locked with this tool.');
  if (b[4] !== VERSION) throw new LockError('version', `This was locked with a newer version of this tool (format ${b[4]}). Refresh the page and try again.`);
  const v = new DataView(b.buffer, b.byteOffset, HEADER);
  const kind = b[5] === 1 ? 'message' : b[5] === 2 ? 'files' : null;
  const iterations = v.getUint32(6), chunk = v.getUint32(38);
  // Sanity limits, so a crafted header can't make the browser hang or allocate gigabytes.
  if (!kind || iterations < 100_000 || iterations > 10_000_000 || chunk < 1024 || chunk > 64 * 1024 * 1024)
    throw new LockError('format', 'The locked data is damaged (its header is not valid).');
  return { kind, iterations, salt: b.slice(10, 26), nonce: b.slice(26, 38), chunk, raw: b.slice(0, HEADER) };
}

/** Encrypt a Blob of plaintext, chunk by chunk. Returns the whole locked file as a Blob. */
async function lockBlob(plain: Blob, kind: Kind, password: string, o: LockOptions = {}): Promise<Blob> {
  const iterations = o.iterations ?? ITERATIONS, chunk = o.chunkSize ?? CHUNK;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const header = makeHeader(kind, iterations, salt, nonce, chunk);
  const key = await deriveKey(password, salt, iterations);
  const parts: BlobPart[] = [header as BlobPart];
  const n = Math.max(1, Math.ceil(plain.size / chunk));
  for (let i = 0; i < n; i++) {
    const piece = new Uint8Array(await plain.slice(i * chunk, (i + 1) * chunk).arrayBuffer());
    const ct = await subtle().encrypt({ name: 'AES-GCM', iv: ivFor(nonce, i) as BufferSource, additionalData: aadFor(header, i, i === n - 1) as BufferSource }, key, piece);
    parts.push(new Uint8Array(ct) as BlobPart);
    o.onProgress?.(Math.min(plain.size, (i + 1) * chunk), plain.size);
  }
  return new Blob(parts, { type: 'application/octet-stream' });
}

async function decrypts(key: CryptoKey, h: Header, i: number, piece: Uint8Array, final: boolean): Promise<boolean> {
  try { await subtle().decrypt({ name: 'AES-GCM', iv: ivFor(h.nonce, i) as BufferSource, additionalData: aadFor(h.raw, i, final) as BufferSource }, key, piece as BufferSource); return true; }
  catch { return false; }
}

/** Decrypt a locked Blob. Returns the header and the plaintext as a Blob. */
async function unlockBlob(locked: Blob, password: string, onProgress?: Progress): Promise<{ header: Header; plain: Blob }> {
  const header = readHeader(new Uint8Array(await locked.slice(0, HEADER).arrayBuffer()));
  const key = await deriveKey(password, header.salt, header.iterations);
  const step = header.chunk + TAG, body = locked.size - HEADER;
  if (body < TAG) throw new LockError('truncated', 'The locked data is incomplete — part of it is missing.');
  const n = Math.ceil(body / step), parts: BlobPart[] = [];
  for (let i = 0; i < n; i++) {
    const piece = new Uint8Array(await locked.slice(HEADER + i * step, HEADER + (i + 1) * step).arrayBuffer());
    const final = i === n - 1;
    if (piece.length < TAG) throw new LockError('truncated', 'The locked data is incomplete — part of it is missing.');
    try {
      const pt = await subtle().decrypt({ name: 'AES-GCM', iv: ivFor(header.nonce, i) as BufferSource, additionalData: aadFor(header.raw, i, final) as BufferSource }, key, piece);
      parts.push(new Uint8Array(pt) as BlobPart);
    } catch {
      // A full-size last piece that only decrypts as "not final" means the end was cut off.
      if (final && piece.length === step && await decrypts(key, header, i, piece, false))
        throw new LockError('truncated', 'The locked data is incomplete — part of it is missing at the end.');
      if (i === 0) throw new LockError('password', 'Wrong password — or the locked data was changed. Check the password (it is case-sensitive) and try again.');
      throw new LockError('damaged', `The locked data was changed or damaged (part ${i + 1} of ${n} failed its check). Ask for it to be sent again.`);
    }
    onProgress?.(Math.min(body, (i + 1) * step), body);
  }
  return { header, plain: new Blob(parts) };
}

// ── Messages ─────────────────────────────────────────────────────────────────────────────

export async function lockMessage(text: string, password: string, o: LockOptions = {}): Promise<string> {
  const blob = await lockBlob(new Blob([enc.encode(text) as BlobPart]), 'message', password, o);
  return armor(new Uint8Array(await blob.arrayBuffer()));
}

export async function unlockMessage(armored: string, password: string): Promise<string> {
  const bytes = dearmor(armored);
  if (!bytes) throw new LockError('format', 'No locked message found. Paste the whole block, from -----BEGIN to -----END.');
  const { header, plain } = await unlockBlob(new Blob([bytes as BlobPart]), password);
  if (header.kind !== 'message') throw new LockError('format', 'This contains files, not a message.');
  try { return dec.decode(await plain.arrayBuffer()); }
  catch { throw new LockError('damaged', 'The message could not be read as text.'); }
}

export function armor(bytes: Uint8Array): string {
  const b64 = toBase64(bytes);
  const lines = b64.match(/.{1,64}/g) ?? [];
  return [ARMOR_BEGIN, ...lines, ARMOR_END].join('\n') + '\n';
}

/** Find an armored block anywhere in pasted text (emails often add quotes or line breaks). */
export function dearmor(text: string): Uint8Array | null {
  const begin = ARMOR_BEGIN_RE.exec(text);
  if (!begin) return null;
  const rest = text.slice(begin.index + begin[0].length), end = rest.search(ARMOR_END_RE);
  if (end < 0) return null;
  const body = rest.slice(0, end).replace(/^[ \t]*>+/gm, '').replace(/[^A-Za-z0-9+/=]/g, '');
  try { return fromBase64(body); } catch { return null; }
}

export const hasArmor = (text: string) => ARMOR_BEGIN_RE.test(text);

// ── Files ────────────────────────────────────────────────────────────────────────────────

export async function lockFiles(files: File[] | Blob[], password: string, o: LockOptions = {}): Promise<Blob> {
  const manifest: FileEntry[] = files.map((f, i) => ({
    name: (f as File).name ?? `file-${i + 1}`, type: f.type || 'application/octet-stream', size: f.size,
    lastModified: (f as File).lastModified ?? Date.now(),
  }));
  const json = enc.encode(JSON.stringify(manifest));
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, json.length);
  return lockBlob(new Blob([len as BlobPart, json as BlobPart, ...files]), 'files', password, o);
}

export interface UnlockedFile { name: string; type: string; lastModified: number; blob: Blob }

export async function unlockFiles(locked: Blob, password: string, onProgress?: Progress): Promise<UnlockedFile[]> {
  const { header, plain } = await unlockBlob(locked, password, onProgress);
  if (header.kind !== 'files') throw new LockError('format', 'This contains a message, not files. Paste it into the message box instead.');
  const len = new DataView(await plain.slice(0, 4).arrayBuffer()).getUint32(0);
  let manifest: FileEntry[];
  try { manifest = JSON.parse(dec.decode(await plain.slice(4, 4 + len).arrayBuffer())); }
  catch { throw new LockError('damaged', 'The list of files inside could not be read.'); }
  let at = 4 + len;
  const out: UnlockedFile[] = [];
  for (const m of manifest) {
    const name = safeName(String(m.name ?? 'file'));
    out.push({ name, type: String(m.type || ''), lastModified: Number(m.lastModified) || Date.now(), blob: plain.slice(at, at + m.size, m.type || '') });
    at += m.size;
  }
  if (at !== plain.size) throw new LockError('damaged', 'The files inside do not add up — the locked file is damaged.');
  return out;
}

/** What kind of locked thing a Blob is (reads only the header). Null if it isn't one. */
export async function peek(b: Blob): Promise<Header | null> {
  try { return readHeader(new Uint8Array(await b.slice(0, HEADER).arrayBuffer())); } catch { return null; }
}

/** Strip path parts and control characters from a name that came out of a locked file. */
export function safeName(n: string): string {
  const base = n.split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return base && base !== '.' && base !== '..' ? base.slice(0, 200) : 'file';
}

// ── base64 (no btoa on big arrays: chunked) ─────────────────────────────────────────────

export function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
