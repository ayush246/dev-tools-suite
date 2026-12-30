/** Answers checked against another way of working them out: brute force, round trips, or known values. */
import { csvCell, noFormula } from '../../lib/csv';
import { layoutJson, parseJson, toJson } from '../../lib/json';
import { CalEvent, nextOccurrence, parseIcs, sanitizeEvent, startsOn, toIcs } from './calendar/cal';
import { add, addDays, ymd } from './calendar/dates';
import { convert, CATEGORIES } from './converter/units';
import { fromZoned, zoned } from './converter/tz';
import { describeCron, getNextRuns, validateCron } from './cron-generator/cron';
import { csvToJson, jsonToCsv, parseCsv } from './csv-to-json/csv-json';
import { diffValues, toJsonPatch } from './diff-checker/json-diff';
import { decodeToken, claimRows } from './jwt-decoder/jwt';
import { diffSeq } from './text-compare/text-diff';
import { num } from './shared/cell';
import { sortItems } from './list-tools/lists';

let seed = 7;
const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
const pick = <T>(a: readonly T[]) => a[rnd(a.length)];

describe('cron', () => {
  const at = (...a: [number, number, number, number, number]) => new Date(a[0], a[1] - 1, a[2], a[3], a[4]);
  /** The rule from the cron manual, asked of every single minute. */
  const slow = (e: string, from: Date, days: number) => {
    const f = e.split(' ');
    const has = (field: string, v: number, lo: number, hi: number) => field.split(',').some(p => {
      const [r, s] = p.split('/'), [a, b] = r === '*' ? [lo, hi] : r.includes('-') ? r.split('-').map(Number) : [+r, s ? hi : +r];
      return v >= a && v <= b && (v - a) % +(s ?? 1) === 0;
    });
    const out: number[] = [], t = new Date(from);
    t.setSeconds(0, 0);
    for (let i = 0; i < days * 1440; i++) {
      t.setMinutes(t.getMinutes() + 1);
      const d = has(f[2], t.getDate(), 1, 31), w = has(f[4], t.getDay(), 0, 7) || (t.getDay() === 0 && has(f[4], 7, 0, 7));
      const day = f[2][0] !== '*' && f[4][0] !== '*' ? d || w : d && w;
      if (day && has(f[0], t.getMinutes(), 0, 59) && has(f[1], t.getHours(), 0, 23) && has(f[3], t.getMonth() + 1, 1, 12)) out.push(+t);
    }
    return out;
  };
  it('finds the same runs as checking every minute', () => {
    const from = at(2026, 12, 29, 10, 7);
    for (let i = 0; i < 25; i++) {
      const e = [pick(['0', '*/7', '5/15', '10-20/5', '1,30']), pick(['*', '9', '*/5', '8-18/3']), pick(['*', '1', '13', '1-7', '*/2']), pick(['*', '1', '12', '1-3']), pick(['*', '1-5', '5', '7', '0,6'])].join(' ');
      expect(getNextRuns(e, 8, from).map(Number), e).toEqual(slow(e, from, 45).slice(0, 8).concat(getNextRuns(e, 8, from).map(Number).filter(x => x > +from + 45 * 864e5)).slice(0, 8));
    }
  });
  it('runs on either day when both kinds are set', () => {
    expect(getNextRuns('0 0 13 * 5', 3, at(2026, 1, 1, 0, 0)).map(d => d.getDate())).toEqual([2, 9, 13]);
  });
  it('finds 29 February', () => expect(getNextRuns('0 0 29 2 *', 1, at(2026, 3, 1, 0, 0))[0]).toEqual(at(2028, 2, 29, 0, 0)));
  it('knows names and refuses what cron would refuse', () => {
    expect(getNextRuns('0 9 * jan mon-fri', 1, at(2026, 2, 1, 0, 0))[0]).toEqual(at(2027, 1, 1, 9, 0));
    for (const e of ['60 * * * *', '* 24 * * *', '* * 0 * *', '* * * 13 *', '* * * * 8', '5-1 * * * *', '*/0 * * * *', '* * * *', '- * * * *', '1,,2 * * * *', '* * * foo *']) expect(validateCron(e), e).toBe(false);
  });
  it('says what it means', () => {
    expect(describeCron('*/15 * * * *')).toBe('Every 15 minutes');
    expect(describeCron('*/45 * * * *')).toBe('At :00 and :45 of every hour');
    expect(describeCron('0 */5 * * *')).toBe('Daily at 00:00, 05:00, 10:00, 15:00 and 20:00');
    expect(describeCron('0 9 * * 1-5')).toBe('Mon-Fri at 09:00');
    expect(describeCron('0 0 13 * 5')).toContain('day-of-month 13 or weekday Fri');
  });
});

