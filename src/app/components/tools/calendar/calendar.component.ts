import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, effect, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { CalendarStore } from './calendar.store';
import { MonthViewComponent } from './month-view.component';
import { TimeGridComponent } from './time-grid.component';
import { AgendaViewComponent } from './agenda-view.component';
import { EventEditorComponent } from './event-editor.component';
import { CalDialogsComponent } from './cal-dialogs.component';
import { WD_SHORT, addDays, pretty, weekday } from './dates';
import { CATS, CatId, View, catOf, occurrenceOn, parseEventText, parseIcs, repeatLabel, sanitize, timeLabel, toIcs, toMin } from './cal';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob } from '../../../lib/files';
import { pad2 } from '../../../lib/values';

@Component({
  selector: 'app-calendar',
  imports: [ToolHeaderComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatIconModule, MatMenuModule, MatTooltipModule,
    MonthViewComponent, TimeGridComponent, AgendaViewComponent, EventEditorComponent, CalDialogsComponent],
  providers: [CalendarStore],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './calendar.component.scss',
  templateUrl: './calendar.component.html',
})
export class CalendarComponent {
  readonly store = inject(CalendarStore);
  private host = inject(ElementRef<HTMLElement>);
  private qaEl = viewChild<ElementRef<HTMLInputElement>>('qa');
  private findEl = viewChild<ElementRef<HTMLInputElement>>('find');
  readonly CATS = CATS;
  readonly pretty = pretty;
  readonly timeLabel = timeLabel;
  readonly repeatLabel = repeatLabel;

  readonly quick = signal('');
  readonly q = signal('');
  readonly mini = signal(this.store.cursor().slice(0, 7));

  readonly preview = computed(() => {
    const v = this.quick().trim();
    // No date typed: today, or the open day in Day view.
    return v ? parseEventText(v, this.store.view() === 'day' ? this.store.cursor() : this.store.today(), this.store.today()) : null;
  });
  readonly results = computed(() => this.store.search(this.q()));
  readonly hidden = computed(() => new Set(this.store.settings().hidden));
  readonly counts = computed(() => { const m = new Map<CatId, number>(); for (const e of this.store.data().events) m.set(e.cat, (m.get(e.cat) ?? 0) + 1); return m; });

  readonly summary = computed(() => {
    const t = this.store.today();
    const items = this.store.data().events.filter(e => occurrenceOn(e, t));
    if (!this.store.data().events.length) return 'Your own calendar for meetings, leave, birthdays and reminders. Saved in this browser only.';
    const now = this.store.minute();
    const next = items.filter(e => !e.allDay && toMin(e.end) > now).sort((a, b) => a.start.localeCompare(b.start))[0];
    const parts = [items.length ? `${items.length} event${items.length === 1 ? '' : 's'} today` : 'Nothing on today'];
    if (next) parts.push(toMin(next.start) <= now ? `now: ${next.title}` : `next: ${next.title} at ${timeLabel(next.start)}`);
    const tasks = this.store.tasks().filter(x => x.due === t).length;
    if (tasks) parts.push(`${tasks} task${tasks === 1 ? '' : 's'} due`);
    return parts.join(' · ');
  });

