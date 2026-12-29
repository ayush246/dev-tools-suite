import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatChipsModule } from '@angular/material/chips';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { TableStore } from './table-store';
import { DataGridComponent, TYPE_BADGE } from './data-grid.component';
import { ExportFormat, Path, SAMPLE, exportRows, getAt, isObj, parseInput, pathString, sheetRows } from './table';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob } from '../../../lib/files';
import { ToastService } from '../../../lib/toast.service';
import { ClipboardService } from '../../../lib/clipboard.service';
import { DropZoneComponent } from '../shared/drop-zone.component';

type Mode = 'table' | 'json';

@Component({
  selector: 'app-json-to-table',
  imports: [DropZoneComponent, 
    ToolHeaderComponent, DataGridComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatChipsModule, MatDividerModule,
    MatFormFieldModule, MatIconModule, MatInputModule, MatMenuModule, MatTooltipModule,
  ],
  providers: [TableStore],
  changeDetection: ChangeDetectionStrategy.Eager,
  host: {
    '(keydown)': 'onKey($event)', '(document:mousedown)': 'onDocDown($event)',
  },
  styleUrl: './json-to-table.component.scss',
  templateUrl: './json-to-table.component.html',
})
export class JsonToTableComponent {
  private readonly clipboard = inject(ClipboardService);
  private readonly toast = inject(ToastService);
  readonly store = inject(TableStore);

  readonly BADGE = TYPE_BADGE;
  readonly emptySet = new Set<string>();
  readonly COPY: Array<{ id: ExportFormat; label: string; hint: string }> = [
    { id: 'tsv', label: 'For Excel / Sheets (TSV)', hint: 'paste into a sheet' },
    { id: 'csv', label: 'CSV', hint: '' },
    { id: 'json', label: 'JSON (these rows)', hint: '' },
    { id: 'md', label: 'Markdown table', hint: 'Jira, GitHub, Notepad' },
  ];

  readonly mode = signal<Mode>('table');
  readonly draft = signal('');
  readonly parseError = signal<string | null>(null);
  readonly source = signal('');
  readonly sourceError = signal<string | null>(null);
  readonly sourceDirty = signal(false);
  readonly pop = signal<'cols' | 'help' | null>(null);
  private ndjson = false;
  private pendingSource: unknown = undefined;

  readonly grid = viewChild<DataGridComponent>('dataGrid');
  private searchEl = viewChild<ElementRef<HTMLInputElement>>('search');
  private inputEl = viewChild<ElementRef<HTMLTextAreaElement>>('input');

  readonly TYPES = [
    { badge: TYPE_BADGE.text, name: 'Text' }, { badge: TYPE_BADGE.number, name: 'Number' },
    { badge: TYPE_BADGE.boolean, name: 'True / false' }, { badge: TYPE_BADGE.date, name: 'Date or time' },
    { badge: TYPE_BADGE.list, name: 'List — click a cell to open it' }, { badge: TYPE_BADGE.object, name: 'Group of fields — click to open' },
    { badge: TYPE_BADGE.mixed, name: 'Mixed types' },
  ];

  readonly subtitle = computed(() => {
    if (!this.store.loaded()) return 'Turn JSON into a table you can sort, filter, edit and export';
    const v = this.store.view();
    const n = v.rows.length;
    const what = v.kind === 'record' ? `${n} ${n === 1 ? 'field' : 'fields'}` : `${n.toLocaleString()} ${n === 1 ? 'row' : 'rows'} × ${v.cols.length} ${v.cols.length === 1 ? 'column' : 'columns'}`;
    const e = this.store.edited().size;
    return `${this.niceName(v.path)} · ${what}${this.ndjson ? ' · from JSON Lines' : ''}${e ? ` · ${e} ${e === 1 ? 'edit' : 'edits'}` : ''}`;
  });

