/** One-time login codes (TOTP, RFC 6238), as made by authenticator apps. */

export type Algo = 'SHA1' | 'SHA256' | 'SHA512';
export interface Setup { secret: string; issuer: string; account: string; algo: Algo; digits: number; period: number }
export const DEFAULTS: Setup = { secret: '', issuer: '', account: '', algo: 'SHA1', digits: 6, period: 30 };

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
/** Base32 without the spaces and dashes people see; null when it isn't Base32. */
export function fromBase32(s: string): Uint8Array<ArrayBuffer> | null {
  const t = s.toUpperCase().replace(/[\s-]/g, '').replace(/=+$/, ''), out = new Uint8Array(Math.floor((t.length * 5) / 8));
  if (!t || !/^[A-Z2-7]+$/.test(t) || !out.length) return null;
  let bits = 0, value = 0, n = 0;
  for (const c of t) { value = ((value << 5) | ABC.indexOf(c)) & 0xffff; bits += 5; if (bits >= 8) { bits -= 8; out[n++] = (value >> bits) & 255; } }
  return out;
}
export function toBase32(b: Uint8Array): string {
  let bits = 0, value = 0, s = '';
  for (const x of b) { value = ((value << 8) | x) & 0xffff; bits += 8; while (bits >= 5) { bits -= 5; s += ABC[(value >> bits) & 31]; } }
  return bits ? s + ABC[(value << (5 - bits)) & 31] : s;
}
/** 160 bits, as the standard recommends. */
export const newSecret = () => toBase32(crypto.getRandomValues(new Uint8Array(20)));

export const stepAt = (ms: number, period: number) => Math.floor(ms / 1000 / period);

export async function code(secret: Uint8Array<ArrayBuffer>, step: number, algo: Algo, digits: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: algo.replace('SHA', 'SHA-') }, false, ['sign']), msg = new DataView(new ArrayBuffer(8));
  msg.setUint32(0, Math.floor(step / 2 ** 32)); msg.setUint32(4, step >>> 0);
  const h = new DataView(await crypto.subtle.sign('HMAC', key, msg.buffer)), at = h.getUint8(h.byteLength - 1) & 15;
  return String((h.getUint32(at) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}

/** How many steps the code is off (0 is now, −1 the one before), or null when it isn't near. */
export async function check(typed: string, secret: Uint8Array<ArrayBuffer>, now: number, s: Setup, reach = 20): Promise<number | null> {
  const want = typed.replace(/\D/g, ''), step = stepAt(now, s.period);
  for (let i = 0; i <= reach; i++) for (const d of i ? [-i, i] : [0]) if (step + d >= 0 && (await code(secret, step + d, s.algo, s.digits)) === want) return d;
  return null;
}

/** What a setup QR code holds. Throws an Error with a message fit to show. */
export function readUri(text: string): Setup {
  const t = text.trim();
  if (/^otpauth-migration:/i.test(t)) throw new Error('This is an export from an authenticator app, which holds several accounts at once. Use the setup code of one account instead.');
  if (/^otpauth:\/\/hotp\//i.test(t)) throw new Error('This code counts up with each login instead of using the time. Only time-based codes work here.');
  const m = /^otpauth:\/\/totp\/([^?]*)\?(.+)$/i.exec(t);
  if (!m) throw new Error('This isn\'t a 2FA setup code. It should start with otpauth://');
  const q = new URLSearchParams(m[2]), safe = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  const label = safe(m[1]), cut = label.indexOf(':'), algo = (q.get('algorithm') ?? 'SHA1').toUpperCase().replace('-', ''), digits = Number(q.get('digits') ?? 6), period = Number(q.get('period') ?? 30);
  if (!fromBase32(q.get('secret') ?? '')) throw new Error('This setup code has no usable secret key.');
  if (!['SHA1', 'SHA256', 'SHA512'].includes(algo) || !Number.isInteger(digits) || digits < 6 || digits > 8 || !Number.isInteger(period) || period < 5 || period > 300) throw new Error('This setup code uses settings that aren\'t supported.');
  return { secret: q.get('secret')!.toUpperCase().replace(/[\s-]|=+$/g, ''), issuer: q.get('issuer') ?? (cut >= 0 ? label.slice(0, cut).trim() : ''), account: label.slice(cut + 1).trim(), algo: algo as Algo, digits, period };
}

export function toUri(s: Setup): string {
  const e = encodeURIComponent, name = [s.issuer, s.account || (s.issuer ? '' : 'Account')].filter(Boolean).map(e).join(':');
  const rest = [s.issuer && `issuer=${e(s.issuer)}`, s.algo !== 'SHA1' && `algorithm=${s.algo}`, s.digits !== 6 && `digits=${s.digits}`, s.period !== 30 && `period=${s.period}`].filter(Boolean);
  return `otpauth://totp/${name}?${[`secret=${s.secret.toUpperCase().replace(/[\s-]|=+$/g, '')}`, ...rest].join('&')}`;
}
