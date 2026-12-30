/** Bytes as text and back: Base64 (both alphabets) and hex. */

export function toBase64(b: Uint8Array): string {
  let s = '';
  // In slices: a call can't take more than about 100,000 arguments.
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The kind used in links and tokens: - and _ for + and /, and no = at the end. */
export const toBase64Url = (b: Uint8Array) => toBase64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Reads either alphabet, with or without spaces and = at the end. Throws when it isn't Base64. */
export function fromBase64(s: string): Uint8Array<ArrayBuffer> {
  const t = s.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  let bin: string;
  try { bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4)); } catch { throw new Error('Not valid Base64.'); }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Text inside Base64. Null when it isn't Base64, or the bytes aren't text. */
export function base64Text(s: string): string | null {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(fromBase64(s)); } catch { return null; }
}

/** A byte as two hex digits. */
export const hex2 = (n: number) => HEX[n] ?? n.toString(16);
const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
export const toHex = (b: Uint8Array, sep = '') => Array.from(b, x => HEX[x]).join(sep);

/** Pairs of 0-9 / a-f, nothing else. Throws when it isn't hex. */
export function fromHex(s: string): Uint8Array<ArrayBuffer> {
  if (s.length % 2 || /[^0-9a-f]/i.test(s)) throw new Error('Not valid hex. Use pairs of 0-9 / a-f characters.');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}
