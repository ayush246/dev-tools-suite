/**
 * Replacement values. Every replacement is drawn from a random stream seeded by
 * (run seed, detector, normalised original), so the same original always gets the same
 * replacement — across fields, rows and re-runs with the same seed — without a lookup table.
 */
import { MONTH_FIRST } from '../../../lib/locale';
import { DetectorId, Strategy, gstinCheck, ibanCheck, ibanValid, luhnDigit, verhoeffDigit } from './detectors';

/** The bits of faker we use; injected so the engine also runs without it (tests). */
export interface NameSource {
  seed(n: number): void;
  firstName(): string;
  lastName(): string;
  street(): string;
}

export type Rand = () => number;

/** 53-bit string hash (cyrb53). */
export function hash53(s: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

export function rng(seed: number): Rand {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const int = (r: Rand, n: number) => Math.floor(r() * n);
const digit = (r: Rand, from = 0) => String(from + int(r, 10 - from));
const UP = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', LO = 'abcdefghijklmnopqrstuvwxyz', HEX = '0123456789abcdef';
const letter = (r: Rand) => UP[int(r, 26)];

// ── SHA-256 (sync, so the whole run stays synchronous) ─────────────────────

const K = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
  0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
  0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const len = bytes.length, total = ((len + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(total);
  buf.set(bytes);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(total - 4, len * 8);
  view.setUint32(total - 8, Math.floor(len / 0x20000000));
  const H = Uint32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  const ror = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < total; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = view.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = ror(W[i - 15], 7) ^ ror(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = ror(W[i - 2], 17) ^ ror(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
      const t2 = ((ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  return Array.from(H, x => x.toString(16).padStart(8, '0')).join('');
}

// ── Generic shape-preserving helpers ───────────────────────────────────────

/** Same shape: digits → digits, letters → letters (same case), everything else kept. */
export function shapeFake(v: string, r: Rand): string {
  let out = '', first = true;
  for (const ch of v) {
    if (ch >= '0' && ch <= '9') { out += digit(r, first ? 1 : 0); first = false; }
    else if (ch >= 'A' && ch <= 'Z') { out += letter(r); first = false; }
    else if (ch >= 'a' && ch <= 'z') { out += LO[int(r, 26)]; first = false; }
    else out += ch;
  }
  return out;
}

/** Star out letters/digits except the last `keep`, and never less than half of them. */
export function starAllBut(v: string, keep = 4): string {
  const n = [...v].filter(c => /[A-Za-z0-9]/.test(c)).length;
  let left = n - Math.min(keep, Math.floor(n / 2));
  return [...v].map(c => (/[A-Za-z0-9]/.test(c) && left-- > 0 ? '*' : c)).join('');
}

const title = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s);

// ── Per-detector replacements ──────────────────────────────────────────────

export interface Ctx {
  seed: string;
  names: NameSource | null;
  /** Days added to every date of birth (same for the whole run). */
  dateShift: number;
}

/** Normalised form used for consistency: "+1 202 555 0143" and "(202) 555-0143" are the same phone. */
export function normalise(det: DetectorId, v: string): string {
  switch (det) {
    case 'phone': { const d = v.replace(/\D/g, ''); return d.length > 10 && /^(\+?91|\+?1|0)/.test(v.trim()) ? d.slice(-10) : d; }
    case 'card': case 'aadhaar': case 'bank': case 'natid': return v.replace(/[\s-]/g, '').toUpperCase();
    case 'email': case 'upi': case 'name': return v.trim().toLowerCase().replace(/\s+/g, ' ');
    default: return v.trim();
  }
}

const streamFor = (ctx: Ctx, det: DetectorId, v: string) => rng(hash53(`${ctx.seed}\u0000${det}\u0000${normalise(det, v)}`));

function fakeNameWord(ctx: Ctx, word: string, last: boolean): string {
  const r = rng(hash53(`${ctx.seed}\u0000name\u0000${last ? 'l' : 'f'}\u0000${word.toLowerCase()}`));
  if (!ctx.names) return title(shapeFake(word.toLowerCase(), r));
  ctx.names.seed(Math.floor(r() * 2 ** 31));
  return last ? ctx.names.lastName() : ctx.names.firstName();
}

/**
 * A person name, word by word, so "Emma" in firstName and "Emma Clark" in fullName
 * get the same fake first name. `part` comes from the field name when it says first/last.
 */
export function fakeName(ctx: Ctx, v: string, part?: 'first' | 'last'): string {
  const words = v.trim().split(/\s+/);
  const out = words.map((w, i) => {
    if (/^[A-Z]\.?$/i.test(w)) return w.length === 1 ? letterFrom(ctx, w) : letterFrom(ctx, w[0]) + '.';
    const isLast = part === 'last' || (part !== 'first' && words.length > 1 && i === words.length - 1);
    return fakeNameWord(ctx, w.replace(/\.$/, ''), isLast);
  });
  return out.join(' ');
}

function letterFrom(ctx: Ctx, w: string) { return UP[hash53(`${ctx.seed}\u0000initial\u0000${w.toUpperCase()}`) % 26]; }

function fakePhone(v: string, r: Rand): string {
  const t = v.trim();
  let keep = 0; // leading digits to keep: country code / trunk prefix
  const digits = t.replace(/\D/g, '');
  if (t.startsWith('+')) keep = digits.startsWith('1') && digits.length === 11 ? 1 : digits.startsWith('91') ? 2 : Math.min(2, digits.length - 8);
  else if (digits.length === 12 && digits.startsWith('91')) keep = 2;
  else if (digits.length === 11 && digits.startsWith('0')) keep = 1;
  let i = 0, out = '';
  for (const ch of v) {
    if (!/\d/.test(ch)) { out += ch; continue; }
    out += i < keep ? ch : i === keep && digits.length - keep === 10 ? digit(r, 6) : digit(r);
    i++;
  }
  return out;
}

function fakeEmail(ctx: Ctx, v: string, r: Rand): string {
  const local = v.split('@')[0];
  const first = fakeNameWord(ctx, local.split(/[._+-]/)[0] || 'user', false).toLowerCase().replace(/[^a-z]/g, '') || 'user';
  return `${first}.${int(r, 900) + 100}@example.com`;
}

function fakeCard(v: string, r: Rand): string {
  const d = v.replace(/\D/g, '');
  let body = d[0];
  for (let i = 1; i < d.length - 1; i++) body += digit(r);
  const full = body + luhnDigit(body);
  let i = 0;
  return v.replace(/\d/g, () => full[i++]);
}

function fakeAadhaar(v: string, r: Rand): string {
  let body = digit(r, 2);
  for (let i = 0; i < 10; i++) body += digit(r);
  const full = body + verhoeffDigit(body);
  let i = 0;
  return v.replace(/\d/g, () => full[i++]);
}

function fakePan(v: string, r: Rand): string {
  const t = v.trim().toUpperCase();
  return letter(r) + letter(r) + letter(r) + (t[3] ?? 'P') + letter(r) + digit(r) + digit(r) + digit(r) + digit(r) + letter(r);
}

function fakeGstin(v: string, r: Rand): string {
  const t = v.trim().toUpperCase();
  const first14 = t.slice(0, 2) + fakePan('XXXP', r) + '1Z';
  return first14 + gstinCheck(first14);
}

function fakeIp(v: string, r: Rand): string {
  if (v.includes(':')) return `2001:db8::${HEX[int(r, 16)]}${HEX[int(r, 16)]}${HEX[int(r, 16)]}${HEX[int(r, 16)]}`;
  const nets = ['192.0.2', '198.51.100', '203.0.113'];
  return `${nets[int(r, 3)]}.${1 + int(r, 254)}`;
}

const DATE_FORMATS: Array<{ re: RegExp; order: 'ymd' | 'short' }> = [
  { re: /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(.*)$/, order: 'ymd' },
  { re: /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})(.*)$/, order: 'short' },
];

/** Number like the original that can't belong to a real person: 9xx is never issued in the US, and QQ is never used in the UK. */
function fakeNatId(v: string, r: Rand): string {
  if (/^\s*\d{3}-?\d{2}-?\d{4}\s*$/.test(v)) return '9' + shapeFake(v.trim().slice(1), r);
  if (/^\s*[A-Z]{2}[\d ]+[A-D]\s*$/i.test(v)) return 'QQ' + shapeFake(v.trim().slice(2, -1), r) + v.trim().slice(-1);
  return shapeFake(v, r);
}

/** Same country and spacing, with check digits that work. */
function fakeIban(v: string, r: Rand): string {
  const t = v.trim(), rest = shapeFake(t.slice(4), r);
  return t.slice(0, 2) + ibanCheck(t.slice(0, 2), rest.replace(/\s/g, '')) + rest;
}

/** Shift a date by `days`, keeping its format; null if it isn't a date we understand. */
export function shiftDate(v: string, days: number): string | null {
  const t = v.trim();
  for (const f of DATE_FORMATS) {
    const m = f.re.exec(t);
    if (!m) continue;
    // 03/04 follows the person's own country, unless only one reading is possible.
    const mdy = f.order === 'short' && (+m[1] > 12 ? false : +m[3] > 12 ? true : MONTH_FIRST);
    const [y, mo, d] = f.order === 'ymd' ? [+m[1], +m[3], +m[4]] : mdy ? [+m[4], +m[1], +m[3]] : [+m[4], +m[3], +m[1]];
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCMonth() !== mo - 1) return null;
    dt.setUTCDate(dt.getUTCDate() + days);
    const pad = (n: number, w: string) => String(n).padStart(w.length, '0');
    const [Y, M, D] = [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()];
    const sep = m[2];
    const out = f.order === 'ymd' ? `${Y}${sep}${pad(M, m[3])}${sep}${pad(D, m[4])}` : `${pad(mdy ? M : D, m[1])}${sep}${pad(mdy ? D : M, m[3])}${sep}${Y}`;
    return out + m[5];
  }
  return null;
}

function fakeValue(ctx: Ctx, det: DetectorId, v: string, part?: 'first' | 'last' | 'pin'): string {
  const r = streamFor(ctx, det, v);
  switch (det) {
    case 'name': return fakeName(ctx, v, part === 'pin' ? undefined : part);
    case 'email': return fakeEmail(ctx, v, r);
    case 'phone': return fakePhone(v, r);
    case 'card': return fakeCard(v, r);
    case 'natid': return fakeNatId(v, r);
    case 'aadhaar': return fakeAadhaar(v, r);
    case 'pan': return fakePan(v, r);
    case 'gstin': return fakeGstin(v, r);
    case 'ip': return fakeIp(v, r);
    case 'upi': return `${fakeNameWord(ctx, v.split('@')[0].split(/[._\d-]/)[0] || 'user', false).toLowerCase().replace(/[^a-z]/g, '')}${int(r, 90) + 10}@${v.split('@')[1]}`;
    case 'passport': return letter(r) + Array.from({ length: 7 }, () => digit(r)).join('');
    case 'objectid': return v.slice(0, 8) + Array.from({ length: 16 }, () => HEX[int(r, 16)]).join('');
    case 'dob': return shiftDate(v, ctx.dateShift) ?? shapeFake(v, r);
    case 'address':
      if (part === 'pin' || /^\s*\d[\d\s-]*$/.test(v)) return shapeFake(v, r);
      if (ctx.names) { ctx.names.seed(Math.floor(r() * 2 ** 31)); return ctx.names.street(); }
      return shapeFake(v, r);
    case 'bank':
      if (ibanValid(v)) return fakeIban(v.toUpperCase(), r);
      // IFSC keeps the bank code (first 4 letters) so it still looks like the same bank.
      if (/^[A-Z]{4}0[A-Z0-9]{6}$/.test(v.trim())) return v.trim().slice(0, 5) + shapeFake(v.trim().slice(5), r);
      return shapeFake(v, r);
    default: return shapeFake(v, r);
  }
}

function partialValue(det: DetectorId, v: string): string {
  const t = v;
  switch (det) {
    case 'email': { const [l, d] = t.split('@'); return `${l[0] ?? ''}***@${d ?? ''}`; }
    case 'upi': { const [l, d] = t.split('@'); return `${l[0] ?? ''}***@${d ?? ''}`; }
    case 'name': return t.split(/(\s+)/).map(w => (/\S/.test(w) ? w[0] + '*'.repeat(Math.max(2, w.length - 1)) : w)).join('');
    case 'ip': return t.includes(':') ? t.split(':').slice(0, 2).join(':') + ':****' : t.split('.').slice(0, 2).join('.') + '.*.*';
    case 'token': case 'secret': return t.length > 8 ? t.slice(0, 4) + '…' + '*'.repeat(6) : '*'.repeat(t.length);
    case 'dob': { const y = /\d{4}/.exec(t); return y ? t.replace(/\d/g, '*').replace(/\*{4}/, y[0]) : '*'.repeat(t.length); }
    case 'address': {
      const parts = t.split(',');
      return parts.length > 1 ? parts.slice(0, -1).map(p => p.replace(/[A-Za-z0-9]/g, '*')).join(',') + ',' + parts[parts.length - 1] : starAllBut(t, 0);
    }
    case 'objectid': return t.slice(0, 8) + '*'.repeat(Math.max(0, t.length - 8));
    default: return starAllBut(t, 4);
  }
}

export const REDACTED = '[REDACTED]';

/** Replace one sensitive value. 'remove' is handled by the caller (drop the field); here it redacts. */
export function replaceValue(ctx: Ctx, det: DetectorId, strategy: Strategy, v: string, part?: 'first' | 'last' | 'pin'): string {
  switch (strategy) {
    case 'keep': return v;
    case 'fake': return fakeValue(ctx, det, v, part);
    case 'partial': return partialValue(det, v);
    case 'hash': return 'h_' + sha256Hex(`${ctx.seed}\u0000${normalise(det, v)}`).slice(0, 12);
    default: return REDACTED;
  }
}
