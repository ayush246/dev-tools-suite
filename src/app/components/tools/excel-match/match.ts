/** Excel Matcher: pairs the rows of two lists and explains what differs. Pure functions, no Angular. */
import { Cell, Table, date, num, text } from '../shared/table';
import { LOCALE, MONTH_FIRST } from '../../../lib/locale';

export interface Side { ref: number; amount: number; minus: number; date: number }
export interface Options {
  by: 'ref' | 'amount'; tolerance: number; days: number;
  /** Ignore spaces, symbols, capitals and leading zeros in references. */
  loose: boolean;
  /** Add up rows that share a reference before comparing. */
  sum: boolean;
  /** Compare sizes only, for lists where one side writes payments as negative. */
  abs: boolean;
}
export type Status = 'same' | 'diff' | 'maybe' | 'onlyA' | 'onlyB';
export interface Entry { rows: number[]; ref: string; key: string; amount: number | null; date: string }
export interface Pair { status: Status; a: Entry | null; b: Entry | null; why: string[] }
export interface Outcome { pairs: Pair[]; count: Record<Status, number>; totalA: number; totalB: number }

export const refKey = (v: Cell | undefined, loose: boolean) => {
  const s = text(v).toUpperCase();
  return loose ? s.replace(/[^\p{L}\p{N}]/gu, '').replace(/(^|\p{L})0+(?=\d)/gu, '$1') : s;
};
const ok = (n: number | null) => (n != null && !Number.isNaN(n) ? n : null);

function entries(t: Table, s: Side, o: Options): Entry[] {
  const list = t.rows.map((r, i): Entry => {
    const plus = s.amount < 0 ? null : ok(num(r[s.amount])), less = s.minus < 0 ? null : ok(num(r[s.minus]));
    const amount = plus == null && less == null ? null : (plus ?? 0) - (less ?? 0);
    return { rows: [i], ref: s.ref < 0 ? '' : text(r[s.ref]), key: s.ref < 0 ? '' : refKey(r[s.ref], o.loose), amount: amount != null && o.abs ? Math.abs(amount) : amount, date: s.date < 0 ? '' : date(r[s.date]) ?? '' };
  }).filter((e, i) => e.key || e.amount != null && !/^(grand |sub ?)?total/i.test(t.rows[i].map(text).find(Boolean) ?? ''));
  if (!o.sum || o.by !== 'ref') return list;
  const groups = new Map<string, Entry>(), out: Entry[] = [];
  for (const e of list) {
    const g = e.key && groups.get(e.key);
    if (g) { for (const r of e.rows) g.rows.push(r); if (e.amount != null) g.amount = (g.amount ?? 0) + e.amount; if (e.date > g.date) g.date = e.date; }
    else { out.push(e); if (e.key) groups.set(e.key, e); }
  }
  return out;
}

const dayGap = (a: string, b: string) => (a && b ? Math.abs(Date.parse(a) - Date.parse(b)) / 864e5 : 0);
const MONEY = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (n: number | null) => (n == null ? '' : MONEY.format(n));

function differences(a: Entry, b: Entry, o: Options): string[] {
  const why: string[] = [];
  if (a.amount != null && b.amount != null) { const d = a.amount - b.amount; if (Math.abs(d) > o.tolerance + 1e-6) why.push(`Amounts differ by ${money(Math.abs(d))}`); }
  else if (a.amount !== b.amount) why.push(`No amount in the ${a.amount == null ? 'first' : 'second'} list`);
  const g = dayGap(a.date, b.date);
  if (g > o.days) why.push(`Dates are ${g} ${g === 1 ? 'day' : 'days'} apart`);
  return why;
}

