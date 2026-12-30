import { Component, OnInit, OnDestroy, ChangeDetectionStrategy, ChangeDetectorRef, NgZone, inject } from '@angular/core';
import { HandoffService } from '../../../lib/handoff.service';
import { NgTemplateOutlet } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { injectCopy } from '../../../lib/clipboard.service';
import { pad2 } from '../../../lib/values';

@Component({
    selector: 'app-epoch-converter',
    imports: [ToolHeaderComponent, NgTemplateOutlet, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule],
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './epoch-converter.component.scss',
    templateUrl: './epoch-converter.component.html'
})
export class EpochConverterComponent implements OnInit, OnDestroy {
  constructor() {
    inject(HandoffService).receive('/epoch-converter', h => this.setInput(h.text ?? ''));
  }

  now = new Date();
  input = '';
  /** The instant the input resolves to, or null. */
  result: Date | null = null;
  kind: 'number' | 'date' | '' = '';
  unit: 's' | 'ms' = 'ms';
  unitAuto = true;
  tzNote = '';
  error = '';
  private readonly clip = injectCopy();
  readonly copiedKey = this.clip.what;
  private timerId: ReturnType<typeof setInterval> | null = null;

  private cdr = inject(ChangeDetectorRef);
  private zone = inject(NgZone);

  ngOnInit() {
    // Clock ticks outside Angular's zone and repaints only this view — no app-wide tick every second.
    this.zone.runOutsideAngular(() => {
      this.timerId = setInterval(() => { this.now = new Date(); this.cdr.detectChanges(); }, 1000);
    });
  }
  ngOnDestroy() { if (this.timerId) clearInterval(this.timerId); }


  get utcDate() { return this.now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }); }
  get utcTime() { return `${pad2(this.now.getUTCHours())}:${pad2(this.now.getUTCMinutes())}:${pad2(this.now.getUTCSeconds())} UTC`; }
  get unixMs() { return this.now.getTime().toString(); }
  get unixSec() { return Math.floor(this.now.getTime() / 1000).toString(); }
  get localDate() { return this.now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }); }
  get localTime() { return `${pad2(this.now.getHours())}:${pad2(this.now.getMinutes())}:${pad2(this.now.getSeconds())}`; }
  get tz() { return Intl.DateTimeFormat().resolvedOptions().timeZone; }

  get resultRows() {
    const d = this.result;
    return [
      { key: 'utc',   label: 'UTC date & time',          value: d ? d.toUTCString() : '' },
      { key: 'local', label: `Local date & time (${this.tz})`, value: d ? d.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'long' }) : '' },
      { key: 'ms',    label: 'Unix timestamp (milliseconds)', value: d ? String(d.getTime()) : '' },
      { key: 'sec',   label: 'Unix timestamp (seconds)',  value: d ? String(Math.floor(d.getTime() / 1000)) : '' },
      { key: 'iso',   label: 'ISO 8601 (UTC)',            value: d ? d.toISOString() : '' },
      { key: 'rel',   label: 'Relative to now',           value: d ? this.relative(d) : '' },
    ];
  }

  setInput(v: string) {
    this.input = v;
    this.unitAuto = true;
    this.convert();
  }

  setUnit(u: 's' | 'ms') {
    this.unit = u;
    this.unitAuto = false;
    this.convert();
  }

  /** Work out what the input is (seconds, ms or a date string) and resolve it to a Date. */
  private convert() {
    const v = this.input.trim();
    this.error = ''; this.result = null; this.kind = ''; this.tzNote = '';
    if (!v) return;

    if (/^-?\d+(\.\d+)?$/.test(v)) {
      const n = parseFloat(v);
      this.kind = 'number';
      // Up to 11 integer digits is seconds (covers until year 5138); longer is milliseconds.
      if (this.unitAuto) this.unit = Math.abs(n) < 1e11 ? 's' : 'ms';
      // Longer still: microseconds (16 digits) or nanoseconds (19), as databases and logs write them.
      const small = this.unitAuto && Math.abs(n) >= 1e14 ? (Math.abs(n) < 1e17 ? 1e3 : 1e6) : 1;
      if (small > 1) this.tzNote = `Read as ${small === 1e3 ? 'microseconds' : 'nanoseconds'}.`;
      const d = new Date(this.unit === 's' ? n * 1000 : n / small);
      if (isNaN(d.getTime())) { this.error = 'That number is out of range for a date.'; this.kind = this.tzNote = ''; return; }
      this.result = d;
      return;
    }

    // A bare ISO date ("2024-01-15") is parsed as UTC by JS; read it as local midnight like other zone-less input.
    const text = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v + 'T00:00' : v;
    const d = new Date(text);
    if (isNaN(d.getTime())) {
      this.error = 'Couldn\'t read that as a timestamp or date. Try 1713600000, 1713600000000 or 2024-04-20T08:00:00Z.';
      return;
    }
    this.kind = 'date';
    this.result = d;
    // An offset only counts after a time: the end of 15-01-2024 is a year.
    const hasZone = /\d(z|:\d{2}(\.\d+)?\s*[+-]\d{2}:?\d{2})\s*(\(.*\))?$/i.test(v) || /\b(utc|gmt)\b/i.test(v);
    this.tzNote = hasZone ? 'Timezone taken from the input.' : `No timezone given — read as your local time (${this.tz}).`;
  }

  private relative(d: Date) {
    const diff = d.getTime() - Date.now();
    const abs = Math.abs(diff);
    const units: [number, Intl.RelativeTimeFormatUnit][] = [
      [31536e6, 'year'], [2592e6, 'month'], [864e5, 'day'], [36e5, 'hour'], [6e4, 'minute'], [1e3, 'second'],
    ];
    const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
    for (const [ms, unit] of units) if (abs >= ms) return rtf.format(Math.round(diff / ms), unit);
    return 'now';
  }

  clear() { this.setInput(''); }

  async paste() { const t = (await this.clip.paste()).trim(); if (t) this.setInput(t); }

  handlePaste(e: ClipboardEvent) {
    e.preventDefault();
    this.setInput(e.clipboardData?.getData('text').trim() ?? '');
  }

  useNow() { this.setInput(String(Date.now())); }

  async copy(text: string, key: string) {
    await this.clip.copy(text, key);
  }

}
