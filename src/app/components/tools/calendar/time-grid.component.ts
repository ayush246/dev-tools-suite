import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { CalendarStore, DayItem } from './calendar.store';
import { WD_SHORT, offReason } from './dates';
import { Placed, layoutDay, timeLabel, toMin } from './cal';
import { DRAG_TYPE } from './month-view.component';

const PX = 48; // pixels per hour
const HOURS = Array.from({ length: 24 }, (_, i) => i);

@Component({
  selector: 'app-cal-time-grid',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './time-grid.component.scss',
  templateUrl: './time-grid.component.html',
})
export class TimeGridComponent implements AfterViewInit {
  readonly store = inject(CalendarStore);
  private router = inject(Router);
  private scroll = viewChild<ElementRef<HTMLElement>>('scroll');
  readonly HOURS = HOURS;
  readonly PX = PX;
  readonly Math = Math;
  readonly over = signal('');
  readonly tz = (() => { const o = -new Date().getTimezoneOffset(); return `GMT${o >= 0 ? '+' : '−'}${Math.floor(Math.abs(o) / 60)}${Math.abs(o) % 60 ? ':' + String(Math.abs(o) % 60).padStart(2, '0') : ''}`; })();

  readonly timed = computed(() => {
    const out = new Map<string, Placed<DayItem>[]>();
    for (const d of this.store.days()) {
      const items = (this.store.itemsByDay().get(d) ?? []).filter(i => !i.allDay);
      out.set(d, layoutDay(items.map(i => ({ item: i, start: toMin(i.start), end: toMin(i.end) }))));
    }
    return out;
  });

  constructor() {
    // Scroll to the working day when the view or week changes.
    effect(() => { this.store.view(); this.store.range(); untracked(() => setTimeout(() => this.scrollToWork())); });
  }
  ngAfterViewInit() { this.scrollToWork(); }

  private scrollToWork() {
    const el = this.scroll()?.nativeElement;
    if (!el) return;
    const showsToday = this.store.days().includes(this.store.today());
    const first = Math.min(...this.store.days().flatMap(d => (this.timed().get(d) ?? []).map(p => p.top)), Infinity);
    const target = showsToday ? Math.max(0, this.store.minute() - 90) : Math.min(first === Infinity ? 8 * 60 : first - 30, 8 * 60);
    el.scrollTop = Math.max(0, target) * PX / 60;
  }

  allDay(d: string) { return (this.store.itemsByDay().get(d) ?? []).filter(i => i.allDay); }
  wd(d: string) { return WD_SHORT[new Date(d + 'T00:00').getDay()]; }
  isOff(d: string) { return !!offReason(d, this.store.settings().wk, new Map()); }
  hourLabel(h: number) { return `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`; }
  range(i: DayItem) { return `${timeLabel(i.start)} – ${timeLabel(i.end)}`; }

  open(it: DayItem) {
    if (it.kind === 'task') void this.router.navigateByUrl('/tasks');
    else if (it.ev) this.store.edit(it.ev, it.occ);
  }

  private minuteAt(e: MouseEvent, col: HTMLElement, snap: number, offset = 0) {
    const y = e.clientY - col.getBoundingClientRect().top - offset;
    return Math.max(0, Math.min(1440 - snap, Math.round((y / PX) * 60 / snap) * snap));
  }

  clickSlot(e: MouseEvent, d: string) {
    const start = this.minuteAt(e, e.currentTarget as HTMLElement, 30, PX / 4);
    const f = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    this.store.newEvent(d, f(start), f(Math.min(start + 60, 1439)));
  }

  private grab = 0;
  onDrag(e: DragEvent, it: DayItem) {
    if (!it.ev || !e.dataTransfer) return;
    this.grab = it.allDay ? 0 : e.clientY - (e.currentTarget as HTMLElement).getBoundingClientRect().top;
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ id: it.ev.id, occ: it.occ }));
    e.dataTransfer.effectAllowed = 'move';
  }
  onOver(e: DragEvent, d: string) { if (e.dataTransfer?.types.includes(DRAG_TYPE)) { e.preventDefault(); this.over.set(d); } }
  onDrop(e: DragEvent, d: string) {
    this.over.set('');
    const raw = e.dataTransfer?.getData(DRAG_TYPE);
    if (!raw) return;
    e.preventDefault();
    const { id, occ } = JSON.parse(raw) as { id: number; occ: string };
    const ev = this.store.data().events.find(x => x.id === id);
    if (ev) this.store.move(ev, occ, d, this.minuteAt(e, e.currentTarget as HTMLElement, 15, this.grab));
  }
}
