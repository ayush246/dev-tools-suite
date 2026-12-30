/** My Calendar: data model, repeats, layout maths, quick-add parsing and .ics import/export. No DOM. */

import { takeDate } from '../../../lib/nl-date';
import { Holiday, ISO, WorkWeek, addDays, isISO, toMs, weekday } from './dates';
import { readJson } from '../../../lib/storage';
import { pad2, localDay } from '../../../lib/values';
import { fromZoned } from '../converter/tz';

export type Repeat = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'yearly';
export type CatId = 'work' | 'meeting' | 'personal' | 'leave' | 'birthday' | 'travel' | 'other';
export type View = 'month' | 'week' | 'day' | 'agenda';

export interface CalEvent {
  id: number;
  title: string;
  date: ISO;
  endDate: ISO;        // last day (inclusive); same as date for one-day events
  allDay: boolean;
  start: string;       // 'HH:MM' for timed events
  end: string;
  cat: CatId;
  location: string;
  notes: string;
  repeat: Repeat;
  until: ISO | '';
  skip: ISO[];         // occurrence dates removed from a repeating event
  remind: number;      // minutes before; -1 = none
  created: number;
  updated: number;
}

export interface Settings {
  wk: WorkWeek;
  holidays: Holiday[];
  hidden: CatId[];
  showTasks: boolean;
  showHolidays: boolean;
  weekStart: 0 | 1;
}

export interface CalStore { version: 1; nextId: number; events: CalEvent[]; settings: Settings }

export const CATS: { id: CatId; label: string; color: string; icon: string }[] = [
  { id: 'work', label: 'Work', color: 'var(--app-blue-ink)', icon: 'work' },
  { id: 'meeting', label: 'Meetings & calls', color: 'var(--app-data-purple)', icon: 'groups' },
  { id: 'personal', label: 'Personal', color: 'var(--app-green-ink)', icon: 'person' },
  { id: 'leave', label: 'Leave & days off', color: 'var(--app-warn-ink)', icon: 'beach_access' },
  { id: 'birthday', label: 'Birthdays & anniversaries', color: 'var(--app-data-pink)', icon: 'cake' },
  { id: 'travel', label: 'Travel', color: 'var(--app-data-teal)', icon: 'flight' },
  { id: 'other', label: 'Other', color: 'var(--app-orange-ink)', icon: 'label' },
];
export const catOf = (id: CatId) => CATS.find(c => c.id === id) ?? CATS[CATS.length - 1];

export const REMINDERS: { v: number; label: string }[] = [
  { v: -1, label: 'No reminder' }, { v: 0, label: 'At the start' }, { v: 5, label: '5 minutes before' },
  { v: 10, label: '10 minutes before' }, { v: 15, label: '15 minutes before' }, { v: 30, label: '30 minutes before' },
  { v: 60, label: '1 hour before' }, { v: 1440, label: '1 day before' },
];

export const STORE_KEY = 'app.calendar';

// ── Small helpers ────────────────────────────────────────────────────────────

export const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
export const fromMin = (m: number) => `${pad2(Math.floor(Math.min(m, 1439) / 60))}:${pad2(Math.min(m, 1439) % 60)}`;
export const daysBetween = (a: ISO, b: ISO) => Math.round((toMs(b) - toMs(a)) / 86_400_000);
export const nowISO = () => localDay();
export const nowMin = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };

/** "1:30 pm" (12-hour, as most people read times). */
export function timeLabel(t: string): string {
  const [h, m] = t.split(':').map(Number);
  const hh = h % 12 || 12;
  return `${hh}${m ? ':' + pad2(m) : ''} ${h < 12 ? 'am' : 'pm'}`;
}

const ORD = (n: number) => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
const WDL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function repeatLabel(r: Repeat, date: ISO): string {
  const [, m, d] = date.split('-').map(Number);
  switch (r) {
    case 'daily': return 'Every day';
    case 'weekdays': return 'Every weekday (Mon to Fri)';
    case 'weekly': return `Every week on ${WDL[weekday(date)]}`;
    case 'monthly': return `Every month on the ${ORD(d)}`;
    case 'yearly': return `Every year on ${d} ${MONL[m - 1]}`;
    default: return 'Does not repeat';
  }
}

