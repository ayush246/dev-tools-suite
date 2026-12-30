/** Small helpers for numbers and dates. */

/** 7 → "07". */
export const pad2 = (n: number) => String(n).padStart(2, '0');

/** A day in the person's own time zone, as YYYY-MM-DD. */
export const localDay = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** The largest value, or `least`. Math.max(...list) runs out of memory for arguments on lists above about 100,000. */
export function maxOf<T>(list: readonly T[], value: (item: T) => number, least = 0): number {
  let m = least;
  for (const x of list) { const v = value(x); if (v > m) m = v; }
  return m;
}

/** "3 hours ago", "in 2 days". */
export function relative(d: Date | number, now = Date.now()): string {
  const diff = +d - now;
  const abs = Math.abs(diff);
  const units: [number, string][] = [[31_536_000_000, 'year'], [2_592_000_000, 'month'], [86_400_000, 'day'], [3_600_000, 'hour'], [60_000, 'minute'], [1000, 'second']];
  for (const [ms, name] of units) {
    if (abs >= ms) {
      const n = Math.round(abs / ms);
      const s = `${n} ${name}${n === 1 ? '' : 's'}`;
      return diff < 0 ? `${s} ago` : `in ${s}`;
    }
  }
  return 'just now';
}
