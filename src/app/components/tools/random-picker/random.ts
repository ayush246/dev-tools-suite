/** Fair chance: numbers come from the browser's secure random source, without favouring any of them. */

/** A whole number from 0 up to, but not including, `n`. */
export function below(n: number): number {
  const limit = Math.floor(2 ** 32 / n) * n, box = new Uint32Array(1);
  do crypto.getRandomValues(box); while (box[0] >= limit);
  return box[0] % n;
}

export function shuffle<T>(list: readonly T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = below(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** One name per line, or all on one line with commas. */
export function names(text: string): string[] {
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  return lines.length === 1 ? lines[0].split(/[,;\t]/).map(s => s.trim()).filter(Boolean) : lines;
}

/** Shuffled into groups whose sizes differ by one at most. */
export function teams(list: readonly string[], by: 'count' | 'size', n: number): string[][] {
  const groups = Math.min(list.length, Math.max(1, by === 'count' ? n : Math.ceil(list.length / Math.max(1, n))));
  const out: string[][] = Array.from({ length: groups }, () => []);
  shuffle(list).forEach((x, i) => out[i % groups].push(x));
  return out;
}

/** `count` whole numbers from `from` to `to`; null when there aren't enough different ones. */
export function numbers(from: number, to: number, count: number, repeat: boolean): number[] | null {
  const lo = Math.min(from, to), size = Math.abs(to - from) + 1;
  if (!Number.isSafeInteger(lo) || size > 2 ** 32 || count < 1 || (!repeat && count > size)) return null;
  if (repeat) return Array.from({ length: count }, () => lo + below(size));
  const seen = new Set<number>();
  // Picking the last ones by exclusion keeps this quick even when nearly all are wanted.
  for (let j = size - count; j < size; j++) { const t = below(j + 1); seen.add(seen.has(t) ? j : t); }
  return shuffle([...seen]).map(x => lo + x);
}
