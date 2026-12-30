import { Component, ChangeDetectionStrategy, ElementRef, HostListener, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Json, Row, diffLines, formatLines, pathToString, toJsonPatch } from './json-diff';
import { ChangeKind, CompareOptions, CompareResult, DEFAULT_OPTIONS, Diff, ListMatch, compare, markdownReport } from './compare';
import { CompareOptionsComponent, SideNames } from './compare-options.component';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { readJson, writeJson } from '../../../lib/storage';
import { injectCopy } from '../../../lib/clipboard.service';
import { parseJson, toJson } from '../../../lib/json';

const STORE_KEY = 'app.diffChecker.options';

type Side = 'a' | 'b';
type View = 'changes' | 'side';
type DisplayItem =
  | { type: 'row'; idx: number; row: Row }
  | { type: 'fold'; start: number; end: number };

/** Unchanged lines kept visible around each change when folding. */
const CONTEXT = 3;

@Component({
  selector: 'app-diff-checker',
  imports: [ToolHeaderComponent, CompareOptionsComponent, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './diff-checker.component.scss',
  templateUrl: './diff-checker.component.html',
})
export class DiffCheckerComponent {
  private host = inject(ElementRef<HTMLElement>);

  readonly sides: Side[] = ['a', 'b'];
  readonly kindLabel: Record<ChangeKind, string> = { added: 'Added', removed: 'Removed', changed: 'Changed' };
  readonly filterOptions: Array<{ key: 'all' | ChangeKind; label: string }> = [
    { key: 'all', label: 'All' }, { key: 'added', label: 'Added' }, { key: 'removed', label: 'Removed' }, { key: 'changed', label: 'Changed' },
  ];

  // Inputs
  textA = ''; textB = '';
  errA = ''; errB = '';
  private parsedA: Json | undefined; private parsedB: Json | undefined;
  dragSide: Side | null = null;
  inputsHidden = false;

  // Options (persisted; the JSON itself never is)
  opts: CompareOptions = { ...DEFAULT_OPTIONS };
  names: SideNames = { a: 'Before', b: 'After' };

  constructor() {
    try {
      const saved = readJson(STORE_KEY, null);
      if (saved?.opts) this.opts = { ...DEFAULT_OPTIONS, ...saved.opts };
      if (saved?.names?.a && saved?.names?.b) this.names = saved.names;
    } catch { /* ignore bad storage */ }
    // Text handed over from elsewhere fills the first empty side (mode 'b' forces the right side).
    inject(HandoffService).receive('/diff-checker', h => {
      if (!h.text) return;
      this.setText(h.mode === 'b' || (this.textA.trim() && !this.textB.trim()) ? 'b' : 'a', h.text, true);
    });
  }

  private save() {
    writeJson(STORE_KEY, { opts: this.opts, names: this.names });
  }

  setOpts(o: CompareOptions) { this.opts = o; this.save(); this.recompute(); }
  setNames(n: SideNames) { this.names = n; this.save(); }

  // Results
  ready = false;
  view: View = 'changes';
  changes: Diff[] = [];
  ignored: Diff[] = [];
  result: CompareResult | null = null;
  showIgnored = false;
  private ignoredSet = new Set<Diff>();
  counts: Record<ChangeKind, number> = { added: 0, removed: 0, changed: 0 };
  rows: Row[] = [];
  hunkStarts: number[] = [];
  currentHunk = 0;
  foldUnchanged = true;
  private expanded = new Set<number>();
  display: DisplayItem[] = [];
  filter: 'all' | ChangeKind = 'all';
  search = '';
  flashRow = -1;
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  private normA: Json = null; private normB: Json = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  // ── Input handling ────────────────────────────────────────────────────────

  err(s: Side) { return s === 'a' ? this.errA : this.errB; }

  statusText(s: Side) {
    const text = s === 'a' ? this.textA : this.textB;
    if (!text.trim()) return 'Empty';
    if (this.err(s)) return 'Invalid JSON';
    const parsed = s === 'a' ? this.parsedA : this.parsedB;
    const n = Array.isArray(parsed) ? `${parsed.length} items` : parsed && typeof parsed === 'object' ? `${Object.keys(parsed).length} keys` : typeof parsed;
    return `Valid · ${n}`;
  }
  statusClass(s: Side) {
    const text = s === 'a' ? this.textA : this.textB;
    return 'status ' + (!text.trim() ? 'empty' : this.err(s) ? 'invalid' : 'valid');
  }

  setText(s: Side, v: string, immediate = false) {
    if (s === 'a') this.textA = v; else this.textB = v;
    immediate ? this.recompute() : this.scheduleRecompute();
  }

  async paste(s: Side) { const t = await this.clip.paste(); if (t) this.setText(s, t, true); }

  onFile(e: Event, s: Side) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) this.readFile(file, s);
    input.value = '';
  }

  onDrop(e: DragEvent, s: Side) {
    e.preventDefault();
    this.dragSide = null;
    const file = e.dataTransfer?.files?.[0];
    if (file) this.readFile(file, s);
    else {
      const text = e.dataTransfer?.getData('text');
      if (text) this.setText(s, text, true);
    }
  }

  private readFile(file: File, s: Side) {
    const fr = new FileReader();
    fr.onload = () => this.setText(s, fr.result as string, true);
    fr.readAsText(file);
  }

  swap() {
    [this.textA, this.textB] = [this.textB, this.textA];
    this.setNames({ a: this.names.b, b: this.names.a });
    this.recompute();
  }

  clearAll() {
    this.textA = ''; this.textB = '';
    this.recompute();
  }

  // ── Diffing ───────────────────────────────────────────────────────────────

  scheduleRecompute() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.recompute(), 250);
  }

  private parse(text: string): { value?: Json; error: string } {
    if (!text.trim()) return { error: '' };
    try {
      return { value: parseJson(text) as Json, error: '' };
    } catch (e) {
      let msg = (e as Error).message;
      // Add line/column when the engine only reports a character position.
      const pos = /position (\d+)/.exec(msg);
      if (pos && !/line \d+/.test(msg)) {
        const before = text.slice(0, +pos[1]).split('\n');
        msg += ` (line ${before.length}, column ${before[before.length - 1].length + 1})`;
      }
      return { error: msg };
    }
  }

  recompute() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const a = this.parse(this.textA), b = this.parse(this.textB);
    this.errA = a.error; this.errB = b.error;
    this.parsedA = a.value; this.parsedB = b.value;
    this.ready = a.value !== undefined && b.value !== undefined;
    this.expanded.clear();
    if (!this.ready) { this.changes = []; this.ignored = []; this.result = null; this.rows = []; this.display = []; this.hunkStarts = []; return; }

    const r = this.result = compare(a.value!, b.value!, this.opts);
    this.normA = r.normA;
    this.normB = r.normB;
    this.changes = r.changes;
    this.ignored = r.ignored;
    this.ignoredSet = new Set(r.ignored);
    if (!r.ignored.length) this.showIgnored = false;
    this.counts = { added: 0, removed: 0, changed: 0 };
    for (const c of this.changes) this.counts[c.kind]++;

    this.rows = diffLines(formatLines(this.normA), formatLines(this.normB)).rows;
    this.hunkStarts = [];
    this.rows.forEach((r, i) => { if (r.hunk !== undefined && r.hunk !== this.rows[i - 1]?.hunk) this.hunkStarts.push(i); });
    this.currentHunk = 0;
    this.buildDisplay();
  }

  /** Rows to render, with long unchanged runs folded into a single clickable bar. */
  buildDisplay() {
    const rows = this.rows, out: DisplayItem[] = [];
    if (!this.foldUnchanged) { this.display = rows.map((row, idx) => ({ type: 'row', idx, row })); return; }
    let i = 0;
    while (i < rows.length) {
      if (rows[i].kind !== 'same') { out.push({ type: 'row', idx: i, row: rows[i] }); i++; continue; }
      let j = i;
      while (j < rows.length && rows[j].kind === 'same') j++;
      const keepStart = i === 0 ? 0 : CONTEXT, keepEnd = j === rows.length ? 0 : CONTEXT;
      const foldFrom = i + keepStart, foldTo = j - keepEnd;
      if (foldTo - foldFrom >= 4 && !this.expanded.has(foldFrom)) {
        for (let k = i; k < foldFrom; k++) out.push({ type: 'row', idx: k, row: rows[k] });
        out.push({ type: 'fold', start: foldFrom, end: foldTo });
        for (let k = foldTo; k < j; k++) out.push({ type: 'row', idx: k, row: rows[k] });
      } else {
        for (let k = i; k < j; k++) out.push({ type: 'row', idx: k, row: rows[k] });
      }
      i = j;
    }
    this.display = out;
  }

  expand(start: number) { this.expanded.add(start); this.buildDisplay(); }

  // ── Changes list ──────────────────────────────────────────────────────────

  get visibleChanges() {
    const q = this.search.trim().toLowerCase();
    const list = this.showIgnored ? [...this.changes, ...this.ignored] : this.changes;
    return list.filter(c => (this.filter === 'all' || c.kind === this.filter) && (!q || c.label.toLowerCase().includes(q)));
  }

  /** Readable path (list items matched by ID read like orders[orderId=ORD-1]). */
  pathOf(c: Diff) { return c.label; }
  isIgnored(c: Diff) { return this.ignoredSet.has(c); }

  toggleIgnored() {
    this.showIgnored = !this.showIgnored;
    if (this.showIgnored) { this.view = 'changes'; this.filter = 'all'; }
  }

  get patchOk() { return !this.opts.ignoreArrayOrder && !this.result?.reordered; }

  get rulesNote() {
    const o = this.opts, parts: string[] = [];
    if (o.ignore.length) parts.push(`ignoring ${o.ignore.length} ${o.ignore.length === 1 ? 'field' : 'fields'}`);
    if (o.matchByKey) parts.push('lists matched by ID');
    if (o.tolerance > 0) parts.push(`numbers ±${o.tolerance}`);
    if (o.looseTypes) parts.push('"5" = 5');
    if (o.nullIsMissing) parts.push('null = missing');
    return parts.join(' · ');
  }

  private get keyed(): ListMatch[] { return this.result?.matches.filter(m => m.key) ?? []; }

  /** e.g. "orders matched by orderId (2 moved) · addons by code". */
  get matchNote() {
    const k = this.keyed;
    if (!k.length) return '';
    const name = (p: string) => p.replace(/\[\*\]/g, '').split('.').pop()!.replace(/^\$$/, 'top-level list');
    const one = (m: ListMatch, first: boolean) => `${name(m.pattern)} ${first ? 'matched ' : ''}by ${m.key}${m.moved ? ` (${m.moved} moved, not counted)` : ''}`;
    return k.slice(0, 3).map((m, i) => one(m, i === 0)).join(' · ') + (k.length > 3 ? ` · +${k.length - 3} more` : '');
  }
  get matchTitle() { return this.keyed.map(m => `${m.pattern} → ${m.key}`).join('\n'); }

  preview(v: Json | undefined) {
    const s = toJson(v);
    return s.length > 90 ? s.slice(0, 89) + '…' : s;
  }
  full(v: Json | undefined) { return toJson(v, 2).slice(0, 2000); }

  typeChange(c: Diff) {
    if (c.kind !== 'changed') return '';
    const t = (v: Json | undefined) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
    return t(c.before) !== t(c.after) ? `${t(c.before)} → ${t(c.after)}` : '';
  }

  get optionNote() {
    const parts: string[] = [];
    if (this.opts.ignoreKeyOrder) parts.push('key order');
    if (this.opts.ignoreArrayOrder) parts.push('list order');
    if (this.opts.ignore.length) parts.push(`fields: ${this.opts.ignore.slice(0, 6).join(', ')}${this.opts.ignore.length > 6 ? '…' : ''}`);
    return parts.length ? ` (ignoring ${parts.join(' · ')})` : '';
  }

  /** Open the side-by-side view at the line where this change is. */
  jumpTo(c: Diff) {
    if (this.isIgnored(c)) return;
    const useA = c.kind === 'removed', target = pathToString(useA ? c.pathA : c.path);
    let idx = this.rows.findIndex(r => r.kind !== 'same' && (useA ? r.aPath : r.bPath) === target);
    if (idx < 0) idx = this.rows.findIndex(r => r.kind !== 'same' && (r.aPath === target || r.bPath === target));
    if (idx < 0) return;
    this.view = 'side';
    this.currentHunk = this.rows[idx].hunk ?? 0;
    this.scrollToRow(idx, true);
  }

  // ── Side-by-side navigation ───────────────────────────────────────────────

  go(step: number) {
    if (!this.hunkStarts.length) return;
    this.currentHunk = (this.currentHunk + step + this.hunkStarts.length) % this.hunkStarts.length;
    this.scrollToRow(this.hunkStarts[this.currentHunk], false);
  }

  private scrollToRow(idx: number, flash: boolean) {
    setTimeout(() => {
      const el = (this.host.nativeElement as HTMLElement).querySelector(`[data-row="${idx}"]`);
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      if (flash) {
        this.flashRow = -1;
        setTimeout(() => { this.flashRow = idx; setTimeout(() => { if (this.flashRow === idx) this.flashRow = -1; }, 1500); });
      }
    });
  }

  @HostListener('window:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    // All tools stay mounted; only react while this one is on screen.
    if (!this.ready || this.view !== 'side' || !(this.host.nativeElement as HTMLElement).offsetParent) return;
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'n' || e.key === 'j') { e.preventDefault(); this.go(1); }
    else if (e.key === 'p' || e.key === 'k') { e.preventDefault(); this.go(-1); }
  }

  cls(r: Row, s: Side) {
    const text = s === 'a' ? r.aText : r.bText;
    if (text === undefined) return 'blank';
    if (r.kind === 'same') return '';
    return s === 'a' ? 'del' : 'add';
  }

  // ── Copy ──────────────────────────────────────────────────────────────────

  async copy(text: string, key: string) {
    await this.clip.copy(text, key);
  }

  copyReport() {
    if (this.result) this.copy(markdownReport(this.result, this.names.a, this.names.b, this.opts.ignore), 'report');
  }

  copyPatch() {
    this.copy(toJson(toJsonPatch(this.normA, this.normB), 2), 'patch');
  }
}
