import { inject, ChangeDetectionStrategy, Component, computed, effect, signal } from '@angular/core';
import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import {
  COUNTRIES, Country, Field, GROUPS, ICONS, MAX_ROWS, Names, PERIODS, PRESETS, TYPE, TYPES, Value, clean, columnNames, display, excelCell, generate, makeField, nameProblem,
  rowCount, toCsv, toJson, toSql,
} from './fake';
import { loadNames } from './names';
import { saveBlob } from '../../../lib/files';
import { readJson, writeText } from '../../../lib/storage';
import { LOCALE } from '../../../lib/locale';
import { ToastService } from '../../../lib/toast.service';
import { ClipboardService } from '../../../lib/clipboard.service';
import { NumPipe } from '../shared/num.pipe';
import { pause } from '../../../lib/platform';

type Format = 'table' | 'csv' | 'json' | 'sql';
const KEY = 'app.fakeData';
const PREVIEW = 100;
const newSeed = () => 1 + Math.floor(Math.random() * 999_999);

@Component({
  selector: 'app-fake-data',
  host: { '(keydown.escape)': 'picking.set(false)' },
  imports: [
    NumPipe, ToolHeaderComponent, CdkDrag, CdkDragHandle, CdkDropList, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatMenuModule, MatSelectModule, MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './fake-data.component.html',
  styleUrl: './fake-data.component.scss',
})
export class FakeDataComponent {
  private readonly clipboard = inject(ClipboardService);
  private readonly toast = inject(ToastService);
  readonly COUNTRIES = COUNTRIES;
  readonly PRESETS = PRESETS;
  readonly MAX_ROWS = MAX_ROWS;
  readonly PREVIEW = PREVIEW;
  readonly PERIODS = PERIODS;
  readonly ICONS = ICONS;
  readonly COUNTS = [10, 100, 1000, 10_000];
  readonly display = display;
  readonly TYPE = TYPE;
  readonly fields = signal<Field[]>([]);
  readonly country = signal<Country>(/-IN$/i.test(LOCALE) ? 'IN' : /-GB$/i.test(LOCALE) ? 'GB' : 'US');
  readonly rows = signal(100);
  readonly seed = signal(newSeed());
  readonly table = signal('customers');
  readonly format = signal<Format>('table');
  readonly names = signal<Names | null>(null);
  readonly failed = signal(false);
  readonly busy = signal(false);
  /** Column being changed. */
  readonly openId = signal(0);
  /** The "add columns" panel, and what is typed in its search box. */
  readonly picking = signal(false);
  readonly find = signal('');
  readonly more = signal(false);
  /** Columns before a ready-made set replaced them. */
  readonly before = signal<{ fields: Field[]; table: string } | null>(null);
  private nextId = 1;
  private wanted: Country | null = null;

  constructor() {
    let saved = null;
    try { saved = clean(readJson(KEY, null)); } catch { /* blocked or damaged: start fresh */ }
    if (saved) {
      this.fields.set(saved.fields); this.country.set(saved.country); this.rows.set(saved.rows); this.seed.set(saved.seed); this.table.set(saved.table);
      this.nextId = saved.fields.length + 1;
    } else this.usePreset('people');
    this.load(this.country());
    // Only the column setup is kept, never the rows.
    effect(() => {
      const s = JSON.stringify({ fields: this.fields(), country: this.country(), rows: this.rows(), seed: this.seed(), table: this.table() });
      writeText(KEY, s);
    });
  }

  readonly problem = computed(() => nameProblem(this.fields()));
  readonly headings = computed(() => columnNames(this.fields(), 'plain'));
  /** One example of every kind of data, for the column list and the picker. */
  readonly examples = computed(() => {
    const names = this.names();
    const row = names ? generate(TYPES.map((t, i) => makeField(t.id, i + 1)), 1, { country: this.country(), seed: this.seed(), today: Date.now() }, names)[0] : [];
    return new Map(TYPES.map((t, i) => [t.id, display(t.id, row[i] ?? null)]));
  });
  readonly current = computed(() => { const now = this.fields().map(f => f.type).join(); return PRESETS.find(p => p.types.join() === now)?.id ?? ''; });
  readonly choices = computed(() => {
    const q = this.find().trim().toLowerCase();
    return GROUPS.map(g => ({ label: g, types: TYPES.filter(t => t.group === g && (!q || `${t.label} ${t.name} ${g}`.toLowerCase().includes(q))) })).filter(g => g.types.length);
  });
  readonly used = computed(() => { const m = new Map<string, number>(); for (const f of this.fields()) m.set(f.type, (m.get(f.type) ?? 0) + 1); return m; });
  readonly preview = computed(() => this.make(Math.min(PREVIEW, this.rows())));
  readonly text = computed(() => (this.format() === 'table' ? '' : this.render(this.format(), this.preview())));
  /** Indian numbers have no range reserved for testing. */
  readonly realPhones = computed(() => this.country() === 'IN' && this.fields().some(f => f.type === 'phone'));

  private make(n: number): Value[][] {
    const names = this.names();
    return names && this.fields().length ? generate(this.fields(), n, { country: this.country(), seed: this.seed(), today: Date.now() }, names) : [];
  }
  private render(f: Format, rows: Value[][]): string {
    const fs = this.fields();
    if (f === 'json') return toJson(columnNames(fs, 'code'), rows);
    if (f === 'sql') return toSql(this.table(), columnNames(fs, 'code'), rows);
    const plain = rows.map(r => r.map(v => (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v)));
    return toCsv(this.headings(), plain, f === 'table' ? '\t' : ',');
  }
  sample(i: number, f: Field): string { const v = this.preview()[0]?.[i] ?? null; return v === null ? this.examples().get(f.type) ?? '' : display(f.type, v); }
  isNumber(v: Value): boolean { return typeof v === 'number'; }
  /** Colour of an order status. */
  tone(v: Value): string { return /cancel|return/i.test(String(v)) ? 'bad' : /deliver/i.test(String(v)) ? 'good' : /ship|confirm/i.test(String(v)) ? 'info' : ''; }

  async load(c: Country) {
    this.wanted = c;
    this.failed.set(false);
    try {
      const n = await loadNames(c);
      if (this.wanted === c) this.names.set(n);
    } catch { if (this.wanted === c) this.failed.set(true); }
  }

  setCountry(c: Country) { this.names.set(null); this.country.set(c); this.load(c); }
  pickRows(n: number) { this.rows.set(n); }
  setRows(input: HTMLInputElement) { this.rows.set(rowCount(input.value)); input.value = String(this.rows()); }
  shuffle() { this.seed.set(newSeed()); }
  setSeed(input: HTMLInputElement) { this.seed.set(Math.min(999_999_999, Math.max(1, Math.floor(+input.value) || 1))); input.value = String(this.seed()); }

  // ── Columns ──────────────────────────────────────────────────────────────

  preset(id: string) {
    if (this.current() === id) return;
    // Only worth an undo when it was more than another ready-made set.
    this.before.set(this.fields().length && (!this.current() || this.fields().some(f => f.name || f.blank)) ? { fields: this.fields(), table: this.table() } : null);
    this.usePreset(id);
  }
  private usePreset(id: string) {
    const p = PRESETS.find(x => x.id === id)!;
    this.fields.set(p.types.map(t => makeField(t, this.nextId++)));
    this.table.set(p.table);
    this.openId.set(0);
  }
  undo() { const b = this.before(); if (b) { this.fields.set(b.fields); this.table.set(b.table); this.before.set(null); } }
  startEmpty() {
    if (this.fields().length) this.before.set({ fields: this.fields(), table: this.table() });
    this.fields.set([]); this.table.set('test_data'); this.openPicker();
  }
  openPicker() { this.find.set(''); this.picking.set(true); }
  add(type: string) { this.before.set(null); this.fields.update(l => [...l, makeField(type, this.nextId++)]); }
  /** In the picker: a second click takes the column out again. */
  togglePick(type: string) {
    const last = this.fields().filter(f => f.type === type).pop();
    if (last) this.remove(last); else this.add(type);
  }
  remove(f: Field) { this.fields.update(l => l.filter(x => x.id !== f.id)); }
  patch(f: Field, p: Partial<Field>) { this.before.set(null); this.fields.update(l => l.map(x => (x.id === f.id ? { ...x, ...p } : x))); }
  setBlank(f: Field, input: HTMLInputElement) { const v = Math.min(100, Math.max(0, Math.round(+input.value) || 0)); this.patch(f, { blank: v }); input.value = String(v); }
  /** Which wording fits the dates, or 'custom'. */
  period(f: Field): string { return PERIODS.find(p => p.a === f.a && p.b === f.b)?.label ?? 'custom'; }
  setPeriod(f: Field, label: string) { const p = PERIODS.find(x => x.label === label); this.patch(f, p ? { a: p.a, b: p.b } : { a: '-7', b: '7' }); }
  drop(e: CdkDragDrop<Field[]>) { this.fields.update(l => { const c = [...l]; moveItemInArray(c, e.previousIndex, e.currentIndex); return c; }); }

  // ── Output ───────────────────────────────────────────────────────────────

  private async all(): Promise<Value[][]> {
    this.busy.set(true);
    await pause();
    try { return this.make(this.rows()); } finally { this.busy.set(false); }
  }

  async copy() {
    const text = this.render(this.format(), await this.all());
    if (await this.clipboard.copy(text)) this.toast.show(`Copied ${this.count()}${this.format() === 'table' ? '. Now paste into Excel or Google Sheets' : ''}`);
  }

  async download(f: 'xlsx' | 'csv' | 'json' | 'sql') {
    const rows = await this.all();
    const name = (this.table().trim() || 'test_data').replace(/[^\w-]+/g, '_');
    if (f === 'xlsx') {
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();
      const fs = this.fields(), heads = this.headings();
      const sheet = XLSX.utils.aoa_to_sheet([heads, ...rows.map(r => r.map((v, i) => excelCell(fs[i].type, v)))]);
      sheet['!cols'] = heads.map((h, i) => ({ wch: Math.min(45, Math.max(h.length, ...rows.slice(0, 200).map(r => display(fs[i].type, r[i]).length)) + 2) }));
      sheet['!autofilter'] = { ref: sheet['!ref']! };
      XLSX.utils.book_append_sheet(wb, sheet, name.slice(0, 31));
      saveBlob(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }), name + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    } else saveBlob((f === 'csv' ? '\ufeff' : '') + this.render(f, rows), `${name}.${f}`, f === 'json' ? 'application/json' : 'text/plain');
    this.toast.show(`Downloaded ${this.count()}`);
  }

  count() { const n = this.rows(); return `${n.toLocaleString(LOCALE)} ${n === 1 ? 'row' : 'rows'}`; }

}
