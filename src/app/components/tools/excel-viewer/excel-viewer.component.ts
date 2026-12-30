import { Component, ChangeDetectionStrategy, ElementRef, ViewChild, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import {
  ACCEPT, Book, EXPORTS, ExportFormat, SheetView, XLSX, address, bookFromText, cellAt, cellKind, colName, exportAllJson,
  exportSheet, headerNames, readBook, typed,
} from './sheet';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob } from '../../../lib/files';
import { readText, writeText } from '../../../lib/storage';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { injectCopy } from '../../../lib/clipboard.service';
import { pause } from '../../../lib/platform';

const ROW_H = 30;
const OVERSCAN = 12;
const HEADER_KEY = 'app.excel.header';

@Component({
  selector: 'app-excel-viewer',
  imports: [DropZoneComponent, ToolHeaderComponent, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSlideToggleModule, MatTabsModule, MatTooltipModule],
  host: { '(document:mousedown)': 'onDocDown($event)' },
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './excel-viewer.component.scss',
  templateUrl: './excel-viewer.component.html',
})
export class ExcelViewerComponent {
  readonly ACCEPT = ACCEPT; readonly EXPORTS = EXPORTS;

  @ViewChild('grid') gridRef?: ElementRef<HTMLDivElement>;
  private handoff = inject(HandoffService);

  book: Book | null = null;
  fileName = '';
  loading = false;
  loadError = '';
  pasteText = '';
  pasteError = '';
  menuOpen = false;
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;

  active = 0;
  header = readText(HEADER_KEY) !== 'false';
  query = '';
  sortCol: number | null = null;
  sortDir: 1 | -1 = 1;
  sel: { r: number; c: number } | null = null;

  // Derived per sheet / filter
  names: string[] = [];
  colIdx: number[] = [];
  widths: number[] = [];
  numeric: boolean[] = [];
  rnWidth = 48;
  tableWidth = 0;
  view: number[] = [];
  visible: number[] = [];
  padTop = 0;
  padBottom = 0;

  constructor() {
    this.handoff.receive('/excel-viewer', h => { if (h.file) void this.open(h.file); });
  }

  get sheet(): SheetView | null { return this.book?.sheets[this.active] ?? null; }
  get dataRowCount() { return Math.max(0, (this.sheet?.text.length ?? 0) - (this.header ? 1 : 0)); }
  get filtered() { return !!this.query; }

  // ── Opening ────────────────────────────────────────────────