// ── Repeats ──────────────────────────────────────────────────────────────────

/** Does a repeating (or one-off) event start on `s`? */
export function startsOn(ev: CalEvent, s: ISO): boolean {
  if (s < ev.date || (ev.until && s > ev.until) || ev.skip.includes(s)) return false;
  if (s === ev.date) return true;
  switch (ev.repeat) {
    case 'daily': return true;
    case 'weekdays': { const w = weekday(s); return w >= 1 && w <= 5; }
    case 'weekly': return weekday(s) === weekday(ev.date);
    case 'monthly': return s.slice(8) === ev.date.slice(8);
    case 'yearly': return s.slice(5) === ev.date.slice(5);
    default: return false;
  }
}

/** Start date of the occurrence covering day `d`, or null. Multi-day events cover endDate − date extra days. */
export function occurrenceOn(ev: CalEvent, d: ISO): ISO | null {
  const span = daysBetween(ev.date, ev.endDate);
  for (let k = 0; k <= span; k++) { const s = addDays(d, -k); if (startsOn(ev, s)) return s; }
  return null;
}

/** First occurrence on or after `from`. Searches nine years, enough for 29 February. */
export function nextOccurrence(ev: CalEvent, from: ISO): ISO | null {
  if (ev.repeat === 'none') return ev.endDate >= from ? ev.date : null;
  let d = from > ev.date ? from : ev.date;
  for (let i = 0; i < 3300; i++, d = addDays(d, 1)) { if (ev.until && d > ev.until) return null; if (startsOn(ev, d)) return d; }
  return null;
}

// ── Time-grid layout (week / day view) ─────────────────────────────────────

export interface Placed<T> { item: T; top: number; height: number; col: number; cols: number }

/** Side-by-side columns for overlapping timed events. Minutes in, minutes out. */
export function layoutDay<T>(items: { item: T; start: number; end: number }[]): Placed<T>[] {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Placed<T>[] = [];
  let cluster: { p: Placed<T>; end: number }[] = [];
  let clusterEnd = -1;
  const flush = () => { const n = Math.max(1, ...cluster.map(c => c.p.col + 1)); cluster.forEach(c => (c.p.cols = n)); cluster = []; };
  for (const it of sorted) {
    const end = Math.max(it.end, it.start + 20);
    if (it.start >= clusterEnd) { flush(); clusterEnd = -1; }
    const used = new Set(cluster.filter(c => c.end > it.start).map(c => c.p.col));
    let col = 0;
    while (used.has(col)) col++;
    const p: Placed<T> = { item: it.item, top: it.start, height: end - it.start, col, cols: 1 };
    cluster.push({ p, end });
    out.push(p);
    clusterEnd = Math.max(clusterEnd, end);
  }
  flush();
  return out;
}

// ── Quick add ("Lunch with Sam fri 1pm @Cafe Roma") ─────────────────────────────

export interface QuickEvent { title: string; date: ISO; allDay: boolean; start: string; end: string; repeat: Repeat; cat?: CatId; location: string; dateFound: boolean }

const H = (h: number, ap?: string) => { let x = h % 12; if (ap?.toLowerCase().startsWith('p')) x += 12; else if (!ap) x = h; return x; };

