import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { ColumnSelectComponent } from '../shared/column-select.component';
import { FileDropComponent } from '../shared/file-drop.component';
import { ToolGuideComponent } from '../shared/tool-guide.component';
import { XCell, saveExcel, xDate } from '../shared/save';
import { ACCEPT, Sheet, Table, openSheets, sheetFromText, toTable } from '../shared/table';
import { Columns, Review, THEMES, analyse, example, guessColumns, summarise } from './reviews';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { baseName } from '../../../lib/files';
import { LOCALE, formatDay } from '../../../lib/locale';

const NONE: Columns = { text: -1, good: -1, bad: -1, rating: -1, date: -1, group: -1 };
const PAGE = 50;

@Component({
  selector: 'app-review-analyser',
  imports: [DropZoneComponent, ToolHeaderComponent, FileDropComponent, ToolGuideComponent, ColumnSelectComponent, MatButtonModule, MatFormFieldModule, MatIconModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './review-analyser.component.scss',
  templateUrl: './review-analyser.component.html',
})
export class ReviewAnalyserComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly ACCEPT = ACCEPT;
  readonly name = signal('');
  readonly sheets = signal<Sheet[]>([]);
  readonly sheet = signal(0);
  readonly table = signal<Table | null>(null);
  readonly cols = signal<Columns>(NONE);
  readonly columns = signal(false);
  readonly group = signal('');
  readonly theme = signal('');
  readonly feel = signal<1 | -1 | 0>(0);
  readonly find = signal('');
  readonly limit = signal(PAGE);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly FIELDS: { k: keyof Columns; label: string }[] = [{ k: 'text', label: 'Review' }, { k: 'good', label: 'What they liked' }, { k: 'bad', label: 'What they disliked' }, { k: 'rating', label: 'Rating' }, { k: 'date', label: 'Date' }, { k: 'group', label: 'Store, product or source' }];

  readonly all = computed(() => { const t = this.table(); return t ? analyse(t, this.cols()) : null; });
  readonly groups = computed(() => { const g = this.all()?.groups ?? []; return g.length > 1 && g.length <= 200 ? g : []; });
  readonly report = computed(() => { const a = this.all(), g = this.group(); return a && g ? { ...summarise(a.reviews.filter(r => r.group === g)), scale: a.scale } : a; });
  readonly most = computed(() => Math.max(1, ...(this.report()?.themes ?? []).map(t => Math.max(t.good, t.bad))));
  readonly current = computed(() => this.report()?.themes.find(t => t.theme.id === this.theme()) ?? null);
  readonly worst = computed(() => (this.report()?.themes ?? []).filter(t => t.bad > 0)[0]);
  readonly best = computed(() => [...(this.report()?.themes ?? [])].filter(t => t.good > 0).sort((a, b) => b.good - a.good)[0]);
  readonly list = computed(() => {
    const th = this.theme(), f = this.feel(), q = this.find().trim().toLowerCase();
    return (this.report()?.reviews ?? []).filter(r => (!th || r.mentions.some(m => m.theme === th && (!f || m.tone === f))) && (th || !f || r.feel === f) && (!q || r.text.toLowerCase().includes(q)));
  });

  constructor() { inject(HandoffService).receive('/review-analyser', h => { const f = h.file ?? h.files?.[0]; if (f) void this.open(f); else if (h.text) this.paste(h.text); }); }

  async open(f: File) {
    this.busy.set(true); this.error.set('');
    try { this.load(f.name, await openSheets(f)); } catch (e) { this.error.set((e as Error).message); } finally { this.busy.set(false); }
  }
  onPaste(e: ClipboardEvent) { const t = e.clipboardData?.getData('text/plain'); if (t?.trim()) { e.preventDefault(); this.paste(t); } }
  /** Rows from Excel, or plain reviews with one on each line. */
  paste(t: string) {
    const lines = t.split(/\r?\n/).map(l => l.trim()).filter(Boolean), grid = t.includes('\t') ? sheetFromText(t) : { name: 'List', first: 0, grid: [['Review'], ...lines.map(l => [l])] };
    this.load('Pasted reviews', [grid]);
  }
  example() { this.load('Example reviews', [{ name: 'Example', grid: example(), first: 0 }]); }
  private load(name: string, sheets: Sheet[]) {
    const i = sheets.findIndex(s => { const t = toTable(s), c = guessColumns(t); return t.rows.length && (c.text >= 0 || c.good >= 0); });
    if (i < 0) { this.error.set('No reviews found. The file needs a column with what people wrote.'); return; }
    this.error.set(''); this.name.set(name); this.sheets.set(sheets); this.useSheet(i);
  }
  useSheet(i: number) { const t = toTable(this.sheets()[i]); this.sheet.set(i); this.group.set(''); this.reset(); this.cols.set(guessColumns(t)); this.table.set(t); }
  setCol(k: keyof Columns, v: number) { this.cols.update(c => ({ ...c, [k]: v })); this.group.set(''); }
  close() { this.table.set(null); this.columns.set(false); }
  reset() { this.theme.set(''); this.feel.set(0); this.find.set(''); this.limit.set(PAGE); }
  pick(id: string, f: 1 | -1 | 0 = 0) { const same = this.theme() === id && this.feel() === f; this.reset(); if (!same) { this.theme.set(id); this.feel.set(f); this.toList(); } }
  private toList() { setTimeout(() => this.host.nativeElement.querySelector('#review-list')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })); }
  mood(f: 1 | -1) { const same = !this.theme() && this.feel() === f; this.reset(); if (!same) { this.feel.set(f); this.toList(); } }

  n(x: number) { return x.toLocaleString(LOCALE); }
  /** Ratings are kept out of 5 inside; show them on the file's own scale. */
  stars(r: number | null) { const s = this.all()!.scale; return r == null ? '–' : `${(Math.round((r / 5) * s * 10) / 10).toLocaleString(LOCALE)} / ${s}`; }
  month(m: string) { return new Date(m + '-15').toLocaleDateString(LOCALE, { month: 'short', year: 'numeric' }); }
  dmy(d: string) { return formatDay(d); }
  /** Mid-sentence form, leaving names in capitals alone. */
  low(s: string) { return /^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s; }
  label(id: string) { return THEMES.find(t => t.id === id)!.label; }
  face(r: Review) { return r.feel > 0 ? 'thumb_up' : r.feel < 0 ? 'thumb_down' : 'thumbs_up_down'; }

  async download() {
    const r = this.report()!, s = r.scale, rate = (v: number | null): XCell => (v == null ? null : { v: (v / 5) * s, z: '0.0' });
    await saveExcel([
      { name: 'Topics', rows: [['Topic', 'Complaints', 'Praise', 'Mentions', 'Example complaint', 'Example praise'], ...r.themes.map((t): XCell[] => [t.theme.label, t.bad, t.good, t.total, t.quotes.bad[0] ?? null, t.quotes.good[0] ?? null])], widths: [24, 12, 12, 12, 70, 70] },
      { name: 'By month', rows: [['Month', 'Reviews', `Average rating out of ${s}`, 'Unhappy reviews'], ...r.months.map((m): XCell[] => [this.month(m.month), m.count, rate(m.average), m.bad])] },
      { name: 'Reviews', rows: [['Row in your file', 'Date', 'Rating', 'Store, product or source', 'Complaints about', 'Praise for', 'Review'], ...r.reviews.map((x): XCell[] => [x.row, xDate(x.date), rate(x.rating), x.group, ...([-1, 1] as const).map(f => x.mentions.filter(m => m.tone === f).map(m => this.label(m.theme)).join(', ')), x.text])], widths: [14, 12, 10, 20, 34, 34, 90], filter: true },
    ], baseName(this.name()) + '-summary.xlsx');
  }
}