describe('JSON', () => {
  const long = '{"id":12345678901234567890,"n":-9007199254740993,"a":[1.0,1e3,"\\u00e9 [,] {\\"}"],"e":{},"l":[ ]}';
  it('keeps every digit of long numbers', () => expect(toJson(parseJson(long))).toContain('"id":12345678901234567890,"n":-9007199254740993'));
  it('changes only the spacing', () => {
    expect(layoutJson(long, '')).toBe(long.replace('[ ]', '[]'));
    expect(layoutJson(layoutJson(long, '  '), '')).toBe(layoutJson(long, ''));
  });
  it('lays out like JSON.stringify', () => {
    const make = (d: number): unknown => { const k = rnd(d > 3 ? 4 : 6); return k === 0 ? rnd(100) : k === 1 ? pick(['', 'a"b\\', '\n[{', '😀']) : k === 2 ? null : k === 3 ? true : k === 4 ? Array.from({ length: rnd(4) }, () => make(d + 1)) : Object.fromEntries(Array.from({ length: rnd(4) }, (_, i) => ['k' + i, make(d + 1)])); };
    for (let i = 0; i < 300; i++) {
      const v = make(0);
      for (const pad of ['', '  ', '\t']) expect(layoutJson(JSON.stringify(v, null, pick([0, 3])), pad)).toBe(JSON.stringify(v, null, pad));
    }
  });
});

describe('CSV', () => {
  const opts = { delimiter: ',' as const, header: true, types: false, trim: false, nest: false, shape: 'objects' as const };
  it('survives a round trip', () => {
    for (let i = 0; i < 200; i++) {
      const rows = Array.from({ length: 1 + rnd(5) }, () => ({ a: pick(['x', '', 'a,b', '"q"', 'l1\nl2', ' s ', '\r', 'é']), b: 'z' + rnd(9) }));
      const csv = jsonToCsv(JSON.stringify(rows), { delimiter: ',', flatten: true, excelSafe: false }, new Set()).output;
      expect(JSON.parse(csvToJson(csv, opts, {}, new Set()).output)).toEqual(rows);
    }
  });
  it('reads quotes, CRLF and blank lines', () => expect(parseCsv('a,"b ""c""\r\nd"\r\n\r\n,', ',').records.map(r => r.fields)).toEqual([['a', 'b "c"\r\nd'], ['', '']]));
  it('isn\'t confused by columns named like built-in things', () => {
    expect(jsonToCsv('[{"toString":1,"a":2},{"a":3}]', { delimiter: ',', flatten: true, excelSafe: false }, new Set()).output).toBe('toString,a\n1,2\n,3');
  });
  it('writes long numbers in full', () => expect(jsonToCsv('[{"id":12345678901234567890}]', { delimiter: ',', flatten: true, excelSafe: true }, new Set()).output).toBe('id\n12345678901234567890'));
  it('stops formulas, not negative numbers', () => {
    expect(['=1+1', '-2.5', '-x', '@a', 'ok'].map(noFormula)).toEqual(["'=1+1", '-2.5', "'-x", "'@a", 'ok']);
    expect(csvCell('a;b', ';')).toBe('"a;b"');
  });
});

