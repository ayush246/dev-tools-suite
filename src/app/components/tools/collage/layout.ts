/** Where each photo goes, in parts of the whole (0 to 1). */
export interface Cell { x: number; y: number; w: number; h: number }
export interface Layout { id: string; label: string; cells: Cell[] }
export const MAX = 12;

const r = (x: number, y: number, w: number, h: number): Cell => ({ x, y, w, h });
const turn = (c: Cell[]) => c.map(k => r(k.y, k.x, k.h, k.w));
/** Rows as even as they can be: 7 in 3 rows is 2, 2, 3. */
function rows(n: number, count: number, x = 0, y = 0, w = 1, h = 1): Cell[] {
  const out: Cell[] = [];
  for (let i = 0, used = 0; i < count; i++) {
    const k = Math.floor(((i + 1) * n) / count) - used;
    for (let j = 0; j < k; j++) out.push(r(x + (w * j) / k, y + (h * i) / count, w / k, h / count));
    used += k;
  }
  return out;
}

export function layouts(n: number): Layout[] {
  if (n < 1) return [];
  if (n === 1) return [{ id: 'grid', label: 'One photo', cells: [r(0, 0, 1, 1)] }];
  const side = Math.round(Math.sqrt(n)), rest = n - 1, lines = Math.ceil(rest / (rest > 4 ? 2 : 1)), big = rest > 4 ? 0.5 : 0.64;
  const left = [r(0, 0, big, 1), ...rows(rest, lines, big, 0, 1 - big, 1)];
  const all: Layout[] = [
    { id: 'grid', label: 'Even rows', cells: rows(n, side) },
    { id: 'columns', label: 'Even columns', cells: turn(rows(n, side)) },
    { id: 'left', label: 'Large on the left', cells: left },
    { id: 'top', label: 'Large on top', cells: turn(left) },
    { id: 'right', label: 'Large on the right', cells: left.map(c => r(1 - c.x - c.w, c.y, c.w, c.h)) },
    { id: 'row', label: 'Side by side', cells: rows(n, 1) },
    { id: 'stack', label: 'One under the other', cells: rows(n, n) },
  ];
  const seen = new Set<string>();
  return all.filter(l => { const k = l.cells.map(c => [c.x, c.y, c.w, c.h].map(v => v.toFixed(3)).join()).sort().join('|'); return !seen.has(k) && !!seen.add(k); });
}

/** In pixels, with the gap around and between the photos. */
export function place(cells: readonly Cell[], w: number, h: number, gap: number): Cell[] {
  const iw = w - gap, ih = h - gap;
  return cells.map(c => r(gap + c.x * iw, gap + c.y * ih, Math.max(1, c.w * iw - gap), Math.max(1, c.h * ih - gap)));
}

/** Which part of a photo shows: always fills the cell. `dx` and `dy` run from -1 to 1, `zoom` from 1. */
export function crop(pw: number, ph: number, cw: number, ch: number, zoom: number, dx: number, dy: number): Cell {
  const k = Math.max(cw / pw, ch / ph) * zoom, w = cw / k, h = ch / k;
  return r(((pw - w) / 2) * (1 + dx), ((ph - h) / 2) * (1 + dy), w, h);
}
