import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { CalendarStore, DayItem } from './calendar.store';
import { WD_SHORT, offReason } from './dates';
import { timeLabel } from './cal';

export const DRAG_TYPE = 'application/x-app-cal';

@Component({
  selector: 'app-cal-month',
  imports: [MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './month-view.component.scss',
  templateUrl: './month-view.component.html',
})
export class MonthViewComponent {
  readonly store = inject(CalendarStore);
  private router = inject(Router);
  private grid = viewChild<ElementRef<HTMLElement>>('grid');
  /** How many events fit in a day cell at the current size (the rest go under "+N more"). */
  readonly max = signal(3);
  readonly over = signal('');
  readonly month = computed(() => this.store.cursor().slice(0, 7));
  readonly weekdays = computed(() => { const ws = this.store.settings().weekStart; return Array.from({ length: 7 }, (_, i) => WD_SHORT[(i + ws) % 7]); });

  constructor() {
    afterNextRender(() => {
      const el = this.grid()?.nativeElement;
      if (!el) return;
      const ro = new ResizeObserver(() => {
        const cellH = el.clientHeight / 6;
        // cell padding 10 + date row 28 + "+N more" 20; each event row is 24px.
        this.max.set(Math.max(1, Math.min(8, Math.floor((cellH - 58) / 24))));
      });
      ro.observe(el);
      this.destroy.onDestroy(() => ro.disconnect());
    });
  }
  private destroy = inject(DestroyRef);

  isNotHoliday = (i: DayItem) => i.kind !== 'holiday';
  holiday(items: DayItem[]) { return items.find(i => i.kind === 'holiday')?.title ?? ''; }
  isOff(d: string) { const s = this.store.settings(); return !!offReason(d, s.wk, new Map()); }
  isWeekStart(d: string) { return this.store.days().indexOf(d) % 7 === 0; }
  mon(d: string) { return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+d.slice(5, 7) - 1]; }
  dayLabel(d: string) { const n = +d.slice(8); return n === 1 ? `1 ${this.mon(d)}` : String(n); }
  short(t: string) { return timeLabel(t).replace(' ', ''); }
  tip(it: DayItem) {
    if (it.kind === 'task') return `Task from My Tasks: ${it.title}`;
    return `${it.title}${it.allDay ? '' : ` · ${timeLabel(it.start)} – ${timeLabel(it.end)}`}${it.ev?.location ? ' · ' + it.ev.location : ''}`;
  }

  open(it: DayItem) {
    if (it.kind === 'task') void this.router.navigateByUrl('/tasks');
    else if (it.ev) this.store.edit(it.ev, it.occ);
  }

  onDrag(e: DragEvent, it: DayItem) {
    if (!it.ev || !e.dataTransfer) return;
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
    if (ev) this.store.move(ev, occ, d);
  }
}
