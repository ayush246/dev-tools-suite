import { Component, ChangeDetectionStrategy, inject } from '@angular/core';
import { HandoffService } from '../../../lib/handoff.service';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';

import { validateCron, getNextRuns, describeCron } from './cron';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { injectCopy } from '../../../lib/clipboard.service';

const PRESETS = [
  { label: 'Every minute',   value: '* * * * *' },
  { label: 'Every 5 min',    value: '*/5 * * * *' },
  { label: 'Every 15 min',   value: '*/15 * * * *' },
  { label: 'Every 30 min',   value: '*/30 * * * *' },
  { label: 'Hourly',         value: '0 * * * *' },
  { label: 'Daily midnight', value: '0 0 * * *' },
  { label: 'Daily 9 AM',     value: '0 9 * * *' },
  { label: 'Weekdays 9 AM',  value: '0 9 * * 1-5' },
  { label: 'Weekly Mon',     value: '0 9 * * 1' },
  { label: 'Monthly 1st',    value: '0 0 1 * *' },
];

const FIELDS = [
  { key: 'min',   label: 'Minute',       hint: '0–59', placeholder: '0-59, */5, 30' },
  { key: 'hour',  label: 'Hour',         hint: '0–23', placeholder: '0-23, */6, 9' },
  { key: 'dom',   label: 'Day of Month', hint: '1–31', placeholder: '1-31, */2, 15' },
  { key: 'month', label: 'Month',        hint: '1–12', placeholder: '1-12, */3, JAN' },
  { key: 'dow',   label: 'Day of Week',  hint: '0–7',  placeholder: '0-7, 1-5, MON,FRI' },
];

interface RunEntry { full: string; relative: string; }

@Component({
    selector: 'app-cron-generator',
    imports: [ToolHeaderComponent, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule],
    styleUrl: './cron-generator.component.scss',
    changeDetection: ChangeDetectionStrategy.Eager,
    templateUrl: './cron-generator.component.html'
})
export class CronGeneratorComponent {

  readonly presets = PRESETS;
  readonly fieldDefs = FIELDS;

  expr = '0 9 * * 1-5';
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  nextRuns: RunEntry[] = [];
  private fields = ['0', '9', '*', '*', '1-5'];

  constructor() {
    inject(HandoffService).receive('/cron-generator', h => this.onExprInput(h.text ?? ''));
    this.refreshRuns();
  }

  get valid(): boolean { return validateCron(this.expr); }
  get description(): string { return describeCron(this.expr); }

  refreshRuns() {
    if (!this.valid) { this.nextRuns = []; return; }
    const runs = getNextRuns(this.expr, 5);
    this.nextRuns = runs.map(d => ({
      full: d.toLocaleString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
      relative: this.relativeTime(d),
    }));
  }

  private relativeTime(d: Date): string {
    const mins = Math.round((d.getTime() - Date.now()) / 60000);
    if (mins < 60) return `in ${mins}m`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `in ${hrs}h`;
    return `in ${Math.round(hrs / 24)}d`;
  }

  onExprInput(val: string) {
    this.expr = val;
    const parts = val.trim().split(/\s+/);
    if (parts.length === 5) this.fields = parts;
    this.refreshRuns();
  }

  getField(key: string): string {
    const idx = FIELDS.findIndex(f => f.key === key);
    return this.fields[idx] ?? '*';
  }

  setField(key: string, val: string) {
    const idx = FIELDS.findIndex(f => f.key === key);
    this.fields[idx] = val.trim() || '*';
    this.expr = this.fields.join(' ');
    this.refreshRuns();
  }

  applyPreset(value: string) {
    this.expr = value;
    this.fields = value.split(' ');
    this.refreshRuns();
  }

  async copyExpr() {
    await this.clip.copy(this.expr.trim());
  }

}
