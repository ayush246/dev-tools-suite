/**
 * Chart & Report Maker: turns rows into totals and draws them on a canvas. The same drawing code
 * makes the preview and the saved picture, so they always look alike.
 */
import { Cell, Table, date, isBlank, num, text } from '../shared/table';
import { LOCALE } from '../../../lib/locale';

/** Lakh and crore only where people use them. */
const INDIAN = /-IN$/i.test(LOCALE);

export type ChartType = 'column' | 'bar' | 'line' | 'donut' | 'number' | 'table';
export type Calc = 'sum' | 'avg' | 'count' | 'distinct' | 'min' | 'max';
export type Per = 'day' | 'month' | 'year';
export interface Spec { id: number; title: string; type: ChartType; by: number; per: Per; split: number; value: number; calc: Calc; top: number; wide: boolean }
export interface Series { name: string; values: (number | null)[] }
export interface Data { labels: string[]; series: Series[]; total: number | null; folded: number; skipped: number }

export const TYPES: { id: ChartType; label: string; icon: string }[] = [
  { id: 'column', label: 'Columns', icon: 'bar_chart' }, { id: 'bar', label: 'Bars', icon: 'align_horizontal_left' }, { id: 'line', label: 'Line', icon: 'show_chart' },
  { id: 'donut', label: 'Donut', icon: 'donut_large' }, { id: 'number', label: 'One number', icon: 'looks_one' }, { id: 'table', label: 'Table', icon: 'table' },
];
export const CALCS: { id: Calc; label: string }[] = [
  { id: 'sum', label: 'Total' }, { id: 'avg', label: 'Average' }, { id: 'count', label: 'Number of rows' }, { id: 'distinct', label: 'Number of different values' }, { id: 'max', label: 'Highest' }, { id: 'min', label: 'Lowest' },
];
/** Validated for colour-blind readers on white; the order matters and is never recycled. */
export const COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const REST = '#9a9a9a', INK = '#191919', SOFT = '#666666', GRID = '#e6e6e6', PAPER = '#ffffff';
export const FONT = '"Inter Variable", Arial, sans-serif';
const BLANK = '(blank)', OTHER = 'Everything else';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dateLabel = (k: string, per: Per) => (per === 'year' ? k : per === 'month' ? `${MON[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}` : `${+k.slice(8, 10)} ${MON[+k.slice(5, 7) - 1]} ${k.slice(2, 4)}`);

/** Fill the gaps so a month or day with nothing shows as zero, not as if it didn't exist. */
function run(keys: string[], per: Per): string[] {
  const first = keys[0], last = keys[keys.length - 1], out: string[] = [];
  if (!first) return keys;
  for (let d = new Date(first.padEnd(10, '-01')), i = 0; i < 800; i++) {
    const k = d.toISOString().slice(0, per === 'year' ? 4 : per === 'month' ? 7 : 10);
    if (k > last) return out;
    out.push(k);
    if (per === 'day') d.setUTCDate(d.getUTCDate() + 1); else if (per === 'month') d.setUTCMonth(d.getUTCMonth() + 1); else d.setUTCFullYear(d.getUTCFullYear() + 1);
  }
  return keys;
}

function work(vals: Cell[], calc: Calc): number | null {
  if (calc === 'count') return vals.length;
  if (calc === 'distinct') return new Set(vals.filter(v => !isBlank(v)).map(v => text(v).toLowerCase())).size;
  let n = 0, s = 0, lo = Infinity, hi = -Infinity;
  for (const v of vals) { const x = num(v); if (x == null || Number.isNaN(x)) continue; n++; s += x; if (x < lo) lo = x; if (x > hi) hi = x; }
  return !n ? null : calc === 'sum' ? s : calc === 'avg' ? s / n : calc === 'min' ? lo : hi;
}

export interface Filter { col: number; values: string[] }
export const label = (c: Cell) => text(c) || BLANK;

