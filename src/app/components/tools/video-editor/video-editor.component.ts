import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSliderModule } from '@angular/material/slider';
import { baseName, formatBytes, saveBlob } from '../../../lib/files';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { fmtPrecise } from '../screen-recorder/media';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { FileDropComponent } from '../shared/file-drop.component';
import { readTime } from '../shared/sound';
import { ToolGuideComponent } from '../shared/tool-guide.component';
import * as media from './video';

type Job = 'trim' | 'small' | 'gif' | 'sound';
interface Done { title: string; note: string; url: string; blob: Blob; name: string; show: 'video' | 'image' | 'audio' }

@Component({
  selector: 'app-video-editor',
  imports: [ToolHeaderComponent, FileDropComponent, DropZoneComponent, ToolGuideComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatIconModule, MatProgressBarModule, MatSliderModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './video-editor.component.scss',
  templateUrl: './video-editor.component.html',
})
export class VideoEditorComponent implements OnDestroy {
  readonly JOBS: { id: Job; label: string; about: string; icon: string; go: string }[] = [
    { id: 'trim', label: 'Cut out a part', about: 'Keep only the piece you need', icon: 'content_cut', go: 'Cut the video' },
    { id: 'small', label: 'Make it smaller', about: 'For email, chat and upload limits', icon: 'compress', go: 'Make it smaller' },
    { id: 'gif', label: 'Turn it into a GIF', about: 'A short moving picture without sound', icon: 'gif_box', go: 'Make a GIF' },
    { id: 'sound', label: 'Save only the sound', about: 'As MP3, M4A or WAV', icon: 'music_note', go: 'Save the sound' },
  ];
  readonly job = signal<Job>('trim');
  readonly m = signal<media.Media | null>(null);
  readonly name = signal('');
  readonly size = signal(0);
  readonly url = signal('');
  /** The browser could show the file; some it can convert but not play. */
  readonly plays = signal(true);
  readonly start = signal(0);
  readonly end = signal(0);
  readonly mute = signal(false);
  readonly how = signal<'720' | '480' | '1080' | 'mb'>('720');
  readonly mb = signal(10);
  readonly width = signal(480);
  readonly fps = signal(12);
  readonly kind = signal<'mp3' | 'm4a' | 'wav'>('mp3');
  readonly opening = signal(false);
  readonly working = signal(false);
  readonly progress = signal(0);
  readonly error = signal('');
  readonly done = signal<Done | null>(null);

  readonly Math = Math;
  readonly fmt = fmtPrecise;
  readonly kb = formatBytes;
  readonly length = computed(() => this.end() - this.start());
  readonly current = computed(() => this.JOBS.find(j => j.id === this.job())!);
  readonly canWork = typeof VideoEncoder !== 'undefined';
  private readonly player = viewChild<ElementRef<HTMLVideoElement>>('player');
  private stopper: AbortController | null = null;

  constructor() { inject(HandoffService).receive('/video-editor', h => { const f = h.file ?? h.files?.[0]; if (f) void this.open(f); }); }
  ngOnDestroy() { this.close(); }

  async open(f: File) {
    if (this.working()) return;
    this.opening.set(true); this.error.set('');
    try {
      const m = await media.open(f);
      this.close();
      this.m.set(m); this.name.set(f.name); this.size.set(f.size); this.url.set(URL.createObjectURL(f)); this.plays.set(true);
      this.start.set(0); this.end.set(this.round(m.duration));
      if (!m.video) this.job.set('sound'); else if (this.job() === 'sound' && !m.sound) this.job.set('trim');
      if (this.job() === 'gif') this.shorten();
    } catch (e) { this.error.set((e as Error).message); } finally { this.opening.set(false); }
  }
  async example() {
    this.opening.set(true); this.error.set('');
    try { await this.open(await media.sample()); } catch { this.error.set('This browser can\'t make videos. Try the newest Chrome or Edge.'); } finally { this.opening.set(false); }
  }
  close() {
    this.stopper?.abort(); this.m()?.input.dispose(); if (this.url()) URL.revokeObjectURL(this.url());
    this.m.set(null); this.url.set(''); this.error.set(''); this.forget();
  }
  private forget() { const d = this.done(); if (d) URL.revokeObjectURL(d.url); this.done.set(null); }
  round(n: number) { return Math.ceil(n * 10) / 10; }
  changed() { this.forget(); this.error.set(''); }
  pick(j: Job) { if (this.working()) return; this.job.set(j); this.changed(); if (j === 'gif') this.shorten(); }
  /** A GIF of a whole video would be huge, so start with a few seconds. */
  private shorten() { if (this.length() > 15) this.end.set(Math.round((this.start() + 6) * 10) / 10); }

  cut(p: { start?: number; end?: number }) {
    const m = this.m();
    if (!m) return;
    const max = this.round(m.duration), start = Math.min(max - 0.1, Math.max(0, p.start ?? this.start())), end = Math.min(max, Math.max(start + 0.1, p.end ?? this.end()));
    if (start === this.start() && end === this.end()) return;
    this.start.set(start); this.end.set(end); this.changed();
    const v = this.player()?.nativeElement;
    if (v) v.currentTime = p.end !== undefined && p.start === undefined ? Math.max(start, end - 0.05) : start;
  }
  typed(which: 'start' | 'end', el: HTMLInputElement) { const t = readTime(el.value); if (t !== null) this.cut({ [which]: t }); el.value = this.fmt(this[which]()); }
  here(which: 'start' | 'end') { const v = this.player()?.nativeElement; if (v) this.cut({ [which]: Math.round(v.currentTime * 10) / 10 }); }
  /** Play only the chosen part. */
  play() {
    const v = this.player()?.nativeElement;
    if (!v) return;
    const stop = () => { if (v.currentTime >= this.end()) { v.pause(); v.removeEventListener('timeupdate', stop); } };
    v.addEventListener('timeupdate', stop);
    v.currentTime = this.start(); void v.play().catch(() => 0);
  }

  async go() {
    const m = this.m();
    if (!m) return;
    const stopper = (this.stopper = new AbortController()), cut = { start: this.start(), end: Math.min(this.end(), m.duration) }, step = (p: number) => this.progress.set(p * 100), base = baseName(this.name()), signal = stopper.signal;
    this.changed(); this.progress.set(0); this.working.set(true);
    this.player()?.nativeElement.pause();
    try {
      let data: ArrayBuffer, type = 'video/mp4', name = `${base}-cut.mp4`, show: Done['show'] = 'video', note = '';
      if (this.job() === 'gif') { data = await media.gif(m, cut, this.width(), this.fps(), step, signal); type = 'image/gif'; name = `${base}.gif`; show = 'image'; }
      else if (this.job() === 'sound') { const k = this.kind(); ({ data } = await media.sound(m, cut, k, step, signal)); type = k === 'mp3' ? 'audio/mpeg' : k === 'wav' ? 'audio/wav' : 'audio/mp4'; name = `${base}.${k}`; show = 'audio'; }
      else {
        const small = this.job() === 'small', r = small ? await media.shrink(m, cut, this.how() === 'mb' ? { mb: this.mb() } : { side: +this.how() as 720 }, this.mute(), step, signal) : await media.trim(m, cut, this.mute(), step, signal);
        data = r.data; if (small) name = `${base}-small.mp4`; if (r.lostSound) note = ' The sound couldn\'t be kept in this browser.';
        const was = this.size() * ((cut.end - cut.start) / m.duration);
        if (small && data.byteLength > was * 0.97) note += ' It was already about as small as this setting makes it.';
        else if (small) note += ` ${Math.round((1 - data.byteLength / was) * 100)}% smaller than this part was.`;
      }
      const blob = new Blob([data], { type });
      this.done.set({ title: `${name}, ${this.kb(blob.size)}`, note: `${this.fmt(cut.end - cut.start)} long.${note}`, url: URL.createObjectURL(blob), blob, name, show });
    } catch (e) {
      if (stopper.signal.aborted) return;
      const s = String((e as Error)?.message ?? '');
      this.error.set(/^This |^Try/.test(s) ? s : /memory|allocation|length/i.test(s) ? 'This video is too big to do in one go. Pick a shorter part.' : 'That didn\'t work with this file. Try a shorter part, or the newest Chrome or Edge.');
    } finally { if (this.stopper === stopper) { this.working.set(false); this.stopper = null; } }
  }
  stop() { this.stopper?.abort(); }
  save(d: Done) { saveBlob(d.blob, d.name); }
}