  // Mini month
  readonly miniTitle = computed(() => { const [y, m] = this.mini().split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }); });
  readonly miniWeekdays = computed(() => { const ws = this.store.settings().weekStart; return Array.from({ length: 7 }, (_, i) => WD_SHORT[(i + ws) % 7][0]); });
  readonly miniCells = computed(() => {
    const first = this.mini() + '-01', ws = this.store.settings().weekStart;
    const start = addDays(first, -((weekday(first) - ws + 7) % 7));
    const { from, to } = this.store.range();
    const evs = this.store.shown();
    return Array.from({ length: 42 }, (_, i) => {
      const d = addDays(start, i);
      return { d, inMonth: d.startsWith(this.mini()), inRange: this.store.view() !== 'month' && d >= from && d <= to, busy: evs.some(e => occurrenceOn(e, d)) };
    });
  });

  constructor() {
    effect(() => this.mini.set(this.store.cursor().slice(0, 7)));
    inject(HandoffService).receive('/calendar', h => {
      if (h.file && /\.ics$/i.test(h.file.name)) void this.readIcs(h.file);
      else if (h.text && /^\s*BEGIN:VCALENDAR/i.test(h.text)) void this.readIcs(new File([h.text], 'Pasted invite.ics', { type: 'text/calendar' }));
      else if (h.text) this.quick.set(h.text.split('\n')[0].slice(0, 300));
    });
  }

  catColor(id: CatId) { return catOf(id).color; }
  miniShift(n: number) { const [y, m] = this.mini().split('-').map(Number); const d = new Date(y, m - 1 + n, 1); this.mini.set(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`); }

  addQuick() {
    const p = this.preview();
    if (!p || !p.title) return;
    this.store.add({ title: p.title, date: p.date, endDate: p.date, allDay: p.allDay, start: p.start, end: p.end, repeat: p.repeat, cat: p.cat ?? 'work', location: p.location, remind: p.allDay ? -1 : 10 });
    if (p.date < this.store.range().from || p.date > this.store.range().to) this.store.go(p.date);
    this.quick.set('');
  }
  openQuick() {
    const p = this.preview();
    if (!p) return;
    this.store.newEvent(p.date, p.start, p.end, { title: p.title, repeat: p.repeat, cat: p.cat ?? 'work', location: p.location });
    this.quick.set('');
  }

  pick(r: { ev: import('./cal').CalEvent; when: string }) {
    this.q.set('');
    this.store.go(r.when);
    this.store.edit(r.ev, r.when);
  }

  // ── Files ────────────────────────────────────────────────────────────────

  private pickFile(accept: string, then: (f: File) => void) {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    inp.onchange = () => { const f = inp.files?.[0]; if (f) then(f); };
    inp.click();
  }
  private download(text: string, name: string, type: string) {
    saveBlob(text, name, type);
  }
  importIcs() { this.pickFile('.ics,text/calendar', f => void this.readIcs(f)); }
  private async readIcs(f: File) {
    if (f.size > 15_000_000) { this.store.flash('That file is too large'); return; }
    const { events, skipped } = parseIcs(await f.text());
    if (!events.length) { this.store.flash(skipped ? 'None of the events in that file could be read' : 'No events found in that file'); return; }
    const n = this.store.importEvents(events);
    this.store.flash(`Imported ${n} event${n === 1 ? '' : 's'}${events.length - n ? `, ${events.length - n} already here` : ''}${skipped ? `, ${skipped} skipped (repeats like "every 2 weeks" aren't supported)` : ''}`, true);
  }
  exportIcs() { this.download(toIcs(this.store.data().events), `my-calendar-${this.store.today()}.ics`, 'text/calendar'); }
  backup() { this.download(JSON.stringify(this.store.data(), null, 2), `my-calendar-backup-${this.store.today()}.json`, 'application/json'); }
  restore() {
    this.pickFile('.json,application/json', async f => {
      let s = null;
      try { s = f.size < 30_000_000 ? sanitize(JSON.parse(await f.text())) : null; } catch { s = null; }
      if (!s) { this.store.flash('That file is not a My Calendar backup'); return; }
      const n = this.store.data().events.length;
      if (n && !confirm(`Replace your ${n} current event${n === 1 ? '' : 's'} with the ${s.events.length} in this backup?`)) return;
      this.store.replaceAll(s);
    });
  }

  // ── Keyboard ─────────────────────────────────────────────────────────────

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (!(this.host.nativeElement as HTMLElement).offsetParent || this.store.draft() || this.store.dialog()) return;
    const el = e.target as HTMLElement;
    if (el.closest('input, textarea, select, [contenteditable="true"], .cdk-overlay-container') || e.ctrlKey || e.metaKey || e.altKey) return;
    const views: Record<string, View> = { m: 'month', w: 'week', d: 'day', a: 'agenda' };
    const k = e.key.toLowerCase();
    if (k === 't') this.store.goToday();
    else if (e.key === 'ArrowLeft') this.store.step(-1);
    else if (e.key === 'ArrowRight') this.store.step(1);
    else if (views[k]) this.store.setView(views[k]);
    else if (k === 'n') { e.preventDefault(); this.qaEl()?.nativeElement.focus(); }
    else if (e.key === '/') { e.preventDefault(); this.findEl()?.nativeElement.focus(); }
    else return;
  }
}