export function aggregate(t: Table, s: Spec, f: Filter | null): Data {
  const rows = f && f.values.length ? t.rows.filter(r => f.values.includes(label(r[f.col]))) : t.rows;
  const val = (r: Cell[]) => (s.value < 0 ? 1 : r[s.value]), calc: Calc = s.value < 0 && s.calc !== 'count' ? 'count' : s.calc;
  const skipped = ['sum', 'avg', 'min', 'max'].includes(calc) ? rows.filter(r => { const n = num(val(r) as Cell); return n != null && Number.isNaN(n); }).length : 0;
  const total = work(rows.map(val), calc);
  if (s.type === 'number' || s.by < 0) return { labels: [''], series: [{ name: '', values: [total] }], total, folded: 0, skipped };
  const time = t.types[s.by] === 'date';
  const key = (r: Cell[]) => { if (!time) return label(r[s.by]); const d = date(r[s.by]); return d ? d.slice(0, s.per === 'year' ? 4 : s.per === 'month' ? 7 : 10) : BLANK; };
  const groups = new Map<string, Cell[][]>();
  for (const r of rows) { const k = key(r); (groups.get(k) ?? groups.set(k, []).get(k)!).push(r); }
  let keys: string[], folded = 0;
  if (time) { groups.delete(BLANK); keys = run([...groups.keys()].sort(), s.per); }
  else {
    const size = new Map([...groups].map(([k, g]) => [k, work(g.map(val), calc) ?? 0]));
    keys = [...groups.keys()].sort((a, b) => size.get(b)! - size.get(a)! || (a < b ? -1 : 1));
    const max = s.type === 'donut' ? Math.min(s.top, 6) : s.type === 'table' ? 1000 : s.top;
    if (keys.length > max) {
      const rest = keys.slice(max);
      folded = rest.length; keys = keys.slice(0, max);
      // Averages, highs and lows are worked out again from the rows, not from the group results.
      groups.set(OTHER, rest.flatMap(k => groups.get(k)!)); keys.push(OTHER);
    }
  }
  const zero = (g: Cell[][] | undefined, c: Calc) => (g?.length ? work(g.map(val), c) : c === 'avg' || c === 'min' || c === 'max' ? null : 0);
  let series: Series[];
  if (s.split >= 0 && s.type !== 'donut') {
    const n = new Map<string, number>();
    for (const r of rows) { const k = label(r[s.split]); n.set(k, (n.get(k) ?? 0) + 1); }
    const names = [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(x => x[0]), shown = names.length > 5 ? names.slice(0, 4) : names, has = new Set(shown);
    if (names.length > 5) shown.push(OTHER);
    series = shown.map(name => ({ name, values: keys.map(k => zero(groups.get(k)?.filter(r => { const l = label(r[s.split]); return name === OTHER && !has.has(l) || l === name; }), calc)) }));
  } else series = [{ name: '', values: keys.map(k => zero(groups.get(k), calc)) }];
  return { labels: time ? keys.map(k => dateLabel(k, s.per)) : keys, series, total, folded, skipped };
}

export function fmt(n: number | null, short = false): string {
  if (n == null) return '–';
  const a = Math.abs(n);
  if (short && a >= 1e4) { const [d, u] = INDIAN && a >= 1e7 ? [1e7, 'Cr'] : INDIAN && a >= 1e5 ? [1e5, 'L'] : a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : [1e3, 'K']; return (n / d).toLocaleString(LOCALE, { maximumFractionDigits: a / d >= 100 ? 0 : 1 }) + u; }
  return n.toLocaleString(LOCALE, { maximumFractionDigits: a >= 1000 ? 0 : 2 });
}

// ── Drawing ────────────────────────────────────────────────────────────────

/** Something the pointer can rest on. */
export interface Mark { x: number; y: number; w: number; h: number; tip: string }
type Ctx = CanvasRenderingContext2D;
const font = (c: Ctx, size: number, weight = 400) => { c.font = `${weight} ${size}px ${FONT}`; };
export function cut(c: Ctx, s: string, max: number): string {
  if (c.measureText(s).width <= max) return s;
  let n = s.length;
  while (n > 1 && c.measureText(s.slice(0, n).trimEnd() + '…').width > max) n--;
  return s.slice(0, n).trimEnd() + '…';
}
function ticks(lo: number, hi: number, n = 4): number[] {
  if (lo === hi) hi = lo + 1;
  const raw = (hi - lo) / n, p = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 2.5, 5, 10].map(m => m * p).find(m => m >= raw - 1e-9)!;
  const out: number[] = [];
  for (let v = Math.floor(lo / step + 1e-9) * step; ; v += step) { out.push(Math.round(v / step) * step); if (v >= hi - 1e-9 * step) break; }
  return out;
}
const color = (name: string, i: number) => (name === OTHER ? REST : COLORS[i % COLORS.length]);

