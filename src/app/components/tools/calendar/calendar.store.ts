import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';
import { Task, loadStore as loadTasks } from '../tasks/tasks';
import { ISO, addDays, holidayMap, offReason, weekday } from './dates';
import {
  CalEvent, CalStore, CatId, STORE_KEY, Settings, View, catOf, daysBetween, loadStore, nextOccurrence, nowISO, nowMin,
  occurrenceOn, sanitize, sanitizeEvent, startsOn, timeLabel, toMin,
} from './cal';
import { readJson, writeJson, writeText } from '../../../lib/storage';
import { ToastService } from '../../../lib/toast.service';

export interface DayItem {
  key: string;
  kind: 'event' | 'task' | 'holiday';
  title: string;
  color: string;
  allDay: boolean;
  start: string;
  end: string;
  ev?: CalEvent;
  occ?: ISO;        // occurrence start date (repeating / multi-day events)
  taskId?: number;
  first: boolean;   // first / last day of a multi-day event
  last: boolean;
}

export interface Draft { ev: CalEvent; occ?: ISO; isNew: boolean; scope: 'one' | 'all' }
export interface Alert { key: string; title: string; when: string; ev: CalEvent; occ: ISO }

const UI_KEY = 'app.calendar.ui';
const FIRED_KEY = 'app.calendar.fired';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON3 = MONTHS.map(m => m.slice(0, 3));

/** Shared state for the calendar and its views. Provided by CalendarComponent. */
@Injectable()
export class CalendarStore {
  readonly data = signal<CalStore>(loadStore());
  private ui = readJson(UI_KEY, {});
  readonly view = signal<View>(['month', 'week', 'day', 'agenda'].includes(this.ui.view) ? this.ui.view : 'month');
  readonly today = signal(nowISO());
  readonly cursor = signal(nowISO());
  readonly minute = signal(nowMin());
  readonly tasks = signal<Task[]>([]);
  readonly draft = signal<Draft | null>(null);
  readonly dialog = signal<'count' | 'offs' | null>(null);
  private readonly toast = inject(ToastService);
  readonly alerts = signal<Alert[]>([]);
  private undoState: CalStore | null = null;
  private lastWritten = '';
  private fired = new Set<string>(readJson(FIRED_KEY, []));

  readonly settings = computed(() => this.data().settings);
  readonly hmap = computed(() => holidayMap(this.settings().holidays));
  readonly shown = computed(() => { const hid = new Set(this.settings().hidden); return this.data().events.filter(e => !hid.has(e.cat)); });

  /** First and last day the current view shows. */
  readonly range = computed<{ from: ISO; to: ISO }>(() => {
    const c = this.cursor(), ws = this.settings().weekStart;
    switch (this.view()) {
      case 'month': { const first = c.slice(0, 8) + '01'; const from = addDays(first, -((weekday(first) - ws + 7) % 7)); return { from, to: addDays(from, 41) }; }
      case 'week': { const from = addDays(c, -((weekday(c) - ws + 7) % 7)); return { from, to: addDays(from, 6) }; }
      case 'day': return { from: c, to: c };
      default: return { from: c, to: addDays(c, 59) };
    }
  });

  readonly days = computed(() => { const { from, to } = this.range(); const n = daysBetween(from, to) + 1; return Array.from({ length: n }, (_, i) => addDays(from, i)); });

