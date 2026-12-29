import { Component, ViewChild, ElementRef, ChangeDetectionStrategy, OnDestroy, inject } from '@angular/core';
import { HandoffService } from '../../../lib/handoff.service';
import { DecimalPipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  COL_TYPES, ColType, Column, Conversion, CsvOptions, DELIMS, Delim, JsonOptions, PREVIEW_ROWS, SAMPLE_CSV, Shape,
  csvToJson, delimName, jsonToCsv, looksLikeJson,
} from './csv-json';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob, formatBytes } from '../../../lib/files';
import { readJson, writeJson } from '../../../lib/storage';
import { injectCopy } from '../../../lib/clipboard.service';
import { DropZoneComponent } from '../shared/drop-zone.component';

type Mode = 'csv' | 'json';
type View = 'text' | 'table';

const OPTS_KEY = 'app.csvJson.options';
/** Inputs bigger than this are converted after a short pause instead of on every keystroke. */
const DEBOUNCE_OVER = 300_000;
const LINE_H = 20;

const CSV_DEFAULTS: CsvOptions = { delimiter: 'auto', header: true, types: true, trim: true, nest: true, shape: 'objects' };
const JSON_DEFAULTS: JsonOptions = { delimiter: ',', flatten: true, excelSafe: false };

const TYPE_LABEL: Record<ColType, string> = { text: 'Abc', number: '123', boolean: 'T/F', json: '{ }' };
const TYPE_NAME: Record<ColType, string> = { text: 'text', number: 'number', boolean: 'true/false', json: 'JSON' };

@Component({
    selector: 'app-csv-to-json',
    imports: [DropZoneComponent, ToolHeaderComponent, DecimalPipe, MatButtonModule, MatButtonToggleModule, MatIconModule, MatSlideToggleModule, MatTooltipModule],
    host: { '(keydown)': 'onKey($event)', '(document:mousedown)': 'onDocDown($event)' },
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './csv-to-json.component.scss',
    templateUrl: './csv-to-json.component.html'
})
export class CsvToJsonComponent implements OnDestroy {
  readonly DELIMS = DELIMS;
  readonly TYPE_LABEL = TYPE_LABEL;
  readonly PREVIEW_ROWS = PREVIEW_ROWS;
  readonly LINE_H = LINE_H;
  readonly SHAPES: { value: Shape; label: string; title: string }[] = [
    { value: 'objects', label: 'Objects', title: 'An array of objects, one per row' },
    { value: 'arrays', label: 'Arrays', title: 'An array of arrays — header first (compact)' },
    { value: 'ndjson', label: 'JSON Lines', title: 'One JSON object per line (NDJSON)' },
  ];

  @ViewChild('ta') ta?: ElementRef<HTMLTextAreaElement>;
  @ViewChild('gutter') gutter?: ElementRef<HTMLDivElement>;

  mode: Mode = 'csv';
  view: View = 'text';
  input = '';
  fileName = '';
  result: Conversion | null = null;
  csvOpts: CsvOptions = { ...CSV_DEFAULTS };
  jsonOpts: JsonOptions = { ...JSON_DEFAULTS };
  /** Per-column choices, keyed by column name; memory only. */
  overrides: Record<string, ColType> = {};
  excluded = new Set<string>();

  lineCount = 0;
  gutterText = '';
  marks: { line: number; err: boolean }[] = [];
  popover: 'options' | 'help' | 'issues' | null = null;
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  flash = '';
  undoMode: Mode | null = null;

