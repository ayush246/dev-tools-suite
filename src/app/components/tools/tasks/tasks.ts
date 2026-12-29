/** My Tasks: data model, storage format and the quick-add parser. Stored only in this browser. */

import { takeDate } from '../../../lib/nl-date';
import { readJson } from '../../../lib/storage';

export type Status = 'todo' | 'doing' | 'waiting' | 'done';
export type Priority = 'low' | 'normal' | 'high' | 'urgent';

export interface CheckItem { id: number; text: string; done: boolean }
export interface LogEntry { at: number; text: string; note?: boolean }

export interface Task {
  id: number;
  title: string;
  description: string;
  status: Status;
  priority: Priority;
  due: string;          // YYYY-MM-DD or ''
  tags: string[];
  waitingOn: string;
  checklist: CheckItem[];
  log: LogEntry[];
  created: number;
  updated: number;
  doneAt?: number;
  order: number;
}

export interface Store { version: 1; nextId: number; tasks: Task[] }

export const STATUSES: { id: Status; label: string; icon: string }[] = [
  { id: 'todo', label: 'To do', icon: 'radio_button_unchecked' },
  { id: 'doing', label: 'In progress', icon: 'progress_activity' },
  { id: 'waiting', label: 'Waiting on someone', icon: 'hourglass_top' },
  { id: 'done', label: 'Done', icon: 'check_circle' },
];
export const PRIORITIES: { id: Priority; label: string; rank: number }[] = [
  { id: 'urgent', label: 'Urgent', rank: 0 },
  { id: 'high', label: 'High', rank: 1 },
  { id: 'normal', label: 'Normal', rank: 2 },
  { id: 'low', label: 'Low', rank: 3 },
];
export const statusLabel = (s: Status) => STATUSES.find(x => x.id === s)?.label ?? s;
export const priorityRank = (p: Priority) => PRIORITIES.find(x => x.id === p)?.rank ?? 2;

// ── Dates (local calendar days) ─────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0');
export const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayISO = () => isoOf(new Date());
export function shift(iso: string, days: number) {
  const [y, m, d] = iso.split('-').map(Number);
  return isoOf(new Date(y, m - 1, d + days));
}
export function daysFrom(today: string, iso: string) {
  const [a, b] = [today, iso].map(s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); });
  return Math.round((b - a) / 86_400_000);
}

/** "Today", "Tomorrow", "Fri", "3 Jan", "2 days late" … */
export function dueText(due: string, today: string): string {
  const n = daysFrom(today, due);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  const [y, m, d] = due.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (n > 1 && n < 7) return dt.toLocaleDateString('en-GB', { weekday: 'long' });
  const same = y === +today.slice(0, 4);
  return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(same ? {} : { year: 'numeric' }) });
}

// ── Quick add ───────────────────────────────────────────────────────────────

export interface Quick { title: string; priority?: Priority; due?: string; tags: string[]; waitingOn?: string }

/**
 * "Call the electrician tomorrow !high #ops @Sam" →
 * title "Call the electrician", due tomorrow, priority high, tag ops, waiting on Sam.
 */