  /** Readable trail: All data › data › orders › ORD-24017 › addons. */
  readonly crumbs = computed(() => {
    this.store.version();
    const path = this.store.path();
    return [
      { label: 'All data', title: 'The whole file', path: [] as Path },
      ...path.map((s, i) => {
        const p = path.slice(0, i + 1);
        return typeof s === 'number'
          ? { label: this.rowName(p), title: `Row ${s + 1} · ${pathString(p)}`, path: p }
          : { label: s, title: pathString(p), path: p };
      }),
    ];
  });

  /** Name of the table "Back" returns to, or null at the top. */
  readonly parentName = computed(() => {
    const p = this.store.path();
    return p.length ? this.niceName(this.parentPath(p)) : null;
  });

  readonly countText = computed(() => {
    const shown = this.store.rows().length, total = this.store.total();
    const unit = this.store.view().kind === 'record' ? (total === 1 ? 'field' : 'fields') : (total === 1 ? 'row' : 'rows');
    return shown !== total ? `${shown.toLocaleString()} of ${total.toLocaleString()} ${unit} shown` : `${total.toLocaleString()} ${unit}`;
  });

  constructor() {
    inject(HandoffService).receive('/json-to-table', h => {
      if (h.text) this.loadText(h.text);
    });
  }

  // ── Loading ─────────────────────────────────────────────────────────────

  private loadText(text: string): boolean {
    const r = parseInput(text);
    if (r.error !== undefined) {
      this.draft.set(text);
      this.parseError.set(`Not valid JSON: ${r.error}${r.line ? ` (line ${r.line}, column ${r.col})` : ''}`);
      this.store.clear();
      return false;
    }
    this.ndjson = !!r.ndjson;
    this.draft.set('');
    this.parseError.set(null);
    this.mode.set('table');
    this.store.load(r.value);
    if (this.store.path().length) {
      const n = this.store.tables().length;
      this.toast.show(`Showing “${this.niceName(this.store.path())}”${n > 1 ? ` — ${n} tables found, switch with “${n} tables in this file”` : ''}`, undefined, 4500);
    }
    setTimeout(() => this.grid()?.focus());
    return true;
  }

  loadDraft() { this.loadText(this.draft()); }

  onPasteInput(e: ClipboardEvent) {
    const text = e.clipboardData?.getData('text/plain') ?? '';
    // Only take over when the whole box is being replaced by valid JSON.
    const el = e.target as HTMLTextAreaElement;
    if (el.value.trim() && !(el.selectionStart === 0 && el.selectionEnd === el.value.length)) return;
    if (parseInput(text).error === undefined) { e.preventDefault(); this.loadText(text); }
  }