  readonly itemsByDay = computed(() => {
    const out = new Map<ISO, DayItem[]>();
    const s = this.settings();
    const events = this.shown();
    const tasksByDay = new Map<ISO, Task[]>();
    if (s.showTasks) for (const t of this.tasks()) (tasksByDay.get(t.due) ?? tasksByDay.set(t.due, []).get(t.due)!).push(t);
    for (const d of this.days()) {
      const list: DayItem[] = [];
      const h = this.hmap().get(d);
      if (h && s.showHolidays) list.push({ key: 'h' + d, kind: 'holiday', title: h, color: 'var(--app-warn-ink)', allDay: true, start: '', end: '', first: true, last: true });
      for (const ev of events) {
        const occ = occurrenceOn(ev, d);
        if (!occ) continue;
        const span = daysBetween(ev.date, ev.endDate);
        list.push({
          key: `e${ev.id}-${occ}`, kind: 'event', title: ev.title, color: catOf(ev.cat).color, allDay: ev.allDay, start: ev.start, end: ev.end,
          ev, occ, first: d === occ, last: d === addDays(occ, span),
        });
      }
      for (const t of tasksByDay.get(d) ?? []) list.push({ key: 't' + t.id, kind: 'task', title: t.title, color: 'var(--app-accent-ink)', allDay: true, start: '', end: '', taskId: t.id, first: true, last: true });
      list.sort((a, b) => (a.allDay === b.allDay ? 0 : a.allDay ? -1 : 1) || rank(a) - rank(b) || a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
      out.set(d, list);
    }
    return out;
  });

  readonly title = computed(() => {
    const c = this.cursor(), [y, m, d] = c.split('-').map(Number);
    switch (this.view()) {
      case 'month': return `${MONTHS[m - 1]} ${y}`;
      case 'week': {
        const { from, to } = this.range();
        const [, fm, fd] = from.split('-').map(Number), [ty, tm, td] = to.split('-').map(Number);
        return fm === tm ? `${fd} – ${td} ${MON3[tm - 1]} ${ty}` : `${fd} ${MON3[fm - 1]} – ${td} ${MON3[tm - 1]} ${ty}`;
      }
      case 'day': return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      default: return `Next 60 days from ${d} ${MON3[m - 1]}`;
    }
  });

  /** Leave days (working days covered by "Leave & days off" events) in the cursor's year. */
  readonly leave = computed(() => {
    const year = this.cursor().slice(0, 4);
    const evs = this.data().events.filter(e => e.cat === 'leave' && e.date <= `${year}-12-31` && (e.repeat !== 'none' || e.endDate >= `${year}-01-01`));
    if (!evs.length) return null;
    let working = 0, total = 0;
    for (let d = `${year}-01-01`; d.startsWith(year); d = addDays(d, 1)) {
      if (!evs.some(e => occurrenceOn(e, d))) continue;
      total++;
      if (!offReason(d, this.settings().wk, this.hmap())) working++;
    }
    return { year, working, total };
  });

  constructor() {
    effect(() => {
      const json = JSON.stringify(this.data());
      if (json === this.lastWritten) return;
      this.lastWritten = json;
      if (!writeText(STORE_KEY, json)) this.flash('Could not save: browser storage is full or blocked');
    });
    effect(() => { writeJson(UI_KEY, { view: this.view() }); });

    this.refreshTasks();
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'app.tasks') this.refreshTasks();
      if (e.key !== STORE_KEY || !e.newValue || e.newValue === this.lastWritten) return;
      try { const s = sanitize(JSON.parse(e.newValue)); if (s) { this.lastWritten = e.newValue; this.data.set(s); } } catch { /* ignore */ }
    };
    const onTasks = () => this.refreshTasks();
    const onVis = () => { if (!document.hidden) { this.refreshTasks(); this.tick(); } };
    window.addEventListener('storage', onStorage);
    window.addEventListener('app:tasks', onTasks);
    document.addEventListener('visibilitychange', onVis);
    const timer = setInterval(() => this.tick(), 30_000);
    setTimeout(() => this.tick(), 1500);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('app:tasks', onTasks);
      document.removeEventListener('visibilitychange', onVis);
      clearInterval(timer);
     
    });
  }

  refreshTasks() { this.tasks.set(loadTasks().tasks.filter(t => t.due && t.status !== 'done')); }

  // ── Navigation ────────────────────────────────────────────────────────────

  setView(v: View) { if (v === 'agenda' && this.view() !== 'agenda') this.cursor.set(this.today()); this.view.set(v); }
  goToday() { this.cursor.set(this.today()); }
  go(d: ISO, v?: View) { this.cursor.set(d); if (v) this.view.set(v); }
  step(dir: 1 | -1) {
    const c = this.cursor();
    switch (this.view()) {
      case 'month': {
        const [y, m, d] = c.split('-').map(Number);
        const t = new Date(Date.UTC(y, m - 1 + dir, 1));
        const dim = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
        this.cursor.set(`${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, dim)).padStart(2, '0')}`);
        break;
      }
      case 'week': this.cursor.set(addDays(c, 7 * dir)); break;
      case 'day': this.cursor.set(addDays(c, dir)); break;
      default: this.cursor.set(addDays(c, 30 * dir));
    }
  }

  // ── Settings ─────────────────────────────────────────────────────────────

  patchSettings(p: Partial<Settings>) { this.data.update(s => ({ ...s, settings: { ...s.settings, ...p } })); }
  toggleCat(id: CatId) {
    const h = new Set(this.settings().hidden);
    if (h.has(id)) h.delete(id); else h.add(id);
    this.patchSettings({ hidden: [...h] });
  }

  // ── Events ───────────────────────────────────────────────────────────────

  blank(date: ISO, start = '', end = ''): CalEvent {
    const now = Date.now();
    return { id: 0, title: '', date, endDate: date, allDay: !start, start, end, cat: 'work', location: '', notes: '', repeat: 'none', until: '', skip: [], remind: start ? 10 : -1, created: now, updated: now };
  }
  newEvent(date = this.cursor(), start = '', end = '', patch: Partial<CalEvent> = {}) {
    this.draft.set({ ev: { ...this.blank(date, start, end), ...patch }, isNew: true, scope: 'all' });
  }
  edit(ev: CalEvent, occ?: ISO) {
    const o = ev.repeat !== 'none' && occ ? occ : undefined;
    const copy: CalEvent = { ...ev, skip: [...ev.skip] };
    if (o) { const span = daysBetween(ev.date, ev.endDate); copy.date = o; copy.endDate = addDays(o, span); }
    this.draft.set({ ev: copy, occ: o, isNew: false, scope: 'one' });
  }

  private snap() { this.undoState = this.data(); }
  private put(f: (events: CalEvent[]) => CalEvent[], nextId?: number) {
    this.data.update(s => ({ ...s, events: f(s.events), nextId: nextId ?? s.nextId }));
  }
  private insert(e: Partial<CalEvent>): number {
    const id = this.data().nextId;
    const ok = sanitizeEvent({ ...e, created: Date.now(), updated: Date.now() }, id);
    if (ok) this.put(list => [...list, ok], id + 1);
    return id;
  }

  /** Quick add without opening the editor. */
  add(e: Partial<CalEvent>) { const id = this.insert(e); this.flash(`Added "${e.title}"`); return id; }

  save(d: Draft) {
    const e = d.ev;
    if (d.isNew) { this.insert(e); this.flash('Event added'); return; }
    const orig = this.data().events.find(x => x.id === e.id);
    if (!orig) return;
    if (d.occ && d.scope === 'one') {
      // Change one date of a repeating event: take it out of the series and add it as its own event.
      this.put(list => list.map(x => (x.id === orig.id ? { ...x, skip: [...x.skip, d.occ!], updated: Date.now() } : x)));
      this.insert({ ...e, repeat: 'none', until: '', skip: [] });
      this.flash('Changed this date only');
      return;
    }
    let next: CalEvent = { ...e };
    if (d.occ) {
      // Edited "all events" from one occurrence: move the series by the same number of days.
      const delta = daysBetween(d.occ, e.date);
      const span = daysBetween(e.date, e.endDate);
      next = { ...next, date: addDays(orig.date, delta), endDate: addDays(addDays(orig.date, delta), span) };
    }
    const ok = sanitizeEvent({ ...next, updated: Date.now() }, orig.id);
    if (ok) this.put(list => list.map(x => (x.id === orig.id ? ok : x)));
    this.flash('Saved');
  }

  remove(ev: CalEvent, occ: ISO | undefined, scope: 'one' | 'all') {
    this.snap();
    if (occ && scope === 'one' && ev.repeat !== 'none') this.put(list => list.map(x => (x.id === ev.id ? { ...x, skip: [...x.skip, occ] } : x)));
    else this.put(list => list.filter(x => x.id !== ev.id));
    this.draft.set(null);
    this.flash('Event deleted', true);
  }

  duplicate(ev: CalEvent) { const id = this.insert({ ...ev, title: ev.title + ' (copy)' }); const c = this.data().events.find(x => x.id === id); if (c) this.edit(c); }

  /** Drag and drop: to another day and, in week/day view, another start time. Repeating events move this date only. */
  move(ev: CalEvent, occ: ISO, toDate: ISO, toStart?: number) {
    const span = daysBetween(ev.date, ev.endDate);
    const dur = ev.allDay ? 0 : toMin(ev.end) - toMin(ev.start);
    const patch: Partial<CalEvent> = { date: toDate, endDate: addDays(toDate, span) };
    if (toStart !== undefined) {
      const s = Math.max(0, Math.min(toStart, 1439 - Math.max(dur, 15)));
      Object.assign(patch, { allDay: false, start: fmt(s), end: fmt(Math.min(s + (dur || 60), 1439)), endDate: toDate });
    }
    if (occ === toDate && (toStart === undefined || fmt(toStart) === ev.start)) return;
    this.snap();
    if (ev.repeat !== 'none') {
      this.put(list => list.map(x => (x.id === ev.id ? { ...x, skip: [...x.skip, occ] } : x)));
      this.insert({ ...ev, ...patch, repeat: 'none', until: '', skip: [] });
      this.flash('Moved this date only', true);
    } else {
      const ok = sanitizeEvent({ ...ev, ...patch, updated: Date.now() }, ev.id);
      if (ok) this.put(list => list.map(x => (x.id === ev.id ? ok : x)));
      this.flash('Moved', true);
    }
  }

  importEvents(list: Partial<CalEvent>[]) {
    this.snap();
    // Skip exact duplicates (same title, date and time), so importing the same file twice is harmless.
    const have = new Set(this.data().events.map(e => `${e.title}|${e.date}|${e.start}`));
    let n = 0;
    for (const e of list) { const k = `${(e.title ?? '').trim() || 'Untitled'}|${e.date}|${e.allDay ? '' : e.start}`; if (have.has(k)) continue; have.add(k); this.insert(e); n++; }
    return n;
  }
  replaceAll(s: CalStore) { this.snap(); this.data.set(s); this.flash(`Restored ${s.events.length} events`, true); }

  // ── Toast + undo ─────────────────────────────────────────────────────────

  flash(text: string, undo = false) {
    if (!undo) this.undoState = null;
    const before = this.undoState;
    this.toast.show(text, before ? () => this.undo(before) : undefined);
  }
  private undo(before: CalStore) { this.data.set(before); this.undoState = null; }

  // ── Clock + reminders ────────────────────────────────────────────────────

  private tick() {
    const d = nowISO();
    if (d !== this.today()) this.today.set(d);
    this.minute.set(nowMin());
    this.checkReminders();
  }

  private checkReminders() {
    const now = Date.now();
    const today = this.today();
    for (const day of [today, addDays(today, 1)]) {
      for (const ev of this.data().events) {
        if (ev.remind < 0 || !startsOn(ev, day)) continue;
        const [y, m, dd] = day.split('-').map(Number);
        const startMin = ev.allDay ? 9 * 60 : toMin(ev.start);
        const fireAt = new Date(y, m - 1, dd, 0, startMin).getTime() - ev.remind * 60_000;
        const key = `${ev.id}|${day}|${ev.start}|${ev.remind}`;
        if (now < fireAt || now - fireAt > 15 * 60_000 || this.fired.has(key)) continue;
        this.fired.add(key);
        const when = ev.allDay ? (day === today ? 'Today' : 'Tomorrow') : `${day === today ? 'Today' : 'Tomorrow'} at ${timeLabel(ev.start)}`;
        this.alerts.update(a => [...a.filter(x => x.key !== key), { key, title: ev.title, when, ev, occ: day }]);
        if ('Notification' in window && Notification.permission === 'granted') {
          try { new Notification(ev.title, { body: when + (ev.location ? ` · ${ev.location}` : ''), tag: key }); } catch { /* not allowed here */ }
        }
      }
    }
    writeJson(FIRED_KEY, [...this.fired].slice(-300));
  }
  dismiss(key: string) { this.alerts.update(a => a.filter(x => x.key !== key)); }

  /** Events matching a search, each with the next date it happens (or its last date, if past). */
  search(q: string) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const t = this.today();
    return this.data().events
      .filter(e => { const hay = `${e.title} ${e.location} ${e.notes} ${catOf(e.cat).label}`.toLowerCase(); return words.every(w => hay.includes(w)); })
      .map(e => ({ ev: e, when: nextOccurrence(e, t) ?? e.date }))
      .sort((a, b) => (a.when >= t ? 0 : 1) - (b.when >= t ? 0 : 1) || (a.when >= t ? a.when.localeCompare(b.when) : b.when.localeCompare(a.when)))
      .slice(0, 40);
  }
}

const rank = (i: DayItem) => (i.kind === 'holiday' ? 0 : i.kind === 'event' ? (i.first && i.last ? 2 : 1) : 3);
const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
