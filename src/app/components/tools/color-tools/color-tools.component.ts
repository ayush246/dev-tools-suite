import { DecimalPipe, PercentPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { injectCopy } from '../../../lib/clipboard.service';
import { HandoffService } from '../../../lib/handoff.service';
import { readText, writeText } from '../../../lib/storage';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { FileDropComponent } from '../shared/file-drop.component';
import * as c from './color';
import * as gr from './gradient';

type Tab = 'color' | 'gradient' | 'text' | 'picture';
type EyeDropperCtor = new () => { open(): Promise<{ sRGBHex: string }> };

@Component({
  selector: 'app-color-tools',
  imports: [DecimalPipe, PercentPipe, ToolHeaderComponent, FileDropComponent, DropZoneComponent, MatButtonModule, MatButtonToggleModule, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './color-tools.component.scss',
  templateUrl: './color-tools.component.html',
})
export class ColorToolsComponent implements OnDestroy {
  readonly TABS: { id: Tab; label: string; about: string; icon: string }[] = [
    { id: 'color', label: 'Codes and palettes', about: 'Every way to write a color, and what goes with it', icon: 'palette' },
    { id: 'gradient', label: 'Gradient', about: 'Colors that flow into each other, as CSS', icon: 'gradient' },
    { id: 'text', label: 'Is it easy to read?', about: 'Check text against its background', icon: 'visibility' },
    { id: 'picture', label: 'Colors in a picture', about: 'From a photo, logo or screenshot', icon: 'image' },
  ];
  readonly copy = injectCopy();
  readonly tab = signal<Tab>('color');
  readonly color = signal<c.Rgb>(c.parse(readText('app.color')) ?? [76, 102, 245]);
  readonly typed = signal<string | null>(null);
  readonly ink = signal<c.Rgb>([92, 96, 104]);
  readonly back = signal<c.Rgb>([255, 255, 255]);

  readonly hex = c.hex;
  readonly inkOn = c.inkOn;
  readonly codes = computed(() => c.codes(this.color()));
  readonly palettes = computed(() => c.palettes(this.color()));
  readonly ratio = computed(() => c.contrast(this.ink(), this.back()));
  readonly fix = computed(() => (this.ratio() >= 4.5 ? null : c.readable(this.ink(), this.back())));
  readonly fixBack = computed(() => (this.ratio() >= 4.5 ? null : c.readable(this.back(), this.ink())));
  readonly CHECKS = [
    { need: 4.5, label: 'Normal text', about: 'Needs 4.5 (WCAG AA)' }, { need: 3, label: 'Large text and icons', about: 'Needs 3; from 24 px, or 19 px bold' }, { need: 7, label: 'Normal text, strictest rule', about: 'Needs 7 (WCAG AAA)' },
  ];

  readonly IDEAS: [string, string, string?][] = [['#4c66f5', '#8f5bf0'], ['#ff7a59', '#ffb84d'], ['#00a88f', '#8fd14f'], ['#12355b', '#1b9aaa', '#f4d35e'], ['#f857a6', '#ff5858'], ['#232946', '#7b4b94', '#f4845f']];
  readonly grad = signal<gr.Gradient>({ kind: 'linear', angle: 90, vivid: true, stops: [{ color: [76, 102, 245], at: 0 }, { color: [255, 122, 89], at: 100 }] });
  readonly gradCss = computed(() => gr.css(this.grad()));
  edit(p: Partial<gr.Gradient>) { this.grad.update(g => ({ ...g, ...p })); }
  stop(i: number, p: Partial<gr.Stop>) { this.edit({ stops: this.grad().stops.map((s, k) => (k === i ? { ...s, ...p } : s)) }); }
  stopColor(i: number, text: string) { const x = this.read(text); if (x) this.stop(i, { color: x }); }
  /** A new color goes in the widest space. */
  addStop() {
    const s = [...this.grad().stops].sort((a, b) => a.at - b.at);
    let k = 0;
    for (let i = 1; i < s.length - 1; i++) if (s[i + 1].at - s[i].at > s[k + 1].at - s[k].at) k = i;
    s.splice(k + 1, 0, { color: gr.blend(s[k].color, s[k + 1].color, 0.5), at: Math.round((s[k].at + s[k + 1].at) / 2) });
    this.edit({ stops: s });
  }
  dropStop(i: number) { this.edit({ stops: this.grad().stops.filter((_, k) => k !== i) }); }
  turnAround() { this.edit({ stops: this.grad().stops.map(s => ({ ...s, at: 100 - s.at })).reverse() }); }
  idea(list: readonly (string | undefined)[]) { const l = list.flatMap(h => (h ? [c.parse(h)!] : [])); this.edit({ stops: l.map((color, i) => ({ color, at: Math.round((i / (l.length - 1)) * 100) })) }); }
  ideaCss(list: readonly (string | undefined)[]) { return `linear-gradient(90deg, ${list.filter(Boolean).join(', ')})`; }

  readonly picture = signal('');
  readonly found = signal<{ color: c.Rgb; share: number }[]>([]);
  readonly colors = computed(() => this.found().map(m => m.color));
  readonly error = signal('');
  readonly Dropper = (globalThis as { EyeDropper?: EyeDropperCtor }).EyeDropper;

  constructor() { inject(HandoffService).receive('/color-tools', h => { const f = h.file ?? h.files?.[0]; if (f) void this.open(f); else if (h.text) { this.tab.set('color'); this.type(h.text); } }); }
  ngOnDestroy() { this.forget(); }

  read(s: string): c.Rgb | null {
    const direct = c.parse(s);
    if (direct || !/^[a-z]{3,}$/i.test(s.trim())) return direct;
    // Color names, such as "teal": the browser knows them all.
    const g = document.createElement('canvas').getContext('2d');
    if (!g) return null;
    g.fillStyle = '#010203'; g.fillStyle = s.trim();
    return g.fillStyle === '#010203' ? null : c.parse(g.fillStyle);
  }
  use(x: c.Rgb) { this.typed.set(null); this.color.set(x); writeText('app.color', c.hex(x)); }
  /** Keep what is being typed on screen, also while it isn't a color yet. */
  type(s: string) { const x = this.read(s); if (x) this.use(x); this.typed.set(s); }
  readonly bad = computed(() => { const t = this.typed(); return t !== null && !!t.trim() && !this.read(t); });
  open1(x: c.Rgb) { this.use(x); this.tab.set('color'); }
  part(which: 'ink' | 'back', s: string) { const x = this.read(s); if (x) this[which].set(x); }
  swap() { const a = this.ink(); this.ink.set(this.back()); this.back.set(a); }
  async drop() { try { const r = await new this.Dropper!().open(); const x = c.parse(r.sRGBHex); if (x) this.use(x); } catch { /* cancelled */ } }
  list(p: c.Rgb[]) { return p.map(c.hex).join(', '); }
  css() { return `:root {\n${this.palettes()[0].colors.map((x, i) => `  --brand-${i ? i * 100 : 50}: ${c.hex(x)};`).join('\n')}\n}`; }

  async open(f: File) {
    this.tab.set('picture'); this.error.set('');
    const url = URL.createObjectURL(f), img = new Image();
    try {
      img.src = url;
      await img.decode();
      const w = img.naturalWidth || 200, h = img.naturalHeight || 200, k = Math.min(1, 220 / Math.max(w, h)), cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
      const g = cv.getContext('2d')!;
      g.drawImage(img, 0, 0, cv.width, cv.height);
      this.forget();
      this.found.set(c.mainColors(g.getImageData(0, 0, cv.width, cv.height).data));
      this.picture.set(url);
    } catch { URL.revokeObjectURL(url); this.error.set('This picture couldn\'t be opened. Try a JPG, PNG or WebP.'); }
  }
  /** Any spot in the picture, by clicking on it. */
  spot(e: MouseEvent) {
    const img = e.target as HTMLImageElement, cv = document.createElement('canvas'), g = cv.getContext('2d')!;
    cv.width = cv.height = 1;
    g.drawImage(img, -Math.floor((e.offsetX / img.clientWidth) * img.naturalWidth), -Math.floor((e.offsetY / img.clientHeight) * img.naturalHeight));
    const [r, gr, b, a] = g.getImageData(0, 0, 1, 1).data;
    if (a) this.open1([r, gr, b]);
  }
  forget() { if (this.picture()) URL.revokeObjectURL(this.picture()); this.picture.set(''); this.found.set([]); }

  async example() {
    const cv = document.createElement('canvas'), g = cv.getContext('2d')!;
    cv.width = 640; cv.height = 400;
    const sky = g.createLinearGradient(0, 0, 0, 260); sky.addColorStop(0, '#f7b267'); sky.addColorStop(1, '#f4845f');
    g.fillStyle = sky; g.fillRect(0, 0, 640, 400);
    g.fillStyle = '#fff1d0'; g.beginPath(); g.arc(440, 170, 52, 0, 7); g.fill();
    g.fillStyle = '#7b4b94'; g.beginPath(); g.moveTo(0, 270); g.lineTo(170, 130); g.lineTo(330, 270); g.lineTo(460, 190); g.lineTo(640, 280); g.lineTo(640, 400); g.lineTo(0, 400); g.fill();
    g.fillStyle = '#2d2a4a'; g.fillRect(0, 300, 640, 100);
    const blob = await new Promise<Blob | null>(r => cv.toBlob(r));
    if (blob) await this.open(new File([blob], 'sunset.png', { type: 'image/png' }));
  }
}
