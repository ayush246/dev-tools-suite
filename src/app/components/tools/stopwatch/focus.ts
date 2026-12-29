/**
 * Focus & Time — pure helpers: formatting, duration parsing, the day log, summaries and exports.
 * Everything is stored in localStorage only; nothing leaves the browser.
 */
import { readJson, readText, writeJson } from '../../../lib/storage';

export type Phase = 'focus' | 'short' | 'long';
export type RunStatus = 'idle' | 'running' | 'paused';

export interface Settings {
  focusMin: number;
  shortMin: number;
  longMin: number;
  longEvery: number;
  autoBreak: boolean;
  autoFocus: boolean;
  sound: boolean;
  notify: boolean;
  goalMin: number;
}

export const DEFAULT_SETTINGS: Settings = {
  focusMin: 25, shortMin: 5, longMin: 15, longEvery: 4,
  autoBreak: true, autoFocus: false, sound: true, notify: false, goalMin: 240,
};

/** One block of work in the log. `ms` is active time (pauses excluded), so it can be less than end − start. */
export interface Entry {
  id: string;
  kind: 'focus' | 'task';
  label: string;
  start: number;
  end: number;
  ms: number;
  /** Focus session ended early (skipped) rather than run to the end. */
  partial?: boolean;
}

export const PHASE_LABEL: Record<Phase, string> = { focus: 'Focus', short: 'Short break', long: 'Long break' };
export const PHASE_COLOR: Record<Phase, string> = {
  focus: 'var(--app-accent-ink)', short: 'var(--app-green-ink)', long: 'var(--app-data-teal)',
};

// ── Formatting ────────────────────────────────────────────────

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 05:00 / 1:05:00 — whole seconds, rounded up so a countdown never shows 00:00 while time remains. */
export function fmtClock(ms: number, roundUp = false): string {
  const total = Math.max(0, roundUp ? Math.ceil(ms / 1000) : Math.floor(ms / 1000));
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}

/** 01:23.45 / 1:01:23.45 — stopwatch with centiseconds. */
export function fmtPrecise(ms: number): string {
  const cs = Math.floor((ms % 1000) / 10);
  return `${fmtClock(ms)}.${pad2(cs)}`;
}

/** Human duration for totals: 2h 05m · 25m · 40s. */
export function fmtDur(ms: number): string {
  const mins = Math.round(ms / 60000);
  if (ms < 60000) return `${Math.max(0, Math.round(ms / 1000))}s`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return h ? `${h}h ${pad2(m)}m` : `${m}m`;
}

/** Decimal hours for timesheets: 1.25 */
export const fmtHours = (ms: number) => (ms / 3600000).toFixed(2);

export function fmtTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/**
 * Parse a typed duration. Bare numbers are minutes ("25", "1.5"); colon forms are m:ss or h:mm:ss;
 * units may be combined ("1h30m", "1h 30", "90s", "2.5h"). Returns milliseconds, or null if unreadable.
 */
export function parseDuration(input: string): number | null {
  const s = input.trim().toLowerCase();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(parseFloat(s) * 60000) || null;
  const colon = s.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  if (colon) {
    const [a, b, c] = [colon[1], colon[2], colon[3]].map(x => (x == null ? null : parseInt(x, 10)));
    const ms = c == null ? (a! * 60 + b!) * 1000 : (a! * 3600 + b! * 60 + c) * 1000;
    return ms || null;
  }
  const re = /(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)?/g;
  let ms = 0, matched = '', last: string | undefined;
  for (const m of s.matchAll(re)) {
    const n = parseFloat(m[1]);
    // A trailing bare number after hours means minutes ("1h 30"); after minutes, seconds.
    const unit = m[2]?.[0] ?? (last === 'h' ? 'm' : last === 'm' ? 's' : 'm');
    ms += n * (unit === 'h' ? 3600000 : unit === 'm' ? 60000 : 1000);
    matched += m[0];
    last = unit;
  }
  if (matched.replace(/\s/g, '') !== s.replace(/\s/g, '')) return null;
  return Math.round(ms) || null;
}

// ── Days ──────────────────────────────────────────────────────