export function parseQuick(input: string, today = todayISO()): Quick {
  let s = ` ${input} `;
  const q: Quick = { title: '', tags: [] };
  const take = (re: RegExp, f: (m: RegExpMatchArray) => boolean | void) => {
    const m = s.match(re);
    if (m && f(m) !== false) s = s.replace(m[0], ' ');
  };
  take(/\s!(urgent|high|normal|low|u|h|n|l)\b/i, m => {
    const k = m[1].toLowerCase();
    q.priority = ({ u: 'urgent', h: 'high', n: 'normal', l: 'low' } as Record<string, Priority>)[k] ?? (k as Priority);
  });
  take(/\s!!+(?=\s)/, () => { q.priority ??= 'urgent'; });
  let m: RegExpMatchArray | null;
  while ((m = s.match(/\s#([\p{L}\p{N}_-]{1,30})(?=\s)/u))) { if (!q.tags.includes(m[1].toLowerCase())) q.tags.push(m[1].toLowerCase()); s = s.replace(m[0], ' '); }
  take(/\s@([\p{L}][\p{L}\p{N}._-]{0,30})(?=\s)/u, mm => { q.waitingOn = mm[1]; });

  const d = takeDate(s, today);
  if (d) { q.due = d.date; s = d.rest; }
  q.title = s.replace(/\s+/g, ' ').trim();
  return q;
}

// ── Storage ─────────────────────────────────────────────────────────────────

export const STORE_KEY = 'app.tasks';
const STATUS_IDS = new Set(STATUSES.map(s => s.id));
const PRIO_IDS = new Set(PRIORITIES.map(p => p.id));
const str = (v: unknown, max = 20_000) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown, def: number) => (typeof v === 'number' && isFinite(v) ? v : def);

/** Accepts anything (localStorage or an imported backup file) and returns a clean store, dropping what doesn't fit. */
export function sanitize(raw: unknown): Store | null {
  const r = raw as Partial<Store> | null;
  if (!r || typeof r !== 'object' || !Array.isArray(r.tasks)) return null;
  const now = Date.now();
  const seen = new Set<number>();
  const tasks: Task[] = [];
  for (const t of r.tasks as Partial<Task>[]) {
    if (!t || typeof t !== 'object') continue;
    const id = Math.floor(num(t.id, 0));
    if (id <= 0 || seen.has(id)) continue;
    seen.add(id);
    tasks.push({
      id,
      title: str(t.title, 500) || 'Untitled',
      description: str(t.description),
      status: STATUS_IDS.has(t.status as Status) ? (t.status as Status) : 'todo',
      priority: PRIO_IDS.has(t.priority as Priority) ? (t.priority as Priority) : 'normal',
      due: /^\d{4}-\d{2}-\d{2}$/.test(str(t.due)) ? str(t.due) : '',
      tags: Array.isArray(t.tags) ? t.tags.map(x => str(x, 30).toLowerCase()).filter(Boolean).slice(0, 20) : [],
      waitingOn: str(t.waitingOn, 100),
      checklist: Array.isArray(t.checklist) ? t.checklist.filter(c => c && typeof c === 'object').slice(0, 200).map((c, i) => ({ id: Math.floor(num(c.id, i + 1)), text: str(c.text, 500), done: c.done === true })) : [],
      log: Array.isArray(t.log) ? t.log.filter(l => l && typeof l === 'object').slice(-500).map(l => ({ at: num(l.at, now), text: str(l.text, 5000), ...(l.note ? { note: true } : {}) })) : [],
      created: num(t.created, now),
      updated: num(t.updated, now),
      ...(typeof t.doneAt === 'number' ? { doneAt: t.doneAt } : {}),
      order: num(t.order, id),
    });
  }
  const maxId = tasks.reduce((m, t) => Math.max(m, t.id), 0);
  return { version: 1, nextId: Math.max(maxId + 1, Math.floor(num(r.nextId, 1))), tasks };
}

export function loadStore(): Store {
  try { const s = sanitize(readJson(STORE_KEY, null)); if (s) return s; } catch { /* corrupt or blocked */ }
  return { version: 1, nextId: 1, tasks: [] };
}

export function tasksCsv(tasks: Task[]): string {
  const esc = (c: string) => { const v = /^[=+@\t\r]|^-(?![\d.])/.test(c) ? `'${c}` : c; return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const head = ['ID', 'Title', 'Status', 'Priority', 'Due', 'Tags', 'Waiting on', 'Checklist', 'Description', 'Created', 'Updated'];
  const dt = (ms: number) => new Date(ms).toLocaleString('en-GB');
  const rows = tasks.map(t => [`#${t.id}`, t.title, statusLabel(t.status), t.priority, t.due, t.tags.join(' '), t.waitingOn,
    t.checklist.length ? `${t.checklist.filter(c => c.done).length}/${t.checklist.length}` : '', t.description, dt(t.created), dt(t.updated)]);
  return [head, ...rows].map(r => r.map(esc).join(',')).join('\r\n');
}