  async pasteClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) this.loadText(text);
    } catch {
      this.inputEl()?.nativeElement.focus();
      this.toast.show('Press Ctrl+V to paste');
    }
  }

  tryExample() { this.loadText(JSON.stringify(SAMPLE)); }

  async openFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (file) this.loadText(await file.text());
  }

  async readDropped(f: File) { this.loadText(await f.text()); }

  clear() {
    if (this.store.edited().size && !confirm('Close this document? Your edits will be lost unless you exported them.')) return;
    this.store.clear();
    this.mode.set('table');
    this.pop.set(null);
    setTimeout(() => this.inputEl()?.nativeElement.focus());
  }

  // ── Navigation ──────────────────────────────────────────────────────────

  upLevel() {
    const p = this.store.path();
    if (!p.length) return;
    this.store.go(this.parentPath(p));
    setTimeout(() => this.grid()?.focus());
  }

  /** Skip the array index level when coming out of a row's nested data: items[3].addons → items. */
  private parentPath(p: Path): Path {
    const up = p.slice(0, -1);
    return typeof up[up.length - 1] === 'number' ? up.slice(0, -1) : up;
  }

  /** "orders", "addons of ORD-24017", or "All data". */
  niceName(path: Path): string {
    if (!path.length) return 'All data';
    const last = path[path.length - 1];
    if (typeof last === 'number') return this.rowName(path);
    const i = path.length - 2;
    return typeof path[i] === 'number' ? `${last} of ${this.rowName(path.slice(0, i + 1))}` : last;
  }

  /** A row's identifying value (id, name, code…) or "Row N". */
  private rowName(p: Path): string {
    const item = getAt(this.store.root, p);
    const n = `Row ${(p[p.length - 1] as number) + 1}`;
    if (!isObj(item)) return n;
    const keys = Object.keys(item);
    const key = keys.find(k => /^(id|_id|key|code|name|title|ref|uuid)$/i.test(k)) ?? keys.find(k => /(id|name|code)$/i.test(k));
    const v = key !== undefined ? item[key] : undefined;
    if (typeof v !== 'string' && typeof v !== 'number') return n;
    const t = String(v);
    return t.length > 24 ? t.slice(0, 23) + '…' : t;
  }

  label(path: Path) { return pathString(path); }
  same(path: Path) { return pathString(path) === pathString(this.store.path()); }

  // ── JSON source mode ────────────────────────────────────────────────────

  setMode(m: Mode) {
    if (m === this.mode()) return;
    if (m === 'json') {
      this.source.set(JSON.stringify(this.store.root, null, 2));
      this.sourceError.set(null);
      this.sourceDirty.set(false);
    } else if (this.sourceDirty()) {
      if (this.sourceError()) { this.toast.show('Fix the JSON first, or undo your changes to it'); return; }
      this.applySource();
    }
    this.mode.set(m);
  }

  onSourceInput(text: string) {
    this.source.set(text);
    const r = parseInput(text);
    this.sourceDirty.set(true);
    this.sourceError.set(r.error === undefined ? null : `${r.error}${r.line ? ` (line ${r.line}, column ${r.col})` : ''}`);
    this.pendingSource = r.value;
  }

  applySource() {
    if (this.sourceError() || !this.sourceDirty()) return;
    this.store.replaceRoot(this.pendingSource);
    this.sourceDirty.set(false);
    this.toast.show('Applied — Ctrl+Z to undo');
  }

  // ── Export ──────────────────────────────────────────────────────────────

  private text(fmt: ExportFormat) { return exportRows(this.store.root, this.store.view(), this.store.rows(), this.store.cols(), fmt); }

  async copyAs(fmt: ExportFormat, label: string) {
    if (await this.clipboard.copy(this.text(fmt))) this.toast.show(`Copied — ${label}`);
  }

  async copyDoc() {
    if (await this.clipboard.copy(JSON.stringify(this.store.root, null, 2))) this.toast.show('Copied whole document as JSON');
  }

  private baseName() {
    const last = [...this.store.path()].reverse().find(s => typeof s === 'string');
    return String(last ?? 'table').replace(/[^\w-]+/g, '_').slice(0, 40) || 'table';
  }

  async download(kind: 'doc' | 'csv' | 'xlsx') {
    this.pop.set(null);
    if (kind === 'xlsx') {
      const XLSX = await import('xlsx');
      const ws = XLSX.utils.aoa_to_sheet(sheetRows(this.store.root, this.store.rows(), this.store.cols()));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, this.baseName().slice(0, 31));
      XLSX.writeFile(wb, `${this.baseName()}.xlsx`);
      return;
    }
    const [text, type, name] = kind === 'doc'
      ? [JSON.stringify(this.store.root, null, 2), 'application/json', 'data.json']
      : [this.text('csv'), 'text/csv', `${this.baseName()}.csv`];
    saveBlob(text, name, type);
  }

  // ── Misc ────────────────────────────────────────────────────────────────

  toggle(p: 'cols' | 'help') { this.pop.set(this.pop() === p ? null : p); }

  onDocDown(e: MouseEvent) {
    if (this.pop() && !(e.target as HTMLElement).closest('[data-pop]')) this.pop.set(null);
  }

  onKey(e: KeyboardEvent) {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === 'Enter') {
      e.preventDefault();
      if (!this.store.loaded()) this.loadDraft();
      else if (this.mode() === 'json') this.applySource();
    } else if (mod && e.key.toLowerCase() === 'f' && this.store.loaded() && this.mode() === 'table') {
      e.preventDefault();
      this.searchEl()?.nativeElement.focus();
      this.searchEl()?.nativeElement.select();
    } else if (e.key === 'Escape' && this.pop()) {
      this.pop.set(null);
    }
  }
}
