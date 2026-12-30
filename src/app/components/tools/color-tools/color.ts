/** Color codes, palettes and contrast. Everything works on plain sRGB colors with parts from 0 to 255. */
import { hex2 } from '../../../lib/bytes';
export type Rgb = [number, number, number];

const clamp = (n: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n));
const round = (c: number[]): Rgb => c.map(x => Math.round(clamp(x, 0, 255))) as Rgb;

/** Reads hex, rgb(), hsl(), hsb()/hsv(), cmyk() and oklch(); also bare "76, 102, 245". Null when it's something else. */
export function parse(input: string): Rgb | null {
  const s = input.trim().toLowerCase().replace(/;$/, '');
  let k = /^#?([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2}|[0-9a-f])?$/.exec(s);
  if (k && [3, 4, 6, 8].includes(s.replace('#', '').length)) {
    const h = s.replace('#', ''), full = h.length < 6 ? [...h.slice(0, 3)].map(c => c + c).join('') : h.slice(0, 6);
    return [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16)) as Rgb;
  }
  k = /^([a-z]*)\s*\(?([^()]*)\)?$/.exec(s);
  const parts = k?.[2].split('/')[0].match(/-?[\d.]+%?/g) ?? [];
  const n = parts.map(parseFloat), pct = (i: number) => parts[i].endsWith('%');
  if (!k || n.some(Number.isNaN)) return null;
  const frac = (i: number) => clamp(n[i] / 100);
  switch (k[1]) {
    case '': case 'rgb': case 'rgba': return n.length < 3 || (!k[1] && (n.length !== 3 || n.some(x => x > 255))) ? null : round([0, 1, 2].map(i => (pct(i) ? n[i] * 2.55 : n[i])));
    case 'hsl': case 'hsla': return n.length < 3 ? null : fromHsl(n[0], frac(1), frac(2));
    case 'hsb': case 'hsv': { if (n.length < 3) return null; const v = frac(2), l = v * (1 - frac(1) / 2); return fromHsl(n[0], l && l < 1 ? (v - l) / Math.min(l, 1 - l) : 0, l); }
    case 'cmyk': return n.length < 4 ? null : round([0, 1, 2].map(i => 255 * (1 - frac(i)) * (1 - frac(3))));
    case 'oklch': return n.length < 3 ? null : fromOklch(pct(0) ? n[0] / 100 : n[0], pct(1) ? n[1] * 0.004 : n[1], n[2]);
    default: return null;
  }
}

export const hex = (c: Rgb) => '#' + c.map(hex2).join('');

function fromHsl(h: number, s: number, l: number): Rgb {
  const a = s * Math.min(l, 1 - l), f = (n: number) => { const k = (((n + h / 30) % 12) + 12) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return round([f(0) * 255, f(8) * 255, f(4) * 255]);
}
/** Hue 0–360; the rest 0–1. */
export function hsl([r, g, b]: Rgb): [number, number, number] {
  const [x, y, z] = [r / 255, g / 255, b / 255], max = Math.max(x, y, z), min = Math.min(x, y, z), d = max - min, l = (max + min) / 2;
  const h = !d ? 0 : max === x ? ((y - z) / d + 6) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
  return [h * 60, d ? d / (1 - Math.abs(2 * l - 1)) : 0, l];
}

const linear = (x: number) => ((x /= 255) <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const gamma = (x: number) => 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);

/** Lightness 0–1, colorfulness, hue 0–360. Equal steps here also look equal to the eye. */
export function oklch(c: Rgb): [number, number, number] {
  const [r, g, b] = c.map(linear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, z = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s, C = Math.hypot(a, z);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, C, C < 0.0002 ? 0 : ((Math.atan2(z, a) * 180) / Math.PI + 360) % 360];
}
function oklchLinear(L: number, C: number, h: number): number[] {
  const a = C * Math.cos((h * Math.PI) / 180), b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}
/** Colors a screen can't show are made less colorful until it can, so the hue stays the same. */
export function fromOklch(L: number, C: number, h: number): Rgb {
  const ok = (c: number) => oklchLinear(L, c, h).every(x => x > -0.0005 && x < 1.0005);
  let lo = 0, hi = C;
  if (ok(C)) lo = C; else for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; }
  return round(oklchLinear(clamp(L), lo, h).map(x => gamma(clamp(x))));
}

