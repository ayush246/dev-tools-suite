/** CSS gradients. */
import { Rgb, fromOklch, hex, oklch } from './color';

export type GradientKind = 'linear' | 'radial' | 'conic';
/** `at` is in percent. */
export interface Stop { color: Rgb; at: number }
export interface Gradient { kind: GradientKind; angle: number; stops: Stop[]; /** Blend in OKLCH, which avoids a grey middle. */ vivid: boolean }

const ordered = (s: readonly Stop[]) => [...s].sort((a, b) => a.at - b.at);

/** Between two colors the short way around the color wheel. */
export function blend(a: Rgb, b: Rgb, t: number): Rgb {
  const [l1, c1, h1] = oklch(a), [l2, c2, h2] = oklch(b);
  // Grey has no hue of its own, so it takes the other one's.
  const from = c1 < 0.02 ? h2 : h1, to = c2 < 0.02 ? h1 : h2, turn = ((to - from + 540) % 360) - 180;
  return fromOklch(l1 + (l2 - l1) * t, c1 + (c2 - c1) * t, (from + turn * t + 360) % 360);
}

/** All the colors that are written out. Vivid ones get steps in between, so that every browser shows the same. */
export function steps(g: Gradient): Stop[] {
  const s = ordered(g.stops);
  return !g.vivid ? s : s.flatMap((a, i) => { const b = s[i + 1]; return b && b.at > a.at ? [a, ...[0.25, 0.5, 0.75].map(t => ({ color: blend(a.color, b.color, t), at: +(a.at + (b.at - a.at) * t).toFixed(1) }))] : [a]; });
}
export function css(g: Gradient): string {
  const list = steps(g).map(s => `${hex(s.color)} ${s.at}%`).join(', ');
  return g.kind === 'linear' ? `linear-gradient(${g.angle}deg, ${list})` : g.kind === 'radial' ? `radial-gradient(circle, ${list})` : `conic-gradient(from ${g.angle}deg, ${list})`;
}