/** A bar with a square foot on the baseline and a rounded far end. */
function bar(c: Ctx, x: number, y: number, w: number, h: number, side: 'up' | 'down' | 'right' | 'left') {
  const r = Math.min(4, w / 2, h / 2), k = { up: [r, r, 0, 0], down: [0, 0, r, r], right: [0, r, r, 0], left: [r, 0, 0, r] }[side];
  c.beginPath(); c.roundRect(x, y, w, h, k); c.fill();
}

export const heightOf = (s: Spec, d: Data) => (s.type === 'number' ? 104 : s.type === 'bar' ? Math.max(200, 86 + d.labels.length * Math.max(26, d.series.length * 14 + 12)) : s.type === 'table' ? 76 + Math.min(d.labels.length, 15) * 26 + (d.labels.length > 15 ? 24 : 0) : 320);

export function draw(c: Ctx, x: number, y: number, w: number, h: number, s: Spec, d: Data, name: string): Mark[] {
  const marks: Mark[] = [], tip = (l: string, sr: Series, v: number | null) => [l, sr.name].filter(Boolean).join(' · ') + `\n${fmt(v)}`;
  c.save();
  c.textBaseline = 'alphabetic'; c.textAlign = 'left';
  c.fillStyle = INK; font(c, 16, 500); c.fillText(cut(c, s.title || name, w), x, y + 16);
  let top = y + 32;
  if (s.type === 'number') {
    font(c, 40, 700); c.fillText(cut(c, fmt(d.total), w), x, y + 78);
    if (s.title) { font(c, 12); c.fillStyle = SOFT; c.fillText(cut(c, name, w), x, y + 102); }
    c.restore(); return marks;
  }
  if (!d.labels.length) { font(c, 14); c.fillStyle = SOFT; c.fillText('Nothing to show', x, top + 24); c.restore(); return marks; }
  if (d.series.length > 1 && s.type !== 'table') {
    let lx = x; font(c, 12);
    for (const [i, sr] of d.series.entries()) {
      const t = cut(c, sr.name, 140), tw = c.measureText(t).width;
      if (lx + tw + 18 > x + w && lx > x) { lx = x; top += 18; }
      c.fillStyle = color(sr.name, i); c.beginPath(); c.arc(lx + 5, top + 4, 5, 0, 7); c.fill();
      c.fillStyle = SOFT; c.fillText(t, lx + 15, top + 8); lx += tw + 32;
    }
    top += 24;
  }
  const all = d.series.flatMap(q => q.values).filter((v): v is number => v != null);
  const bottom = y + h;

  if (s.type === 'table') {
    const cols = d.series.length, first = Math.min(w * 0.45, 260), cw = (w - first) / cols;
    font(c, 12, 500); c.fillStyle = SOFT;
    d.series.forEach((q, i) => { c.textAlign = 'right'; c.fillText(cut(c, q.name || name, cw - 8), x + first + cw * (i + 1), top + 8); });
    d.labels.slice(0, 15).forEach((l, r) => {
      const ly = top + 34 + r * 26;
      c.fillStyle = GRID; c.fillRect(x, ly - 18, w, 1);
      c.fillStyle = INK; c.textAlign = 'left'; font(c, 14); c.fillText(cut(c, l, first - 8), x, ly);
      c.textAlign = 'right';
      d.series.forEach((q, i) => c.fillText(fmt(q.values[r]), x + first + cw * (i + 1), ly));
    });
    if (d.labels.length > 15) { c.textAlign = 'left'; font(c, 12); c.fillStyle = SOFT; c.fillText(`and ${d.labels.length - 15} more rows`, x, top + 34 + 15 * 26); }
  } else if (s.type === 'donut') {
    const v = d.series[0].values.map(n => Math.max(0, n ?? 0)), sum = v.reduce((a, b) => a + b, 0) || 1;
    const R = Math.min((bottom - top) / 2 - 4, w * 0.24, 116), cx = x + R + 4, cy = top + (bottom - top) / 2;
    let a = -Math.PI / 2;
    v.forEach((n, i) => {
      const b = a + (n / sum) * Math.PI * 2;
      if (n > 0) {
        c.fillStyle = color(d.labels[i], i); c.beginPath(); c.arc(cx, cy, R, a, b); c.arc(cx, cy, R * 0.6, b, a, true); c.closePath(); c.fill();
        if (v.filter(Boolean).length > 1) { c.strokeStyle = PAPER; c.lineWidth = 2; c.stroke(); }
      }
      a = b;
    });
    c.textAlign = 'center'; c.fillStyle = INK; font(c, 20, 700); c.fillText(fmt(d.total, true), cx, cy + 7);
    const lx = cx + R + 28, lh = Math.min(30, (bottom - top) / v.length), ly = cy - (lh * v.length) / 2;
    v.forEach((n, i) => {
      const yy = ly + lh * i + lh / 2;
      c.fillStyle = color(d.labels[i], i); c.beginPath(); c.arc(lx + 5, yy, 5, 0, 7); c.fill();
      c.textAlign = 'right'; c.fillStyle = INK; font(c, 14, 500); const pct = `${Math.round((n / sum) * 1000) / 10}%`; c.fillText(pct, x + w, yy + 5);
      c.textAlign = 'left'; font(c, 14); c.fillText(cut(c, d.labels[i], x + w - lx - 80), lx + 16, yy + 5);
      marks.push({ x: lx, y: yy - lh / 2, w: x + w - lx, h: lh, tip: `${d.labels[i]}\n${fmt(d.series[0].values[i])} (${pct})` });
    });
  } else if (s.type === 'bar') {
    font(c, 12);
    const lw = Math.min(w * 0.36, Math.max(...d.labels.map(l => c.measureText(l).width)) + 10), hi = Math.max(0, ...all), lo = Math.min(0, ...all), room = 56;
    const pw = w - lw - room - (lo < 0 ? room : 0), X = (v: number) => x + lw + (lo < 0 ? room : 0) + ((v - lo) / (hi - lo || 1)) * pw;
    const band = (bottom - top) / d.labels.length, th = Math.min(24, (band - 8 - (d.series.length - 1) * 2) / d.series.length), used = th * d.series.length + 2 * (d.series.length - 1);
    d.labels.forEach((l, i) => {
      const by = top + band * i + (band - used) / 2;
      c.fillStyle = INK; font(c, 12); c.textAlign = 'right'; c.fillText(cut(c, l, lw - 10), x + lw - 8, by + used / 2 + 4);
      d.series.forEach((q, k) => {
        const v = q.values[i], yy = by + k * (th + 2);
        if (v != null) {
          c.fillStyle = l === OTHER ? REST : color(q.name, k); const a = X(0), b = X(v);
          if (Math.abs(b - a) >= 0.5) bar(c, Math.min(a, b), yy, Math.abs(b - a), th, v >= 0 ? 'right' : 'left');
          if (d.series.length === 1 || th >= 12) { c.fillStyle = INK; c.textAlign = v >= 0 ? 'left' : 'right'; font(c, 12, 500); c.fillText(fmt(v, true), b + (v >= 0 ? 6 : -6), yy + th / 2 + 4); }
        }
        marks.push({ x: x + lw, y: yy - 1, w: w - lw, h: th + 2, tip: tip(l, q, v) });
      });
    });
    c.fillStyle = '#bdbdbd'; c.fillRect(X(0) - 0.5, top, 1, bottom - top);
  } else {
    const line = s.type === 'line', tk = ticks(Math.min(0, ...all), Math.max(0, ...all));
    font(c, 12);
    const tw = Math.max(...tk.map(t => c.measureText(fmt(t, true)).width)) + 10, px = x + tw, pw = w - tw - (line ? 14 : 0), base = bottom - 26, pt = top + 12;
    const Y = (v: number) => base - ((v - tk[0]) / (tk[tk.length - 1] - tk[0])) * (base - pt);
    for (const t of tk) { c.fillStyle = t === 0 ? '#bdbdbd' : GRID; c.fillRect(px, Math.round(Y(t)), w - tw, 1); c.fillStyle = SOFT; c.textAlign = 'right'; c.fillText(fmt(t, true), px - 8, Y(t) + 4); }
    const n = d.labels.length, band = pw / n, mid = (i: number) => px + band * (i + 0.5);
    // Show as many labels as fit without touching.
    const widest = Math.min(110, Math.max(...d.labels.map(l => c.measureText(l).width))), each = Math.max(1, Math.ceil((widest + 12) / band)), whole = band - 6;
    c.textAlign = 'center'; c.fillStyle = SOFT;
    d.labels.forEach((l, i) => { if (line || each <= 2 || n > 14 ? i % each === 0 : true) c.fillText(cut(c, l, line || n > 14 ? 110 : Math.max(whole, 24)), mid(i), bottom - 6); });
    if (line) {
      d.series.forEach((q, k) => {
        c.strokeStyle = color(q.name, k); c.lineWidth = 2; c.lineJoin = c.lineCap = 'round'; c.beginPath();
        let pen = false;
        q.values.forEach((v, i) => { if (v == null) { pen = false; return; } if (pen) c.lineTo(mid(i), Y(v)); else c.moveTo(mid(i), Y(v)); pen = true; });
        c.stroke();
        if (n <= 31) q.values.forEach((v, i) => { if (v == null) return; c.fillStyle = PAPER; c.beginPath(); c.arc(mid(i), Y(v), 6, 0, 7); c.fill(); c.fillStyle = color(q.name, k); c.beginPath(); c.arc(mid(i), Y(v), 4, 0, 7); c.fill(); });
      });
      if (d.series.length === 1) {
        // Name only the last value and the peak; the axis covers the rest.
        const v = d.series[0].values, last = v.length - 1, peak = v.reduce<number>((b, q, i) => ((q ?? -Infinity) > (v[b] ?? -Infinity) ? i : b), 0);
        font(c, 12, 500); c.fillStyle = INK;
        for (const i of new Set([peak, last])) if (v[i] != null && (i === peak || Math.abs(mid(i) - mid(peak)) > 48)) c.fillText(fmt(v[i], true), Math.min(mid(i), x + w - 18), Y(v[i]!) - 11);
      }
      d.labels.forEach((l, i) => marks.push({ x: mid(i) - band / 2, y: pt, w: band, h: base - pt, tip: l + '\n' + d.series.map(q => (q.name ? q.name + ': ' : '') + fmt(q.values[i])).join('\n') }));
    } else {
      const k = d.series.length, th = Math.max(1, Math.min(24, (band * 0.8 - 2 * (k - 1)) / k)), used = th * k + 2 * (k - 1);
      font(c, 12, 500);
      const fits = k === 1 && Math.max(...all.map(v => c.measureText(fmt(v, true)).width)) + 6 < band;
      d.labels.forEach((l, i) => d.series.forEach((q, j) => {
        const v = q.values[i], bx = mid(i) - used / 2 + j * (th + 2);
        if (v != null) {
          c.fillStyle = l === OTHER ? REST : color(q.name, j);
          const hh = Math.abs(Y(v) - Y(0)); if (hh >= 0.5) bar(c, bx, Math.min(Y(v), Y(0)), th, hh, v >= 0 ? 'up' : 'down');
          if (fits) { c.fillStyle = INK; c.fillText(fmt(v, true), mid(i), v >= 0 ? Y(v) - 6 : Y(v) + 15); }
        }
        marks.push({ x: k === 1 ? mid(i) - band / 2 : bx - 1, y: pt, w: k === 1 ? band : th + 2, h: base - pt, tip: tip(l, q, v) });
      }));
    }
  }
  c.restore();
  return marks;
}