export function parseEventText(input: string, base: ISO, today: ISO): QuickEvent {
  let s = ` ${input} `;
  const q: QuickEvent = { title: '', date: base, allDay: true, start: '', end: '', repeat: 'none', location: '', dateFound: false };
  const take = (re: RegExp) => { const m = s.match(re); if (m) s = s.replace(m[0], ' '); return m; };

  let m = take(/\s#(work|meeting|personal|leave|birthday|travel|other)(?=\s)/i);
  if (m) q.cat = m[1].toLowerCase() as CatId;
  m = take(/\s@([^\s@#][^@#]*?)(?=\s(?:on|at|from|every|today|tomorrow|\d)|\s*$)/);
  if (m) q.location = m[1].trim();

  if ((m = take(/\s(?:every\s?day|daily)(?=\s)/i))) q.repeat = 'daily';
  else if ((m = take(/\s(?:every\s)?weekdays?(?=\s)/i))) q.repeat = 'weekdays';
  else if ((m = take(/\severy\s(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tue|wed|thu|fri|sat)(?=\s)/i))) {
    q.repeat = 'weekly'; s = ` on ${m[1]} ${s}`;
  } else if ((m = take(/\s(?:every\s?week|weekly)(?=\s)/i))) q.repeat = 'weekly';
  else if ((m = take(/\s(?:every\s?month|monthly)(?=\s)/i))) q.repeat = 'monthly';
  else if ((m = take(/\s(?:every\s?year|yearly|annually)(?=\s)/i))) q.repeat = 'yearly';

  // Dates first, so "15.01" is read as a date, not 3:01 pm.
  // Short day names ("lunch fri 1pm") count as dates when a time is given; "sat" only right before the time.
  if (/\d\s?(am|pm)\b|\b\d{1,2}:\d{2}\b|\bnoon\b/i.test(s)) {
    s = s.replace(/\s(mon|tue|tues|wed|thu|thur|thurs|fri|sun)(?=\s)/i, ' on $1').replace(/\s(sat)(?=\s+(?:at\s)?\d)/i, ' on $1');
  }
  const d = takeDate(s, today);
  if (d) { q.date = d.date; s = d.rest; q.dateFound = true; }
  // Times: "3-4pm", "10am-11:30am", "10:00 to 11:30", "from 2 to 3pm", "at 3pm", "15:30", "noon".
  const T = String.raw`(\d{1,2})(?:[:.](\d{2}))?\s?(am|pm|a\.m\.|p\.m\.)?`;
  const range = s.match(new RegExp(String.raw`\s(?:from\s)?` + T + String.raw`\s?(?:-|–|to|till|until)\s?` + T + String.raw`(?=\s)`, 'i'));
  if (range && (range[3] || range[6] || range[2] || range[5])) {
    const ap2 = range[6];
    // "11-1pm" → 11 am to 1 pm; "3-4pm" → both pm.
    const ap1 = range[3] ?? (ap2 ? (H(+range[1], ap2) <= H(+range[4], ap2) ? ap2 : ap2.toLowerCase().startsWith('p') ? 'am' : 'pm') : undefined);
    // No am/pm at all ("2:00-3:30"): office hours, so 1–7 means afternoon.
    const bump = !ap1 && !ap2 && +range[1] >= 1 && +range[1] <= 7 ? 12 : 0;
    const a = (H(+range[1], ap1) + bump) * 60 + +(range[2] ?? 0), b = (H(+range[4], ap2) + (bump && +range[4] <= 11 ? 12 : 0)) * 60 + +(range[5] ?? 0);
    if (a < 1440 && b < 1440 && +range[1] <= 24 && +range[4] <= 24) { q.allDay = false; q.start = fromMin(a); q.end = fromMin(b > a ? b : a + 60); s = s.replace(range[0], ' '); }
  } else {
    const one = s.match(new RegExp(String.raw`\s(?:at\s)?` + T + String.raw`(?=\s)`, 'i'));
    const noon = s.match(/\s(?:at\s)?(noon|midday)(?=\s)/i);
    if (noon) { q.allDay = false; q.start = '12:00'; q.end = '13:00'; s = s.replace(noon[0], ' '); }
    else if (one && (one[3] || one[2] || /\sat\s/i.test(one[0]))) {
      let h = +one[1];
      if (!one[3] && !one[2] && h >= 1 && h <= 7) h += 12; // "at 3" → 3 pm
      const a = H(h, one[3]) * 60 + +(one[2] ?? 0);
      if (h <= 24 && a < 1440) { q.allDay = false; q.start = fromMin(a); q.end = fromMin(Math.min(a + 60, 1439)); s = s.replace(one[0], ' '); }
    }
  }

  const words = s.toLowerCase();
  if (!q.cat) {
    if (/\b(birthday|bday|anniversary)\b/.test(words)) q.cat = 'birthday';
    else if (/\b(leave|day off|vacation|holiday|wfh|off)\b/.test(words)) q.cat = 'leave';
    else if (/\b(flight|train|trip|travel|airport|check-?in)\b/.test(words)) q.cat = 'travel';
    else if (/\b(meeting|call|sync|review|interview|standup|stand-up|catch ?up|demo|1:1|one on one)\b/.test(words)) q.cat = 'meeting';
  }
  if (q.cat === 'birthday' && q.repeat === 'none') q.repeat = 'yearly';
  q.title = s.replace(/\s+/g, ' ').trim();
  return q;
}

// ── Storage ──────────────────────────────────────────────────────────────────

const CAT_IDS = new Set(CATS.map(c => c.id));
const REPEATS = new Set<Repeat>(['none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly']);
const str = (v: unknown, max = 20_000) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown, def: number) => (typeof v === 'number' && isFinite(v) ? v : def);
const hhmm = (v: unknown) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : '');

export function defaultSettings(): Settings {
  return {
    wk: { off: [true, false, false, false, false, false, true], sat24: false },
    holidays: [],
    hidden: [], showTasks: true, showHolidays: true, weekStart: 1,
  };
}

export function sanitizeEvent(e: Partial<CalEvent>, id: number, now = Date.now()): CalEvent | null {
  if (!e || typeof e !== 'object' || !isISO(str(e.date))) return null;
  const date = str(e.date);
  let endDate = isISO(str(e.endDate)) && str(e.endDate) >= date ? str(e.endDate) : date;
  if (daysBetween(date, endDate) > 366) endDate = addDays(date, 366);
  const start = hhmm(e.start), end = hhmm(e.end);
  const allDay = e.allDay === true || !start;
  return {
    id, title: str(e.title, 300).trim() || 'Untitled', date, endDate: allDay ? endDate : date, allDay,
    start: allDay ? '' : start, end: allDay ? '' : (end && end > start ? end : fromMin(Math.min(toMin(start) + 60, 1439))),
    cat: CAT_IDS.has(e.cat as CatId) ? (e.cat as CatId) : 'other',
    location: str(e.location, 300), notes: str(e.notes),
    repeat: REPEATS.has(e.repeat as Repeat) ? (e.repeat as Repeat) : 'none',
    until: isISO(str(e.until)) ? str(e.until) : '',
    skip: Array.isArray(e.skip) ? e.skip.filter(x => isISO(str(x))).slice(0, 1000) : [],
    remind: [-1, 0, 5, 10, 15, 30, 60, 1440].includes(num(e.remind, -1)) ? num(e.remind, -1) : -1,
    created: num(e.created, now), updated: num(e.updated, now),
  };
}

export function sanitize(raw: unknown): CalStore | null {
  const r = raw as Partial<CalStore> | null;
  if (!r || typeof r !== 'object' || !Array.isArray(r.events)) return null;
  const seen = new Set<number>();
  const events: CalEvent[] = [];
  for (const e of r.events.slice(0, 20_000) as Partial<CalEvent>[]) {
    const id = Math.floor(num(e?.id, 0));
    if (id <= 0 || seen.has(id)) continue;
    const ok = sanitizeEvent(e, id);
    if (ok) { seen.add(id); events.push(ok); }
  }
  const def = defaultSettings();
  const s = (r.settings ?? {}) as Partial<Settings>;
  const settings: Settings = {
    wk: Array.isArray(s.wk?.off) && s.wk.off.length === 7 ? { off: s.wk.off.map(x => x === true), sat24: s.wk.sat24 === true } : def.wk,
    holidays: Array.isArray(s.holidays) ? s.holidays.filter(h => h && isISO(str(h.date))).slice(0, 2000).map(h => ({ date: h.date, name: str(h.name, 100) || 'Holiday' })) : def.holidays,
    hidden: Array.isArray(s.hidden) ? s.hidden.filter(x => CAT_IDS.has(x)) : [],
    showTasks: s.showTasks !== false, showHolidays: s.showHolidays !== false,
    weekStart: s.weekStart === 0 ? 0 : 1,
  };
  const maxId = events.reduce((m, e) => Math.max(m, e.id), 0);
  return { version: 1, nextId: Math.max(maxId + 1, Math.floor(num(r.nextId, 1))), events, settings };
}

/** Loads the calendar; on first visit, brings over days off and holidays from the old Date Calculator. */
export function loadStore(): CalStore {
  try { const s = sanitize(readJson(STORE_KEY, null)); if (s) return s; } catch { /* corrupt or blocked */ }
  const fresh: CalStore = { version: 1, nextId: 1, events: [], settings: defaultSettings() };
  try {
    const old = readJson('app.dateCalc', null);
    const s = sanitize({ events: [], settings: { ...fresh.settings, wk: old?.wk, holidays: old?.holidays } });
    if (old && s) fresh.settings = s.settings;
  } catch { /* nothing to bring over */ }
  return fresh;
}

// ── .ics (Outlook, Google Calendar, Apple Calendar) ─────────────────────────

const icsEsc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsDate = (d: ISO) => d.replace(/-/g, '');
/** Lines may be 75 bytes long. Counted in bytes, and never cutting a letter or emoji in two. */
function fold(line: string): string {
  let out = '', n = 0;
  for (const ch of line) {
    const c = ch.codePointAt(0)!, w = c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    if (n + w > 74) { out += '\r\n '; n = 1; }
    out += ch; n += w;
  }
  return out;
}

export function toIcs(events: CalEvent[]): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//DevTools Suite//My Calendar//EN', 'CALSCALE:GREGORIAN'];
  for (const e of events) {
    L.push('BEGIN:VEVENT', `UID:event-${e.id}-${e.created}@dev-tools-suite`, `DTSTAMP:${stamp}`);
    const t = (x: string) => x.replace(':', '') + '00';
    if (e.allDay) L.push(`DTSTART;VALUE=DATE:${icsDate(e.date)}`, `DTEND;VALUE=DATE:${icsDate(addDays(e.endDate, 1))}`);
    else L.push(`DTSTART:${icsDate(e.date)}T${t(e.start)}`, `DTEND:${icsDate(e.date)}T${t(e.end)}`);
    if (e.repeat !== 'none') {
      const f = { daily: 'FREQ=DAILY', weekdays: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', weekly: 'FREQ=WEEKLY', monthly: 'FREQ=MONTHLY', yearly: 'FREQ=YEARLY' }[e.repeat];
      L.push(`RRULE:${f}${e.until ? ';UNTIL=' + icsDate(e.until) + (e.allDay ? '' : 'T235959') : ''}`);
      for (const x of e.skip) L.push(e.allDay ? `EXDATE;VALUE=DATE:${icsDate(x)}` : `EXDATE:${icsDate(x)}T${t(e.start)}`);
    }
    L.push(`SUMMARY:${icsEsc(e.title)}`);
    if (e.location) L.push(`LOCATION:${icsEsc(e.location)}`);
    if (e.notes) L.push(`DESCRIPTION:${icsEsc(e.notes)}`);
    L.push(`CATEGORIES:${icsEsc(catOf(e.cat).label)}`);
    if (e.remind >= 0) L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(e.title)}`, `TRIGGER:-PT${e.remind}M`, 'END:VALARM');
    L.push('END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}

interface IcsProp { name: string; params: Record<string, string>; value: string }
// In one go, so the text C:\\new (an escaped backslash, then n) doesn't become a new line.
const unesc = (s: string) => s.replace(/\\([,;\\nN])/g, (_, c: string) => (/n/i.test(c) ? '\n' : c));

/** Outlook's own names for the common time zones. */
const OUTLOOK_ZONES: Record<string, string> = {
  'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver', 'US Mountain Standard Time': 'America/Phoenix',
  'Pacific Standard Time': 'America/Los_Angeles', 'Atlantic Standard Time': 'America/Halifax', 'E. South America Standard Time': 'America/Sao_Paulo', 'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik', 'W. Europe Standard Time': 'Europe/Berlin', 'Romance Standard Time': 'Europe/Paris', 'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw', 'E. Europe Standard Time': 'Europe/Chisinau', 'GTB Standard Time': 'Europe/Bucharest', 'FLE Standard Time': 'Europe/Kyiv',
  'Turkey Standard Time': 'Europe/Istanbul', 'Russian Standard Time': 'Europe/Moscow', 'Israel Standard Time': 'Asia/Jerusalem', 'Egypt Standard Time': 'Africa/Cairo',
  'South Africa Standard Time': 'Africa/Johannesburg', 'Arab Standard Time': 'Asia/Riyadh', 'Arabian Standard Time': 'Asia/Dubai', 'Pakistan Standard Time': 'Asia/Karachi',
  'India Standard Time': 'Asia/Kolkata', 'SE Asia Standard Time': 'Asia/Bangkok', 'China Standard Time': 'Asia/Shanghai', 'Singapore Standard Time': 'Asia/Singapore',
  'Tokyo Standard Time': 'Asia/Tokyo', 'Korea Standard Time': 'Asia/Seoul', 'AUS Eastern Standard Time': 'Australia/Sydney', 'E. Australia Standard Time': 'Australia/Brisbane',
  'W. Australia Standard Time': 'Australia/Perth', 'New Zealand Standard Time': 'Pacific/Auckland',
};

/** Date/time value → local ISO date and HH:MM ('' when all-day). Times in UTC ("Z") or a named zone are converted to this computer's time. */
function icsWhen(p: IcsProp): { date: ISO; time: string } | null {
  const v = p.value.trim();
  let m = v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return { date: `${m[1]}-${m[2]}-${m[3]}`, time: '' };
  m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/);
  if (!m) return null;
  let at = m[7] ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : NaN;
  const zone = p.params['TZID'];
  if (!m[7] && zone) try { at = fromZoned(+m[1], +m[2], +m[3], +m[4], +m[5], OUTLOOK_ZONES[zone] ?? zone); } catch { /* not a zone the browser knows: keep the time as written */ }
  if (!isNaN(at)) {
    const d = new Date(at);
    return { date: localDay(d), time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}` };
  }
  return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` };
}

export interface IcsResult { events: Partial<CalEvent>[]; skipped: number }

export function parseIcs(text: string): IcsResult {
  const lines = text.replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const events: Partial<CalEvent>[] = [];
  let skipped = 0;
  let cur: IcsProp[] | null = null;
  let depth = 0;
  for (const line of lines) {
    if (/^BEGIN:VEVENT$/i.test(line)) { cur = []; depth = 0; continue; }
    if (!cur) continue;
    if (/^BEGIN:/i.test(line)) { depth++; continue; }
    if (/^END:VEVENT$/i.test(line)) {
      const ev = fromProps(cur);
      if (ev) events.push(ev); else skipped++;
      cur = null;
      if (events.length >= 5000) break;
      continue;
    }
    if (/^END:/i.test(line)) { depth--; continue; }
    if (depth > 0 && !/^TRIGGER/i.test(line)) continue;
    // A colon or semicolon inside quotes belongs to the parameter: TZID="(UTC-05:00) Eastern Time".
    const head = /^(?:[^":]|"[^"]*")*(?=:)/.exec(line)?.[0];
    if (!head) continue;
    const i = head.length, [name = '', ...ps] = head.match(/(?:[^";]|"[^"]*")+/g) ?? [];
    const params: Record<string, string> = {};
    for (const x of ps) { const [k, v] = x.split(/=(.*)/s); if (k) params[k.toUpperCase()] = (v ?? '').replace(/^"|"$/g, ''); }
    cur.push({ name: name.toUpperCase(), params, value: line.slice(i + 1) });
  }
  return { events, skipped };
}

function after(t: { date: ISO; time: string }, mins: number) {
  const m = (t.time ? toMin(t.time) : 0) + mins;
  return { date: addDays(t.date, Math.floor(m / 1440)), time: t.time && fromMin(m % 1440) };
}

function fromProps(props: IcsProp[]): Partial<CalEvent> | null {
  const get = (n: string) => props.find(p => p.name === n);
  const st = get('DTSTART') && icsWhen(get('DTSTART')!);
  if (!st) return null;
  const len = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(get('DURATION')?.value ?? '')?.slice(1).map(x => +(x ?? 0));
  const mins = len ? (len[0] * 7 + len[1]) * 1440 + len[2] * 60 + len[3] : 0;
  const en = get('DTEND') ? icsWhen(get('DTEND')!) : mins ? after(st, mins) : null;
  const allDay = !st.time;
  const ev: Partial<CalEvent> = { title: unesc(get('SUMMARY')?.value ?? ''), date: st.date, allDay, location: unesc(get('LOCATION')?.value ?? ''), notes: unesc(get('DESCRIPTION')?.value ?? '').slice(0, 5000), repeat: 'none', skip: [], remind: -1 };
  if (allDay) ev.endDate = en && en.date > st.date ? addDays(en.date, -1) : st.date;
  else { ev.start = st.time; ev.end = en ? (en.date > st.date ? '23:59' : en.time) : fromMin(toMin(st.time) + 60); }
  const cat = (get('CATEGORIES')?.value ?? '').toLowerCase() + ' ' + (ev.title ?? '').toLowerCase();
  ev.cat = /birthday|anniversary/.test(cat) ? 'birthday' : /leave|holiday|vacation|out of office|ooo/.test(cat) ? 'leave' : /flight|travel|trip/.test(cat) ? 'travel'
    : /meeting|call|sync|review|interview/.test(cat) ? 'meeting' : /personal/.test(cat) ? 'personal' : 'work';
  const rr = get('RRULE')?.value;
  if (rr) {
    const r = Object.fromEntries(rr.split(';').map(x => x.split('=')).map(([k, v]) => [k.toUpperCase(), (v ?? '').toUpperCase()]));
    if ((r['INTERVAL'] ?? '1') !== '1') return null; // "every 2 weeks" isn't supported: skip instead of showing it wrong
    const byday = r['BYDAY'] ?? '';
    if (r['FREQ'] === 'DAILY' && !byday) ev.repeat = 'daily';
    else if (/^(DAILY|WEEKLY)$/.test(r['FREQ']) && /^(MO,TU,WE,TH,FR)$/.test(byday.split(',').sort((a: string, b: string) => 'MOTUWETHFRSASU'.indexOf(a) - 'MOTUWETHFRSASU'.indexOf(b)).join(','))) ev.repeat = 'weekdays';
    else if (r['FREQ'] === 'WEEKLY' && (!byday || byday.split(',').length === 1)) ev.repeat = 'weekly';
    else if (r['FREQ'] === 'MONTHLY' && !byday) ev.repeat = 'monthly';
    else if (r['FREQ'] === 'YEARLY' && !byday) ev.repeat = 'yearly';
    else return null;
    if (r['UNTIL']) { const u = icsWhen({ name: 'UNTIL', params: {}, value: r['UNTIL'] }); if (u) ev.until = u.date; }
    else if (r['COUNT']) {
      const n = Math.min(+r['COUNT'] || 1, 2000);
      const probe = { ...ev, until: '', skip: [], endDate: ev.date } as CalEvent;
      let d = ev.date!, c = 0;
      for (let i = 0; i < 40_000 && c < n; i++, d = addDays(d, 1)) if (startsOn(probe, d)) { c++; if (c === n) ev.until = d; }
    }
    ev.skip = props.filter(p => p.name === 'EXDATE').flatMap(p => p.value.split(',').map(value => icsWhen({ ...p, value })?.date)).filter((x): x is string => !!x);
  }
  const trig = get('TRIGGER')?.value.match(/^-?P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/);
  if (trig) {
    const mins = (+(trig[1] ?? 0)) * 1440 + (+(trig[2] ?? 0)) * 60 + (+(trig[3] ?? 0));
    ev.remind = REMINDERS.map(r => r.v).filter(v => v >= 0).reduce((best, v) => (Math.abs(v - mins) < Math.abs(best - mins) ? v : best), 0);
  }
  return ev;
}