  onFileChosen(e: Event) {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f) void this.open(f);
  }

  async open(file: File) {
    this.fileName = file.name;
    this.loading = true;
    this.loadError = '';
    this.book = null;
    try {
      const buf = await file.arrayBuffer();
      await pause(); // let "Reading…" paint before the parse blocks
      this.setBook(readBook(buf));
    } catch (err) {
      this.loadError = `Couldn't read ${file.name}: ${(err as Error).message || 'unsupported or password-protected file'}`;
    } finally {
      this.loading = false;
    }
  }

  fromPaste() {
    try {
      const wb = bookFromText(this.pasteText);
      const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
      this.fileName = 'Untitled.xlsx';
      this.setBook(readBook(buf));
    } catch (err) {
      this.pasteError = `Couldn't read that as CSV or JSON: ${(err as Error).message}`;
    }
  }

  private setBook(b: Book) {
    this.book = b;
    const firstVisible = b.sheets.findIndex(s => !s.hidden && s.text.length);
    this.setSheet(firstVisible >= 0 ? firstVisible : 0);
  }

  close() {
    this.book = null;
    this.fileName = '';
    this.menuOpen = false;
  }

  // ── Sheet view ─────────────────────────────────────────────

  setSheet(i: number) {
    this.active = i;
    this.query = '';
    this.sortCol = null;
    this.sel = null;
    this.layout();
    this.gridRef?.nativeElement.scrollTo(0, 0);
    this.rebuild();
  }

  toggleHeader() {
    this.header = !this.header;
    writeText(HEADER_KEY, String(this.header));
    this.sel = null;
    this.layout();
    this.rebuild();
  }

  /** Column names, widths and numeric alignment, from the first rows of the sheet. */
  private layout() {
    const s = this.sheet;
    if (!s) return;
    this.names = headerNames(s);
    this.colIdx = Array.from({ length: s.cols }, (_, c) => c);
    const sample = s.text.slice(this.header ? 1 : 0, 300);
    this.widths = this.colIdx.map(c => {
      const longest = Math.max(this.headLabel(c).length + 6, ...sample.map(r => (r[c] ?? '').length));
      return Math.min(320, Math.max(72, longest * 7.5 + 22));
    });
    this.numeric = this.colIdx.map(c => {
      const vals = sample.map(r => r[c]).filter(v => v !== '');
      return vals.length > 0 && vals.every(v => /^[-+(]?[$€£¥₹]?\s?[\d,]+(\.\d+)?%?\)?$/.test(v));
    });
    this.rnWidth = Math.max(48, String(s.r0 + s.text.length).length * 8 + 22);
    this.tableWidth = this.rnWidth + this.widths.reduce((a, b) => a + b, 0);
  }

  letter(c: number) { return colName((this.sheet?.c0 ?? 0) + c); }
  headLabel(c: number) { return this.header ? this.names[c] : this.letter(c); }

  setQuery(q: string) {
    this.query = q;
    this.sel = null;
    this.rebuild();
    this.gridRef?.nativeElement.scrollTo({ top: 0 });
  }

  sortBy(c: number) {
    if (this.sortCol === c) {
      if (this.sortDir === 1) this.sortDir = -1; else this.sortCol = null;
    } else { this.sortCol = c; this.sortDir = 1; }
    this.sel = null;
    this.rebuild();
  }

  /** Recompute the row order (filter + sort) and the rendered window. */
  private rebuild() {
    const s = this.sheet;
    if (!s) { this.view = []; this.visible = []; return; }
    let rows = Array.from({ length: s.text.length }, (_, i) => i).slice(this.header ? 1 : 0);
    const q = this.query.trim().toLowerCase();
    if (q) rows = rows.filter(r => s.text[r].some(v => v.toLowerCase().includes(q)));
    if (this.sortCol != null) {
      const c = this.sortCol, d = this.sortDir;
      const key = (r: number) => { const v = typed(cellAt(s, r, c)); return v == null ? '' : v; };
      const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
      rows.sort((a, b) => {
        const x = key(a), y = key(b);
        if (x === '' || y === '') return x === y ? 0 : x === '' ? 1 : -1; // blanks last
        return (typeof x === 'number' && typeof y === 'number' ? x - y : coll.compare(String(x), String(y))) * d;
      });
    }
    this.view = rows;
    this.window();
  }

  onScroll() { this.window(); }

  /** Only the rows in view (plus a margin) are rendered; spacer rows keep the scrollbar honest. */
  private window() {
    const el = this.gridRef?.nativeElement;
    const top = el?.scrollTop ?? 0;
    const height = el?.clientHeight || 800;
    const start = Math.max(0, Math.floor(top / ROW_H) - OVERSCAN);
    const end = Math.min(this.view.length, Math.ceil((top + height) / ROW_H) + OVERSCAN);
    this.visible = this.view.slice(start, end);
    this.padTop = start * ROW_H;
    this.padBottom = (this.view.length - end) * ROW_H;
  }

  hit(v: string): [string, string, string] | null {
    const i = v.toLowerCase().indexOf(this.query.trim().toLowerCase());
    const n = this.query.trim().length;
    return i < 0 || !n ? null : [v.slice(0, i), v.slice(i, i + n), v.slice(i + n)];
  }

  // ── Selection ──────────────────────────────────────────────

  select(r: number, c: number) { this.sel = { r, c }; this.gridRef?.nativeElement.focus({ preventScroll: true }); }

  get selAddress() { return this.sel && this.sheet ? address(this.sheet, this.sel.r, this.sel.c) : ''; }
  private get selCell() { return this.sel && this.sheet ? cellAt(this.sheet, this.sel.r, this.sel.c) : undefined; }
  get selKind() { return cellKind(this.selCell); }
  get selFormula() { return this.selCell?.f ?? ''; }
  get selValue(): string {
    const v = typed(this.selCell);
    const shown = this.sel && this.sheet ? this.sheet.text[this.sel.r][this.sel.c] : '';
    return v == null ? '' : String(v) === shown ? shown : `${shown}   (stored: ${v})`;
  }

  onGridKey(e: KeyboardEvent) {
    if (!this.sel || !this.sheet) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') { e.preventDefault(); this.copyCell(); return; }
    const moves: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    const m = moves[e.key];
    if (!m) return;
    e.preventDefault();
    const pos = this.view.indexOf(this.sel.r);
    const nextPos = Math.min(this.view.length - 1, Math.max(0, pos + m[0]));
    const c = Math.min(this.sheet.cols - 1, Math.max(0, this.sel.c + m[1]));
    this.sel = { r: this.view[nextPos], c };
    // Keep the selected row in view.
    const el = this.gridRef!.nativeElement, y = nextPos * ROW_H;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW_H * 2 > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW_H * 2 - el.clientHeight;
  }

  copyCell() {
    if (!this.sel || !this.sheet) return;
    void this.clip.copy(this.sheet.text[this.sel.r][this.sel.c], 'cell');
  }

  // ── Export ─────────────────────────────────────────────────

  onDocDown(e: MouseEvent) {
    if (this.menuOpen && !(e.target as HTMLElement).closest('[data-pop]')) this.menuOpen = false;
  }

  private exportText(fmt: ExportFormat) { return exportSheet(this.sheet!, fmt, this.header, this.view); }
  private get baseName() {
    const file = this.fileName.replace(/\.[^.]+$/, '') || 'workbook';
    return this.book!.sheets.length > 1 ? `${file}-${this.sheet!.name}` : file;
  }

  copyExport(fmt: ExportFormat) { void this.clip.copy(this.exportText(fmt), fmt); }

  downloadExport(fmt: ExportFormat) {
    const x = EXPORTS.find(e => e.id === fmt)!;
    this.save(new Blob([this.exportText(fmt)], { type: x.mime }), `${this.baseName}.${x.ext}`);
  }

  downloadAllJson() {
    this.save(new Blob([exportAllJson(this.book!, this.header)], { type: 'application/json' }), `${this.fileName.replace(/\.[^.]+$/, '') || 'workbook'}.json`);
    this.menuOpen = false;
  }

  saveXlsx() {
    XLSX.writeFile(this.book!.wb, `${this.fileName.replace(/\.[^.]+$/, '') || 'workbook'}.xlsx`, { compression: true });
    this.menuOpen = false;
  }

  sendTo(path: '/json-to-table' | '/csv-to-json') {
    const text = path === '/json-to-table' ? JSON.stringify(JSON.parse(this.exportText('json'))) : this.exportText('csv');
    this.menuOpen = false;
    this.handoff.send({ path, text });
  }

  private save(blob: Blob, name: string) {
    saveBlob(blob, name);
  }

}
