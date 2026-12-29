import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { CalendarStore, DayItem } from './calendar.store';
import { catOf, daysBetween, repeatLabel, timeLabel } from './cal';

@Component({
  selector: 'app-cal-agenda',
  imports: [MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './agenda-view.component.scss',
  templateUrl: './agenda-view.component.html',
})
export class AgendaViewComponent {
  readonly store = inject(CalendarStore);
  private router = inject(Router);
  readonly repeatLabel = repeatLabel;

  readonly groups = computed(() => this.store.days()
    .map(d => ({ d, items: (this.store.itemsByDay().get(d) ?? []).filter(i => i.kind !== 'event' || i.first || d === this.store.days()[0]) }))
    .filter(g => g.items.length));

  wd(d: string) { return new Date(d + 'T00:00').toLocaleDateString('en-GB', { weekday: 'short' }); }
  mon(d: string) { return new Date(d + 'T00:00').toLocaleDateString('en-GB', { month: 'short', year: d.slice(0, 4) === this.store.today().slice(0, 4) ? undefined : 'numeric' }); }
  rel(d: string) { const n = daysBetween(this.store.today(), d); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n > 1 && n < 7 ? `In ${n} days` : ''; }
  when(it: DayItem) {
    if (it.kind === 'task') return 'Task due';
    if (it.allDay) { const span = it.ev ? daysBetween(it.ev.date, it.ev.endDate) : 0; return span ? `All day · ${span + 1} days` : 'All day'; }
    return `${timeLabel(it.start)} – ${timeLabel(it.end)}`;
  }
  sub(it: DayItem) {
    if (it.kind === 'holiday') return 'Holiday';
    if (it.kind === 'task') return 'From My Tasks';
    const e = it.ev!;
    return [catOf(e.cat).label, e.location].filter(Boolean).join(' · ');
  }
  open(it: DayItem) {
    if (it.kind === 'task') void this.router.navigateByUrl('/tasks');
    else if (it.ev) this.store.edit(it.ev, it.occ);
    else this.store.dialog.set('offs');
  }
}
