/** Everyday sums. Every function returns null when something needed is missing or can't be right. */

import { addMonths, isISO, toMs, ymd } from '../calendar/dates';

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

/** Age, or the time between any two days. */
export function age(from: string, to: string) {
  if (!isISO(from) || !isISO(to) || to < from) return null;
  const { y: years, m: months, d: days } = ymd(from, to), days2 = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / 864e5);
  let next = addMonths(from, (years + 1) * 12);
  if (years && addMonths(from, years * 12) === to) next = to;
  return { years, months, days, total: days2(from, to), until: days2(to, next), next };
}

export type Per = 'hour' | 'day' | 'week' | 'month' | 'year';
/** The same pay by the hour, day, week, month and year. `weeks` is how many weeks of the year are paid. */
export function wage(pay: number | null, per: Per, hours: number | null, days: number | null, weeks: number | null): Record<Per, number> | null {
  if (pay === null || pay < 0 || !hours || hours < 0 || hours > 168 || !days || days < 0 || days > 7 || !weeks || weeks < 0 || weeks > 53) return null;
  const inYear: Record<Per, number> = { hour: hours * weeks, day: days * weeks, week: weeks, month: 12, year: 1 }, year = pay * inYear[per];
  return { hour: cents(year / inYear.hour), day: cents(year / inYear.day), week: cents(year / inYear.week), month: cents(year / 12), year: cents(year) };
}

export interface SavingYear { year: number; paid: number; interest: number; total: number }
/** Money that earns interest on its interest. `times`: how often a year interest is added. What is added each month goes in at the end of it. */
export function grow(start: number | null, monthly: number | null, rate: number | null, years: number | null, times: number): { total: number; paid: number; interest: number; years: SavingYear[] } | null {
  const first = start ?? 0, add = monthly ?? 0;
  if ((start === null && monthly === null) || first < 0 || add < 0 || rate === null || rate < 0 || rate > 1000 || !years || years < 0 || years > 100) return null;
  const k = (1 + rate / 100 / times) ** (times / 12), out: SavingYear[] = [], months = Math.round(years * 12);
  let total = first, paid = first;
  for (let m = 1; m <= months; m++) {
    total = total * k + add; paid += add;
    if (m % 12 === 0 || m === months) out.push({ year: Math.ceil(m / 12), paid: cents(paid), interest: cents(total - paid), total: cents(total) });
  }
  return months ? { total: cents(total), paid: cents(paid), interest: cents(total - paid), years: out } : null;
}

/** Body mass index for adults, by the limits of the World Health Organization. `from` and `to` are the weights, in kg, that fall in the healthy range. */
export function bmi(kg: number | null, cm: number | null) {
  if (!kg || !cm || kg < 2 || kg > 700 || cm < 40 || cm > 280) return null;
  const m2 = (cm / 100) ** 2, value = kg / m2;
  return { value, range: value < 18.5 ? 'Underweight' : value < 25 ? 'Healthy weight' : value < 30 ? 'Overweight' : 'Obesity', from: 18.5 * m2, to: 24.9 * m2 };
}

/** The shape of a picture in the smallest whole numbers, or as 2.39:1 when those would be large. */
export function shape(w: number | null, h: number | null): string | null {
  if (!w || !h || w < 0 || h < 0) return null;
  let a = w, b = h;
  if (Number.isInteger(w) && Number.isInteger(h)) { while (b) [a, b] = [b, a % b]; if (w / a <= 50 && h / a <= 50) return `${w / a}:${h / a}`; }
  return w >= h ? `${+(w / h).toFixed(2)}:1` : `1:${+(h / w).toFixed(2)}`;
}
/** The other side of a picture with the same shape. */
export const sameShape = (w: number | null, h: number | null, known: number | null, which: 'w' | 'h') => (!w || !h || !known || w < 0 || h < 0 || known < 0 ? null : which === 'w' ? (known * h) / w : (known * w) / h);