describe('dates', () => {
  it('never counts a negative day', () => {
    expect(ymd('2026-01-31', '2026-03-01')).toEqual({ y: 0, m: 1, d: 1 });
    expect(ymd('2024-02-29', '2025-02-28')).toEqual({ y: 1, m: 0, d: 0 });
    for (let i = 0; i < 2000; i++) {
      const a = addDays('2020-01-01', rnd(3000)), b = addDays(a, rnd(2000)), r = ymd(a, b);
      expect(r.d >= 0 && r.d < 31 && r.m >= 0 && r.m < 12 && r.y >= 0).toBe(true);
      const wk = { off: Array(7).fill(false), sat24: false };
      expect(addDays(add(a, r.y * 12 + r.m, 'months', wk, new Map(), false).date, r.d)).toBe(b);
    }
  });
  it('copes with absurd amounts', () => expect(add('2026-01-01', 1e9, 'days', { off: Array(7).fill(false), sat24: false }, new Map(), false).date).toBe('9999-12-31'));
  it('goes to another zone and back, also where the clocks change', () => {
    for (const z of ['America/New_York', 'Europe/London', 'Asia/Kathmandu', 'Australia/Lord_Howe', 'Pacific/Auckland']) for (let i = 0; i < 200; i++) {
      const ms = Date.UTC(2026, 0, 1) + rnd(8760 * 4) * 900_000, w = zoned(ms, z), back = zoned(fromZoned(w.y, w.mo, w.d, w.h, w.mi, z), z);
      expect(back).toEqual(w);
    }
  });
});

describe('calendar files', () => {
  const base = { title: 'Path C:\\new; a, b 😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀', date: '2026-12-29', endDate: '2026-12-29', allDay: false, start: '09:30', end: '10:15', notes: 'two\nlines', repeat: 'weekly' as const, until: '2027-03-01', skip: ['2027-01-05'], remind: 10 };
  const ev = sanitizeEvent(base, 1)!;
  it('come back as they were', () => {
    const ics = toIcs([ev]), back = parseIcs(ics).events[0];
    expect(back).toMatchObject({ title: ev.title, date: ev.date, start: '09:30', end: '10:15', notes: ev.notes, repeat: 'weekly', until: ev.until, skip: ev.skip, remind: 10 });
    for (const l of ics.split('\r\n')) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(() => encodeURIComponent(ics)).not.toThrow(); // throws on half an emoji
  });
  const read = (...l: string[]) => parseIcs(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', ...l, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')).events[0];
  it('turn times in another zone into this computer\'s time', () => {
    const d = new Date(Date.UTC(2026, 0, 15, 14, 0)), here = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    for (const z of ['America/New_York', '"Eastern Standard Time"']) expect(read(`DTSTART;TZID=${z}:20260115T090000`, 'DURATION:PT1H30M', 'SUMMARY:x').start, z).toBe(here);
    expect(read('DTSTART;TZID="(UTC-05:00) Eastern Time; US":20260115T090000', 'SUMMARY:x').start).toBe('09:00');
  });
  it('leave out repeats that can\'t be shown right', () => {
    expect(read('DTSTART:20261126T090000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=4TH')).toBeUndefined();
    expect(read('DTSTART:20261201T090000', 'RRULE:FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR')?.repeat).toBe('weekdays');
    expect(read('DTSTART:20260101T090000', 'RRULE:FREQ=YEARLY;COUNT=20')?.until).toBe('2045-01-01');
  });
  it('find a birthday on 29 February', () => {
    const b = { ...ev, date: '2024-02-29', endDate: '2024-02-29', repeat: 'yearly', until: '', skip: [] } as CalEvent;
    expect(nextOccurrence(b, '2024-03-01')).toBe('2028-02-29');
    expect(startsOn(b, '2025-02-28')).toBe(false);
  });
});

