import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { today } from '../../../lib/files';
import { LOCALE, formatDay } from '../../../lib/locale';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { readNumber } from '../shared/cell';
import * as c from './calc';

type Job = 'percent' | 'discount' | 'tip' | 'tax' | 'loan' | 'savings' | 'wage' | 'margin' | 'bmi' | 'age' | 'shape';
const START = {
  p1: '15', p2: '240', p3: '36', p4: '240', p5: '80', p6: '100', price: '80', off: '25', extra: '', bill: '64.50', tip: '15', people: '2',
  amount: '100', rate: '20', loan: '20000', yearly: '6.5', years: '5', more: '', cost: '60', sell: '100', want: '40',
  start: '1000', monthly: '100', growth: '5', long: '10', pay: '3000', hours: '40', days: '5', weeks: '52', kg: '70', cm: '175', lb: '154', ft: '5', inch: '9', w: '1920', h: '1080', newW: '1280', newH: '720',
};
type Key = keyof typeof START;

@Component({
  selector: 'app-calculator',
  imports: [NgTemplateOutlet, ToolHeaderComponent, MatButtonModule, MatButtonToggleModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './calculator.component.scss',
  templateUrl: './calculator.component.html',
})
export class CalculatorComponent {
  readonly JOBS: { id: Job; label: string; about: string; icon: string }[] = [
    { id: 'percent', label: 'Percentages', about: 'Part of a number, or how much it changed', icon: 'percent' },
    { id: 'discount', label: 'Discount', about: 'The price after money off', icon: 'sell' },
    { id: 'tip', label: 'Tip and split', about: 'Share a bill between people', icon: 'restaurant' },
    { id: 'tax', label: 'Sales tax or VAT', about: 'Add it, or take it out of a price', icon: 'account_balance' },
    { id: 'loan', label: 'Loan', about: 'Monthly payments and interest', icon: 'home' },
    { id: 'savings', label: 'Savings', about: 'What your money grows to with interest', icon: 'savings' },
    { id: 'wage', label: 'Pay', about: 'By the hour, day, week, month or year', icon: 'payments' },
    { id: 'margin', label: 'Profit margin', about: 'What you earn on each sale', icon: 'trending_up' },
    { id: 'bmi', label: 'Body mass index', about: 'Is your weight right for your height?', icon: 'monitor_weight' },
    { id: 'age', label: 'Age', about: 'Or the time between two days', icon: 'cake' },
    { id: 'shape', label: 'Picture shape', about: 'Aspect ratio, and the matching width or height', icon: 'aspect_ratio' },
  ];
  readonly job = signal<Job>('percent');
  readonly v = signal({ ...START });
  readonly inside = signal(false);
  readonly born = signal('1990-05-17');
  readonly on = signal(today());
  readonly formatDay = formatDay;
  readonly PERS: { id: c.Per; label: string }[] = [{ id: 'hour', label: 'Hour' }, { id: 'day', label: 'Day' }, { id: 'week', label: 'Week' }, { id: 'month', label: 'Month' }, { id: 'year', label: 'Year' }];
  readonly SHAPES = [[16, 9], [4, 3], [3, 2], [1, 1], [4, 5], [9, 16], [21, 9]];
  readonly per = signal<c.Per>('month');
  readonly times = signal(12);
  readonly metric = signal(true);

  private n(k: Key) { return readNumber(this.v()[k]); }
  typed(k: Key) { return this.v()[k]; }
  set(k: Key, value: string) { this.v.update(v => ({ ...v, [k]: value })); }

  readonly percents = computed(() => ({ of: c.percentOf(this.n('p1'), this.n('p2')), is: c.whatPercent(this.n('p3'), this.n('p4')), change: c.change(this.n('p5'), this.n('p6')) }));
  readonly sale = computed(() => c.discount(this.n('price'), this.n('off'), this.n('extra')));
  readonly bill = computed(() => c.tip(this.n('bill'), this.n('tip'), this.n('people')));
  readonly taxed = computed(() => c.tax(this.n('amount'), this.n('rate'), this.inside()));
  private readonly months = computed(() => Math.round((this.n('years') ?? 0) * 12));
  readonly loan = computed(() => c.loan(this.n('loan'), this.n('yearly'), this.months(), this.n('more') ?? 0));
  /** What paying extra saves. */
  readonly saved = computed(() => {
    const l = this.loan(), plain = c.loan(this.n('loan'), this.n('yearly'), this.months());
    return l && plain && l.months < plain.months ? { interest: plain.interest - l.interest, months: plain.months - l.months } : null;
  });
  readonly earn = computed(() => c.margin(this.n('cost'), this.n('sell')));
  readonly target = computed(() => c.priceFor(this.n('cost'), this.n('want')));
  readonly grown = computed(() => c.grow(this.n('start'), this.n('monthly'), this.n('growth'), this.n('long'), this.times()));
  readonly wage = computed(() => c.wage(this.n('pay'), this.per(), this.n('hours'), this.n('days'), this.n('weeks')));
  readonly bmi = computed(() => (this.metric() ? c.bmi(this.n('kg'), this.n('cm')) : c.bmi((this.n('lb') ?? 0) * 0.45359237, ((this.n('ft') ?? 0) * 12 + (this.n('inch') ?? 0)) * 2.54)));
  weight(kg: number) { return this.metric() ? this.num(Math.round(kg * 10) / 10) : this.num(Math.round(kg / 0.45359237)); }
  readonly shape = computed(() => c.shape(this.n('w'), this.n('h')));
  /** The last size that was typed leads; the other side follows. */
  setSide(side: 'newW' | 'newH', value: string) {
    this.set(side, value);
    const other = c.sameShape(this.n('w'), this.n('h'), this.n(side), side === 'newW' ? 'w' : 'h');
    if (other !== null) this.set(side === 'newW' ? 'newH' : 'newW', String(Math.round(other * 100) / 100));
  }
  setShape(w: number, h: number) { this.set('w', String(w)); this.set('h', String(h)); this.setSide('newW', this.v().newW); }
  readonly age = computed(() => (this.born() && this.on() ? c.age(this.born(), this.on()) : null));

  money(n: number) { return n.toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  /** At most two decimals, and none when there are none. */
  num(n: number | null) { return n === null ? '–' : n.toLocaleString(LOCALE, { maximumFractionDigits: 2 }); }
  count(n: number, w: string) { return `${n.toLocaleString(LOCALE)} ${w}${n === 1 ? '' : 's'}`; }
  span(months: number) { const y = Math.floor(months / 12), m = months % 12; return [y && this.count(y, 'year'), m && this.count(m, 'month')].filter(Boolean).join(' and '); }
}
