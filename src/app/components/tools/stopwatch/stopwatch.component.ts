import {
  Component, OnDestroy, ChangeDetectionStrategy, ChangeDetectorRef, NgZone, ElementRef, inject,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggle, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  DEFAULT_SETTINGS, Entry, KEYS, LabelTotal, PHASE_COLOR, PHASE_LABEL, Phase, RunStatus, Settings as FocusSettings,
  addDays, chime, coveredMs, dayKey, dayStart, dayTitle, entriesCsv, entriesOn, fmtClock, fmtDur, fmtPrecise, fmtTime,
  load, loadLog, newId, parseDuration, primeAudio, recentLabels, save, summaryText, totalsByLabel,
} from './focus';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob } from '../../../lib/files';
import { readJson } from '../../../lib/storage';
import { PageTitleService } from '../../../lib/page-title.service';

type Tab = 'focus' | 'track' | 'stopwatch' | 'countdown';
type CdStatus = 'idle' | 'running' | 'paused' | 'done';

interface FocusState {
  phase: Phase; status: RunStatus; endsAt: number; remaining: number; duration: number;
  /** Completed focus sessions since the page was first used; drives the long-break cycle. */
  round: number; intent: string; firstStart: number;
}
interface TrackState { label: string; start: number; }
interface SwState { status: RunStatus; base: number; startedAt: number; laps: number[]; }
interface CdState { status: CdStatus; endsAt: number; remaining: number; duration: number; label: string; doneAt: number; }
interface Saved { tab: Tab; focus: FocusState; track: TrackState | null; sw: SwState; cd: CdState; }

const RING = 2 * Math.PI * 54;
const CD_PRESETS = [1, 3, 5, 10, 15, 25, 30, 45, 60];
/** Shorter than this, a tracked block or ended-early focus session is not worth a log row. */
const MIN_TRACK_MS = 10_000;
const MIN_PARTIAL_MS = 60_000;

@Component({
  selector: 'app-stopwatch',
  imports: [ToolHeaderComponent, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSlideToggleModule, MatTooltipModule],
  host: { '(keydown)': 'onKey($event)', '(document:mousedown)': 'onDocDown($event)' },
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './stopwatch.component.scss',
  templateUrl: './stopwatch.component.html',
})
export class StopwatchComponent implements OnDestroy {
  readonly PHASES: Phase[] = ['focus', 'short', 'long'];
  readonly PHASE_LABEL = PHASE_LABEL;
  readonly PHASE_COLOR = PHASE_COLOR;
  readonly CD_PRESETS = CD_PRESETS;
  readonly RING = RING;
  readonly fmtClock = fmtClock; readonly fmtDur = fmtDur; readonly fmtTime = fmtTime; readonly dayTitle = dayTitle;

  private cdr = inject(ChangeDetectorRef);
  private zone = inject(NgZone);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Clock used by every template expression; only moved forward in tick() and in handlers, never read live during a check. */
  now = Date.now();

  settings: FocusSettings = load(KEYS.settings, DEFAULT_SETTINGS);
  log: Entry[] = loadLog();

  tab: Tab = 'focus';
  focus: FocusState = this.freshFocus('focus', 0, '');
  track: TrackState | null = null;
  sw: SwState = { status: 'idle', base: 0, startedAt: 0, laps: [] };
  cd: CdState = { status: 'idle', endsAt: 0, remaining: 0, duration: 0, label: '', doneAt: 0 };

  trackInput = '';
  cdInput = '';
  notice: string | null = null;
  settingsOpen = false;
  copied: string | null = null;
  editing: string | null = null;

  viewDay = dayStart(Date.now());
  dayEntries: Entry[] = [];
  dayEntriesDesc: Entry[] = [];
  dayTotals: LabelTotal[] = [];
  dayCovered = 0;
  dayFocus = 0;
  daySessions = 0;
  recents: string[] = [];

  private interval: ReturnType<typeof setInterval>;
  private endTimer: ReturnType<typeof setTimeout> | null = null;
  private raf: number | null = null;
  private readonly title = inject(PageTitleService);

