import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { CalendarStore, Draft } from './calendar.store';
import { addDays, isISO, pretty } from './dates';
import { CATS, CalEvent, REMINDERS, Repeat, daysBetween, fromMin, repeatLabel, timeLabel, toMin } from './cal';

const TIMES = Array.from({ length: 96 }, (_, i) => fromMin(i * 15));

@Component({
  selector: 'app-cal-editor',
  imports: [MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule, MatMenuModule, MatSelectModule, MatSlideToggleModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { '(document:keydown.escape)': 'onEsc($event)', '(keydown.control.enter)': 'save()', '(keydown.meta.enter)': 'save()' },
  styleUrl: './event-editor.component.scss',
  templateUrl: './event-editor.component.html',
})
export class EventEditorComponent implements AfterViewInit {
  readonly store = inject(CalendarStore);
  private titleEl = viewChild<ElementRef<HTMLInputElement>>('title');
  readonly CATS = CATS;
  readonly REMINDERS = REMINDERS;
  readonly REPEATS: Repeat[] = ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly'];
  readonly repeatLabel = repeatLabel;
  readonly timeLabel = timeLabel;
  readonly pretty = pretty;

  readonly d = signal<Draft>(this.store.draft()!);
  readonly ev = signal<CalEvent>({ ...this.d().ev });
  readonly scope = signal<'one' | 'all'>(this.d().scope);
  readonly perm = signal<NotificationPermission | 'unsupported'>('Notification' in window ? Notification.permission : 'unsupported');
  readonly orig = computed(() => this.store.data().events.find(e => e.id === this.d().ev.id));
  readonly color = computed(() => CATS.find(c => c.id === this.ev().cat)?.color ?? 'var(--app-accent-ink)');
  readonly multi = computed(() => this.ev().endDate > this.ev().date);
  readonly daysCount = computed(() => daysBetween(this.ev().date, this.ev().endDate) + 1);
  readonly startTimes = computed(() => (TIMES.includes(this.ev().start) ? TIMES : [...TIMES, this.ev().start].sort()));
  readonly endTimes = computed(() => { const s = this.ev().start; const list = TIMES.filter(t => t > s).concat('23:59'); return list.includes(this.ev().end) ? list : [...list, this.ev().end].sort(); });

  ngAfterViewInit() { if (this.d().isNew) setTimeout(() => this.titleEl()?.nativeElement.focus()); }

  set(p: Partial<CalEvent>) { this.ev.update(e => ({ ...e, ...p })); }
  setDate(v: string) {
    if (!isISO(v)) return;
    const span = daysBetween(this.ev().date, this.ev().endDate);
    this.set({ date: v, endDate: addDays(v, span) });
  }
  setEnd(v: string) { if (isISO(v)) this.set({ endDate: v < this.ev().date ? this.ev().date : v }); }
  setStart(v: string) {
    const e = this.ev();
    const dur = Math.max(15, toMin(e.end) - toMin(e.start));
    this.set({ start: v, end: fromMin(Math.min(toMin(v) + dur, 1439)) });
  }
  setAllDay(on: boolean) {
    if (on) this.set({ allDay: true, start: '', end: '' });
    else this.set({ allDay: false, start: '09:00', end: '10:00', endDate: this.ev().date });
  }
  async setRemind(v: number) {
    this.set({ remind: v });
    if (v >= 0 && 'Notification' in window && Notification.permission === 'default') {
      try { this.perm.set(await Notification.requestPermission()); } catch { /* ignore */ }
    }
  }
  dur(t: string) {
    const m = toMin(t) - toMin(this.ev().start);
    if (m <= 0) return '';
    return `(${m < 60 ? m + ' min' : (m / 60).toFixed(m % 60 ? 1 : 0).replace('.0', '') + ' h'})`;
  }

  save() {
    if (!this.ev().title.trim()) { this.titleEl()?.nativeElement.focus(); return; }
    this.store.save({ ...this.d(), ev: this.ev(), scope: this.scope() });
    this.store.draft.set(null);
  }
  close() { this.store.draft.set(null); }
  onEsc(e: Event) { if (!(e.target as HTMLElement).closest?.('.cdk-overlay-container')) this.close(); }
}
