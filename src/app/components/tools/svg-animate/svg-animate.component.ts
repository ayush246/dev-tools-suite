import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSliderModule } from '@angular/material/slider';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { FileDropComponent } from '../shared/file-drop.component';
import { ToolGuideComponent } from '../shared/tool-guide.component';
import { Clean, EFFECTS, EXAMPLE, Effect, Part, clean, css, cycle, gif, prepareDraw, serialize } from './animate';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { baseName, saveBlob } from '../../../lib/files';

@Component({
  selector: 'app-svg-animate',
  imports: [DropZoneComponent, ToolHeaderComponent, FileDropComponent, ToolGuideComponent, MatButtonModule, MatButtonToggleModule, MatIconModule, MatProgressBarModule, MatSliderModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './svg-animate.component.scss',
  templateUrl: './svg-animate.component.html',
})
export class SvgAnimateComponent {
  /** Two plain groups: arrive once, or never stop. */
  readonly GROUPS = [{ title: 'Make it appear', list: EFFECTS.filter(e => !e.loop && e.id !== 'none') }, { title: 'Keep it moving', list: EFFECTS.filter(e => e.loop) }, { title: 'Or', list: EFFECTS.filter(e => e.id === 'none') }];
  readonly name = signal('');
  readonly art = signal<Clean | null>(null);
  readonly parts = signal<Part[]>([]);
  /** -1 = every part. */
  readonly sel = signal(-1);
  readonly gap = signal(0.2);
  readonly repeat = signal(true);
  readonly pause = signal(1);
  readonly back = signal('#ffffff');
  readonly width = signal(480);
  readonly error = signal('');
  readonly making = signal(-1);
  readonly played = signal(0);
  private readonly host = viewChild<ElementRef<HTMLElement>>('host');
  private shadow: ShadowRoot | null = null;
  private live: SVGSVGElement | null = null;

  readonly settings = computed(() => ({ repeat: this.repeat(), pause: this.pause() }));
  readonly part = computed(() => this.parts().find(p => p.id === this.sel()) ?? null);
  readonly moving = computed(() => this.parts().some(p => p.effect !== 'none'));
  readonly length = computed(() => cycle(this.parts(), this.settings()));
  /** The effect shown as chosen; blank when "all parts" is mixed. */
  readonly chosen = computed(() => { const p = this.part(); if (p) return p.effect; const s = new Set(this.parts().map(x => x.effect)); return s.size === 1 ? [...s][0] : null; });
  readonly speed = computed(() => (this.part() ?? this.parts()[0])?.length ?? 0.8);

  constructor() {
    inject(HandoffService).receive('/svg-animate', h => { const f = h.file ?? h.files?.[0]; if (f) void this.open(f); else if (h.text) this.load('drawing', h.text); });
    effect(() => {
      const el = this.host()?.nativeElement, a = this.art(), parts = this.parts(), s = this.settings(); this.played();
      if (!el || !a) return;
      if (this.shadow?.host !== el) this.shadow = el.attachShadow({ mode: 'open' });
      const root = a.root.cloneNode(true) as SVGSVGElement, look = document.createElement('style'), anim = document.createElement('style'), only = document.createElement('style');
      look.textContent = 'svg{display:block;width:100%;height:100%;overflow:visible}[data-a]{cursor:pointer}'; only.className = 'only';
      this.shadow!.replaceChildren(look, root, only);
      prepareDraw(root, parts, a.w, a.h);                                    // needs the drawing on the page, before it moves
      anim.textContent = css(parts, s, a.w, a.h).replace(/@media \(prefers-reduced-motion[\s\S]*$/, '');
      this.shadow!.append(anim); this.live = root;
    });
  }

  async open(f: File) { if (f.size > 5e6) { this.error.set('This file is too large. Use an SVG under 5 MB.'); return; } this.load(f.name, await f.text()); }
  onPaste(e: ClipboardEvent) { const t = e.clipboardData?.getData('text/plain'); if (t?.includes('<svg')) { e.preventDefault(); this.load('drawing', t); } }
  example() { this.load('example', EXAMPLE); this.sel.set(-1); }
  private load(name: string, text: string) {
    try { const a = clean(text); this.error.set(''); this.name.set(name); this.parts.set(a.parts); this.art.set(a); this.sel.set(-1); this.all('fade'); }
    catch (e) { this.art.set(null); this.error.set(/valid|nothing/.test((e as Error).message) ? (e as Error).message : 'This SVG couldn\'t be opened.'); }
  }
  close() { this.art.set(null); this.error.set(''); }

  private fits(p: Part, e: Effect): Effect { return e === 'draw' && !p.outline ? 'fade' : e; }
  private all(e: Effect) { const loop = EFFECTS.find(x => x.id === e)!.loop, len = loop ? 2 : e === 'draw' ? 1.6 : 0.8; this.parts.update(l => l.map((p, i) => ({ ...p, effect: this.fits(p, e), delay: Math.round(i * this.gap() * 100) / 100, length: len }))); }
  choose(e: Effect) {
    if (!this.part()) { this.all(e); return; }
    const was = EFFECTS.find(x => x.id === this.part()!.effect)!.loop, now = EFFECTS.find(x => x.id === e)!.loop;
    this.set({ effect: e, ...(was !== now ? { length: now ? 2 : 0.8 } : {}) });
  }
  set(p: Partial<Part>) { this.parts.update(l => l.map(x => (x.id === this.sel() || this.sel() < 0 ? { ...x, ...p } : x))); }
  setGap(g: number) { this.gap.set(g); this.parts.update(l => l.map((p, i) => ({ ...p, delay: Math.round(i * g * 100) / 100 }))); }
  icon(p: Part) { return EFFECTS.find(e => e.id === p.effect)!.icon; }
  effect(p: Part) { return EFFECTS.find(e => e.id === p.effect)!.label; }
  isLoop() { const c = this.chosen(); return !!c && EFFECTS.find(e => e.id === c)!.loop; }
  /** Dim everything else while pointing at a part's name. */
  spot(id: number) { const s = this.shadow?.querySelector('style.only'); if (s) s.textContent = id < 0 ? '' : `[data-a]:not([data-a="${id}"]){opacity:.15!important}`; }
  hit(e: MouseEvent) { const g = e.composedPath().find((n): n is Element => n instanceof Element && n.hasAttribute('data-a')); this.sel.set(g ? +g.getAttribute('data-a')! : -1); }

  saveSvg() { const a = this.art()!; saveBlob(serialize(this.live!, css(this.parts(), this.settings(), a.w, a.h)), baseName(this.name()) + '-animated.svg', 'image/svg+xml'); }
  async saveGif() {
    const a = this.art()!, secs = Math.min(12, this.length());
    this.making.set(0); this.error.set('');
    try { saveBlob(await gif(this.live!, css(this.parts(), this.settings(), a.w, a.h), a.w, a.h, secs, this.width(), this.back(), this.repeat(), p => this.making.set(p * 100)), baseName(this.name()) + '.gif'); }
    catch { this.error.set('The GIF couldn\'t be made from this drawing. The animated SVG may still work.'); } finally { this.making.set(-1); }
  }
}