/** Numbers that name something, so adding them up means nothing. */
export const isCode = (h: string) => /\b(id|no|number|phone|mobile|pin|code|row|sr|s no|year|rating)\b/i.test(h);

/** First charts for a new file: a headline number, a trend if there are dates, and the biggest groups. */
export function suggest(t: Table): Omit<Spec, 'id'>[] {
  const D = t.types.indexOf('date');
  const V = t.heads.map((h, c) => ({ h, c })).filter(x => t.types[x.c] === 'number' && !isCode(x.h)).sort((a, b) => Number(/amount|total|revenue|sales|value|price|cost/i.test(b.h)) - Number(/amount|total|revenue|sales|value|price|cost/i.test(a.h)))[0]?.c ?? -1;
  const cats = t.heads.map((_, c) => ({ c, n: t.types[c] === 'text' ? new Set(t.rows.map(r => label(r[c]))).size : 0 })).filter(x => x.n > 1 && x.n <= Math.max(12, t.rows.length * 0.5)).sort((a, b) => a.n - b.n);
  const calc: Calc = V < 0 ? 'count' : 'sum', base = { title: '', per: 'month' as Per, split: -1, value: V, calc, top: 10, wide: false };
  const out: Omit<Spec, 'id'>[] = [{ ...base, type: 'number', by: -1 }, { ...base, type: 'number', by: -1, value: -1, calc: 'count' }];
  if (V < 0) out.shift();
  if (D >= 0) {
    const m = new Set(t.rows.map(r => date(r[D])?.slice(0, 7)).filter(Boolean)).size;
    out.push({ ...base, type: 'line', by: D, per: m > 1 ? 'month' : 'day', wide: true });
  }
  for (const [i, x] of cats.slice(0, 2).entries()) out.push({ ...base, type: x.n <= 5 && !i ? 'donut' : 'bar', by: x.c });
  return out;
}

