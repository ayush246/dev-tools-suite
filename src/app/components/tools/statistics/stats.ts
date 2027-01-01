/** Figures about a list of numbers. */
import { readNumber } from '../shared/cell';

export interface Read { values: number[]; pairs: [number, number][] | null; skipped: string[] }

/** Numbers separated by lines, spaces, tabs or semicolons. Two columns also give pairs. "1,234.5" and "3,5" are read as one number each. */
export function read(text: string): Read {
  const rows = text.split(/\r?\n/).filter(r => r.trim()), values: number[] = [], skipped: string[] = [], pairs: [number, number][] = [];
  // "4, 8, 15": commas followed by a space, or many of them, separate.
  const one = rows.length === 1, commas = /,\s/.test(text) || (one && (text.match(/,/g)?.length ?? 0) > 1 && !/^\s*-?\d{1,3}(,\d{3})+(\.\d+)?\s*$/.test(text));
  // A CSV: a heading with a comma, or a comma after decimals.
  const csv = !one && (/^[^\d\t;]+,[^\d\t;]+$/.test(rows[0]) || /\.\d+,|,-/.test(text));
  let two = rows.length > 1;
  for (const r of rows) {
    let cells = r.split(/[\t;]/).map(c => c.trim()).filter(Boolean).flatMap(c => (/^-?[\d.,]+(\s+-?[\d.,]+)+$/.test(c) ? c.split(commas ? /[\s,]+/ : /\s+/) : [c]));
    if (cells.length === 1) cells = r.split(commas ? /[\s,]+/ : /\s+/).filter(Boolean);
    if (csv && cells.length < 3) cells = r.split(',').map(c => c.trim()).filter(Boolean);
    const nums = cells.map(c => readNumber(c));
    if (nums.length === 2 && nums[0] !== null && nums[1] !== null) pairs.push([nums[0], nums[1]]); else if (nums.some(n => n !== null)) two = false;
    nums.forEach((n, i) => (n === null ? skipped.push(cells[i]) : values.push(n)));
  }
  return { values, pairs: two && pairs.length > 1 ? pairs : null, skipped };
}

/** The value a share `p` of the sorted list lies below, as Excel's QUARTILE.INC does it. */
export function quantile(sorted: readonly number[], p: number): number {
  const at = (sorted.length - 1) * p, lo = Math.floor(at);
  return sorted[lo] + (at - lo) * ((sorted[lo + 1] ?? sorted[lo]) - sorted[lo]);
}
/** Adding up without losing the small parts. */
export function sum(a: readonly number[]): number {
  let s = 0, c = 0;
  for (const x of a) { const t = s + x; c += Math.abs(s) >= Math.abs(x) ? s - t + x : x - t + s; s = t; }
  return s + c;
}

export interface Stats {
  n: number; sum: number; mean: number; median: number; modes: number[]; modeCount: number; min: number; max: number; range: number; q1: number; q3: number; iqr: number;
  /** `sd` treats the numbers as a sample, `sdAll` as everything there is. */
  sd: number | null; sdAll: number; variance: number | null; varianceAll: number; outliers: number[]; whiskers: [number, number]; sorted: number[];
}
export function stats(values: readonly number[]): Stats | null {
  const n = values.length;
  if (!n) return null;
  const sorted = [...values].sort((a, b) => a - b), total = sum(values), mean = total / n, squares = sum(values.map(x => (x - mean) ** 2));
  const counts = new Map<number, number>();
  let modeCount = 0;
  for (const x of sorted) { const c = (counts.get(x) ?? 0) + 1; counts.set(x, c); modeCount = Math.max(modeCount, c); }
  const q1 = quantile(sorted, 0.25), q3 = quantile(sorted, 0.75), iqr = q3 - q1, low = q1 - 1.5 * iqr, high = q3 + 1.5 * iqr, inside = sorted.filter(x => x >= low && x <= high);
  return {
    n, sum: total, mean, median: quantile(sorted, 0.5), modeCount, modes: modeCount > 1 ? [...counts].filter(c => c[1] === modeCount).map(c => c[0]) : [], min: sorted[0], max: sorted[n - 1], range: sorted[n - 1] - sorted[0], q1, q3, iqr,
    sd: n > 1 ? Math.sqrt(squares / (n - 1)) : null, sdAll: Math.sqrt(squares / n), variance: n > 1 ? squares / (n - 1) : null, varianceAll: squares / n,
    outliers: sorted.filter(x => x < low || x > high), whiskers: [inside[0] ?? sorted[0], inside[inside.length - 1] ?? sorted[n - 1]], sorted,
  };
}

/** Round steps for an axis: 1, 2 or 5 times a power of ten. */
export function niceStep(span: number, want: number): number {
  const raw = span / Math.max(1, want), p = 10 ** Math.floor(Math.log10(raw)), k = raw / p;
  return (k <= 1 ? 1 : k <= 2 ? 2 : k <= 5 ? 5 : 10) * p;
}
export const tidy = (n: number) => +n.toPrecision(12);
export function ticks(lo: number, hi: number, want: number): number[] {
  if (!(hi > lo)) return [lo];
  const step = niceStep(hi - lo, want), out: number[] = [];
  for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + step * 1e-9 && out.length < 200; i++) out.push(tidy(i * step));
  return out;
}

export interface Bin { from: number; to: number; count: number }
/** Columns with round edges; the last one includes its upper edge. */
export function histogram(sorted: readonly number[]): Bin[] {
  const n = sorted.length;
  if (!n) return [];
  const lo = sorted[0], hi = sorted[n - 1];
  if (lo === hi) return [{ from: lo, to: hi, count: n }];
  // As wide as the middle half suggests (Freedman and Diaconis), so a few far-off numbers don't squeeze the rest into one column.
  const middle = quantile(sorted, 0.75) - quantile(sorted, 0.25), least = Math.max(4, Math.ceil(Math.log2(n) + 1)), want = middle ? ((hi - lo) * Math.cbrt(n)) / (2 * middle) : least;
  const step = niceStep(hi - lo, Math.min(40, Math.max(least, want))), first = Math.floor(lo / step + 1e-9), bins: Bin[] = [];
  for (let i = first; i * step < hi - step * 1e-9 || !bins.length; i++) bins.push({ from: tidy(i * step), to: tidy((i + 1) * step), count: 0 });
  for (const x of sorted) bins[Math.min(bins.length - 1, Math.max(0, Math.floor(x / step + 1e-9) - first))].count++;
  return bins;
}

export interface Line { slope: number; intercept: number; r: number; r2: number }
/** The straight line closest to the points; null when they all share one x. */
export function fitLine(p: readonly [number, number][]): Line | null {
  const n = p.length, mx = sum(p.map(a => a[0])) / n, my = sum(p.map(a => a[1])) / n;
  const xx = sum(p.map(a => (a[0] - mx) ** 2)), yy = sum(p.map(a => (a[1] - my) ** 2)), xy = sum(p.map(a => (a[0] - mx) * (a[1] - my)));
  if (n < 2 || !xx) return null;
  const slope = xy / xx, r = yy ? xy / Math.sqrt(xx * yy) : 0;
  return { slope, intercept: my - slope * mx, r, r2: r * r };
}
export const strength = (r: number) => { const a = Math.abs(r), way = r > 0 ? 'rise together' : 'move in opposite directions'; return a >= 0.9 ? `Very strong: they ${way}` : a >= 0.7 ? `Strong: they ${way}` : a >= 0.4 ? `Moderate: they often ${way}` : a >= 0.2 ? 'Weak' : 'None to speak of'; };