  private pasteReplacesAll = false;
  private timer?: ReturnType<typeof setTimeout>;
  private flashTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    inject(HandoffService).receive('/csv-to-json', h => { this.fileName = ''; this.setInput(h.text ?? ''); });
    try {
      const saved = readJson(OPTS_KEY, null);
      if (saved?.csv) this.csvOpts = { ...this.csvOpts, ...saved.csv };
      if (saved?.json) this.jsonOpts = { ...this.jsonOpts, ...saved.json };
    } catch { /* ignore bad saved options */ }
  }

  ngOnDestroy() { clearTimeout(this.timer); clearTimeout(this.flashTimer); }

  // ── Input ──────────────────────────────────────────────────────────────────

  onInput(val: string) {
    const wasEmpty = !this.input.trim();
    const replacedAll = this.pasteReplacesAll;
    this.pasteReplacesAll = false;
    this.input = val;
    // New content arriving at once (paste into an empty box, or over everything): pick the direction.
    if ((wasEmpty || replacedAll) && val.trim().length > 1) { this.fileName = ''; this.resetColumns(); this.autoDirection(val); }
    if (!val.trim()) { this.fileName = ''; }
    this.schedule();
  }

  /** Remember whether this paste replaces the whole text, so onInput can re-detect the direction. */
  onPaste() {
    const ta = this.ta?.nativeElement;
    this.pasteReplacesAll = !!ta && ta.selectionStart === 0 && ta.selectionEnd === ta.value.length;
  }

  /** The JSON error is probably because the input is CSV. */
  get wrongWay() {
    return this.mode === 'json' && !!this.result?.error && !looksLikeJson(this.input);
  }

  /** Replace the whole input (paste button, file, sample, swap). */
  private setInput(val: string, detect = true) {
    this.input = val;
    this.resetColumns();
    if (detect) this.autoDirection(val);
    this.convert();
    setTimeout(() => { if (this.ta) { this.ta.nativeElement.scrollTop = 0; this.ta.nativeElement.scrollLeft = 0; this.syncGutter(); } });
  }

  private autoDirection(val: string) {
    const want: Mode = looksLikeJson(val) ? 'json' : 'csv';
    if (want !== this.mode) {
      this.undoMode = this.mode;
      this.mode = want;
      this.say(want === 'json' ? 'Looks like JSON — switched to JSON → CSV' : 'Looks like CSV — switched to CSV → JSON', true);
    }
  }

  undoAutoSwitch() {
    if (!this.undoMode) return;
    this.mode = this.undoMode;
    this.undoMode = null;
    this.flash = '';
    this.convert();
  }

  async paste() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) { this.fileName = ''; this.setInput(text); }
    } catch {
      this.say('Clipboard access was blocked — press ' + this.mod + '+V in the input instead');
      this.ta?.nativeElement.focus();
    }
  }

  loadSample() {
    this.fileName = '';
    if (this.mode === 'json') {
      this.mode = 'csv';
      const json = csvToJson(SAMPLE_CSV, { ...this.csvOpts, delimiter: 'auto', header: true }, {}, new Set()).output;
      this.mode = 'json';
      this.setInput(json, false);
    } else {
      this.setInput(SAMPLE_CSV, false);
    }
  }

  handleFile(e: Event) {
    const el = e.target as HTMLInputElement;
    const file = el.files?.[0];
    if (file) this.readFile(file);
    el.value = '';
  }

  private readFile(file: File) {
    file.text().then(text => {
      this.fileName = file.name;
      this.setInput(text);
    });
  }

  clear() {
    this.input = ''; this.fileName = ''; this.result = null; this.popover = null;
    this.resetColumns();
    this.updateGutter();
    this.ta?.nativeElement.focus();
  }

  // ── Conversion ─────────────────────────────────────────────────────────────

  private schedule() {
    clearTimeout(this.timer);
    if (this.input.length > DEBOUNCE_OVER) this.timer = setTimeout(() => this.convert(), 250);
    else this.convert();
  }

  convert() {
    clearTimeout(this.timer);
    this.updateGutter();
    if (!this.input.trim()) { this.result = null; this.marks = []; return; }
    this.result = this.mode === 'csv'
      ? csvToJson(this.input, this.csvOpts, this.overrides, this.excluded)
      : jsonToCsv(this.input, this.jsonOpts, this.excluded);
    const err = this.result.error?.line;
    this.marks = [
      ...this.result.issues.filter(i => i.line !== err).map(i => ({ line: i.line, err: false })),
      ...(err ? [{ line: err, err: true }] : []),
    ].filter((m, i, a) => a.findIndex(x => x.line === m.line) === i);
    if (!this.result.issues.length && !this.result.notes.length && this.popover === 'issues') this.popover = null;
  }

  setMode(m: Mode) {
    if (m === this.mode) return;
    this.mode = m;
    this.undoMode = null; this.flash = '';
    this.resetColumns();
    this.convert();
  }

  /** Send the output back as input and flip the direction — a round trip. */
  swap() {
    const out = this.result?.output;
    if (!out) return;
    const next: Mode = this.mode === 'csv' ? 'json' : 'csv';
    this.mode = next;
    this.undoMode = null;
    if (next === 'csv') this.csvOpts = { ...this.csvOpts, delimiter: 'auto' };
    if (this.fileName) this.fileName = this.fileName.replace(/\.[^.]+$/, '') + (next === 'csv' ? '.csv' : '.json');
    this.setInput(out, false);
    this.say(next === 'csv' ? 'Swapped — converting that CSV back to JSON' : 'Swapped — converting that JSON back to CSV');
  }

  setCsv<K extends keyof CsvOptions>(k: K, v: CsvOptions[K]) {
    this.csvOpts = { ...this.csvOpts, [k]: v };
    if (k === 'header') this.resetColumns();
    this.saveOpts(); this.convert();
  }

  setJson<K extends keyof JsonOptions>(k: K, v: JsonOptions[K]) {
    this.jsonOpts = { ...this.jsonOpts, [k]: v };
    if (k === 'flatten') this.resetColumns();
    this.saveOpts(); this.convert();
  }

  /** How many options in the current direction differ from the defaults (shown on the Options button). */
  get changedOptions() {
    const [cur, def] = this.mode === 'csv' ? [this.csvOpts, CSV_DEFAULTS] : [this.jsonOpts, JSON_DEFAULTS];
    return Object.keys(def).filter(k => (cur as any)[k] !== (def as any)[k]).length;
  }

  resetOptions() {
    if (this.mode === 'csv') this.csvOpts = { ...CSV_DEFAULTS }; else this.jsonOpts = { ...JSON_DEFAULTS };
    this.resetColumns();
    this.saveOpts(); this.convert();
  }

  toggle(p: 'options' | 'help' | 'issues') { this.popover = this.popover === p ? null : p; }

  /** Close a popover when clicking anywhere outside it. */
  onDocDown(e: MouseEvent) {
    if (!this.popover) return;
    const t = e.target as HTMLElement;
    if (!t.closest?.('.pop, .pop-toggle')) this.popover = null;
  }

  private saveOpts() {
    writeJson(OPTS_KEY, { csv: this.csvOpts, json: this.jsonOpts });
  }

  // ── Columns ────────────────────────────────────────────────────────────────

  toggleColumn(c: Column) {
    if (this.excluded.has(c.name)) this.excluded.delete(c.name);
    else {
      if (this.includedCount === 1) { this.say('Keep at least one column'); return; }
      this.excluded.add(c.name);
    }
    this.convert();
  }

  /** auto → text → number → true/false → JSON → auto (skipping whatever auto already is). */
  cycleType(c: Column) {
    const order: (ColType | null)[] = [null, ...COL_TYPES];
    let i = order.indexOf(this.overrides[c.name] ?? null);
    do { i = (i + 1) % order.length; } while (order[i] !== null && order[i] === (this.csvOpts.types ? c.inferred : 'text'));
    const next = order[i];
    if (next) this.overrides[c.name] = next; else delete this.overrides[c.name];
    this.convert();
  }

  typeTitle(c: Column) {
    if (this.mode === 'json') return `Values are ${TYPE_NAME[c.type]}`;
    const auto = this.csvOpts.types ? c.inferred : 'text';
    return (c.overridden ? `Forced to ${TYPE_NAME[c.type]} (auto: ${TYPE_NAME[auto]})` : `Detected: ${TYPE_NAME[c.type]}`)
      + ' — click to change type';
  }

  private resetColumns() { this.overrides = {}; this.excluded = new Set(); }

  get includedCount() { return this.result?.table.columns.filter(c => c.included).length ?? 0; }

  // ── Output ─────────────────────────────────────────────────────────────────

  get outputSummary() {
    const r = this.result!;
    if (this.mode === 'json') return `${r.table.total.toLocaleString()} rows`;
    const what = this.csvOpts.shape === 'ndjson' ? 'lines' : this.csvOpts.shape === 'arrays' ? 'arrays' : 'objects';
    return `${r.table.total.toLocaleString()} ${what}`;
  }

  get downloadName() {
    const base = this.fileName ? this.fileName.replace(/\.[^.]+$/, '') : 'data';
    if (this.mode === 'json') return base + '.csv';
    return base + (this.csvOpts.shape === 'ndjson' ? '.jsonl' : '.json');
  }

  async copy() {
    if (!this.result?.output) return;
    await this.clip.copy(this.result.output);
  }

  download() {
    const out = this.result?.output;
    if (!out) return;
    const csv = this.mode === 'json';
    const body = csv && this.jsonOpts.excelSafe ? String.fromCharCode(0xfeff) + out.replace(/\n/g, '\r\n') : out;
    const blob = new Blob([body], { type: csv ? 'text/csv;charset=utf-8' : 'application/json' });
    saveBlob(blob, this.downloadName);
  }

  selectAll(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'a') { e.preventDefault(); (e.target as HTMLTextAreaElement).select(); }
  }

  // ── Editor helpers ─────────────────────────────────────────────────────────

  private updateGutter() {
    let n = this.input ? 1 : 0;
    for (let i = 0; i < this.input.length; i++) if (this.input.charCodeAt(i) === 10) n++;
    if (n === this.lineCount && this.gutterText) return;
    this.lineCount = n;
    let s = '';
    for (let i = 1; i <= n; i++) s += i + '\n';
    this.gutterText = s;
  }

  syncGutter() {
    if (this.gutter && this.ta) this.gutter.nativeElement.scrollTop = this.ta.nativeElement.scrollTop;
  }

  /** Select a line of the input and scroll it into view. */
  jumpTo(line: number) {
    this.popover = null;
    const ta = this.ta?.nativeElement;
    if (!ta) return;
    let start = 0;
    for (let l = 1; l < line; l++) { const nl = this.input.indexOf('\n', start); if (nl < 0) break; start = nl + 1; }
    let end = this.input.indexOf('\n', start);
    if (end < 0) end = this.input.length;
    ta.focus();
    ta.setSelectionRange(start, end);
    ta.scrollTop = Math.max(0, (line - 1) * LINE_H - ta.clientHeight / 3);
    this.syncGutter();
  }

  private say(msg: string, undoable = false) {
    this.flash = msg;
    if (!undoable) this.undoMode = null;
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => { this.flash = ''; this.undoMode = null; }, undoable ? 6000 : 3500);
  }

  onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && this.popover) { this.popover = null; return; }
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey) {
      if (e.code === 'KeyS') { e.preventDefault(); this.swap(); }
      else if (e.code === 'KeyT') { e.preventDefault(); this.view = this.view === 'text' ? 'table' : 'text'; }
    }
  }

  readonly mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
  bytes = (s: string) => formatBytes(new Blob([s]).size);
  label = (d: Delim) => DELIMS.find(x => x.value === d)?.label ?? d;
  delimLabel = (d: Delim) => delimName(d);
}