  constructor() {
    this.restore();
    this.refreshLog();
    // One light ticker drives everything; the stopwatch adds rAF only while it is on screen.
    this.interval = this.zone.runOutsideAngular(() => setInterval(() => this.tick(), 250));
    this.scheduleEnd();
    this.updateTitle();
  }

  ngOnDestroy() {
    clearInterval(this.interval);
    if (this.endTimer) clearTimeout(this.endTimer);
    if (this.raf != null) cancelAnimationFrame(this.raf);
    this.title.setStatus('timer', '');
  }

  // ── Ticking ────────────────────────────────────────────────

  private get visible(): boolean {
    return !document.hidden && this.host.nativeElement.offsetParent !== null;
  }

  private tick() {
    this.now = Date.now();
    let changed = false;
    if (this.focus.status === 'running' && this.now >= this.focus.endsAt) { this.completePhase(true, this.focus.endsAt); changed = true; }
    if (this.cd.status === 'running' && this.now >= this.cd.endsAt) { this.finishCountdown(true); changed = true; }
    if (changed) this.scheduleEnd();
    this.updateTitle();
    const busy = this.focus.status !== 'idle' || this.track || this.sw.status === 'running' || this.cd.status !== 'idle';
    if (this.visible && (busy || changed)) this.cdr.detectChanges();
    if (this.sw.status === 'running' && this.tab === 'stopwatch' && this.visible && this.raf == null) this.startRaf();
  }

  private startRaf() {
    this.zone.runOutsideAngular(() => {
      const frame = () => {
        if (this.sw.status !== 'running' || this.tab !== 'stopwatch' || !this.visible) { this.raf = null; return; }
        this.now = Date.now();
        this.cdr.detectChanges();
        this.raf = requestAnimationFrame(frame);
      };
      this.raf = requestAnimationFrame(frame);
    });
  }

  /** Background tabs throttle intervals; a one-shot timeout at the exact end keeps alerts on time. */
  private scheduleEnd() {
    if (this.endTimer) { clearTimeout(this.endTimer); this.endTimer = null; }
    const ends = [
      this.focus.status === 'running' ? this.focus.endsAt : Infinity,
      this.cd.status === 'running' ? this.cd.endsAt : Infinity,
    ];
    const next = Math.min(...ends);
    if (next === Infinity) return;
    this.zone.runOutsideAngular(() => {
      this.endTimer = setTimeout(() => this.tick(), Math.max(0, next - Date.now()) + 20);
    });
  }

  private touch() { this.now = Date.now(); }

  private updateTitle() {
    let t = '';
    const f = this.focus;
    if (f.status !== 'idle') {
      const rem = f.status === 'running' ? f.endsAt - this.now : f.remaining;
      t = `${f.status === 'paused' ? '⏸ ' : ''}${fmtClock(rem, true)} ${f.phase === 'focus' ? 'Focus' : 'Break'}`;
    } else if (this.cd.status === 'done') {
      t = `⏰ Time's up${this.cd.label ? ' — ' + this.cd.label : ''}`;
    } else if (this.cd.status === 'running') {
      t = `${fmtClock(this.cd.endsAt - this.now, true)} ${this.cd.label || 'Timer'}`;
    } else if (this.track) {
      t = `${fmtClock(this.now - this.track.start)} · ${this.track.label}`;
    }
    this.title.setStatus('timer', t);
  }

  private alert(title: string, body: string, beeps = 3) {
    if (this.settings.sound) chime(beeps);
    if (this.settings.notify && 'Notification' in window && Notification.permission === 'granted') {
      try { new Notification(title, { body, tag: 'app-focus' }); } catch { /* unsupported */ }
    }
  }

  // ── Tabs & keys ────────────────────────────────────────────

  setTab(t: Tab) {
    this.touch();
    this.tab = t;
    this.editing = null;
    this.persist();
  }

  onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && this.settingsOpen) { this.settingsOpen = false; return; }
    const el = e.target as HTMLElement;
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
    const k = e.key.toLowerCase();
    if (k === ' ') {
      e.preventDefault(); // stop a focused button from also being clicked
      if (this.tab === 'focus') this.focusToggle();
      else if (this.tab === 'track') { if (this.track) this.stopTask(); }
      else if (this.tab === 'stopwatch') this.toggleSW();
      else if (this.cd.status === 'done') this.restartCountdown();
      else if (this.cd.status !== 'idle') this.toggleCountdown();
    } else if (k === 'n' && this.tab === 'focus') this.skipPhase();
    else if ((k === '+' || k === '=') && this.tab === 'focus') this.extendFocus();
    else if ((k === '+' || k === '=') && this.tab === 'countdown' && this.cd.status !== 'idle') this.extendCountdown();
    else if (k === 'l' && this.tab === 'stopwatch') this.lap();
    else if (/^[1-4]$/.test(k)) this.setTab((['focus', 'track', 'stopwatch', 'countdown'] as Tab[])[+k - 1]);
  }

  onDocDown(e: MouseEvent) {
    if (this.settingsOpen && !(e.target as HTMLElement).closest('[data-pop]')) this.settingsOpen = false;
  }

  // ── Focus ──────────────────────────────────────────────────

  private phaseMs(p: Phase): number {
    const s = this.settings;
    return (p === 'focus' ? s.focusMin : p === 'short' ? s.shortMin : s.longMin) * 60000;
  }

  private freshFocus(phase: Phase, round: number, intent: string): FocusState {
    const d = this.phaseMs(phase);
    return { phase, status: 'idle', endsAt: 0, remaining: d, duration: d, round, intent, firstStart: 0 };
  }

  get focusRemaining(): number {
    return this.focus.status === 'running' ? Math.max(0, this.focus.endsAt - this.now) : this.focus.remaining;
  }
  get focusProgress(): number { return this.focus.duration ? 1 - this.focusRemaining / this.focus.duration : 0; }

  get sessionInCycle(): number { return (this.focus.round % this.settings.longEvery) + (this.focus.phase === 'focus' ? 1 : 0); }
  get cycleDots(): boolean[] {
    const n = this.settings.longEvery;
    const done = this.focus.phase === 'long' ? n : this.focus.round % n;
    return Array.from({ length: n }, (_, i) => i < done);
  }

  setPhase(p: Phase) {
    if (this.focus.status !== 'idle') return;
    this.focus = this.freshFocus(p, this.focus.round, this.focus.intent);
    this.notice = null;
    this.persist();
  }

  setIntent(v: string) { this.focus.intent = v; this.persist(); }

  focusToggle() {
    this.touch();
    const f = this.focus;
    if (f.status === 'running') {
      f.remaining = Math.max(0, f.endsAt - this.now);
      f.status = 'paused';
    } else {
      primeAudio();
      if (f.status === 'idle') f.firstStart = this.now;
      f.endsAt = this.now + f.remaining;
      f.status = 'running';
      this.notice = null;
    }
    this.persist();
    this.scheduleEnd();
    this.updateTitle();
  }

  extendFocus() {
    this.touch();
    const f = this.focus;
    f.duration += 5 * 60000;
    if (f.status === 'running') f.endsAt += 5 * 60000; else f.remaining += 5 * 60000;
    this.persist();
    this.scheduleEnd();
  }

  resetFocus() {
    this.touch();
    this.focus = this.freshFocus(this.focus.phase, this.focus.round, this.focus.intent);
    this.notice = null;
    this.persist();
    this.scheduleEnd();
    this.updateTitle();
  }

  skipPhase() {
    this.touch();
    this.completePhase(false, this.now);
    this.scheduleEnd();
  }

  /**
   * End the current phase and set up the next one. `natural` = the timer ran out (alert, log the full
   * session); otherwise the user skipped (log focus time so far if it is worth keeping). `quiet` is used
   * when a session ran out while the page was closed: log it, but don't chime or auto-start.
   */
  private completePhase(natural: boolean, at: number, quiet = false) {
    const f = this.focus;
    const label = f.intent.trim() || 'Focus';
    let next: Phase;
    if (f.phase === 'focus') {
      const active = natural ? f.duration : f.duration - (f.status === 'running' ? Math.max(0, f.endsAt - at) : f.remaining);
      const started = f.status !== 'idle';
      if (started && (natural || active >= MIN_PARTIAL_MS)) {
        this.addEntry({ id: newId(), kind: 'focus', label, start: f.firstStart || at - active, end: at, ms: active, partial: !natural || undefined });
      }
      const round = f.round + 1;
      next = round % this.settings.longEvery === 0 ? 'long' : 'short';
      this.focus = this.freshFocus(next, round, f.intent);
      this.notice = natural
        ? `Nice — ${fmtDur(active)} of focus logged. Time for a ${fmtDur(this.phaseMs(next))} ${next === 'long' ? 'long ' : ''}break.`
        : null;
      if (natural && !quiet) this.alert('Focus session complete', `${label} — take a ${fmtDur(this.phaseMs(next))} break.`);
    } else {
      next = 'focus';
      this.focus = this.freshFocus('focus', f.round, f.intent);
      this.notice = natural ? 'Break over — ready for the next focus session?' : null;
      if (natural && !quiet) this.alert('Break over', 'Time to focus again.', 2);
    }
    const auto = next === 'focus' ? this.settings.autoFocus : this.settings.autoBreak;
    if (natural && auto && !quiet) {
      this.focus.status = 'running';
      this.focus.firstStart = at;
      this.focus.endsAt = at + this.focus.remaining;
    }
    this.persist();
    this.updateTitle();
  }

  // ── Track ──────────────────────────────────────────────────

  startTask(label?: string) {
    this.touch();
    const name = (label ?? this.trackInput).trim();
    if (!name) return;
    if (this.track?.label === name) return;
    this.stopTask();
    this.track = { label: name, start: this.now };
    this.trackInput = '';
    this.persist();
    this.updateTitle();
  }

  stopTask() {
    this.touch();
    if (!this.track) return;
    const ms = this.now - this.track.start;
    if (ms >= MIN_TRACK_MS) this.addEntry({ id: newId(), kind: 'task', label: this.track.label, start: this.track.start, end: this.now, ms });
    this.track = null;
    this.persist();
    this.updateTitle();
  }

  // ── Stopwatch ──────────────────────────────────────────────

  get swElapsed(): number { return this.sw.base + (this.sw.status === 'running' ? this.now - this.sw.startedAt : 0); }
  get swClock() { const p = fmtPrecise(this.swElapsed); return { main: p.slice(0, -3), cs: p.slice(-2) }; }

  toggleSW() {
    this.touch();
    if (this.sw.status === 'running') { this.sw.base = this.swElapsed; this.sw.status = 'paused'; }
    else { this.sw.startedAt = this.now; this.sw.status = 'running'; if (this.visible && this.raf == null) this.startRaf(); }
    this.persist();
  }

  resetSW() { this.sw = { status: 'idle', base: 0, startedAt: 0, laps: [] }; this.persist(); }

  lap() {
    if (this.sw.status !== 'running') return;
    this.touch();
    this.sw.laps.push(this.swElapsed);
    this.persist();
  }

  get lapRows() {
    const laps = this.sw.laps;
    const splits = laps.map((t, i) => t - (i ? laps[i - 1] : 0));
    const min = Math.min(...splits), max = Math.max(...splits);
    return splits.map((s, i) => ({
      n: i + 1, total: fmtPrecise(laps[i]), split: fmtPrecise(s),
      best: laps.length > 2 && s === min, worst: laps.length > 2 && s === max,
    })).reverse();
  }

  copyLaps() {
    const laps = this.sw.laps;
    const text = laps.map((t, i) => `Lap ${i + 1}\t${fmtPrecise(t)}\t+${fmtPrecise(t - (i ? laps[i - 1] : 0))}`).join('\n');
    this.copy(text, 'laps');
  }

  // ── Countdown ──────────────────────────────────────────────

  get cdParsed(): number | null { return parseDuration(this.cdInput); }
  get cdRemaining(): number { return this.cd.status === 'running' ? Math.max(0, this.cd.endsAt - this.now) : this.cd.remaining; }
  get cdProgress(): number { return this.cd.status === 'done' ? 1 : this.cd.duration ? 1 - this.cdRemaining / this.cd.duration : 0; }

  startCountdown(ms?: number) {
    const d = ms ?? this.cdParsed;
    if (!d) return;
    primeAudio();
    this.touch();
    this.cd = { ...this.cd, status: 'running', duration: d, remaining: d, endsAt: this.now + d, doneAt: 0 };
    this.persist();
    this.scheduleEnd();
    this.updateTitle();
  }

  toggleCountdown() {
    this.touch();
    if (this.cd.status === 'running') { this.cd.remaining = this.cdRemaining; this.cd.status = 'paused'; }
    else if (this.cd.status === 'paused') { this.cd.endsAt = this.now + this.cd.remaining; this.cd.status = 'running'; }
    this.persist();
    this.scheduleEnd();
    this.updateTitle();
  }

  extendCountdown() {
    this.touch();
    const c = this.cd;
    if (c.status === 'done') { this.startCountdown(60000); return; }
    c.duration += 60000;
    if (c.status === 'running') c.endsAt += 60000; else c.remaining += 60000;
    this.persist();
    this.scheduleEnd();
  }

  restartCountdown() { this.startCountdown(this.cd.duration); }

  resetCountdown() {
    this.cd = { ...this.cd, status: 'idle', remaining: 0, endsAt: 0, doneAt: 0 };
    this.persist();
    this.scheduleEnd();
    this.updateTitle();
  }

  private finishCountdown(alert: boolean) {
    this.cd.status = 'done';
    this.cd.remaining = 0;
    this.cd.doneAt = this.cd.endsAt;
    if (alert) this.alert("Time's up", this.cd.label || `${fmtDur(this.cd.duration)} timer finished`);
    this.persist();
    this.updateTitle();
  }

  // ── Log ────────────────────────────────────────────────────

  get isToday(): boolean { return this.viewDay === dayStart(this.now); }
  get dayTotal(): number { return this.dayCovered + (this.isToday && this.track ? this.now - this.track.start : 0); }
  get goalPct(): number { return Math.min(100, (this.dayFocus / (this.settings.goalMin * 60000)) * 100); }

  private addEntry(e: Entry) {
    this.log.push(e);
    this.saveLog();
  }

  private saveLog() {
    save(KEYS.log, this.log);
    this.refreshLog();
  }

  /** Recompute the cached day view (kept out of getters: the stopwatch can re-render 60×/s). */
  private refreshLog() {
    this.dayEntries = entriesOn(this.log, this.viewDay);
    this.dayEntriesDesc = [...this.dayEntries].reverse();
    this.dayTotals = totalsByLabel(this.dayEntries);
    this.dayCovered = coveredMs(this.dayEntries);
    const focus = this.dayEntries.filter(e => e.kind === 'focus');
    this.dayFocus = focus.reduce((s, e) => s + e.ms, 0);
    this.daySessions = focus.filter(e => !e.partial).length;
    this.recents = recentLabels(this.log);
  }

  shiftDay(n: number) {
    this.touch();
    const next = addDays(this.viewDay, n);
    if (next > dayStart(this.now)) return;
    this.viewDay = next;
    this.refreshLog();
  }

  presetLabel(m: number) { return m < 60 ? `${m} min` : `${m / 60} h`; }

  startEdit(e: Entry) {
    this.editing = e.id;
    setTimeout(() => {
      const input = this.host.nativeElement.querySelector<HTMLInputElement>('.ent input');
      input?.focus();
      input?.select();
    });
  }

  rename(e: Entry, value: string) {
    if (this.editing !== e.id) return;
    this.editing = null;
    const v = value.trim();
    if (v && v !== e.label) { e.label = v; this.saveLog(); }
  }

  deleteEntry(e: Entry) {
    this.log = this.log.filter(x => x.id !== e.id);
    this.saveLog();
  }

  clearDay() {
    if (!confirm(`Delete all ${this.dayEntries.length} entries for ${dayTitle(this.viewDay, this.now).toLowerCase()}?`)) return;
    const key = dayKey(this.viewDay);
    this.log = this.log.filter(e => dayKey(e.start) !== key);
    this.saveLog();
  }

  copySummary() { this.copy(summaryText(this.viewDay, this.dayEntries), 'summary'); }

  downloadCsv() {
    const blob = new Blob([entriesCsv(this.dayEntries)], { type: 'text/csv' });
    saveBlob(blob, `time-log-${dayKey(this.viewDay)}.csv`);
  }

  private copy(text: string, what: string) {
    navigator.clipboard?.writeText(text).then(() => {
      this.copied = what;
      setTimeout(() => { if (this.copied === what) this.copied = null; }, 1500);
    });
  }

  // ── Settings ───────────────────────────────────────────────

  get notifyHint(): string {
    if (!('Notification' in window)) return 'Not supported in this browser';
    if (Notification.permission === 'denied') return 'Blocked — allow notifications for this site in the browser';
    return 'Alert even when this tab is in the background';
  }

  setNum(key: 'focusMin' | 'shortMin' | 'longMin' | 'longEvery', ev: Event, min: number, max: number) {
    const n = Math.round(Number((ev.target as HTMLInputElement).value));
    this.settings[key] = Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : DEFAULT_SETTINGS[key];
    (ev.target as HTMLInputElement).value = String(this.settings[key]);
    this.saveSettings();
  }

  setGoal(ev: Event) {
    const h = Number((ev.target as HTMLInputElement).value);
    this.settings.goalMin = Number.isFinite(h) && h > 0 ? Math.round(Math.min(16, h) * 60) : DEFAULT_SETTINGS.goalMin;
    this.saveSettings();
  }

  toggle(key: 'autoBreak' | 'autoFocus' | 'sound') {
    this.settings[key] = !this.settings[key];
    this.saveSettings();
  }

  toggleNotify(sw: MatSlideToggle) {
    if (this.settings.notify) { this.settings.notify = false; this.saveSettings(); return; }
    // The switch flips itself on click; put it back if permission is not granted.
    if (!('Notification' in window)) { sw.checked = false; return; }
    Notification.requestPermission().then(p => {
      this.settings.notify = p === 'granted';
      sw.checked = this.settings.notify;
      this.saveSettings();
    });
  }

  testChime() { primeAudio(); chime(); }

  private saveSettings() {
    save(KEYS.settings, this.settings);
    // An untouched idle session picks up the new length straight away.
    const f = this.focus;
    if (f.status === 'idle') this.focus = this.freshFocus(f.phase, f.round, f.intent);
  }

  // ── Persistence ────────────────────────────────────────────

  private persist() {
    const s: Saved = { tab: this.tab, focus: this.focus, track: this.track, sw: this.sw, cd: this.cd };
    save(KEYS.state, s);
  }

  private restore() {
    try {
      const s = readJson(KEYS.state, null) as Saved | null;
      if (!s) return;
      if (s.tab) this.tab = s.tab;
      if (s.focus?.phase) this.focus = { ...this.focus, ...s.focus };
      if (s.track?.label) this.track = s.track;
      if (s.sw) this.sw = { ...this.sw, ...s.sw, laps: Array.isArray(s.sw.laps) ? s.sw.laps : [] };
      if (s.cd) this.cd = { ...this.cd, ...s.cd };
    } catch { return; }
    const now = Date.now();
    // Sessions that ran out while the page was closed: log them, without a late chime.
    if (this.focus.status === 'running' && now >= this.focus.endsAt) this.completePhase(true, this.focus.endsAt, true);
    if (this.cd.status === 'running' && now >= this.cd.endsAt) this.finishCountdown(false);
  }
}
