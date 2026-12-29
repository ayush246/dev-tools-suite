import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { ColumnSelectComponent } from '../shared/column-select.component';
import { FileDropComponent } from '../shared/file-drop.component';
import { ToolGuideComponent } from '../shared/tool-guide.component';
import { XCell, saveExcel, xDate } from '../shared/save';
import { ACCEPT, Sheet, Table, date, openSheets, sheetFromText, toTable } from '../shared/table';
import { Options, Pair, Side, Status, compare, example, guess, money } from './match';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { NumPipe } from '../shared/num.pipe';
import { LOCALE, formatDay } from '../../../lib/locale';

interface List { name: string; sheets: Sheet[]; sheet: number; table: Table }
const EMPTY: Side = { ref: -1, amount: -1, minus: -1, date: -1 };
const PAGE = 200;

@Component({
  selector: 'app-excel-match',
  imports: [NumPipe, DropZoneComponent, ToolHeaderComponent, FileDropComponent, ToolGuideComponent, ColumnSelectComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './excel-match.component.scss',
  templateUrl: './excel-match.component.html',
})
export class ExcelMatchComponent {
  readonly ACCEPT = ACCEPT;
  readonly money = money;
  readonly Math = Math;
  readonly SLOTS = [0, 1] as const;
  readonly lists = signal<[List | null, List | null]>([null, null]);
  readonly sides = signal<[Side, Side]>([EMPTY, EMPTY]);
  readonly o = signal<Options>({ by: 'ref', tolerance: 1, days: 3, loose: true, sum: true, abs: true });
  readonly busy = signal(-1);
  readonly errors = signal<[string, string]>(['', '']);
  readonly show = signal<Status | 'all'>('all');
  readonly find = signal('');
  readonly limit = signal(PAGE);
  readonly setup = signal(false);

  readonly ready = computed(() => this.lists().every(Boolean));
  readonly problem = computed(() => {
    const [a, b] = this.sides(), by = this.o().by;
    if (by === 'ref' && (a.ref < 0 || b.ref < 0)) return 'Choose the reference column in both lists, or match by amount instead.';
    if (by === 'amount' && [a, b].some(s => s.amount < 0 && s.minus < 0)) return 'Choose the amount column in both lists.';
    return '';
  });
  readonly result = computed(() => { const [a, b] = this.lists(), [x, y] = this.sides(); return a && b && !this.problem() ? compare(a.table, b.table, x, y, this.o()) : null; });
  readonly tiles = computed(() => {
    const [a, b] = this.names(), c = this.result()?.count;
    return c ? [
      { id: 'same' as Status, n: c.same, label: 'match', cls: 'good', icon: 'check_circle' }, { id: 'diff' as Status, n: c.diff, label: 'are different', cls: 'bad', icon: 'difference' }, { id: 'maybe' as Status, n: c.maybe, label: 'might match', cls: 'amber', icon: 'help' },
      { id: 'onlyA' as Status, n: c.onlyA, label: `only in ${a}`, cls: 'bad', icon: 'error' }, { id: 'onlyB' as Status, n: c.onlyB, label: `only in ${b}`, cls: 'bad', icon: 'error' },
    ] : [];
  });
  /** The answer in one line. */
  readonly verdict = computed(() => {
    const r = this.result(); if (!r) return null;
    const c = r.count, look = c.diff + c.maybe + c.onlyA + c.onlyB, all = look + c.same;
    return { ok: !look, title: !look ? 'Everything matches' : look === all && !c.same ? 'Nothing matches yet' : `${look.toLocaleString(LOCALE)} of ${all.toLocaleString(LOCALE)} rows need a look`, none: !c.same && !!look };
  });
  /** Which columns were lined up, so a wrong guess is easy to spot. */
  readonly pairing = computed(() => {
    const [a, b] = this.lists(), [x, y] = this.sides(); if (!a || !b) return '';
    const say = (i: number, j: number) => (i >= 0 && j >= 0 ? `${a.table.heads[i]} with ${b.table.heads[j]}` : '');
    const money = (t: Table, s: Side) => [s.amount, s.minus].filter(c => c >= 0).map(c => t.heads[c]).join(' and ');
    const m = [this.o().by === 'ref' ? say(x.ref, y.ref) : '', money(a.table, x) && money(b.table, y) ? `${money(a.table, x)} with ${money(b.table, y)}` : '', say(x.date, y.date)].filter(Boolean);
    return m.length ? 'Compared ' + (m.length > 1 ? m.slice(0, -1).join(', ') + ', and ' + m[m.length - 1] : m[0]) + '.' : '';
  });
  readonly advice = computed(() => {
    const [a, b] = this.names();
    return { all: '', same: 'These agree in both lists. Nothing to do.', diff: 'Both lists have these, but the amount or date isn\'t the same. Look for commission, tax, a refund or a typing mistake.', maybe: 'The amount is the same but the number isn\'t. Open both and decide if they are the same thing.',
      onlyA: `These are in ${a} but not in ${b}. They may not have been entered yet.`, onlyB: `These are in ${b} but not in ${a}. They may be late, cancelled or entered twice.` }[this.show()];
  });
  readonly rows = computed(() => {
    const s = this.show(), q = this.find().trim().toLowerCase();
    return (this.result()?.pairs ?? []).filter(p => (s === 'all' ? p.status !== 'same' || !!q : p.status === s) && (!q || [p.a, p.b].some(e => e && (e.ref.toLowerCase().includes(q) || String(e.amount ?? '').includes(q.replace(/,/g, ''))))));
  });
  readonly names = computed(() => { const n = this.lists().map((l, i) => l?.name.replace(/\.[^.]+$/, '') || ['first list', 'second list'][i]); return n[0] === n[1] ? [n[0] + ' (first)', n[1] + ' (second)'] : n; });

  constructor() {
    inject(HandoffService).receive('/excel-match', h => { const f = h.files ?? (h.file ? [h.file] : []); void this.many(f); if (h.text && !f.length) this.paste(0, h.text); });
  }

  private async many(files: File[]) { for (const f of files.slice(0, 2)) await this.open(this.lists()[0] ? 1 : 0, f); }
  async open(i: 0 | 1, f: File) {
    this.busy.set(i); this.fail(i, '');
    try { this.load(i, f.name, await openSheets(f)); } catch (e) { this.fail(i, (e as Error).message); } finally { this.busy.set(-1); }
  }
  onPaste(i: 0 | 1, e: ClipboardEvent) { const t = e.clipboardData?.getData('text/plain'); if (t && /[\t\n,]/.test(t.trim())) { e.preventDefault(); this.paste(i, t); } }
  paste(i: 0 | 1, t: string) { this.load(i, i ? 'Second list' : 'First list', [sheetFromText(t)]); }
  example() {
    const e = example(), s = (grid: Sheet['grid']): Sheet[] => [{ name: 'Example', grid, first: 0 }];
    this.load(0, 'Online store', s(e.a)); this.load(1, 'Our system', s(e.b));
  }
  private fail(i: number, m: string) { this.errors.update(e => (i ? [e[0], m] : [m, e[1]])); }

  private load(i: 0 | 1, name: string, sheets: Sheet[]) {
    // The first sheet that has a real list on it.
    let sheet = sheets.findIndex(s => toTable(s).rows.length > 1 && toTable(s).heads.length > 1);
    if (sheet < 0) sheet = sheets.findIndex(s => toTable(s).rows.length);
    if (sheet < 0) { this.fail(i, 'No list found. It needs a row of headings with rows under it.'); return; }
    this.fail(i, '');
    this.put(i, { name, sheets, sheet, table: toTable(sheets[sheet]) });
  }
  private put(i: 0 | 1, l: List | null) {
    this.lists.update(x => (i ? [x[0], l] : [l, x[1]]));
    this.show.set('all'); this.find.set(''); this.limit.set(PAGE);
    const [a, b] = this.lists();
    if (!a || !b) return;
    const g = guess(a.table, b.table);
    this.sides.set([g.a, g.b]); this.o.update(o => ({ ...o, by: g.by })); this.setup.set(!!this.problem());
  }
  useSheet(i: 0 | 1, sheet: number) { const l = this.lists()[i]!; this.put(i, { ...l, sheet, table: toTable(l.sheets[sheet]) }); }
  remove(i: 0 | 1) { this.put(i, null); }
  close() { this.lists.set([null, null]); this.errors.set(['', '']); }
  setSide(i: 0 | 1, p: Partial<Side>) { this.sides.update(s => (i ? [s[0], { ...s[1], ...p }] : [{ ...s[0], ...p }, s[1]])); }
  setOpt(p: Partial<Options>) { this.o.update(o => ({ ...o, ...p })); this.limit.set(PAGE); }
  pick(s: Status) { this.show.set(this.show() === s ? 'all' : s); this.limit.set(PAGE); }
  dmy(d: string) { return formatDay(d); }
  word(p: Pair) { const [a, b] = this.names(); return p.status === 'same' ? 'Match' : p.status === 'diff' ? 'Different' : p.status === 'maybe' ? 'Might match' : p.status === 'onlyA' ? `Only in ${a}` : `Only in ${b}`; }
  tone(p: Pair) { return p.status === 'same' ? 'good' : p.status === 'maybe' ? 'amber' : 'bad'; }
  gap(p: Pair) { return p.a?.amount != null && p.b?.amount != null ? p.a.amount - p.b.amount : null; }
  /** Row numbers as Excel shows them. */
  rowsOf(p: Pair, s: 'a' | 'b') { const t = this.lists()[s === 'a' ? 0 : 1]!.table; return p[s]?.rows.map(i => t.rowNo[i]).join(', ') ?? ''; }

  async download() {
    const r = this.result()!, [na, nb] = this.names(), [a, b] = this.lists();
    const head = ['Result', 'What to check', `Reference (${na})`, `Amount (${na})`, `Date (${na})`, `Reference (${nb})`, `Amount (${nb})`, `Date (${nb})`, 'Difference', `Row in ${na}`, `Row in ${nb}`];
    const m = (v: number | null | undefined): XCell => (v == null ? null : { v, z: '#,##0.00' });
    const line = (p: Pair): XCell[] => [this.word(p), p.why.join('; '), p.a?.ref ?? null, m(p.a?.amount), xDate(p.a?.date ?? ''), p.b?.ref ?? null, m(p.b?.amount), xDate(p.b?.date ?? ''), m(this.gap(p)), this.rowsOf(p, 'a'), this.rowsOf(p, 'b')];
    // Rows only one list has are given in full, with that list's own columns.
    const full = (l: List, key: 'a' | 'b', s: Status): XCell[][] => {
      return [['Row', ...l.table.heads], ...r.pairs.filter(p => p.status === s).flatMap(p => p[key]!.rows).map((k): XCell[] => [l.table.rowNo[k], ...l.table.rows[k].map((c, i): XCell => { const d = l.table.types[i] === 'date' ? date(c) : ''; return d ? xDate(d) : c; })])];
    };
    await saveExcel([
      { name: 'To check', rows: [head, ...r.pairs.filter(p => p.status !== 'same').map(line)], filter: true },
      { name: 'Matched', rows: [head, ...r.pairs.filter(p => p.status === 'same').map(line)], filter: true },
      { name: 'Only in first list', rows: full(a!, 'a', 'onlyA'), filter: true }, { name: 'Only in second list', rows: full(b!, 'b', 'onlyB'), filter: true },
    ], 'matched-lists.xlsx');
  }
}
