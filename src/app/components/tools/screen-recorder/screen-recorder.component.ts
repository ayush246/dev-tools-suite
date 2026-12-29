import { Component, ChangeDetectionStrategy, ChangeDetectorRef, NgZone, OnDestroy, ElementRef, ViewChild, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSliderModule } from '@angular/material/slider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { PageTitleService } from '../../../lib/page-title.service';
import {
  AudioMode, Capture, Recording, capture, finalise, fmtPrecise, fmtTime, pickMime, snapshot,
  supported, toGif, trim,
} from './media';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { readJson, writeJson } from '../../../lib/storage';
import { saveBlob, formatBytes } from '../../../lib/files';

type Phase = 'idle' | 'countdown' | 'recording' | 'paused' | 'review';
const PREFS = 'app.recorder.prefs';

@Component({
  selector: 'app-screen-recorder',
  imports: [ToolHeaderComponent, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressBarModule, MatSelectModule, MatSliderModule, MatTooltipModule],
  host: { '(window:beforeunload)': 'onUnload($event)' },
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './screen-recorder.component.scss',
  templateUrl: './screen-recorder.component.html',
})
export class ScreenRecorderComponent implements OnDestroy {
  readonly fmtTime = fmtTime; readonly fmtPrecise = fmtPrecise; readonly fmtSize = formatBytes;

  @ViewChild('player') player?: ElementRef<HTMLVideoElement>;
  private cdr = inject(ChangeDetectorRef);
  private zone = inject(NgZone);
  private handoff = inject(HandoffService);

  readonly canRecord = supported();
  private readonly format = this.canRecord ? pickMime() : { mime: '', ext: 'webm' };
  readonly mimeLabel = this.format.ext === 'mp4' ? 'MP4 (plays everywhere)' : 'WebM';

  phase: Phase = 'idle';
  audio: AudioMode = 'system';
  countdownSec = 3;
  countdownLeft = 0;
  elapsed = 0;
  error = '';

  recordings: Recording[] = [];
  current: Recording | null = null;
  trimStart = 0;
  trimEnd = 0;
  gifWidth = 720;
  gifFps = 10;
  busy = '';
  progress = 0;

  private cap: Capture | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private activeMs = 0;
  private segStart = 0;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private abort: AbortController | null = null;
  private readonly title = inject(PageTitleService);

  constructor() {
    try {
      const p = readJson(PREFS, {});
      if (p.audio) this.audio = p.audio;
      if (typeof p.countdown === 'number') this.countdownSec = p.countdown;
    } catch { /* defaults */ }
  }

  ngOnDestroy() {
    this.cleanup();
    for (const r of this.recordings) URL.revokeObjectURL(r.url);
  }

  setAudio(a: AudioMode) { this.audio = a; this.savePrefs(); }
  setCountdown(s: number) { this.countdownSec = s; this.savePrefs(); }
  private savePrefs() { writeJson(PREFS, { audio: this.audio, countdown: this.countdownSec }); }

  // ── Recording ──────────────────────────────────────────────

  async start() {
    this.error = '';
    try {
      this.cap = await capture(this.audio);
    } catch (e) {
      const err = e as DOMException;
      this.error = err.name === 'NotAllowedError' ? '' : `Couldn't start: ${err.message}`; // NotAllowed = user cancelled the picker
      return;
    }
    const video = this.cap.stream.getVideoTracks()[0];
    video.addEventListener('ended', () => this.zone.run(() => { if (this.phase === 'countdown') this.cancelCountdown(); else this.stop(); }));
    if (this.audio !== 'none' && !this.cap.stream.getAudioTracks().length) {
      this.error = this.audio === 'mic' ? 'Microphone not available: recording without sound.' : 'No tab audio: tick "Share tab audio" in the picker next time. Recording without it.';
    }
    if (this.countdownSec) {
      this.phase = 'countdown';
      this.countdownLeft = this.countdownSec;
      this.countdownTimer = setInterval(() => {
        if (--this.countdownLeft <= 0) { clearInterval(this.countdownTimer!); this.countdownTimer = null; this.begin(); }
      }, 1000);
    } else this.begin();
  }

  cancelCountdown() {
    if (this.countdownTimer) clearInterval(this.countdownTimer);
    this.countdownTimer = null;
    this.cleanup();
    this.phase = 'idle';
  }

  private begin() {
    if (!this.cap) return;
    this.chunks = [];
    this.recorder = new MediaRecorder(this.cap.stream, { mimeType: this.format.mime || undefined, videoBitsPerSecond: 3_000_000 });
    this.recorder.ondataavailable = e => { if (e.data.size) this.chunks.push(e.data); };
    this.recorder.onstop = () => this.zone.run(() => void this.finish());
    this.recorder.start(1000);
    this.activeMs = 0;
    this.segStart = Date.now();
    this.elapsed = 0;
    this.phase = 'recording';
    // Tick outside Angular and repaint just this view (same pattern as Focus & Time).
    this.zone.runOutsideAngular(() => {
      this.ticker = setInterval(() => {
        this.elapsed = (this.activeMs + (this.phase === 'recording' ? Date.now() - this.segStart : 0)) / 1000;
        this.title.setStatus('recorder', `${this.phase === 'paused' ? '⏸' : '●'} REC ${fmtTime(this.elapsed)}`);
        this.cdr.detectChanges();
      }, 250);
    });
  }

  togglePause() {
    if (!this.recorder) return;
    if (this.phase === 'recording') { this.recorder.pause(); this.activeMs += Date.now() - this.segStart; this.phase = 'paused'; }
    else { this.recorder.resume(); this.segStart = Date.now(); this.phase = 'recording'; }
  }

