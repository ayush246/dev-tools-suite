import { Component, ChangeDetectionStrategy, ElementRef, HostListener, OnDestroy, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DiffOptions, DiffResult, Seg, computeDiff, invisibleChars, revealText, unifiedPatch } from './text-diff';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob } from '../../../lib/files';
import { ClipboardService } from '../../../lib/clipboard.service';

type View = 'split' | 'unified';
type Side = 'a' | 'b';
type Item = { t: 'row'; i: number } | { t: 'fold'; runStart: number; count: number };
interface ULine { t: 'line'; sign: ' ' | '-' | '+'; no?: number; segs: Seg[]; cls: string; anchor?: number; rowIdx: number; note?: string; inline?: boolean; }
type UItem = ULine | { t: 'fold'; runStart: number; count: number };
interface Notice { text: string; action?: { label: string; run: () => void } }
type BoolOpt = 'ignoreWhitespace' | 'ignoreCase' | 'ignoreBlank' | 'sortLines';

const CONTEXT = 3;
const NBSP = String.fromCharCode(0xa0);
const OPTIONS: { key: BoolOpt; label: string; hint: string }[] = [
  { key: 'ignoreWhitespace', label: 'Ignore extra spaces', hint: 'Lines that differ only in spaces or tabs count as the same' },
  { key: 'ignoreCase', label: 'Ignore capital letters', hint: '"Order" and "order" count as the same' },
  { key: 'ignoreBlank', label: 'Ignore empty lines', hint: 'Blank lines are skipped' },
  { key: 'sortLines', label: 'Ignore the order of lines', hint: 'For lists (names, emails, product codes) where order does not matter' },
];

const SAMPLE_A = [
  'Dear {{customer_name}},', '', 'Thank you for shopping with Sample Store.', 'Your order {{order_number}} is confirmed.', '',
  'Dispatch:  2:00 PM', 'Delivery:  11:00 AM', 'Our help desk is open from 7:00 AM to 10:30 PM.', '',
  'Free delivery is included with this order.', 'Please keep a valid photo ID ready at the door.', '', 'Warm regards,', 'Team Sample',
].join('\n');
const SAMPLE_B = [
  'Dear {{customer_name}},', '', 'Thank you for choosing Sample Store!', 'Your order {{order_number}} is confirmed.', '',
  'Dispatch:  3:00 PM', 'Delivery:  11:00' + NBSP + 'AM', 'Please keep a valid photo ID ready at the door.', 'Our help desk is open from 7:00 AM to 10:30 PM.', '',
  'Free next-day delivery is included with this order.', '', 'Warm regards,', 'Team  Sample', 'Need help? Call us 24/7 at {{support_phone}}.',
].join('\n');

