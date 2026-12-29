import { ChangeDetectionStrategy, Component, ElementRef, computed, input, output, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { daysFrom, dueText, shift } from './tasks';

/** A due-date chip (or icon) with quick choices: Today, Tomorrow, This weekend, Next week, or any date. */
@Component({
  selector: 'app-due-button',
  imports: [MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './due-button.component.scss',
  templateUrl: './due-button.component.html',
})
export class DueButtonComponent {
  readonly value = input('');
  readonly today = input.required<string>();
  readonly icon = input(false);
  readonly placeholder = input('Due date');
  readonly changed = output<string>();
  private picker = viewChild<ElementRef<HTMLInputElement>>('picker');

  readonly label = computed(() => dueText(this.value(), this.today()));
  readonly late = computed(() => !!this.value() && this.value() < this.today());
  readonly options = computed(() => {
    const t = this.today();
    const wd = new Date(t + 'T00:00').getDay();
    const sat = shift(t, (6 - wd + 7) % 7 || 7), mon = shift(t, (8 - wd) % 7 || 7);
    const short = (d: string) => new Date(d + 'T00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    return [
      { label: 'Today', date: t, icon: 'today', hint: short(t) },
      { label: 'Tomorrow', date: shift(t, 1), icon: 'wb_sunny', hint: short(shift(t, 1)) },
      ...(daysFrom(t, sat) > 1 ? [{ label: 'This weekend', date: sat, icon: 'weekend', hint: short(sat) }] : []),
      { label: 'Next week', date: mon, icon: 'next_week', hint: short(mon) },
    ];
  });

  pick(d: string) { this.changed.emit(d); }
  openPicker() {
    const el = this.picker()?.nativeElement;
    if (!el) return;
    try { el.showPicker(); } catch { el.focus(); el.click(); }
  }
}
