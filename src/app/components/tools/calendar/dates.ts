/**
 * Calendar maths on plain dates ("2026-12-25"), done in UTC so time zones and daylight saving
 * can never shift a day.
 */

import { MONTH_FIRST } from '../../../lib/locale';

export type ISO = string;
export interface Holiday { date: ISO; name: string }

/** Weekly off pattern. 'sat24' = Sunday plus the 2nd and 4th Saturday. */
export interface WorkWeek { off: boolean[]; sat24: boolean }

const DAY = 86_400_000;
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const WD_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const toMs = (d: ISO) => { const [y, m, dd] = d.split('-').map(Number); return Date.UTC(y, m - 1, dd); };
export const fromMs = (ms: number): ISO => new Date(ms).toISOString().slice(0, 10);
export const isISO = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(toMs(s));
export const addDays = (d: ISO, n: number) => fromMs(toMs(d) + n * DAY);
export const weekday = (d: ISO) => new Date(toMs(d)).getUTCDay();

export function today(): ISO {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
}

/** "Fri, 25 Dec 2026" */
export function pretty(d: ISO): string {
  const t = new Date(toMs(d));
  return `${WD_SHORT[t.getUTCDay()]}, ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`;
}

/** Why a day is not a working day ('' = it is one). */
export function offReason(d: ISO, wk: WorkWeek, holidays: Map<ISO, string>): string {
  const h = holidays.get(d);
  if (h) return h;
  const wd = weekday(d);
  if (wk.off[wd]) return WEEKDAYS[wd];
  if (wk.sat24 && wd === 6) {
    const nth = Math.ceil(new Date(toMs(d)).getUTCDate() / 7);
    if (nth === 2 || nth === 4) return `${nth === 2 ? '2nd' : '4th'} Saturday`;
  }
  return '';
}

export const holidayMap = (list: Holiday[]) => new Map(list.filter(h => isISO(h.date)).map(h => [h.date, h.name || 'Holiday']));

export interface Between {
  calendarDays: number;
  workingDays: number;
  offDays: number;
  weeks: number;
  restDays: number;
  ymd: { y: number; m: number; d: number };
  holidaysInRange: Holiday[];
  backwards: boolean;
}

/**
 * Difference between two dates. `includeEnd` counts both the first and last day
 * (e.g. leave from Mon to Fri = 5 days).
 */
export function between(a: ISO, b: ISO, includeEnd: boolean, wk: WorkWeek, holidays: Map<ISO, string>): Between {
  const backwards = toMs(b) < toMs(a);
  const [s, e] = backwards ? [b, a] : [a, b];
  const span = Math.round((toMs(e) - toMs(s)) / DAY) + (includeEnd ? 1 : 0);
  let working = 0;
  const hol: Holiday[] = [];
  // Days counted: s … e-1 (or … e when includeEnd).
  const last = includeEnd ? e : addDays(e, -1);
  if (span > 0) {
    for (let t = toMs(s); t <= toMs(last); t += DAY) {
      const d = fromMs(t);
      if (!offReason(d, wk, holidays)) working++;
      const h = holidays.get(d);
      if (h) hol.push({ date: d, name: h });
    }
  }
  return {
    calendarDays: span, workingDays: working, offDays: span - working,
    weeks: Math.floor(span / 7), restDays: span % 7,
    ymd: ymd(s, includeEnd ? addDays(e, 1) : e), holidaysInRange: hol, backwards,
  };
}

/** Whole years, months and days from a to b (a <= b), like an age. */
export function ymd(a: ISO, b: ISO) {
  const A = new Date(toMs(a)), B = new Date(toMs(b));
  let y = B.getUTCFullYear() - A.getUTCFullYear();
  let m = B.getUTCMonth() - A.getUTCMonth();
  let d = B.getUTCDate() - A.getUTCDate();
  if (d < 0) {
    m--;
    d += new Date(Date.UTC(B.getUTCFullYear(), B.getUTCMonth(), 0)).getUTCDate();
  }
  if (m < 0) { y--; m += 12; }
  return { y, m, d };
}