@Component({
  selector: 'app-text-compare',
  imports: [ToolHeaderComponent, MatButtonModule, MatButtonToggleModule, MatDividerModule, MatIconModule, MatMenuModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './text-compare.component.scss',
  templateUrl: './text-compare.component.html',
})
export class TextCompareComponent implements OnDestroy {
  private readonly clipboard = inject(ClipboardService);
  readonly sides: Side[] = ['a', 'b'];
  readonly OPTIONS = OPTIONS;
  private host = inject(ElementRef<HTMLElement>);

  textA = '';
  textB = '';
  opt: DiffOptions = { ignoreCase: false, ignoreWhitespace: false, ignoreBlank: false, sortLines: false, granularity: 'word' };
  view: View = 'split';
  showWs = false;
  collapse = true;
  inputsHidden = false;
  dragOver: Side | null = null;

  result: DiffResult | null = null;
  display: Item[] = [];
  unified: UItem[] = [];
  groups: { start: number; len: number }[] = [];
  groupOf: number[] = [];
  current = 0;
  private expanded = new Set<number>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    // The handed-over text becomes "Before"; the person adds the other version.
    inject(HandoffService).receive('/text-comparator', h => { this.clearAll(); if (h.file) this.readFile(h.file, 'a'); else this.setText('a', h.text ?? ''); });
  }
  ngOnDestroy() { clearTimeout(this.timer); }

  lineCount(t: string) { return t ? t.split(/\r\n|\n|\r/).length : 0; }

  // ── Inputs ──
  setText(side: Side, value: string) {
    if (side === 'a') this.textA = value; else this.textB = value;
    clearTimeout(this.timer);
    const size = this.textA.length + this.textB.length;
    this.timer = setTimeout(() => this.recompute(), size > 200_000 ? 400 : 150);
  }

  setOpt<K extends keyof DiffOptions>(key: K, value: DiffOptions[K]) {
    this.opt = { ...this.opt, [key]: value };
    this.recompute();
  }

  get optCount() { return OPTIONS.filter(o => this.opt[o.key]).length + (this.opt.granularity === 'char' ? 1 : 0) + (this.showWs ? 1 : 0) + (this.collapse ? 0 : 1); }

  async paste(side: Side) {
    try { this.setText(side, await navigator.clipboard.readText()); } catch { /* clipboard permission denied: Ctrl+V still works */ }
  }

  onFile(e: Event, side: Side) {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    if (f) this.readFile(f, side);
    input.value = '';
  }
  onDragOver(e: DragEvent, side: Side) { e.preventDefault(); this.dragOver = side; }
  onDrop(e: DragEvent, side: Side) {
    e.preventDefault();
    this.dragOver = null;
    const f = e.dataTransfer?.files?.[0];
    if (f) this.readFile(f, side);
    else { const t = e.dataTransfer?.getData('text/plain'); if (t) this.setText(side, t); }
  }
  private readFile(f: File, side: Side) {
    const fr = new FileReader();
    fr.onload = () => { this.setText(side, String(fr.result ?? '')); this.recompute(); };
    fr.readAsText(f);
  }

  swap() { [this.textA, this.textB] = [this.textB, this.textA]; this.recompute(); }
  loadSample() { this.textA = SAMPLE_A; this.textB = SAMPLE_B; this.inputsHidden = false; this.recompute(); }
  /** Start over = a clean slate, options included. */
  clearAll() {
    this.textA = ''; this.textB = ''; this.inputsHidden = false;
    this.opt = { ignoreCase: false, ignoreWhitespace: false, ignoreBlank: false, sortLines: false, granularity: 'word' };
    this.showWs = false; this.collapse = true; this.view = 'split';
    this.recompute();
  }

  // ── Diff ──
  recompute() {
    clearTimeout(this.timer);
    this.expanded.clear();
    if (!this.textA || !this.textB) { this.result = null; this.display = []; this.unified = []; this.groups = []; return; }
    this.result = computeDiff(this.textA, this.textB, this.opt);
    const rows = this.result.rows;
    this.groups = [];
    this.groupOf = new Array(rows.length).fill(-1);
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].kind === 'same') continue;
      const start = i;
      while (i < rows.length && rows[i].kind !== 'same') { this.groupOf[i] = this.groups.length; i++; }
      this.groups.push({ start, len: i - start });
      i--;
    }
    if (this.current >= this.groups.length) this.current = 0;
    this.rebuildDisplay();
  }

  rebuildDisplay() {
    if (!this.result) return;
    const rows = this.result.rows;
    const items: Item[] = [];
    let i = 0;
    while (i < rows.length) {
      if (rows[i].kind !== 'same') { items.push({ t: 'row', i: i++ }); continue; }
      let j = i;
      while (j < rows.length && rows[j].kind === 'same') j++;
      const head = i === 0 ? 0 : CONTEXT, tail = j === rows.length ? 0 : CONTEXT;
      if (!this.collapse || this.expanded.has(i) || j - i <= head + tail + 1) {
        for (let k = i; k < j; k++) items.push({ t: 'row', i: k });
      } else {
        for (let k = i; k < i + head; k++) items.push({ t: 'row', i: k });
        items.push({ t: 'fold', runStart: i, count: j - i - head - tail });
        for (let k = j - tail; k < j; k++) items.push({ t: 'row', i: k });
      }
      i = j;
    }
    this.display = items;

    // One column: within each block of changes, removed lines first, then added lines.
    const u: UItem[] = [];
    let k = 0;
    while (k < items.length) {
      const it = items[k];
      if (it.t === 'fold') { u.push(it); k++; continue; }
      const row = rows[it.i];
      if (row.kind === 'same') { u.push({ t: 'line', sign: ' ', no: row.bNo, segs: row.b!, cls: '', rowIdx: it.i }); k++; continue; }
      const block: number[] = [];
      while (k < items.length && items[k].t === 'row' && rows[(items[k] as { i: number }).i].kind !== 'same') block.push((items[k++] as { i: number }).i);
      let first = true;
      for (const ri of block) {
        const r = rows[ri];
        if (r.aNo == null) continue;
        u.push({ t: 'line', sign: '-', no: r.aNo, segs: r.a!, cls: r.kind === 'moved' ? 'u-mov' : 'u-del', rowIdx: ri, inline: r.kind === 'changed',
          anchor: first ? block[0] : undefined, note: r.movedTo != null ? `moved to line ${r.movedTo}` : undefined });
        first = false;
      }
      for (const ri of block) {
        const r = rows[ri];
        if (r.bNo == null) continue;
        const note = r.movedFrom != null ? `moved from line ${r.movedFrom}` : r.wsOnly ? 'only spaces differ' : r.caseOnly ? 'only capitals differ' : undefined;
        u.push({ t: 'line', sign: '+', no: r.bNo, segs: r.b!, cls: r.kind === 'moved' ? 'u-mov' : 'u-add', rowIdx: ri, inline: r.kind === 'changed',
          anchor: first ? block[0] : undefined, note });
        first = false;
      }
    }
    this.unified = u;
  }

  setCollapse(on: boolean) { this.collapse = on; this.rebuildDisplay(); }
  expand(runStart: number) { this.expanded.add(runStart); this.rebuildDisplay(); }
  trackItem(it: Item) { return it.t === 'fold' ? 'f' + it.runStart : it.i; }
  show(text: string) { return revealText(text, this.showWs); }

  get hasChanges() { return !!this.result && this.result.rows.some(r => r.kind !== 'same'); }
  get rawIdentical() { return this.textA === this.textB; }

  /** "3 lines are different" etc. */
  get headline() {
    const s = this.result!.stats;
    const n = s.changed + s.added + s.removed + s.moved;
    return `${n} line${n === 1 ? ' is' : 's are'} different`;
  }

  get simWord() {
    const s = this.result?.stats.similarity ?? 0;
    return s >= 90 ? `almost the same (${s}% unchanged)` : s >= 60 ? `mostly the same (${s}% unchanged)` : s >= 30 ? `quite different (${s}% unchanged)` : `very different (${s}% unchanged)`;
  }

  /** Why texts that aren't byte-identical show no differences. */
  get sameReason() {
    const on = OPTIONS.filter(o => this.opt[o.key]).map(o => o.label.toLowerCase());
    if (on.length) return `when you ${on.join(', ')}. Turn these off in Options to see every difference.`;
    return 'The only difference is in invisible line-ending characters (Windows vs Mac/Linux), which most programs ignore.';
  }

  /** At most one plain-language tip, the most useful one. */
  get notice(): Notice | null {
    const r = this.result;
    if (!r) return null;
    const hidden = invisibleChars(this.textA).size + invisibleChars(this.textB).size;
    if (hidden) return { text: 'One of the texts contains hidden characters (marked like ⟨hidden space⟩). They look like normal spaces but make text that looks the same count as different.' };
    if (!this.hasChanges) return null;
    if (r.stats.wsOnly && !this.opt.ignoreWhitespace) {
      return { text: `${r.stats.wsOnly} line${r.stats.wsOnly > 1 ? 's differ' : ' differs'} only in extra spaces.`, action: { label: 'Ignore extra spaces', run: () => this.setOpt('ignoreWhitespace', true) } };
    }
    if (r.stats.caseOnly && !this.opt.ignoreCase) {
      return { text: `${r.stats.caseOnly} line${r.stats.caseOnly > 1 ? 's differ' : ' differs'} only in capital letters.`, action: { label: 'Ignore capitals', run: () => this.setOpt('ignoreCase', true) } };
    }
    if (r.approximate) return { text: 'These texts are very different, so the result is simplified: the middle part is shown as removed and then added.' };
    return null;
  }

  // ── Navigation ──
  go(delta: number) {
    if (!this.groups.length) return;
    this.current = (this.current + delta + this.groups.length) % this.groups.length;
    const id = 'tc-r-' + this.groups[this.current].start;
    setTimeout(() => this.host.nativeElement.querySelector('#' + id)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  }

  @HostListener('window:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (!e.altKey || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    if (!this.host.nativeElement.offsetParent) return; // tool not visible (kept alive in the background)
    e.preventDefault();
    this.go(e.key === 'ArrowDown' ? 1 : -1);
  }

  // ── Export ──
  private get patch() { return this.result ? unifiedPatch(this.result.rows, 'before', 'after') : ''; }
  copyText(side: Side) { void this.clipboard.copy(side === 'a' ? this.textA : this.textB); }
  copyPatch() { void this.clipboard.copy(this.patch); }
  downloadPatch() {
    saveBlob(this.patch, 'compare.diff', 'text/x-diff');
  }
}