describe('numbers', () => {
  it('reads both ways of writing them', () => {
    expect(['1,234.56', '1.234,56', '12,5', '1,250', '(120)', '$-3.50', '€ 1.234.567,8', '120-', 'abc', ''].map(num)).toEqual([1234.56, 1234.56, 12.5, 1250, -120, -3.5, 1234567.8, -120, NaN, null]);
  });
  it('converts there and back', () => {
    for (const c of CATEGORIES) for (const a of c.units) for (const b of c.units) expect(convert(convert(37.5, a, b), b, a)).toBeCloseTo(37.5, 6);
    const u = (cat: string, id: string) => CATEGORIES.find(c => c.id === cat)!.units.find(x => x.id === id)!;
    expect(convert(1, u('length', 'mi'), u('length', 'km'))).toBeCloseTo(1.609344, 9);
    expect(convert(-40, u('temp', 'f'), u('temp', 'c'))).toBeCloseTo(-40, 9);
    expect(convert(1, u('volume', 'usgal'), u('volume', 'cup'))).toBeCloseTo(16, 6);
  });
  it('sorts by the number in the text', () => expect(sortItems(['room-12', 'room-5', '-3', 'x 1,000'], 'num' as never)).toEqual(['-3', 'room-5', 'room-12', 'x 1,000']));
});

describe('comparing', () => {
  /** Longest common subsequence, the slow and simple way. */
  const lcs = (a: string[], b: string[]) => {
    const t = Array.from({ length: a.length + 1 }, () => Array<number>(b.length + 1).fill(0));
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) t[i][j] = a[i - 1] === b[j - 1] ? t[i - 1][j - 1] + 1 : Math.max(t[i - 1][j], t[i][j - 1]);
    return t[a.length][b.length];
  };
  it('keeps as much as possible, and both sides can be rebuilt', () => {
    for (let i = 0; i < 400; i++) {
      const a = Array.from({ length: rnd(14) }, () => pick(['a', 'b', 'c'])), b = Array.from({ length: rnd(14) }, () => pick(['a', 'b', 'c', 'd']));
      const { ops } = diffSeq(a, b);
      expect(ops.filter(o => o.t !== 2).map(o => a[o.a])).toEqual(a);
      expect(ops.filter(o => o.t !== 1).map(o => b[o.b])).toEqual(b);
      expect(ops.filter(o => o.t === 0).length).toBe(lcs(a, b));
    }
  });
  it('writes JSON patches that give the other side', () => {
    type P = { op: string; path: string; value?: unknown };
    const apply = (doc: unknown, ps: P[]) => ps.reduce<unknown>((d, p) => {
      if (!p.path) return p.value;
      const keys = p.path.slice(1).split('/').map(k => k.replace(/~1/g, '/').replace(/~0/g, '~')), last = keys.pop()!;
      const at = keys.reduce<Record<string, unknown>>((o, k) => o[k] as Record<string, unknown>, d as Record<string, unknown>);
      if (p.op === 'remove') delete at[last]; else at[last] = p.value;
      return d;
    }, structuredClone(doc));
    const make = (d: number): never => (d > 2 || !rnd(3) ? pick([1, 2, 'a', null, true]) : rnd(2) ? Array.from({ length: rnd(4) }, () => make(d + 1)) : Object.fromEntries(['a/b', '~', 'c'].filter(() => rnd(2)).map(k => [k, make(d + 1)]))) as never;
    for (let i = 0; i < 400; i++) {
      const a = make(0), b = make(0), patch = toJsonPatch(a, b);
      expect(apply(a, patch)).toEqual(b);
      expect(diffValues(a, b).length === 0).toBe(patch.length === 0);
    }
  });
});

describe('tokens', () => {
  it('shows a time no date can hold as a plain number', () => {
    const b = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '');
    const d = decodeToken(`${b({ alg: 'none' })}.${b({ exp: 1e18 })}.`);
    expect(() => claimRows(d.payload!, Date.now())).not.toThrow();
  });
});
