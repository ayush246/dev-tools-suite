/** ObjectId anatomy and date ↔ ObjectId helpers. */

export interface OidInfo {
  hex: string;
  /** Creation time, ms since epoch (seconds precision). */
  ms: number;
  seconds: number;
  /** 5-byte value unique to the machine + process (driver 3.4+). */
  random: string;
  /** 3-byte counter, starting at a random value. */
  counter: number;
  /** Older drivers split the 5 bytes into machine (3) + process id (2). */
  legacyMachine: string;
  legacyPid: number;
}

const OID = /\b[0-9a-fA-F]{24}\b/g;

export function findObjectIds(text: string): string[] {
  const seen = new Set<string>();
  for (const m of text.matchAll(OID)) seen.add(m[0].toLowerCase());
  return [...seen];
}

/** True when the text is nothing but ObjectIds (bare, quoted, wrapped in ObjectId(…) or {$oid}). */
export function isOnlyObjectIds(text: string): boolean {
  const rest = text
    .replace(/ObjectId\(\s*["']?[0-9a-fA-F]{24}["']?\s*\)/g, '')
    .replace(/\{\s*"?\$oid"?\s*:\s*["'][0-9a-fA-F]{24}["']\s*\}/g, '')
    .replace(/["']?\b[0-9a-fA-F]{24}\b["']?/g, '')
    .replace(/[\s,;[\]]+/g, '');
  return !rest && findObjectIds(text).length > 0;
}

export function decodeObjectId(hex: string): OidInfo {
  const h = hex.toLowerCase();
  const seconds = parseInt(h.slice(0, 8), 16);
  return {
    hex: h,
    seconds,
    ms: seconds * 1000,
    random: h.slice(8, 18),
    counter: parseInt(h.slice(18, 24), 16),
    legacyMachine: h.slice(8, 14),
    legacyPid: parseInt(h.slice(14, 18), 16),
  };
}

/** Smallest ObjectId for a moment: use with $gte / $lt for date-range queries on _id. */
export function objectIdForDate(ms: number, fill: '0' | 'f' = '0'): string {
  const s = Math.floor(ms / 1000);
  if (s < 0 || s > 0xffffffff) throw new Error('ObjectIds can only hold dates from 1970 to 2106');
  return s.toString(16).padStart(8, '0') + fill.repeat(16);
}

/** A fresh random ObjectId (for test data). */
export function newObjectId(ms = Date.now()): string {
  const rnd = crypto.getRandomValues(new Uint8Array(8));
  return objectIdForDate(ms).slice(0, 8) + [...rnd].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Format an instant in a time zone as "2026-12-21 15:30:00". */
export function fmtIn(ms: number, timeZone: string): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '—';
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(d);
  const g = (t: string) => p.find(x => x.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour') === '24' ? '00' : g('hour')}:${g('minute')}:${g('second')}`;
}

export function relative(ms: number, now = Date.now()): string {
  const d = (now - ms) / 1000;
  const a = Math.abs(d);
  const unit: [number, string][] = [[60, 'second'], [3600, 'minute'], [86400, 'hour'], [2592000, 'day'], [31536000, 'month'], [Infinity, 'year']];
  const div = [1, 60, 3600, 86400, 2592000, 31536000];
  const i = unit.findIndex(([lim]) => a < lim);
  const n = Math.max(1, Math.floor(a / div[i]));
  const w = `${n} ${unit[i][1]}${n === 1 ? '' : 's'}`;
  return d >= 0 ? `${w} ago` : `in ${w}`;
}

/**
 * Parse "2026-12-21T10:30" (from a datetime-local input) as wall-clock time in a zone.
 * Supports 'UTC' and the browser's own zone ('local').
 */
export function wallClockToMs(value: string, zone: 'UTC' | 'local'): number {
  if (!value) return NaN;
  const v = value.length === 16 ? value + ':00' : value;
  if (zone === 'local') return new Date(v).getTime();
  return Date.parse(v + 'Z');
}
