import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { injectCopy } from '../../../lib/clipboard.service';
import { saveBlob } from '../../../lib/files';
import { HandoffService } from '../../../lib/handoff.service';
import { LOCALE } from '../../../lib/locale';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { Fn, View, curve, fitHeight, parse, zeros } from './formula';
import { fitLine, histogram, read, stats, strength, ticks } from './stats';

type Job = 'numbers' | 'pairs' | 'graph';
/** Content colours, as the pictures have a white background in both themes. */
const COLORS = ['#257de0', '#e0532b', '#00936f', '#8a4de0', '#b57900', '#d63a7d'];
const W = 720, L = 56, R = 16, T = 16, B = 32;
const START: View = { x0: -10, x1: 10, y0: -7, y1: 7 };

@Component({
  selector: 'app-statistics',
  imports: [ToolHeaderComponent, MatButtonModule, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './statistics.component.scss',
  templateUrl: './statistics.component.html',
})
export class StatisticsComponent {
  readonly JOBS: { id: Job; label: string; about: string; icon: string }[] = [
    { id: 'numbers', label: 'A list of numbers', about: 'Average, median, spread and a chart', icon: 'bar_chart' },
    { id: 'pairs', label: 'Two columns', about: 'Do they move together? With a trend line', icon: 'scatter_plot' },
    { id: 'graph', label: 'Draw a formula', about: 'Graphs of y, such as x² − 4', icon: 'show_chart' },
  ];
  readonly COLORS = COLORS; readonly W = W; readonly L = L; readonly T = T;
  readonly copy = injectCopy();
  readonly job = signal<Job>('numbers');
  readonly list = signal('');
  readonly pairsText = signal('');
  private readonly shot = viewChild<ElementRef<SVGSVGElement>>('shot');

  constructor() { inject(HandoffService).receive('/statistics', h => { if (h.text) { this.job.set('numbers'); this.list.set(h.text); } }); }

  // ── A list of numbers ──
  readonly input = computed(() => read(this.list()));
  readonly s = computed(() => stats(this.input().values));
  readonly hist = computed(() => {
    const s = this.s();
    if (!s || s.n < 2) return null;
    const bins = histogram(s.sorted), top = Math.max(...bins.map(b => b.count)), lo = bins[0].from, hi = bins[bins.length - 1].to, H = 260, span = hi - lo || 1;
    const x = (v: number) => L + ((v - lo) / span) * (W - L - R), y = (n: number) => H - B - (n / top) * (H - B - T);
    return { H, at: x, bins: bins.map(b => ({ ...b, x: lo === hi ? W / 2 - 40 : x(b.from) + 1, w: lo === hi ? 80 : Math.max(1, x(b.to) - x(b.from) - 2), y: y(b.count), h: H - B - y(b.count) })),
      xs: (lo === hi ? [lo] : ticks(lo, hi, 8)).map(v => ({ v: this.fmt(v), x: lo === hi ? W / 2 : x(v) })), ys: [...new Set(ticks(0, top, 6).filter(Number.isInteger))].map(v => ({ v, y: y(v) })) };
  });
  readonly box = computed(() => {
    const s = this.s(), x = this.hist()?.at;
    if (!s || !x || s.n < 5 || !s.range) return null;
    return { lo: x(s.whiskers[0]), hi: x(s.whiskers[1]), q1: x(s.q1), q3: x(s.q3), mid: x(s.median), mean: x(s.mean), out: s.outliers.slice(0, 200).map(x) };
  });
  report(): string {
    const s = this.s()!, rows: [string, number | string | null][] = [['Count', s.n], ['Sum', s.sum], ['Average', s.mean], ['Median', s.median], ['Most common', s.modes.slice(0, 5).map(this.fmt).join(', ') || null], ['Smallest', s.min], ['Largest', s.max], ['Range', s.range], ['First quartile', s.q1], ['Third quartile', s.q3], ['Interquartile range', s.iqr], ['Standard deviation (sample)', s.sd], ['Standard deviation (everyone)', s.sdAll], ['Variance (sample)', s.variance], ['Variance (everyone)', s.varianceAll]];
    return rows.filter(r => r[1] !== null).map(([k, v]) => `${k}\t${typeof v === 'number' ? this.fmt(v) : v}`).join('\n');
  }

  // ── Two columns ──
  readonly two = computed(() => read(this.pairsText()));
  readonly names = computed(() => { const k = this.two().skipped; return k.length === 2 && !/\d/.test(this.pairsText().trimStart().split('\n')[0]) ? k : ['First column', 'Second column']; });
  readonly line = computed(() => { const p = this.two().pairs; return p ? fitLine(p) : null; });
  readonly strength = strength;
  readonly scatter = computed(() => {
    const p = this.two().pairs;
    if (!p) return null;
    const pad = (a: number[]) => { const lo = Math.min(...a), hi = Math.max(...a), d = (hi - lo || Math.abs(hi) || 1) * 0.06; return [lo - d, hi + d]; }, shown = p.slice(0, 5000);
    const [x0, x1] = pad(shown.map(a => a[0])), [y0, y1] = pad(shown.map(a => a[1])), H = 400, x = (v: number) => L + ((v - x0) / (x1 - x0)) * (W - L - R), y = (v: number) => H - B - ((v - y0) / (y1 - y0)) * (H - B - T), l = this.line();
    return { H, dots: shown.map(a => ({ x: x(a[0]), y: y(a[1]) })), xs: ticks(x0, x1, 8).map(v => ({ v: this.fmt(v), at: x(v) })), ys: ticks(y0, y1, 6).map(v => ({ v: this.fmt(v), at: y(v) })), line: l ? { x1: x(x0), y1: y(l.slope * x0 + l.intercept), x2: x(x1), y2: y(l.slope * x1 + l.intercept) } : null };
  });
  equation(l: { slope: number; intercept: number }) { return `y = ${this.brief(l.slope)}x ${l.intercept < 0 ? '−' : '+'} ${this.brief(Math.abs(l.intercept))}`; }
  readonly at = signal('');
  readonly guess = computed(() => { const l = this.line(), n = read(this.at()).values[0]; return l && n !== undefined ? l.slope * n + l.intercept : null; });

  // ── Graphs ──
  readonly H = 460;
  readonly formulas = signal<string[]>(['x^2 - 4']);
  readonly view = signal<View>({ ...START });
  readonly hover = signal<number | null>(null);
  readonly read = computed(() => this.formulas().map((text, i): { text: string; color: string; f: Fn | null; error: string } => {
    if (!text.trim()) return { text, color: COLORS[i], f: null, error: '' };
    try { return { text, color: COLORS[i], f: parse(text), error: '' }; } catch (e) { return { text, color: COLORS[i], f: null, error: (e as Error).message }; }
  }));
  readonly graph = computed(() => {
    const v = this.view(), H = this.H, x = (n: number) => ((n - v.x0) / (v.x1 - v.x0)) * W, y = (n: number) => ((v.y1 - n) / (v.y1 - v.y0)) * H, inside = (n: number, m: number) => Math.min(m, Math.max(0, n));
    return { curves: this.read().filter(r => r.f).map(r => ({ color: r.color, d: curve(r.f!, v, W, H) })), ax: x(0), ay: y(0), lx: inside(x(0) + 4, W - 48), ly: inside(y(0) + 14, H - 6),
      xs: ticks(v.x0, v.x1, 10).map(n => ({ n, v: this.label(n, x(n), W), at: x(n) })), ys: ticks(v.y0, v.y1, 8).map(n => ({ n, v: this.label(n, y(n), H), at: y(n) })) };
  });
  /** Zero is where the axes cross, and a number at the very edge would be cut off. */
  private label(n: number, at: number, size: number) { return n && at > 20 && at < size - 20 ? this.fmt(n) : ''; }
  readonly marks = computed(() => {
    const at = this.hover(), v = this.view();
    if (at === null) return null;
    return { x: ((at - v.x0) / (v.x1 - v.x0)) * W, at, points: this.read().filter(r => r.f).map(r => { const y = r.f!(at); return { color: r.color, y, cy: ((v.y1 - y) / (v.y1 - v.y0)) * this.H }; }) };
  });
  readonly facts = computed(() => {
    const v = this.view(), fs = this.read().filter(r => r.f), out: { text: string; color: string; what: string }[] = [], say = (a: number[]) => a.slice(0, 8).map(this.brief).join(', ') + (a.length > 8 ? ' …' : '');
    for (const r of fs) { const z = zeros(r.f!, v.x0, v.x1); out.push({ color: r.color, text: r.text, what: z.length ? `crosses zero at x = ${say(z)}` : 'doesn\'t cross zero in this view' }); }
    for (let i = 0; i < fs.length; i++) for (let j = i + 1; j < fs.length; j++) { const z = zeros(x => fs[i].f!(x) - fs[j].f!(x), v.x0, v.x1); if (z.length) out.push({ color: fs[j].color, text: `${fs[i].text} and ${fs[j].text}`, what: `meet at x = ${say(z)}` }); }
    return out.slice(0, 12);
  });
  setFormula(i: number, text: string) { this.formulas.update(l => l.map((x, k) => (k === i ? text : x))); }
  add() { this.formulas.update(l => [...l, '']); }
  drop(i: number) { this.formulas.update(l => (l.length > 1 ? l.filter((_, k) => k !== i) : [''])); }
  zoom(k: number, cx = 0.5, cy = 0.5) {
    const v = this.view(), x = v.x0 + (v.x1 - v.x0) * cx, y = v.y1 - (v.y1 - v.y0) * cy, w = (v.x1 - v.x0) * k;
    if (w < 1e-6 || w > 1e9 || (v.y1 - v.y0) * k < 1e-9 || (v.y1 - v.y0) * k > 1e12) return;
    this.view.set({ x0: x - (x - v.x0) * k, x1: x + (v.x1 - x) * k, y0: y - (y - v.y0) * k, y1: y + (v.y1 - y) * k });
  }
  reset() { this.view.set({ ...START }); }
  /** Choose the height so that the curves show well. */
  fit() { const fs = this.read().flatMap(r => (r.f ? [r.f] : [])), v = this.view(); if (fs.length) { const [y0, y1] = fitHeight(fs, v.x0, v.x1); this.view.set({ ...v, y0, y1 }); } }
  private from: { x: number; y: number; v: View } | null = null;
  down(e: PointerEvent) { (e.currentTarget as Element).setPointerCapture(e.pointerId); this.from = { x: e.clientX, y: e.clientY, v: this.view() }; }
  move(e: PointerEvent) {
    const b = (e.currentTarget as Element).getBoundingClientRect(), f = this.from, v = this.view();
    if (f) { const dx = ((e.clientX - f.x) / b.width) * (f.v.x1 - f.v.x0), dy = ((e.clientY - f.y) / b.height) * (f.v.y1 - f.v.y0); this.view.set({ x0: f.v.x0 - dx, x1: f.v.x1 - dx, y0: f.v.y0 + dy, y1: f.v.y1 + dy }); }
    this.hover.set(v.x0 + ((e.clientX - b.left) / b.width) * (v.x1 - v.x0));
  }
  up() { this.from = null; }
  wheel(e: WheelEvent) { e.preventDefault(); const b = (e.currentTarget as Element).getBoundingClientRect(); this.zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, (e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height); }
  key(e: KeyboardEvent) {
    const v = this.view(), w = (v.x1 - v.x0) / 10, h = (v.y1 - v.y0) / 10, go: Record<string, [number, number]> = { ArrowLeft: [-w, 0], ArrowRight: [w, 0], ArrowUp: [0, h], ArrowDown: [0, -h] }, d = go[e.key];
    if (d) { e.preventDefault(); this.view.set({ x0: v.x0 + d[0], x1: v.x1 + d[0], y0: v.y0 + d[1], y1: v.y1 + d[1] }); }
    else if (e.key === '+' || e.key === '=') this.zoom(0.8); else if (e.key === '-') this.zoom(1.25);
  }

  // ── All ──
  readonly brief = (n: number) => this.fmt(+n.toPrecision(4));
  readonly fmt = (n: number) => (Object.is(n, -0) || Math.abs(n) < 1e-12 ? '0' : Math.abs(n) >= 1e12 || Math.abs(n) < 1e-5 ? n.toExponential(3) : n.toLocaleString(LOCALE, { maximumSignificantDigits: 7 }));
  example() {
    if (this.job() === 'numbers') this.list.set('12.5, 14, 9.8, 22.4, 18, 15.5, 14, 16.2, 13.9, 48.5, 17.3, 19.1, 14, 11.6, 20.8, 15.2, 16.9, 18.4, 12.1, 17.7');
    else if (this.job() === 'pairs') this.pairsText.set('Hours studied\tExam score\n1\t48\n2\t55\n2.5\t53\n3\t61\n4\t64\n4.5\t70\n5\t68\n6\t77\n7\t79\n8\t88\n8.5\t86\n9\t93');
    else { this.formulas.set(['x^2 - 4', '3 sin(x)', 'x / 2 + 1']); this.reset(); }
  }
  /** The chart as a PNG, twice as sharp as on screen. */
  async picture(name: string) {
    const el = this.shot()?.nativeElement;
    if (!el) return;
    const copy = el.cloneNode(true) as SVGSVGElement, { width, height } = el.viewBox.baseVal, img = new Image(), c = document.createElement('canvas');
    copy.setAttribute('width', String(width)); copy.setAttribute('height', String(height)); copy.querySelectorAll('.live').forEach(x => x.remove());
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy));
    await img.decode();
    c.width = width * 2; c.height = height * 2;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    c.toBlob(b => b && saveBlob(b, name + '.png'));
  }
}