export function nameOf(t: Table, s: Spec): string {
  const v = s.value < 0 || s.calc === 'count' ? 'Number of rows' : s.calc === 'sum' ? `Total ${low(t.heads[s.value])}` : s.calc === 'avg' ? `Average ${low(t.heads[s.value])}` : s.calc === 'distinct' ? `Different ${low(t.heads[s.value])}` : `${s.calc === 'max' ? 'Highest' : 'Lowest'} ${low(t.heads[s.value])}`;
  if (s.type === 'number' || s.by < 0) return v;
  return `${v} by ${t.types[s.by] === 'date' ? s.per : low(t.heads[s.by])}${s.split >= 0 && s.type !== 'donut' ? ` and ${low(t.heads[s.split])}` : ''}`;
}
const low = (h: string) => (/^[A-Z][a-z]/.test(h) ? h[0].toLowerCase() + h.slice(1) : h);

export function example(): Cell[][] {
  const out: Cell[][] = [['Date', 'Store', 'Channel', 'Items sold', 'Revenue']], H = ['North', 'South', 'Central'], C = ['Website', 'Marketplace', 'Walk-in', 'Wholesale'];
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let m = 4; m <= 11; m++) for (const [i, h] of H.entries()) for (const [j, c] of C.entries()) {
    const n = Math.round((40 - i * 8) * (1.5 - j * 0.3) * (0.8 + rnd() * 0.5) * (m > 8 ? 1.25 : 1));
    out.push([`2026-${String(m).padStart(2, '0')}-15`, h, c, n, n * (32 + i * 4 + Math.round(rnd() * 6))]);
  }
  return out;
}