export function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function dayStart(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Shift a day-start timestamp by whole days (DST-safe). */
export function addDays(ts: number, n: number): number {
  const d = new Date(ts);
  d.setDate(d.getDate() + n);
  return dayStart(d.getTime());
}

export function dayTitle(ts: number, now = Date.now()): string {
  const diff = Math.round((dayStart(now) - dayStart(ts)) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return new Date(ts).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}

export function entriesOn(log: Entry[], day: number): Entry[] {
  const key = dayKey(day);
  return log.filter(e => dayKey(e.start) === key).sort((a, b) => a.start - b.start);
}

export interface LabelTotal { label: string; ms: number; count: number; }

export function totalsByLabel(entries: Entry[]): LabelTotal[] {
  const map = new Map<string, LabelTotal>();
  for (const e of entries) {
    const t = map.get(e.label) ?? { label: e.label, ms: 0, count: 0 };
    t.ms += e.ms;
    t.count++;
    map.set(e.label, t);
  }
  return [...map.values()].sort((a, b) => b.ms - a.ms);
}

/**
 * Wall-clock time covered by any entry. A focus session and a tracked task can overlap,
 * so the day total is the union of their spans, not the sum of entry durations.
 */
export function coveredMs(entries: Entry[]): number {
  const spans = entries.map(e => [e.end - e.ms, e.end] as const).sort((a, b) => a[0] - b[0]);
  let total = 0, curS = -1, curE = -1;
  for (const [s, e] of spans) {
    if (s > curE) { if (curE > curS) total += curE - curS; curS = s; curE = e; }
    else curE = Math.max(curE, e);
  }
  if (curE > curS) total += curE - curS;
  return total;
}

/** Most recently used labels across the log, newest first. */
export function recentLabels(log: Entry[], max = 8): string[] {
  const seen = new Set<string>();
  for (const e of [...log].sort((a, b) => b.end - a.end)) {
    if (e.label && e.label !== 'Focus') seen.add(e.label);
    if (seen.size >= max) break;
  }
  return [...seen];
}

// ── Exports ───────────────────────────────────────────────────

export function summaryText(day: number, entries: Entry[]): string {
  const date = new Date(day).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const lines = [`${date} — ${fmtDur(coveredMs(entries))} tracked`];
  for (const t of totalsByLabel(entries)) lines.push(`• ${t.label} — ${fmtDur(t.ms)}`);
  return lines.join('\n');
}

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function entriesCsv(entries: Entry[]): string {
  const rows = [['Date', 'Start', 'End', 'Task', 'Type', 'Minutes', 'Hours']];
  for (const e of entries) {
    rows.push([
      dayKey(e.start), fmtTime(e.start), fmtTime(e.end), e.label,
      e.kind === 'focus' ? (e.partial ? 'Focus (ended early)' : 'Focus') : 'Tracked',
      String(Math.round(e.ms / 60000)), fmtHours(e.ms),
    ]);
  }
  return rows.map(r => r.map(csvCell).join(',')).join('\n');
}

// ── Storage ───────────────────────────────────────────────────

export const KEYS = {
  settings: 'app.focus.settings',
  log: 'app.focus.log',
  state: 'app.focus.state',
} as const;

/** Entries older than this are dropped on load to keep storage small. */
const KEEP_DAYS = 90;

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = readText(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch { return fallback; }
}

export function loadLog(): Entry[] {
  try {
    const raw = readJson(KEYS.log, []);
    const cutoff = Date.now() - KEEP_DAYS * 86400000;
    return Array.isArray(raw) ? raw.filter((e: Entry) => e && typeof e.start === 'number' && e.end >= cutoff) : [];
  } catch { return []; }
}

export function save(key: string, value: unknown) {
  writeJson(key, value);
}

export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

// ── Sound ─────────────────────────────────────────────────────

let audio: AudioContext | null = null;

/** Call from a user gesture so the browser allows sound later. */
export function primeAudio() {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
  } catch { /* no audio */ }
}

/** Three soft beeps (two for a break ending), generated — no audio files. */
export function chime(count = 3) {
  try {
    audio ??= new AudioContext();
    const t0 = audio.currentTime + 0.05;
    for (let i = 0; i < count; i++) {
      const osc = audio.createOscillator(), gain = audio.createGain();
      const t = t0 + i * 0.32;
      osc.type = 'sine';
      osc.frequency.value = i === count - 1 ? 1046.5 : 880;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.25, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      osc.connect(gain).connect(audio.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    }
  } catch { /* no audio */ }
}
