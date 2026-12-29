import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatTooltipModule } from '@angular/material/tooltip';
import { SQL_SAMPLE, translate } from './sql';
import { MongoState } from './mongo-state';
import { injectCopy } from '../../../lib/clipboard.service';

@Component({
  selector: 'app-mongo-sql-tab',
  imports: [MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './sql-tab.component.scss',
  templateUrl: './sql-tab.component.html',
})
export class SqlTabComponent {
  readonly st = inject(MongoState);
  readonly sample = SQL_SAMPLE;
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  readonly out = computed(() => this.st.prefs().sqlOut);
  readonly dates = computed(() => this.st.prefs().sqlDates);

  readonly res = computed(() => {
    const s = this.st.sqlText();
    if (!s.trim()) return null;
    try { return { ok: true as const, t: translate(s, { dates: this.dates() }) }; } catch (e) { return { ok: false as const, error: (e as Error).message }; }
  });

  readonly text = computed(() => { const r = this.res(); return r?.ok ? (this.out() === 'java' ? r.t.java : r.t.shell) : ''; });

  readonly kind = computed(() => {
    const r = this.res();
    if (!r?.ok) return '';
    return { find: 'find()', count: 'countDocuments()', distinct: 'distinct()', aggregate: 'aggregate()', update: 'updateMany()', delete: 'deleteMany()' }[r.t.plan.kind];
  });

  async paste() {
    try { const t = await navigator.clipboard.readText(); if (t) this.st.sqlText.set(t); } catch { /* use Ctrl+V */ }
  }

  async copy() {
    await this.clip.copy(this.text());
  }
}
