import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';
import {
  PRIORITIES, Priority, STORE_KEY, Status, Store, Task, daysFrom, dueText, loadStore, priorityRank, sanitize, shift, statusLabel, todayISO,
} from './tasks';
import { readJson, writeJson, writeText } from '../../../lib/storage';
import { ToastService } from '../../../lib/toast.service';

/** Smart lists in the sidebar; tags are 'tag:<name>'. */
export type ListId = 'today' | 'upcoming' | 'all' | 'waiting' | 'nodate' | 'done' | `tag:${string}`;
export interface Group { id: string; label: string; tone?: 'late' | 'today'; tasks: Task[] }

const UI_KEY = 'app.tasks.ui';

/** All My Tasks state and changes. Provided by TasksComponent and shared with its parts. */
@Injectable()
export class TasksStore {
  readonly data = signal<Store>(loadStore());
  private ui = readJson(UI_KEY, {});
  readonly view = signal<'list' | 'board'>(this.ui.view === 'board' ? 'board' : 'list');
  readonly list = signal<ListId>(typeof this.ui.list === 'string' ? this.ui.list : 'today');
  readonly q = signal('');
  readonly openId = signal(0);
  readonly today = signal(todayISO());
  private readonly toast = inject(ToastService);
  /** Tasks just ticked: shown struck through for a moment before they move to Completed. */
  readonly completing = signal<Set<number>>(new Set());
  private undoState: Store | null = null;
  private lastWritten = '';