export type Unit = 'working' | 'days' | 'weeks' | 'months' | 'years';

export interface AddResult { date: ISO; moved?: { from: ISO; reason: string }; skipped: Holiday[]; skippedOff: number }

/**
 * Add (or subtract, with negative n) a number of units. Working days skip off days and holidays and
 * never land on one. For calendar units, `roll` moves a result that falls on an off day to the next
 * working day (or previous, when subtracting).
 */
export function add(start: ISO, n: number, unit: Unit, wk: WorkWeek, holidays: Map<ISO, string>, roll: boolean): AddResult {
  const skipped: Holiday[] = [];
  let skippedOff = 0;
  if (unit === 'working') {
    const step = n < 0 ? -1 : 1;
    let d = start, left = Math.abs(n);
    let guard = 0;
    while (left > 0 && guard++ < 100_000) {
      d = addDays(d, step);
      const why = offReason(d, wk, holidays);
      if (why) { skippedOff++; const h = holidays.get(d); if (h) skipped.push({ date: d, name: h }); }
      else left--;
    }
    return { date: d, skipped, skippedOff };
  }
  let date: ISO;
  if (unit === 'days') date = addDays(start, n);
  else if (unit === 'weeks') date = addDays(start, n * 7);
  else {
    const t = new Date(toMs(start));
    const months = unit === 'months' ? n : n * 12;
    const target = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + months, 1));
    // Clamp 31 Jan + 1 month to 28/29 Feb instead of spilling into March.
    const dim = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(t.getUTCDate(), dim));
    date = fromMs(target.getTime());
  }
  if (roll) {
    const why = offReason(date, wk, holidays);
    if (why) {
      const step = n < 0 ? -1 : 1;
      let d = date;
      let guard = 0;
      while (offReason(d, wk, holidays) && guard++ < 400) d = addDays(d, step);
      return { date: d, moved: { from: date, reason: why }, skipped, skippedOff };
    }
  }
  return { date, skipped, skippedOff };
}

/** Parse pasted holiday lines like "2027-01-01 New Year's Day", "01/01/2027, New Year's Day" or "1 Jan 2027 New Year's Day". */
export function parseHolidays(text: string, monthFirst = MONTH_FIRST): { ok: Holiday[]; bad: string[] } {
  const ok: Holiday[] = [], bad: string[] = [];
  const mon = (s: string) => MONTHS.findIndex(m => m.toLowerCase() === s.slice(0, 3).toLowerCase());
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let m: RegExpMatchArray | null;
    let date = '', rest = '';
    if ((m = line.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[\s,;\t-]*(.*)$/))) date = iso(+m[1], +m[2], +m[3]), rest = m[4];
    else if ((m = line.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})[\s,;\t-]*(.*)$/))) date = monthFirst ? iso(+m[3], +m[1], +m[2]) : iso(+m[3], +m[2], +m[1]), rest = m[4];
    else if ((m = line.match(/^([A-Za-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})[\s,;\t-]*(.*)$/)) && mon(m[1]) >= 0) date = iso(+m[3], mon(m[1]) + 1, +m[2]), rest = m[4];
    else if ((m = line.match(/^(\d{1,2})\s+([A-Za-z]{3,})\.?,?\s+(\d{4})[\s,;\t-]*(.*)$/)) && mon(m[2]) >= 0) date = iso(+m[3], mon(m[2]) + 1, +m[1]), rest = m[4];
    if (date && isISO(date)) ok.push({ date, name: rest.replace(/^[\s,;:–-]+/, '').trim() || 'Holiday' });
    else bad.push(line);
  }
  return { ok, bad };
}

function iso(y: number, m: number, d: number): ISO {
  const s = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  // Reject 31/02 etc.
  return isISO(s) && fromMs(toMs(s)) === s ? s : '';
}
