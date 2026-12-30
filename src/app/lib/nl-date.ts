/**
 * Finds a date phrase in free text ("tomorrow", "friday", "15 Jan", "15/01", "in 3 days") and returns
 * the date plus the text with the phrase removed. Shared by My Tasks and My Calendar.
 * 3/4 is read the way the person's own country writes it. Calendar days are local.
 */
import { MONTH_FIRST } from './locale';
import { pad2, localDay } from './values';

const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WD = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const isoOf = (d: Date) => localDay(d);
function shift(iso: string, days: number) {
  const [y, m, d] = iso.split('-').map(Number);
  return isoOf(new Date(y, m - 1, d + days));
}

/** `s` should be padded with a space at both ends. */
export function takeDate(s: string, today: string, monthFirst = MONTH_FIRST): { date: string; rest: string } | null {
  const on = String.raw`(?:\s(?:by|on|due))?`;
  const dateRules: [RegExp, (m: RegExpMatchArray) => string | null][] = [
    [new RegExp(on + String.raw`\s(today|tonight|eod)(?=\s)`, 'i'), () => today],
    [new RegExp(on + String.raw`\s(?:the )?day after tomorrow(?=\s)`, 'i'), () => shift(today, 2)],
    [new RegExp(on + String.raw`\s(tomorrow|tmrw|tmr)(?=\s)`, 'i'), () => shift(today, 1)],
    [new RegExp(on + String.raw`\s(yesterday)(?=\s)`, 'i'), () => shift(today, -1)],
    [new RegExp(on + String.raw`\snext week(?=\s)`, 'i'), () => { const wd = new Date(today + 'T00:00').getDay(); return shift(today, ((8 - wd) % 7) || 7); }],
    [new RegExp(String.raw`\sin (\d{1,3}) (day|days|week|weeks)(?=\s)`, 'i'), mm => shift(today, +mm[1] * (/week/i.test(mm[2]) ? 7 : 1))],
    [new RegExp(on + String.raw`\s(\d{4}-\d{2}-\d{2})(?=\s)`), mm => valid(mm[1])],
    [new RegExp(on + String.raw`\s(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?(?=\s)`), mm => {
      const a = +mm[1], b = +mm[2], swap = a > 12 ? false : b > 12 ? true : monthFirst;
      return swap ? future(b, a, mm[3], today) : future(a, b, mm[3], today);
    }],
    [new RegExp(on + String.raw`\s(\d{1,2})(?:st|nd|rd|th)?\s(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?(?:\s(\d{4}))?(?=\s)`, 'i'), mm => future(+mm[1], MON.indexOf(mm[2].slice(0, 3).toLowerCase()) + 1, mm[3], today)],
    [new RegExp(on + String.raw`\s(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s(\d{1,2})(?:st|nd|rd|th)?(?=\s)`, 'i'), mm => future(+mm[2], MON.indexOf(mm[1].slice(0, 3).toLowerCase()) + 1, undefined, today)],
    // Full day names anywhere; short ones ("fri") only after by/on/due/next/this, so "sat down" stays in the title.
    [new RegExp(String.raw`(?:\s(?:by|on|due|next|this))?\s(sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?=\s)|\s(?:by|on|due|next|this)\s(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?=\s)`, 'i'), mm => {
      const target = WD.indexOf((mm[1] ?? mm[2]).slice(0, 3).toLowerCase());
      const wd = new Date(today + 'T00:00').getDay();
      return shift(today, ((target - wd + 7) % 7) || 7);
    }],
  ];
  for (const [re, f] of dateRules) {
    const mm = s.match(re);
    if (!mm) continue;
    const d = f(mm);
    if (d) return { date: d, rest: s.replace(mm[0], ' ') };
  }
  return null;
}

function valid(iso: string): string | null {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? iso : null;
}
/** Day and month with optional year; without a year, the next time that date comes round. */
function future(d: number, m: number, y: string | undefined, today: string): string | null {
  if (m < 1 || m > 12) return null;
  let year = y ? (y.length === 2 ? 2000 + +y : +y) : +today.slice(0, 4);
  let iso = valid(`${year}-${pad2(m)}-${pad2(d)}`);
  // 29 February can be up to eight years away.
  for (let i = 0; !y && i < 8 && (!iso || iso < today); i++) iso = valid(`${++year}-${pad2(m)}-${pad2(d)}`);
  return iso;
}
