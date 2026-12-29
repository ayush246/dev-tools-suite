import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { injectCopy } from '../../../lib/clipboard.service';
import { HandoffService } from '../../../lib/handoff.service';
import { formatNumber } from '../../../lib/locale';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import * as r from './random';

type Job = 'names' | 'teams' | 'dice' | 'coin' | 'number';
const EXAMPLE = ['Mia', 'Noah', 'Emma', 'Liam', 'Sofia', 'Lucas', 'Aisha', 'Mateo', 'Yuki', 'Oliver', 'Zoe', 'Ethan'].join('\n');
/** Which of the nine spots of a die are filled, for 1 to 6. */
const SPOTS = [[4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];

@Component({
  selector: 'app-random-picker',
  imports: [ToolHeaderComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './random-picker.component.scss',
  templateUrl: './random-picker.component.html',
})
export class RandomPickerComponent implements OnDestroy {
  readonly JOBS: { id: Job; label: string; about: string; icon: string; go: string }[] = [
    { id: 'names', label: 'Draw names', about: 'Winners, or whose turn it is', icon: 'person_search', go: 'Draw' },
    { id: 'teams', label: 'Make teams', about: 'Split people into even groups', icon: 'groups', go: 'Make teams' },
    { id: 'dice', label: 'Roll dice', about: 'One or more, any number of sides', icon: 'casino', go: 'Roll' },
    { id: 'coin', label: 'Flip a coin', about: 'Heads or tails', icon: 'toll', go: 'Flip' },
    { id: 'number', label: 'Pick a number', about: 'Between any two numbers', icon: 'tag', go: 'Pick' },
  ];
  readonly SPOTS = SPOTS;
  readonly NINE = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  readonly copy = injectCopy();
  readonly job = signal<Job>('names');
  readonly text = signal('');
  readonly winners = signal(1);
  readonly remove = signal(false);
  readonly by = signal<'count' | 'size'>('count');
  readonly groups = signal(3);
  readonly dice = signal(2);
  readonly sides = signal(6);
  readonly from = signal(1);
  readonly to = signal(100);
  readonly many = signal(1);
  readonly repeat = signal(false);
  readonly rolling = signal(false);

  readonly picked = signal<string[]>([]);
  readonly teams = signal<string[][]>([]);
  readonly faces = signal<number[]>([]);
  readonly heads = signal<boolean | null>(null);
  readonly drawn = signal<number[]>([]);
  /** Earlier results of this job, newest first. */
  readonly history = signal<string[]>([]);

  readonly list = computed(() => r.names(this.text()));
  readonly current = computed(() => this.JOBS.find(j => j.id === this.job())!);
  readonly sum = computed(() => this.faces().reduce((a, b) => a + b, 0));
  readonly problem = computed(() => {
    const n = this.list().length;
    switch (this.job()) {
      case 'names': return !n ? 'Add the names first.' : this.winners() > n ? `There are only ${n} names.` : '';
      case 'teams': return n < 2 ? 'Add at least two names first.' : '';
      case 'number': return !this.repeat() && this.many() > Math.abs(this.to() - this.from()) + 1 ? 'There aren\'t that many different numbers in between.' : '';
      default: return '';
    }
  });
  private timer?: ReturnType<typeof setInterval>;

  constructor() { inject(HandoffService).receive('/random-picker', h => { if (h.text) { this.pick('names'); this.text.set(h.text); } }); }
  ngOnDestroy() { clearInterval(this.timer); }

  readonly num = (n: number) => formatNumber(n);
  whole(v: string, lo: number, hi: number, or: number) { const n = Math.round(Number(v)); return v.trim() && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : or; }
  example() { if (this.job() !== 'teams') this.job.set('names'); this.text.set(EXAMPLE); this.clear(); }
  pick(j: Job) { this.stop(); this.job.set(j); this.clear(); }
  private clear() { this.picked.set([]); this.teams.set([]); this.faces.set([]); this.heads.set(null); this.drawn.set([]); this.history.set([]); }
  private stop() { clearInterval(this.timer); this.rolling.set(false); }

  /** The result is settled first; the quick shuffle before it is only for show. */
  go() {
    if (this.problem() || this.rolling()) return;
    const job = this.job();
    if (job === 'teams') { this.teams.set(r.teams(this.list(), this.by(), this.groups())); return; }
    const once = () => ({
      names: () => this.picked.set(r.shuffle(this.list()).slice(0, this.winners())),
      dice: () => this.faces.set(Array.from({ length: this.dice() }, () => r.below(this.sides()) + 1)),
      coin: () => this.heads.set(r.below(2) === 0),
      number: () => this.drawn.set(r.numbers(this.from(), this.to(), this.many(), this.repeat()) ?? []),
    })[job]();
    const finish = () => {
      this.stop(); once();
      this.history.update(h => [this.result(), ...h].slice(0, 50));
      if (job === 'names' && this.remove()) this.takeOut();
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { finish(); return; }
    this.rolling.set(true);
    let n = 0;
    this.timer = setInterval(() => (++n < 10 ? once() : finish()), 60);
  }
  /** One line fewer for each name drawn, so a name listed twice stays in once. */
  private takeOut() {
    const left = [...this.list()];
    for (const p of this.picked()) left.splice(left.indexOf(p), 1);
    this.text.set(left.join('\n'));
    if (left.length) this.winners.update(w => Math.min(w, left.length));
  }
  result(): string {
    switch (this.job()) {
      case 'names': return this.picked().join(', ');
      case 'teams': return this.teams().map((t, i) => `Team ${i + 1}\n${t.join('\n')}`).join('\n\n');
      case 'dice': return this.faces().join(' + ') + (this.faces().length > 1 ? ` = ${this.sum()}` : '');
      case 'coin': return this.heads() ? 'Heads' : 'Tails';
      case 'number': return this.drawn().map(this.num).join(', ');
    }
  }
}
