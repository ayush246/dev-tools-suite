import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { CalendarStore } from './calendar.store';
import { ISO, Unit, WD_SHORT, WorkWeek, add, addDays, between, isISO, parseHolidays, pretty } from './dates';
import { daysBetween } from './cal';

const PRESETS: { id: string; label: string; wk: WorkWeek }[] = [
  { id: 'satsun', label: 'Saturday & Sunday off', wk: { off: [true, false, false, false, false, false, true], sat24: false } },
  { id: 'frisat', label: 'Friday & Saturday off', wk: { off: [false, false, false, false, false, true, true], sat24: false } },
  { id: 'sun', label: 'Sunday off', wk: { off: [true, false, false, false, false, false, false], sat24: false } },
  { id: 'sun24', label: 'Sunday + 2nd & 4th Saturday off', wk: { off: [true, false, false, false, false, false, false], sat24: true } },
  { id: 'none', label: 'No weekly off (shifts)', wk: { off: [false, false, false, false, false, false, false], sat24: false } },
];

@Component({
  selector: 'app-cal-dialogs',
  imports: [MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, MatSlideToggleModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { '(document:keydown.escape)': 'onEsc($event)' },
  styleUrl: './cal-dialogs.component.scss',
  templateUrl: './cal-dialogs.component.html',
})
export class CalDialogsComponent {
  readonly store = inject(CalendarStore);
  readonly PRESETS = PRESETS;
  readonly WD = WD_SHORT;
  readonly Math = Math;
  readonly pretty = pretty;
  readonly s = this.store.settings;

  readonly mode = signal<'between' | 'add'>('between');
  readonly from = signal(this.store.cursor());
  readonly to = signal(addDays(this.store.cursor(), 30));
  readonly incl = signal(true);
  readonly start = signal(this.store.today());
  readonly amount = signal(30);
  readonly unit = signal<Unit>('working');
  readonly pasteOpen = signal(false);
  readonly pasteMsg = signal('');

  readonly btw = computed(() => between(this.from(), this.to(), this.incl(), this.s().wk, this.store.hmap()));
  readonly res = computed(() => add(this.start(), this.amount(), this.unit(), this.s().wk, this.store.hmap(), false));
  readonly sorted = computed(() => [...this.s().holidays].sort((a, b) => a.date.localeCompare(b.date)));
  readonly presetId = computed(() => PRESETS.find(p => p.wk.sat24 === this.s().wk.sat24 && p.wk.off.every((v, i) => v === this.s().wk.off[i]))?.id ?? 'custom');

  onEsc(e: Event) { if (!(e.target as HTMLElement).closest?.('.cdk-overlay-container')) this.store.dialog.set(null); }
  setD(sig: { set: (v: ISO) => void }, v: string) { if (isISO(v)) sig.set(v); }
  holNames(list: { name: string }[]) { return list.slice(0, 4).map(h => h.name).join(', ') + (list.length > 4 ? ` and ${list.length - 4} more` : ''); }
  rel(d: string) { const n = daysBetween(this.store.today(), d); return n === 0 ? 'Today' : n > 0 ? `In ${n} day${n === 1 ? '' : 's'}` : `${-n} day${n === -1 ? '' : 's'} ago`; }
  addAsEvent(d: string) { this.store.dialog.set(null); this.store.newEvent(d, '', '', { title: 'Deadline', cat: 'work', remind: 1440 }); }

  applyPreset(id: string) { const p = PRESETS.find(x => x.id === id); if (p) this.store.patchSettings({ wk: { off: [...p.wk.off], sat24: p.wk.sat24 } }); }
  toggleDay(i: number) { const wk = this.s().wk; this.store.patchSettings({ wk: { ...wk, off: wk.off.map((v, j) => (j === i ? !v : v)) } }); }
  addHol(date: string, name: string) {
    if (!isISO(date)) return;
    this.store.patchSettings({ holidays: [...this.s().holidays.filter(h => h.date !== date), { date, name: name.trim() || 'Holiday' }] });
  }
  removeHol(date: string) { this.store.patchSettings({ holidays: this.s().holidays.filter(h => h.date !== date) }); }
  importList(text: string) {
    const { ok, bad } = parseHolidays(text);
    for (const h of ok) this.addHol(h.date, h.name);
    this.pasteMsg.set(`${ok.length} added${bad.length ? `, ${bad.length} line${bad.length === 1 ? '' : 's'} not understood (start each line with a date like 22/03/2027)` : ''}`);
  }
}
