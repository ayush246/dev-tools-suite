/** Everyday sums. Every function returns null when something needed is missing or can't be right. */

const cents = (n: number) => Math.round((n + Math.sign(n) * 1e-9) * 100) / 100;

export const percentOf = (p: number | null, of: number | null) => (p === null || of === null ? null : (p * of) / 100);
export const whatPercent = (part: number | null, whole: number | null) => (part === null || !whole ? null : (part / whole) * 100);
export const change = (from: number | null, to: number | null) => (!from || to === null ? null : ((to - from) / Math.abs(from)) * 100);

export function discount(price: number | null, off: number | null, extra: number | null) {
  if (price === null || off === null || price < 0 || off < 0 || off > 100 || (extra ?? 0) < 0 || (extra ?? 0) > 100) return null;
  const pay = cents(price * (1 - off / 100) * (1 - (extra ?? 0) / 100));
  return { pay, save: cents(price - pay), total: price ? ((price - pay) / price) * 100 : 0 };
}

export function tip(bill: number | null, percent: number | null, people: number | null) {
  if (bill === null || percent === null || bill < 0 || percent < 0) return null;
  const n = Math.max(1, Math.round(people ?? 1)), t = cents((bill * percent) / 100), total = cents(bill + t);
  return { tip: t, total, each: Math.ceil(cents(total / n * 100)) / 100, people: n };
}

/** `inside`: the amount already has the tax in it. */
export function tax(amount: number | null, rate: number | null, inside: boolean) {
  if (amount === null || rate === null || rate < 0) return null;
  const net = inside ? cents(amount / (1 + rate / 100)) : cents(amount), gross = inside ? cents(amount) : cents(amount * (1 + rate / 100));
  return { net, tax: cents(gross - net), gross };
}

export function margin(cost: number | null, price: number | null) {
  if (cost === null || price === null) return null;
  return { profit: cents(price - cost), margin: price ? ((price - cost) / price) * 100 : null, markup: cost ? ((price - cost) / cost) * 100 : null };
}
/** The price that leaves this margin. */
export const priceFor = (cost: number | null, wanted: number | null) => (cost === null || wanted === null || wanted >= 100 ? null : cents(cost / (1 - wanted / 100)));

export interface LoanYear { year: number; interest: number; paid: number; left: number }
export interface Loan { monthly: number; interest: number; total: number; months: number; years: LoanYear[] }
/** A loan paid back in equal monthly parts; `extra` is paid on top every month. */
export function loan(amount: number | null, rate: number | null, months: number, extra = 0): Loan | null {
  if (!amount || amount < 0 || rate === null || rate < 0 || months < 1 || months > 1200 || extra < 0) return null;
  const r = rate / 1200, n = Math.round(months), exact = r ? (amount * r) / (1 - (1 + r) ** -n) : amount / n;
  const monthly = cents(exact), years: LoanYear[] = [];
  let left = amount, interest = 0, total = 0, i = 0;
  while (left > 0.004 && i < n) {
    const cost = cents(left * r), last = i === n - 1;
    const pay = last ? cents(left + cost) : Math.min(cents(left + cost), monthly + extra);
    left = cents(left + cost - pay); interest += cost; total += pay; i++;
    const y = Math.ceil(i / 12);
    if (years.length < y) years.push({ year: y, interest: 0, paid: 0, left: 0 });
    const row = years[y - 1];
    row.interest = cents(row.interest + cost); row.paid = cents(row.paid + pay); row.left = left;
  }
  return { monthly, interest: cents(interest), total: cents(total), months: i, years };
}

const DAY = 864e5;
const utc = (iso: string) => Date.parse(iso + 'T00:00:00Z');
const addMonths = (iso: string, n: number) => {
  const d = new Date(utc(iso)), day = d.getUTCDate();
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0));
  last.setUTCDate(Math.min(day, last.getUTCDate()));
  return +last;
};
/** Age, or the time between any two days. */
export function age(from: string, to: string) {
  const a = utc(from), b = utc(to);
  if (!(b >= a)) return null;
  let months = (new Date(b).getUTCFullYear() - new Date(a).getUTCFullYear()) * 12 + new Date(b).getUTCMonth() - new Date(a).getUTCMonth();
  if (addMonths(from, months) > b) months--;
  const years = Math.floor(months / 12);
  let next = addMonths(from, (years + 1) * 12);
  if (addMonths(from, years * 12) === b && years) next = b;
  return { years, months: months % 12, days: Math.round((b - addMonths(from, months)) / DAY), total: Math.round((b - a) / DAY), until: Math.round((next - b) / DAY), next: new Date(next).toISOString().slice(0, 10) };
}