  stop() {
    if (this.phase === 'recording') this.activeMs += Date.now() - this.segStart;
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    else this.cleanup();
  }

  private async finish() {
    const durationMs = this.activeMs;
    const raw = new Blob(this.chunks, { type: this.format.mime || 'video/webm' });
    const { width, height } = this.cap ?? { width: 0, height: 0 };
    this.cleanup();
    this.phase = 'idle';
    if (!raw.size) { this.error = 'Nothing was recorded.'; return; }
    const blob = await finalise(raw, durationMs, this.format.mime);
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
    const rec: Recording = {
      id: stamp + Math.random().toString(36).slice(2, 6), name: `recording-${stamp}`, blob, url: URL.createObjectURL(blob),
      mime: this.format.mime, ext: this.format.ext, duration: durationMs / 1000, width, height, createdAt: Date.now(), saved: false,
    };
    this.recordings = [rec, ...this.recordings];
    this.open(rec);
  }

  private cleanup() {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    this.cap?.cleanup();
    this.cap = null;
    this.recorder = null;
    this.title.setStatus('recorder', '');
  }

  // ── Review ─────────────────────────────────────────────────

  open(r: Recording) {
    if (this.phase === 'recording' || this.phase === 'paused' || this.phase === 'countdown') return;
    this.current = r;
    this.trimStart = 0;
    this.trimEnd = r.duration;
    this.error = '';
    this.phase = 'review';
  }

  /** Trust the player's duration when it knows better (e.g. timing drift while recording). */
  onMeta() {
    const v = this.player?.nativeElement;
    if (!v || !this.current || !Number.isFinite(v.duration) || v.duration <= 0) return;
    if (Math.abs(v.duration - this.current.duration) > 0.3) {
      const whole = this.trimEnd >= this.current.duration - 0.05;
      this.current.duration = v.duration;
      if (whole || this.trimEnd > v.duration) this.trimEnd = v.duration;
    }
  }

  get trimmed() { return !!this.current && (this.trimStart > 0.05 || this.trimEnd < this.current.duration - 0.05); }

  setTrim(which: 'start' | 'end', value: number | string) {
    const v = Number(value);
    if (which === 'start') this.trimStart = Math.min(v, this.trimEnd - 0.5);
    else this.trimEnd = Math.max(v, this.trimStart + 0.5);
    if (this.player) this.player.nativeElement.currentTime = which === 'start' ? this.trimStart : this.trimEnd;
  }

  trimToPlayhead(which: 'start' | 'end') {
    const t = this.player?.nativeElement.currentTime ?? 0;
    this.setTrim(which, t);
  }

  resetTrim() { this.trimStart = 0; this.trimEnd = this.current?.duration ?? 0; }

  remove(r: Recording) {
    if (!r.saved && !confirm(`Discard "${r.name}"? It hasn't been saved.`)) return;
    URL.revokeObjectURL(r.url);
    this.recordings = this.recordings.filter(x => x !== r);
    if (this.current === r) { this.current = null; this.phase = 'idle'; }
  }

  get gifTitle() {
    const secs = this.trimEnd - this.trimStart;
    return `Animated GIF without sound, ${this.gifWidth}px wide.${secs > 20 ? ' Long clips make very large GIFs: trim to the key moment.' : ''}`;
  }

  async saveVideo() {
    const r = this.current!;
    if (!this.trimmed) { saveBlob(r.blob, `${r.name}.${r.ext}`); r.saved = true; return; }
    await this.run('Re-recording the trimmed clip…', async signal => {
      const blob = await trim(r, this.trimStart, this.trimEnd, p => this.setProgress(p), signal);
      saveBlob(blob, `${r.name}-trimmed.${r.ext}`);
      r.saved = true;
    });
  }

  async saveGif() {
    const r = this.current!;
    await this.run('Making GIF…', async signal => {
      const blob = await toGif(r, this.trimStart, this.trimEnd, this.gifWidth, this.gifFps, p => this.setProgress(p), signal);
      saveBlob(blob, `${r.name}.gif`);
      r.saved = true;
    });
  }

  async saveFrame() {
    const r = this.current!;
    const t = this.player?.nativeElement.currentTime ?? 0;
    saveBlob(await snapshot(r, t), `${r.name}-${fmtTime(t).replace(/:/g, '-')}.png`);
  }

  async toBugReport() {
    const r = this.current!;
    const t = this.player?.nativeElement.currentTime || Math.min(r.duration / 2, 1);
    const frame = new File([await snapshot(r, t)], `${r.name}-frame.png`, { type: 'image/png' });
    const video = new File([r.blob], `${r.name}.${r.ext}`, { type: r.blob.type });
    this.handoff.send({ path: '/bug-report', files: [frame, video] });
  }

  cancelBusy() { this.abort?.abort(); }

  private setProgress(p: number) {
    this.progress = p;
    this.cdr.detectChanges();
  }

  private async run(label: string, job: (signal: AbortSignal) => Promise<void>) {
    this.error = '';
    this.busy = label;
    this.progress = 0;
    this.abort = new AbortController();
    try { await job(this.abort.signal); }
    catch (e) { if ((e as Error).name !== 'AbortError') this.error = `Failed: ${(e as Error).message}`; }
    finally { this.busy = ''; this.abort = null; }
  }

  onUnload(e: BeforeUnloadEvent) {
    if (this.recordings.some(r => !r.saved) || this.phase === 'recording' || this.phase === 'paused') { e.preventDefault(); e.returnValue = ''; }
  }
}