export function compare(ta: Table, tb: Table, sa: Side, sb: Side, o: Options): Outcome {
  const A = entries(ta, sa, o), B = entries(tb, sb, o), pairs: Pair[] = [], usedB = new Set<Entry>();
  let restA: Entry[] = A;
  if (o.by === 'ref') {
    restA = [];
    const byKey = new Map<string, Entry[]>();
    for (const b of B) if (b.key) (byKey.get(b.key) ?? byKey.set(b.key, []).get(b.key)!).push(b);
    const groups = new Map<string, Entry[]>();
    for (const a of A) { if (a.key && byKey.has(a.key)) (groups.get(a.key) ?? groups.set(a.key, []).get(a.key)!).push(a); else restA.push(a); }
    for (const [key, as] of groups) {
      // The same reference can appear several times: give each row its closest partner.
      const bs = byKey.get(key)!, options: { a: Entry; b: Entry; d: number }[] = [];
      if (as.length === 1 && bs.length === 1) options.push({ a: as[0], b: bs[0], d: 0 });
      else for (const a of as.slice(0, 300)) for (const b of bs.slice(0, 300)) options.push({ a, b, d: Math.abs((a.amount ?? 0) - (b.amount ?? 0)) * 1000 + dayGap(a.date, b.date) });
      options.sort((x, y) => x.d - y.d);
      const doneA = new Set<Entry>();
      for (const { a, b } of options) {
        if (doneA.has(a) || usedB.has(b)) continue;
        doneA.add(a); usedB.add(b);
        const why = differences(a, b, o);
        pairs.push({ status: why.length ? 'diff' : 'same', a, b, why });
      }
      // More repeats than the search above looks at: the rest pair up in order.
      if (as.length > 300 || bs.length > 300) {
        const free = bs.filter(b => !usedB.has(b));
        let k = 0;
        for (const a of as) {
          if (k >= free.length) break;
          if (doneA.has(a)) continue;
          const b = free[k++], why = differences(a, b, o);
          doneA.add(a); usedB.add(b);
          pairs.push({ status: why.length ? 'diff' : 'same', a, b, why });
        }
      }
      for (const a of as) if (!doneA.has(a)) restA.push(a);
    }
  }
  // Same amount around the same date: the whole match in "amount" mode, a hint for leftovers otherwise.
  const pool = B.filter(b => !usedB.has(b) && b.amount != null).sort((x, y) => x.amount! - y.amount!);
  const left: Entry[] = [];
  const amounts = pool.map(b => b.amount!);
  const from = (v: number) => { let lo = 0, hi = amounts.length; while (lo < hi) { const m = (lo + hi) >> 1; if (amounts[m] < v) lo = m + 1; else hi = m; } return lo; };
  const wants = restA.map(a => {
    const c: Entry[] = [];
    if (a.amount) for (let i = from(a.amount - o.tolerance - 1e-6); i < pool.length && amounts[i] <= a.amount + o.tolerance + 1e-6 && c.length < 500; i++) if (dayGap(a.date, pool[i].date) <= o.days) c.push(pool[i]);
    return { a, c };
  });
  // Rows with only one possible partner go first, so they aren't robbed of it.
  for (const { a, c } of wants.sort((x, y) => x.c.length - y.c.length)) {
    const free = c.filter(b => !usedB.has(b)).sort((x, y) => dayGap(a.date, x.date) - dayGap(a.date, y.date) || Math.abs(x.amount! - a.amount!) - Math.abs(y.amount! - a.amount!));
    const b = free[0];
    if (!b) { left.push(a); continue; }
    if (o.by === 'ref') {
      if (free.length > 1) { left.push(a); continue; }
      usedB.add(b);
      pairs.push({ status: 'maybe', a, b, why: [!a.ref || !b.ref ? 'Same amount, but one has no reference' : 'Same amount, but a different reference'] });
    } else {
      usedB.add(b);
      const twins = free.filter(x => x.amount === b.amount).length;
      pairs.push({ status: twins > 1 && !(a.date && a.date === b.date) ? 'maybe' : 'same', a, b, why: twins > 1 ? [`${twins} rows in the second list have this amount`] : [] });
    }
  }
  const taken = new Set(pairs.map(p => p.a?.key).filter(Boolean));
  for (const a of left) pairs.push({ status: 'onlyA', a, b: null, why: [a.key && taken.has(a.key) ? 'This reference is here more times than in the second list' : 'Not in the second list'] });
  for (const b of B) if (!usedB.has(b)) pairs.push({ status: 'onlyB', a: null, b, why: [b.key && taken.has(b.key) ? 'This reference is here more times than in the first list' : 'Not in the first list'] });
  pairs.sort((x, y) => (x.a?.rows[0] ?? 1e9 + x.b!.rows[0]) - (y.a?.rows[0] ?? 1e9 + y.b!.rows[0]));
  const count: Record<Status, number> = { same: 0, diff: 0, maybe: 0, onlyA: 0, onlyB: 0 };
  for (const p of pairs) count[p.status]++;
  const sum = (l: Entry[]) => l.reduce((n, e) => n + (e.amount ?? 0), 0);
  return { pairs, count, totalA: sum(A), totalB: sum(B) };
}