  readonly tasks = computed(() => this.data().tasks);
  readonly open = computed(() => this.tasks().filter(t => t.status !== 'done' || this.completing().has(t.id)));
  readonly current = computed(() => this.tasks().find(t => t.id === this.openId()) ?? null);
  readonly allTags = computed(() => {
    const m = new Map<string, number>();
    for (const t of this.tasks()) if (t.status !== 'done') for (const g of t.tags) m.set(g, (m.get(g) ?? 0) + 1);
    for (const t of this.tasks()) for (const g of t.tags) if (!m.has(g)) m.set(g, 0);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count }));
  });

  readonly counts = computed(() => {
    const open = this.tasks().filter(t => t.status !== 'done');
    const t = this.today();
    return {
      today: open.filter(x => x.due && x.due <= t).length,
      overdue: open.filter(x => x.due && x.due < t).length,
      upcoming: open.filter(x => x.due > t).length,
      all: open.length,
      waiting: open.filter(x => x.status === 'waiting').length,
      nodate: open.filter(x => !x.due).length,
      done: this.tasks().length - open.length,
      doneToday: this.tasks().filter(x => x.status === 'done' && x.doneAt && new Date(x.doneAt).toDateString() === new Date().toDateString()).length,
    };
  });

  /** Tasks for the selected list (or search), before grouping. */
  readonly inList = computed(() => {
    const words = this.q().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      return this.tasks().filter(t => {
        const hay = `#${t.id} ${t.title} ${t.description} ${t.tags.map(g => '#' + g).join(' ')} ${t.waitingOn} ${t.checklist.map(c => c.text).join(' ')} ${t.log.filter(l => l.note).map(l => l.text).join(' ')}`.toLowerCase();
        return words.every(w => hay.includes(w));
      });
    }
    const l = this.list(), today = this.today(), open = this.open();
    if (l === 'done') return this.tasks().filter(t => t.status === 'done' && !this.completing().has(t.id));
    if (l === 'today') return open.filter(t => t.due && t.due <= today);
    if (l === 'upcoming') return open.filter(t => t.due > today);
    if (l === 'waiting') return open.filter(t => t.status === 'waiting');
    if (l === 'nodate') return open.filter(t => !t.due);
    if (l.startsWith('tag:')) { const g = l.slice(4); return open.filter(t => t.tags.includes(g)); }
    return open;
  });

  readonly groups = computed<Group[]>(() => {
    const tasks = [...this.inList()].sort(byImportance);
    const today = this.today();
    if (this.q().trim()) {
      const open = tasks.filter(t => t.status !== 'done'), done = tasks.filter(t => t.status === 'done');
      return [{ id: 'open', label: 'Open', tasks: open }, { id: 'done', label: 'Completed', tasks: done }].filter(g => g.tasks.length);
    }
    const l = this.list();
    if (l === 'done') {
      const byDay = new Map<string, Task[]>();
      for (const t of tasks.sort((a, b) => (b.doneAt ?? b.updated) - (a.doneAt ?? a.updated))) {
        const d = new Date(t.doneAt ?? t.updated);
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const label = iso === today ? 'Today' : iso === shift(today, -1) ? 'Yesterday' : d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
        (byDay.get(label) ?? byDay.set(label, []).get(label)!).push(t);
      }
      return [...byDay].map(([label, ts]) => ({ id: label, label, tasks: ts }));
    }
    if (l === 'waiting') {
      const by = new Map<string, Task[]>();
      for (const t of tasks) { const k = t.waitingOn || 'Someone'; (by.get(k) ?? by.set(k, []).get(k)!).push(t); }
      return [...by].sort((a, b) => a[0].localeCompare(b[0])).map(([k, ts]) => ({ id: k, label: k === 'Someone' ? 'Not said who' : k, tasks: ts }));
    }
    if (l === 'nodate') return [{ id: 'all', label: '', tasks }];
    // Group by when it's due.
    const order: [string, string, ((t: Task) => boolean), Group['tone']?][] = [
      ['late', 'Overdue', t => !!t.due && t.due < today, 'late'],
      ['today', 'Today', t => t.due === today, 'today'],
      ['tomorrow', 'Tomorrow', t => t.due === shift(today, 1)],
      ['week', 'Next 7 days', t => !!t.due && t.due > shift(today, 1) && t.due <= shift(today, 7)],
      ['later', 'Later', t => !!t.due && t.due > shift(today, 7)],
      ['none', 'No due date', t => !t.due],
    ];
    const out: Group[] = [];
    for (const [id, label, f, tone] of order) {
      const ts = tasks.filter(f);
      if (ts.length) out.push({ id, label, tone, tasks: id === 'week' || id === 'later' ? ts.sort((a, b) => a.due.localeCompare(b.due) || byImportance(a, b)) : ts });
    }
    return out;
  });

  readonly listTitle = computed(() => {
    if (this.q().trim()) return `Search: "${this.q().trim()}"`;
    const l = this.list();
    return l.startsWith('tag:') ? '#' + l.slice(4) : ({ today: 'Today', upcoming: 'Upcoming', all: 'All tasks', waiting: 'Waiting on others', nodate: 'No due date', done: 'Completed' } as Record<string, string>)[l] ?? 'Tasks';
  });

  constructor() {
    effect(() => {
      const json = JSON.stringify(this.data());
      if (json === this.lastWritten) return;
      this.lastWritten = json;
      if (writeText(STORE_KEY, json)) window.dispatchEvent(new Event('app:tasks')); else this.flash('Could not save: browser storage is full or blocked');
    });
    effect(() => { writeJson(UI_KEY, { view: this.view(), list: this.list() }); });
    // A tag list whose tag no longer exists falls back to Today.
    effect(() => { const l = this.list(); if (l.startsWith('tag:') && !this.allTags().some(t => t.name === l.slice(4))) this.list.set('today'); });
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORE_KEY || !e.newValue || e.newValue === this.lastWritten) return;
      try { const s = sanitize(JSON.parse(e.newValue)); if (s) { this.lastWritten = e.newValue; this.data.set(s); } } catch { /* ignore */ }
    };
    window.addEventListener('storage', onStorage);
    const tick = setInterval(() => { const d = todayISO(); if (d !== this.today()) this.today.set(d); }, 60_000);
    inject(DestroyRef).onDestroy(() => { window.removeEventListener('storage', onStorage); clearInterval(tick); });
  }

  // ── Labels ───────────────────────────────────────────────────────────────

  dueText(d: string) { return dueText(d, this.today()); }
  late(t: Task) { return !!t.due && t.status !== 'done' && t.due < this.today(); }
  soon(t: Task) { return !!t.due && t.status !== 'done' && !this.late(t) && daysFrom(this.today(), t.due) <= 1; }
  prioLabel(p: Priority) { return PRIORITIES.find(x => x.id === p)?.label ?? p; }

  // ── Changes ──────────────────────────────────────────────────────────────

  private snap() { this.undoState = this.data(); }
  private patch(id: number, f: (t: Task) => Task) {
    this.data.update(s => ({ ...s, tasks: s.tasks.map(t => (t.id === id ? { ...f(t), updated: Date.now() } : t)) }));
  }
  private logged(t: Task, text: string, note = false): Task { return { ...t, log: [...t.log, { at: Date.now(), text, ...(note ? { note: true } : {}) }].slice(-500) }; }

  add(p: { title: string; due?: string; priority?: Priority; tags?: string[]; waitingOn?: string }) {
    const now = Date.now();
    const minOrder = Math.min(0, ...this.tasks().filter(t => t.status === 'todo').map(t => t.order));
    const id = this.data().nextId;
    const t: Task = {
      id, title: p.title.slice(0, 500), description: '', status: p.waitingOn ? 'waiting' : 'todo', priority: p.priority ?? 'normal',
      due: p.due ?? '', tags: p.tags ?? [], waitingOn: p.waitingOn ?? '', checklist: [], log: [{ at: now, text: 'Created' }],
      created: now, updated: now, order: minOrder - 1,
    };
    this.data.update(s => ({ ...s, nextId: id + 1, tasks: [...s.tasks, t] }));
    return id;
  }

  edit(t: Task, p: Partial<Task>, logText?: string) {
    const changed = (Object.keys(p) as (keyof Task)[]).some(k => JSON.stringify(t[k]) !== JSON.stringify(p[k]));
    if (changed) this.patch(t.id, x => (logText ? this.logged({ ...x, ...p }, logText) : { ...x, ...p }));
  }
  setDue(t: Task, due: string) { this.edit(t, { due }, due ? `Due date set to ${this.dueText(due)}` : 'Due date removed'); }
  setPriority(t: Task, p: Priority) { this.edit(t, { priority: p }, `Priority set to ${this.prioLabel(p)}`); }
  setTags(t: Task, tags: string[]) { this.edit(t, { tags: [...new Set(tags.map(x => x.toLowerCase().replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 30)).filter(Boolean))] }); }

  setStatus(t: Task, s: Status, order?: number) {
    if (t.status === s && order === undefined) return;
    if (s === 'done' && t.status !== 'done') this.snap();
    this.patch(t.id, x => {
      let y: Task = { ...x, status: s, ...(order !== undefined ? { order } : {}) };
      if (x.status !== s) {
        y = this.logged(y, `Moved to ${statusLabel(s)}`);
        if (s === 'done') y.doneAt = Date.now(); else delete y.doneAt;
      }
      return y;
    });
    if (s === 'done' && t.status !== 'done') this.flash(`Done: ${t.title.length > 40 ? t.title.slice(0, 40) + '…' : t.title}`, true);
  }

  /** Tick a task: strike it through for a moment, then it moves to Completed. Unticking reopens it. */
  toggleDone(t: Task) {
    if (t.status === 'done') { this.setStatus(t, 'todo'); this.flash('Reopened'); return; }
    this.setStatus(t, 'done');
    this.completing.update(s => new Set(s).add(t.id));
    setTimeout(() => this.completing.update(s => { const n = new Set(s); n.delete(t.id); return n; }), 700);
  }

  addCheck(t: Task, text: string) {
    const v = text.trim();
    if (v) this.patch(t.id, x => ({ ...x, checklist: [...x.checklist, { id: Math.max(0, ...x.checklist.map(c => c.id)) + 1, text: v.slice(0, 500), done: false }] }));
  }
  toggleCheck(t: Task, id: number) { this.patch(t.id, x => ({ ...x, checklist: x.checklist.map(c => (c.id === id ? { ...c, done: !c.done } : c)) })); }
  editCheck(t: Task, id: number, text: string) {
    const v = text.trim();
    if (!v) { this.removeCheck(t, id); return; }
    this.patch(t.id, x => ({ ...x, checklist: x.checklist.map(c => (c.id === id ? { ...c, text: v.slice(0, 500) } : c)) }));
  }
  removeCheck(t: Task, id: number) { this.patch(t.id, x => ({ ...x, checklist: x.checklist.filter(c => c.id !== id) })); }
  addNote(t: Task, text: string) { const v = text.trim(); if (v) this.patch(t.id, x => this.logged(x, v.slice(0, 5000), true)); }

  remove(t: Task) {
    this.snap();
    this.data.update(s => ({ ...s, tasks: s.tasks.filter(x => x.id !== t.id) }));
    if (this.openId() === t.id) this.openId.set(0);
    this.flash('Task deleted', true);
  }
  clearDone() {
    const n = this.counts().done;
    this.snap();
    this.data.update(s => ({ ...s, tasks: s.tasks.filter(t => t.status !== 'done') }));
    if (this.current()?.status === 'done') this.openId.set(0);
    this.flash(`Removed ${n} finished task${n === 1 ? '' : 's'}`, true);
  }
  replaceAll(s: Store) { this.snap(); this.data.set(s); this.openId.set(0); this.flash(`Restored ${s.tasks.length} task${s.tasks.length === 1 ? '' : 's'}`, true); }

  flash(text: string, undo = false) {
    if (!undo) this.undoState = null;
    const before = this.undoState;
    this.toast.show(text, before ? () => this.undo(before) : undefined);
  }
  private undo(before: Store) { this.data.set(before); this.undoState = null; this.completing.set(new Set()); }
}

/** Most pressing first: overdue/earlier due, then priority, then your own order. */
export function byImportance(a: Task, b: Task) {
  return priorityRank(a.priority) - priorityRank(b.priority) || (a.due || '9999').localeCompare(b.due || '9999') || a.order - b.order;
}
