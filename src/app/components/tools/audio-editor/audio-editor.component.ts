import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSliderModule } from '@angular/material/slider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { baseName, formatBytes, saveBlob } from '../../../lib/files';
import { HandoffService } from '../../../lib/handoff.service';
import { pause } from '../../../lib/platform';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { fmtPrecise } from '../screen-recorder/media';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { FileDropComponent } from '../shared/file-drop.component';
import { readTime } from '../shared/sound';
import { ToolGuideComponent } from '../shared/tool-guide.component';
import * as a from './audio';

@Component({
  selector: 'app-audio-editor',
  imports: [ToolHeaderComponent, DropZoneComponent, FileDropComponent, ToolGuideComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatIconModule, MatProgressBarModule, MatSliderModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './audio-editor.component.scss',
  templateUrl: './audio-editor.component.html',
})
export class AudioEditorComponent implements OnDestroy {
  readonly clips = signal<a.Clip[]>([]);
  readonly chosen = signal(0);
  readonly out = signal<a.Save>({ format: 'mp3', kbps: 192, mono: false, even: false });
  readonly busy = signal('');
  readonly progress = signal(0);
  readonly error = signal('');
  readonly done = signal<{ blob: Blob; url: string; name: string; note: string } | null>(null);
  /** What is playing, and where it is within the chosen clip. */
  readonly playing = signal<'' | 'clip' | 'all'>('');
  readonly head = signal<number | null>(null);

  readonly fmt = fmtPrecise; readonly kb = formatBytes;
  readonly clip = computed(() => this.clips().find(c => c.id === this.chosen()) ?? null);
  readonly total = computed(() => a.total(this.clips()));
  readonly size = computed(() => a.sizeOf(this.total(), this.out(), this.clips().some(c => c.buffer.numberOfChannels > 1)));
  /** Bars around a middle line, in a 1200 × 100 picture. */
  readonly wave = computed(() => {
    const c = this.clip();
    if (!c) return '';
    const top = Math.max(0.05, c.level.peak);
    return c.peaks.map((p, i) => { const h = Math.max(1, (p / top) * 46); return `M${i * 2 + 1} ${(50 - h).toFixed(1)}V${(50 + h).toFixed(1)}`; }).join('');
  });
  private id = 0;
  private ctx: AudioContext | null = null;
  private sources: AudioBufferSourceNode[] = [];
  private frame = 0;
  private stopper: AbortController | null = null;

  constructor() { inject(HandoffService).receive('/audio-editor', h => { const f = h.files ?? (h.file ? [h.file] : []); if (f.length) void this.add(f); }); }
  ngOnDestroy() { this.stop(); this.stopper?.abort(); this.forget(); void this.ctx?.close(); }

  private push(name: string, buffer: AudioBuffer) {
    const c: a.Clip = { id: ++this.id, name, buffer, ...a.measure(buffer), start: 0, end: buffer.duration, volume: 100, fadeIn: 0, fadeOut: 0 };
    this.clips.update(l => [...l, c]);
    if (!this.clip()) this.chosen.set(c.id);
    this.forget();
  }
  /** Parts of one file share its sound, so they take no extra memory. */
  private loaded() { return [...new Set(this.clips().map(c => c.buffer))].reduce((s, b) => s + b.duration, 0); }
  async add(files: readonly File[]) {
    if (this.busy()) return;
    this.error.set('');
    for (const f of files) {
      this.busy.set(`Opening ${f.name}…`);
      try { this.push(f.name, await a.decode(f, a.MAX_MINUTES * 60 - this.loaded())); } catch (e) { this.error.set(`${f.name}: ${(e as Error).message}`); }
      await pause();
    }
    this.busy.set('');
  }
  addFrom(el: HTMLInputElement) { const f = [...(el.files ?? [])]; el.value = ''; if (f.length) void this.add(f); }
  example() { this.error.set(''); for (const s of a.samples()) this.push(s.name, s.buffer); }
  clear() { this.stop(); this.clips.set([]); this.chosen.set(0); this.error.set(''); this.forget(); }
  private forget() { const d = this.done(); if (d) URL.revokeObjectURL(d.url); this.done.set(null); }

  choose(id: number) { if (id !== this.chosen()) { this.stop(); this.chosen.set(id); } }
  patch(p: Partial<a.Clip>) { const id = this.chosen(); this.stop(); this.clips.update(l => l.map(c => (c.id === id ? { ...c, ...p } : c))); this.forget(); }
  set(p: Partial<a.Save>) { this.out.update(o => ({ ...o, ...p })); this.forget(); }
  move(id: number, by: -1 | 1) { const l = [...this.clips()], i = l.findIndex(c => c.id === id), j = i + by; if (!l[j]) return; this.stop(); [l[i], l[j]] = [l[j], l[i]]; this.clips.set(l); this.forget(); }
  remove(id: number) { this.stop(); const l = this.clips(), i = l.findIndex(c => c.id === id), rest = l.filter(c => c.id !== id); this.clips.set(rest); if (this.chosen() === id) this.chosen.set((rest[i] ?? rest[i - 1])?.id ?? 0); this.forget(); }
  cut(p: { start?: number; end?: number }) {
    const c = this.clip();
    if (!c) return;
    const d = c.buffer.duration, start = Math.min(d - 0.05, Math.max(0, p.start ?? c.start)), end = Math.min(d, Math.max(start + 0.05, p.end ?? c.end));
    // The slider rounds to its steps; that isn't a change by the person.
    if (Math.abs(start - c.start) < 0.006 && Math.abs(end - c.end) < 0.006) return;
    this.patch({ start, end });
  }
  typed(which: 'start' | 'end', el: HTMLInputElement) { const t = readTime(el.value); if (t !== null) this.cut({ [which]: t }); const c = this.clip(); if (c) el.value = this.fmt(c[which]); }
  /** Keep what is before and after the chosen part, as two clips. */
  takeOut() {
    const c = this.clip();
    if (!c) return;
    const parts = [{ ...c, id: ++this.id, start: 0, end: c.start, fadeOut: 0 }, { ...c, id: ++this.id, start: c.end, end: c.buffer.duration, fadeIn: 0 }].filter(p => p.end - p.start > 0.05);
    if (!parts.length) return;
    this.stop(); this.clips.update(l => l.flatMap(x => (x === c ? parts : [x]))); this.chosen.set(parts[0].id); this.forget();
  }

  play(what: 'clip' | 'all') {
    const was = this.playing();
    this.stop();
    if (was === what) return;
    const list = what === 'all' ? this.clips() : [this.clip()!], ctx = (this.ctx ??= new AudioContext()), from = ctx.currentTime + 0.05, mute = this.out().even;
    void ctx.resume();
    let at = from;
    const plan = list.map(c => {
      const src = ctx.createBufferSource(), gain = ctx.createGain(), len = c.end - c.start, n = Math.max(2, Math.min(2000, Math.ceil(len * 20))), steps = Float32Array.from({ length: n }, (_, i) => a.gainAt((i / (n - 1)) * len, c, mute));
      src.buffer = c.buffer; gain.gain.setValueCurveAtTime(steps, at, Math.max(0.01, len - 0.001)); src.connect(gain).connect(ctx.destination); src.start(at, c.start, len);
      this.sources.push(src);
      return { c, at: (at += len) - len, len };
    });
    this.playing.set(what);
    const tick = () => {
      const t = ctx.currentTime, now = plan.find(p => t < p.at + p.len);
      if (!now) { this.stop(); return; }
      if (now.c.id !== this.chosen()) this.chosen.set(now.c.id);
      this.head.set(now.c.start + Math.max(0, t - now.at));
      this.frame = requestAnimationFrame(tick);
    };
    tick();
  }
  stop() { cancelAnimationFrame(this.frame); for (const s of this.sources) { try { s.stop(); } catch { /* had ended */ } s.disconnect(); } this.sources = []; this.playing.set(''); this.head.set(null); }

  async save() {
    const clips = this.clips(), o = this.out();
    if (!clips.length || this.busy()) return;
    this.stop(); this.forget(); this.error.set(''); this.progress.set(0); this.busy.set('Saving…');
    const stopper = (this.stopper = new AbortController());
    try {
      const blob = await a.save(clips, o, p => this.progress.set(p * 100), stopper.signal), name = `${clips.length > 1 ? 'joined' : baseName(clips[0].name) + '-edited'}.${o.format}`;
      if (!stopper.signal.aborted) this.done.set({ blob, url: URL.createObjectURL(blob), name, note: `${this.fmt(this.total())} long, ${this.kb(blob.size)}` });
    } catch (e) { if (!stopper.signal.aborted) this.error.set(/^This /.test((e as Error).message) ? (e as Error).message : 'The sound couldn\'t be saved. Try another format or a shorter part.'); } finally { this.busy.set(''); this.stopper = null; }
  }
  cancel() { this.stopper?.abort(); }
  download(d: { blob: Blob; name: string }) { saveBlob(d.blob, d.name); }
}