/** Best guess at which columns to use: the reference pair is the one whose values overlap most. */
export function guess(ta: Table, tb: Table): { a: Side; b: Side; by: Options['by'] } {
  const cand = (t: Table) => t.heads.map((_, c) => {
    if (t.types[c] === 'date') return null;
    const vals = t.rows.slice(0, 3000).map(r => r[c]).filter(v => text(v));
    if (!vals.length || t.types[c] === 'number' && vals.some(v => !Number.isInteger(num(v)))) return null;
    const keys = new Set(vals.map(v => refKey(v, true)).filter(k => k.length > 1));
    return keys.size > vals.length * 0.4 ? { c, keys, uniq: keys.size / vals.length, id: /\b(ref\w*|id|no|number|order|booking|invoice|bill|voucher|confirmation)\b/i.test(t.heads[c]) } : null;
  }).filter(x => x != null);
  let ref: [number, number] = [-1, -1], best = 0;
  for (const x of cand(ta)) for (const y of cand(tb)) {
    let hit = 0;
    for (const k of x.keys) if (y.keys.has(k)) hit++;
    const score = (hit / Math.min(x.keys.size, y.keys.size)) * x.uniq * y.uniq * (x.id || y.id ? 1.3 : 1);
    if (hit > 1 && score > best && score > 0.15) { best = score; ref = [x.c, y.c]; }
  }
  const side = (t: Table, r: number): Side => {
    const nums = t.heads.map((h, c) => ({ h: h.toLowerCase(), c })).filter(x => t.types[x.c] === 'number' && x.c !== r);
    const find = (re: RegExp) => nums.find(x => re.test(x.h))?.c ?? -1;
    const credit = find(/\b(credit|deposit|cr)\b/), debit = find(/\b(debit|withdrawal|dr)\b/);
    const two = credit >= 0 && debit >= 0;
    const amount = two ? credit : [/\b(net|total|grand|final)\b.*(amount|value|total)?/, /amount|value|paid|price|tariff/, /./].map(find).find(c => c >= 0) ?? -1;
    return { ref: r, amount, minus: two ? debit : -1, date: t.types.indexOf('date') };
  };
  return { a: side(ta, ref[0]), b: side(tb, ref[1]), by: ref[0] >= 0 ? 'ref' : 'amount' };
}

export function example(): { a: Cell[][]; b: Cell[][] } {
  const nov = (d: string) => MONTH_FIRST ? `11/${d}/2026` : `${d}/11/2026`; // the way this person writes dates
  return {
    a: [['Order ID', 'Customer', 'Order date', 'Amount'], ['ORD-1001', 'Customer One', '2026-11-02', 4200], ['ORD-1002', 'Customer Two', '2026-11-03', 5600], ['ORD-1003', 'Customer Three', '2026-11-03', 3900], ['ORD-1004', 'Customer Four', '2026-11-05', 7100], ['ORD-1005', 'Customer Five', '2026-11-06', 4400], ['ORD-1006', 'Customer Six', '2026-11-08', 6150], ['ORD-1007', 'Customer Seven', '2026-11-09', 5200]],
    b: [['Reference', 'Date', 'Net amount'], ['ord1001', nov('02'), 4200], ['ord1002', nov('03'), 5060], ['ord1003', nov('03'), 3900], ['ord1005', nov('07'), 4400], ['ord1006', nov('08'), 6150], ['web-88', nov('09'), 5200], ['ord1010', nov('10'), 4800]],
  };
}
