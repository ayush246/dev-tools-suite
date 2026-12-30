/** Cron helpers shared by the Cron Generator and the Home page's paste detection. */
const MONTHS = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Lowest and highest value, and the names that may stand for numbers. */
const FIELDS: { lo: number; hi: number; names?: string[] }[] = [{ lo: 0, hi: 59 }, { lo: 0, hi: 23 }, { lo: 1, hi: 31 }, { lo: 1, hi: 12, names: MONTHS }, { lo: 0, hi: 7, names: DAYS }];

interface Cron {
  /** The five fields, with names written as numbers. */
  parts: string[];
  min: number[]; hour: number[]; dom: number[]; month: number[]; dow: number[];
}

/** Every value a field stands for, in order. Null when it can't be read. */
function values(field: string, lo: number, hi: number): number[] | null {
  const out = new Set<number>();
  for (const part of field.split(',')) {
    const m = /^(?:(\*)|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    if (!m) return null;
    const step = m[4] === undefined ? 1 : +m[4];
    const from = m[1] ? lo : +m[2];
    // "5/15" is every 15 starting at 5, the way cron reads it.
    const to = m[1] ? hi : m[3] !== undefined ? +m[3] : m[4] === undefined ? from : hi;
    if (step < 1 || from < lo || to > hi || from > to) return null;
    for (let v = from; v <= to; v += step) out.add(v);
  }
  return [...out].sort((a, b) => a - b);
}

function read(expr: string): Cron | null {
  const raw = expr.trim().split(/\s+/);
  if (raw.length !== 5) return null;
  const parts = raw.map((p, i) => {
    const names = FIELDS[i].names;
    return names ? p.replace(/[a-z]+/gi, w => { const n = names.findIndex(x => x && x.toLowerCase() === w.toLowerCase()); return n < 0 ? w : String(n); }) : p;
  });
  const sets = parts.map((p, i) => values(p, FIELDS[i].lo, FIELDS[i].hi));
  if (sets.some(s => !s)) return null;
  const [min, hour, dom, month, dow] = sets as number[][];
  return { parts, min, hour, dom, month, dow: [...new Set(dow.map(d => d % 7))] };
}

export const validateCron = (expr: string): boolean => read(expr) !== null;

export function getNextRuns(expr: string, count: number, from = new Date()): Date[] {
  const c = read(expr), out: Date[] = [];
  if (!c) return out;
  // With both a day of the month and a weekday set, cron runs on either one.
  const either = !c.parts[2].startsWith('*') && !c.parts[4].startsWith('*');
  const y = from.getFullYear(), mo = from.getMonth(), d = from.getDate();
  // Nine years covers 29 February across a century year.
  for (let i = 0; i < 366 * 9 && out.length < count; i++) {
    const day = new Date(y, mo, d + i);
    if (!c.month.includes(day.getMonth() + 1)) continue;
    const a = c.dom.includes(day.getDate()), b = c.dow.includes(day.getDay());
    if (either ? !a && !b : !a || !b) continue;
    for (const h of c.hour) for (const m of c.min) {
      const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
      // An hour skipped by the clocks going forward doesn't happen that day.
      if (at > from && at.getHours() === h && out.length < count) out.push(at);
    }
  }
  return out;
}

const list = (n: number[], name: (x: number) => string) => (n.length > 1 ? n.slice(0, -1).map(name).join(', ') + ' and ' : '') + name(n[n.length - 1]);
const p2 = (s: string | number) => String(s).padStart(2, '0');
// "1-5" → "Mon-Fri", "1,3" → "Mon,Wed"; step values (with a slash) stay numeric.
const named = (field: string, names: string[]) => (field.includes('/') ? field : field.replace(/\d+/g, n => names[+n] || n));

export function describeCron(expr: string): string {
  const c = read(expr);
  if (!c) return '';
  const [min, hour, dom, month, dow] = c.parts, t = c.parts.join(' ');
  const every = (n: string, unit: string) => (n === '1' ? `Every ${unit}` : `Every ${+n} ${unit}s`);

  if (t === '* * * * *') return 'Every minute';
  let m: RegExpExecArray | null;
  if ((m = /^\*\/(\d+) \* \* \* \*$/.exec(t))) {
    // Steps start again each hour, so */45 is :00 and :45, not every 45 minutes.
    return 60 % +m[1] === 0 ? every(m[1], 'minute') : c.min.length <= 4 ? `At ${list(c.min, x => ':' + p2(x))} of every hour` : `Every ${+m[1]} minutes, starting again each hour`;
  }
  if (/^\d+ \* \* \* \*$/.test(t)) return `At minute :${p2(min)} of every hour`;
  if ((m = /^0 \*\/(\d+) \* \* \*$/.exec(t))) {
    return 24 % +m[1] === 0 ? `${every(m[1], 'hour')} (on the hour)` : `Daily at ${list(c.hour, x => p2(x) + ':00')}`;
  }
  if (/^\d+ \d+ /.test(t)) {
    const at = `at ${p2(hour)}:${p2(min)}`, days = `${dom} ${month} ${dow}`;
    if (days === '* * *') return `Daily ${at}`;
    if (/^\* \* \d(,\d)*$/.test(days)) return `Every ${dow.split(',').map(d => DAYS[+d]).join(', ')} ${at}`;
    if (/^\* \* \d-\d$/.test(days)) return `${dow.split('-').map(d => DAYS[+d]).join('-')} ${at}`;
    if (/^\d+ \* \*$/.test(days)) return `Monthly on day ${+dom} ${at}`;
    if (/^\d+ \d+ \*$/.test(days)) return `Every year on ${MONTHS[+month]} ${+dom} ${at}`;
  }

  const bits: string[] = [min === '*' ? 'every minute' : `minute ${min}`];
  if (hour !== '*') bits.push(`hour ${hour}`);
  const either = !dom.startsWith('*') && !dow.startsWith('*');
  if (either) bits.push(`day-of-month ${dom} or weekday ${named(dow, DAYS)}`);
  else if (dom !== '*') bits.push(`day-of-month ${dom}`);
  if (month !== '*') bits.push(`month ${named(month, MONTHS)}`);
  if (!either && dow !== '*') bits.push(`weekday ${named(dow, DAYS)}`);
  return 'At ' + bits.join(', ');
}