const p = (x: number) => Math.round(x * 100);
/** The same color in every common way of writing it. */
export function codes(c: Rgb): { name: string; code: string; use: string }[] {
  const [h, s, l] = hsl(c), v = Math.max(...c) / 255, sv = v ? 1 - Math.min(...c) / 255 / v : 0, [L, C, H] = oklch(c);
  const k = 1 - v, ink = c.map(x => (v ? (v - x / 255) / v : 0));
  return [
    { name: 'HEX', code: hex(c), use: 'Websites and most apps' },
    { name: 'RGB', code: `rgb(${c.join(', ')})`, use: 'Screens, Word and PowerPoint' },
    { name: 'HSL', code: `hsl(${Math.round(h) % 360}, ${p(s)}%, ${p(l)}%)`, use: 'Web design' },
    { name: 'HSB', code: `hsb(${Math.round(h) % 360}, ${p(sv)}%, ${p(v)}%)`, use: 'Photoshop and Figma' },
    { name: 'CMYK', code: `cmyk(${ink.map(x => p(x) + '%').join(', ')}, ${p(k)}%)`, use: 'Print, as a rough guide' },
    { name: 'OKLCH', code: `oklch(${(L * 100).toFixed(1)}% ${C.toFixed(3)} ${H.toFixed(1)})`, use: 'Modern CSS' },
  ];
}

const luminance = (c: Rgb) => { const [r, g, b] = c.map(linear); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** 1 (the same) to 21 (black on white), as in the WCAG accessibility rules. */
export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
/** The closest lighter or darker version of `text` that reads well on `back`; null if none does. */
export function readable(text: Rgb, back: Rgb, need = 4.5): Rgb | null {
  if (contrast(text, back) >= need) return text;
  const [L, C, h] = oklch(text);
  for (let d = 0.005; d <= 1; d += 0.005) for (const l of [L - d, L + d]) {
    if (l < 0 || l > 1) continue;
    const c = fromOklch(l, C, h);
    if (contrast(c, back) >= need) return c;
  }
  return null;
}
export const inkOn = (c: Rgb) => (contrast(c, [255, 255, 255]) >= contrast(c, [0, 0, 0]) ? '#ffffff' : '#000000');

export interface Palette { name: string; about: string; colors: Rgb[] }
export function palettes(c: Rgb): Palette[] {
  const [L, C, h] = oklch(c), turn = (d: number) => fromOklch(L, C, h + d);
  // Light to dark, a little less colorful at both ends.
  const steps = [0.97, 0.93, 0.87, 0.79, 0.7, 0.61, 0.52, 0.43, 0.34, 0.26];
  const shades = steps.map(l => fromOklch(l, C * (l > 0.9 ? 0.35 : l > 0.85 ? 0.6 : l < 0.3 ? 0.7 : 1), h));
  const all: Palette[] = [{ name: 'Light to dark', about: 'For backgrounds, buttons and text of one brand color', colors: shades }];
  // Grays have no hue to turn.
  if (C < 0.02) return all;
  return [...all,
    { name: 'Neighbors', about: 'Calm; they sit next to each other', colors: [turn(-40), turn(-20), c, turn(20), turn(40)] },
    { name: 'Opposites', about: 'Strong; good for one thing that must stand out', colors: [c, turn(180)] },
    { name: 'Soft opposites', about: 'Lively, but less harsh', colors: [c, turn(150), turn(210)] },
    { name: 'Three apart', about: 'Colorful and balanced', colors: [c, turn(120), turn(240)] },
    { name: 'Four apart', about: 'For charts and groups', colors: [c, turn(90), turn(180), turn(270)] },
  ];
}

/** The main colors in a picture, most common first. `px` = red, green, blue, alpha for every pixel. */
export function mainColors(px: Uint8ClampedArray, count = 8): { color: Rgb; share: number }[] {
  const bins = new Map<number, [number, number, number, number]>();
  let total = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    const key = ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4), b = bins.get(key) ?? [0, 0, 0, 0];
    b[0] += px[i]; b[1] += px[i + 1]; b[2] += px[i + 2]; b[3]++; total++;
    bins.set(key, b);
  }
  // Join colors that look alike into the more common one, more boldly until few enough are left.
  let groups: { n: number; sum: number[] }[] = [...bins.values()].map(b => ({ n: b[3], sum: b }));
  for (let near = 0.03; ; near += 0.02) {
    groups.sort((a, b) => b.n - a.n);
    const kept: { n: number; sum: number[]; lab: number[] }[] = [];
    for (const g of groups) {
      const [L, C, h] = oklch(round(g.sum.slice(0, 3).map(x => x / g.n))), lab = [L, C * Math.cos((h * Math.PI) / 180), C * Math.sin((h * Math.PI) / 180)];
      const home = kept.find(k => Math.hypot(k.lab[0] - lab[0], k.lab[1] - lab[1], k.lab[2] - lab[2]) < near);
      if (home) { home.n += g.n; home.sum = home.sum.map((x, i) => x + g.sum[i]); } else kept.push({ n: g.n, sum: g.sum, lab });
    }
    groups = kept;
    const real = groups.filter(g => g.n / total > 0.004);
    if (real.length <= count || near > 0.5) return real.sort((a, b) => b.n - a.n).slice(0, count).map(g => ({ color: round(g.sum.slice(0, 3).map(x => x / g.n)), share: g.n / total }));
  }
}
