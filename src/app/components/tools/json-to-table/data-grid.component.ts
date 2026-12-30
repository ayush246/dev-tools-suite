import {
  ChangeDetectionStrategy, Component, ElementRef, effect, inject, output, signal, untracked, viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TableStore } from './table-store';
import { ColumnMenuComponent } from './column-menu.component';
import {
  Col, ColType, Path, Row, cellPath, cellText, cellValue, editText, exportRows, kindOf, pathString,
} from './table';
import { injectCopy } from '../../../lib/clipboard.service';
import { toJson } from '../../../lib/json';

const ROW_H = 32;
const BADGE_W = (t: ColType) => TYPE_BADGE[t].length * 6.5 + 8;
const OVERSCAN = 10;
const RN_W = 56;

export const TYPE_BADGE: Record<ColType, string> = {
  text: 'Abc', number: '123', boolean: 'T/F', date: 'Date', list: '[ ]', object: '{ }', mixed: 'Mix', empty: '—',
};

export const TYPE_NAME: Record<ColType, string> = {
  text: 'Text', number: 'Number', boolean: 'True / false', date: 'Date or time', list: 'List (click a cell to open it)',
  object: 'Group of fields (click a cell to open it)', mixed: 'Mixed types', empty: 'Always empty',
};

/** Virtualised, editable grid over the store's current table. */
@Component({
  selector: 'app-data-grid',
  imports: [MatButtonModule, MatIconModule, MatTooltipModule, ColumnMenuComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { '(document:mousemove)': 'onResizeMove($event)', '(document:mouseup)': 'resizing = null' },
  styleUrl: './data-grid.component.scss',
  templateUrl: './data-grid.component.html',
})
export class DataGridComponent {
  readonly store = inject(TableStore);
  readonly up = output<void>();

  readonly BADGE = TYPE_BADGE; readonly TYPE_NAME = TYPE_NAME; readonly RN_W = RN_W;
  readonly emptySet = new Set<string | number>();

  readonly cols = this.store.cols;
  readonly rows = this.store.rows;

  readonly sel = signal<{ r: number; c: number } | null>(null);
  readonly editing = signal<{ r: number; c: number; text: string } | null>(null);
  readonly picked = signal<ReadonlySet<string | number>>(new Set());
  readonly menuCol = signal<Col | null>(null);
  readonly menuPos = signal({ x: 0, y: 0, h: 560 });
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  private widths = signal<Record<string, number>>({});
  private anchor: number | null = null;

  private gridEl = viewChild.required<ElementRef<HTMLDivElement>>('grid');
  private editorEl = viewChild<ElementRef<HTMLInputElement>>('editor');

  visible: number[] = [];
  padTop = 0;
  padBottom = 0;
  resizing: { id: string; x: number; w: number } | null = null;

  constructor() {
    // New table → fresh selection, widths and scroll position.
    effect(() => {
      this.store.path();
      this.store.loaded();
      untracked(() => {
        this.sel.set(null);
        this.editing.set(null);
        this.picked.set(new Set());
        this.widths.set({});
        this.menuCol.set(null);
        const el = this.gridEl().nativeElement;
        el.scrollTop = 0;
        el.scrollLeft = 0;
      });
    });
    // Rows changed (filter, sort, edit) → re-window and keep the selection inside the table.
    effect(() => {
      const n = this.rows().length;
      const nc = this.cols().length;
      untracked(() => {
        const s = this.sel();
        if (s && (s.r >= n || s.c >= nc)) this.sel.set(n && nc ? { r: Math.min(s.r, n - 1), c: Math.min(s.c, nc - 1) } : null);
        queueMicrotask(() => this.windowRows());
      });
    });
    effect(() => {
      if (this.editing()) queueMicrotask(() => {
        const el = this.editorEl()?.nativeElement;
        if (el && document.activeElement !== el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
      });
    });
  }

  // ── Rendering helpers ───────────────────────────────────────────────────

  value(row: Row, c: Col) { return cellValue(this.store.root, row, c); }
  kind(v: unknown) { return kindOf(v); }
  text(v: unknown) { return cellText(v); }
  isEdited(row: Row, c: Col) { return this.store.edited().size > 0 && this.store.isEdited(cellPath(row, c)); }

  /** 1-based for people; the JSON index is in the path shown in the status bar. */
  rowNo(row: Row) { return typeof row.id === 'number' ? row.id + 1 : row.id; }

  sortHint(c: Col) {
    const s = this.store.sort();
    return s?.colId !== c.id ? '(A→Z)' : s.dir === 1 ? '(Z→A)' : '(off)';
  }

  tooltip(v: unknown) {
    const k = kindOf(v);
    if (k === 'array' || k === 'object') return 'Click to open · ' + toJson(v).slice(0, 300);
    return k === 'string' && (v as string).length > 40 ? (v as string).slice(0, 1000) : '';
  }

  hit(text: string): [string, string, string] | null {
    const q = this.store.query().trim();
    if (!q) return null;
    const i = text.toLowerCase().indexOf(q.toLowerCase());
    return i < 0 ? null : [text.slice(0, i), text.slice(i, i + q.length), text.slice(i + q.length)];
  }

  width(c: Col): number {
    const w = this.widths()[c.id];
    if (w) return w;
    // Header: badge + label + sort arrow + caret + padding.
    let longest = BADGE_W(c.type) + c.label.length * 7.8 + 72;
    for (const r of this.store.view().rows.slice(0, 60)) longest = Math.max(longest, Math.min(48, cellText(cellValue(this.store.root, r, c)).length) * 7.4 + 26);
    return Math.round(Math.min(380, Math.max(c.type === 'boolean' ? 90 : 96, longest)));
  }

  tableWidth() { return RN_W + this.cols().reduce((s, c) => s + this.width(c), 0); }

  windowRows() {
    const el = this.gridEl().nativeElement;
    const n = this.rows().length;
    const top = Math.max(0, el.scrollTop - ROW_H);
    const start = Math.max(0, Math.floor(top / ROW_H) - OVERSCAN);
    const end = Math.min(n, Math.ceil((top + el.clientHeight) / ROW_H) + OVERSCAN);
    this.visible = Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);
    this.padTop = start * ROW_H;
    this.padBottom = (n - end) * ROW_H;
  }

  // ── Selection & keyboard ────────────────────────────────────────────────

  cur() {
    const s = this.sel();
    const row = s && this.rows()[s.r], col = s && this.cols()[s.c];
    if (!row || !col) return null;
    const v = this.value(row, col);
    const k = kindOf(v);
    return {
      path: pathString(col.isKey ? row.base : cellPath(row, col)),
      kind: col.isKey ? 'key' : k === 'missing' ? 'not set' : k,
      text: col.isKey ? String(row.id) : k === 'missing' ? '' : k === 'string' ? (v as string) : toJson(v),
    };
  }

  select(r: number, c: number) {
    if (this.editing() && (this.editing()!.r !== r || this.editing()!.c !== c)) this.commit(0, 0);
    this.sel.set({ r, c });
    this.picked.set(new Set());
    this.gridEl().nativeElement.focus({ preventScroll: true });
  }

  /** Double-click / Enter: open nested data, otherwise edit. */
  activate(r: number, c: number) {
    const row = this.rows()[r], col = this.cols()[c];
    if (!row || !col) return;
    const k = kindOf(this.value(row, col));
    if (k === 'array' || k === 'object') this.drill(row, col);
    else this.startEdit(r, c);
  }

  drill(row: Row, col: Col) {
    const v = this.value(row, col);
    if (Array.isArray(v) && !v.length) return;
    this.store.go(cellPath(row, col));
  }

  startEdit(r: number, c: number, replaceWith?: string) {
    const row = this.rows()[r], col = this.cols()[c];
    if (!row || !col) return;
    const text = replaceWith ?? (col.isKey ? String(row.id) : editText(this.value(row, col)));
    this.sel.set({ r, c });
    this.editing.set({ r, c, text });
  }

  /** Save the editor's text, then move by (dr, dc). */
  commit(dr: number, dc: number) {
    const e = this.editing();
    if (!e) return;
    const el = this.editorEl()?.nativeElement;
    const text = el ? el.value : e.text;
    const row = this.rows()[e.r], col = this.cols()[e.c];
    // Keep the row selected even if sorting/filtering moves it after the edit.
    const base = row?.base;
    this.editing.set(null);
    if (row && col) this.store.editCell(row, col, text);
    let r = e.r;
    if (base) {
      const now = this.rows().findIndex(x => pathString(x.base) === pathString(base));
      if (now >= 0) r = now;
    }
    this.move(r + dr, e.c + dc);
    this.gridEl().nativeElement.focus({ preventScroll: true });
  }

  cancelEdit() {
    this.editing.set(null);
    this.gridEl().nativeElement.focus({ preventScroll: true });
  }

  onEditKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); this.commit(e.shiftKey ? -1 : 1, 0); }
    else if (e.key === 'Tab') { e.preventDefault(); this.commit(0, e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); this.cancelEdit(); }
  }

  private move(r: number, c: number) {
    const n = this.rows().length, nc = this.cols().length;
    if (!n || !nc) return;
    r = Math.max(0, Math.min(n - 1, r));
    c = Math.max(0, Math.min(nc - 1, c));
    this.sel.set({ r, c });
    this.scrollTo(r, c);
  }

  private scrollTo(r: number, c: number) {
    const el = this.gridEl().nativeElement;
    const y = r * ROW_H;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW_H * 2 > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW_H * 2 - el.clientHeight;
    let x = RN_W;
    for (let i = 0; i < c; i++) x += this.width(this.cols()[i]);
    const w = this.width(this.cols()[c]);
    if (x - RN_W < el.scrollLeft) el.scrollLeft = x - RN_W;
    else if (x + w > el.scrollLeft + el.clientWidth) el.scrollLeft = x + w - el.clientWidth;
  }

  onKey(e: KeyboardEvent) {
    const ed = this.editing();
    if (ed) {
      // The cell editor renders a frame after editing starts; keys typed in that
      // gap land here, so feed them into the pending edit instead of losing them.
      if (this.editorEl() || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.length === 1) { e.preventDefault(); this.editing.set({ ...ed, text: ed.text + e.key }); }
      else if (e.key === 'Backspace') { e.preventDefault(); this.editing.set({ ...ed, text: ed.text.slice(0, -1) }); }
      else this.onEditKey(e);
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? this.store.redo() : this.store.undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); this.store.redo(); return; }
    if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); this.up.emit(); return; }
    if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); this.picked.set(new Set(this.rows().map(r => r.id))); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.picked().size) { e.preventDefault(); this.deletePicked(); return; }
    if (e.key === 'Escape') { this.picked.set(new Set()); this.sel.set(null); return; }

    const s = this.sel();
    if (!s) {
      if (['ArrowDown', 'ArrowRight', 'Enter'].includes(e.key) && this.rows().length) { e.preventDefault(); this.move(0, 0); }
      return;
    }
    const page = Math.max(1, Math.floor(this.gridEl().nativeElement.clientHeight / ROW_H) - 1);
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); this.move(s.r + 1, s.c); return;
      case 'ArrowUp': e.preventDefault(); this.move(s.r - 1, s.c); return;
      case 'ArrowRight': e.preventDefault(); this.move(s.r, s.c + 1); return;
      case 'ArrowLeft': e.preventDefault(); this.move(s.r, s.c - 1); return;
      case 'Tab': e.preventDefault(); this.move(s.r, s.c + (e.shiftKey ? -1 : 1)); return;
      case 'PageDown': e.preventDefault(); this.move(s.r + page, s.c); return;
      case 'PageUp': e.preventDefault(); this.move(s.r - page, s.c); return;
      case 'Home': e.preventDefault(); this.move(mod ? 0 : s.r, 0); return;
      case 'End': e.preventDefault(); this.move(mod ? this.rows().length - 1 : s.r, this.cols().length - 1); return;
      case 'Enter': e.preventDefault(); this.activate(s.r, s.c); return;
      case 'F2': e.preventDefault(); this.startEdit(s.r, s.c); return;
      case 'Delete': case 'Backspace': {
        e.preventDefault();
        const row = this.rows()[s.r], col = this.cols()[s.c];
        const k = row && col ? kindOf(this.value(row, col)) : 'missing';
        if (row && col && !col.isKey && k !== 'missing' && k !== 'null') this.store.editCell(row, col, k === 'string' ? '' : 'null');
        return;
      }
    }
    // Typing a character starts editing with it, like a spreadsheet.
    if (e.key.length === 1 && !mod && !e.altKey) {
      const col = this.cols()[s.c], row = this.rows()[s.r];
      const k = row && col ? kindOf(this.value(row, col)) : 'missing';
      if (k !== 'array' && k !== 'object') { e.preventDefault(); this.startEdit(s.r, s.c, e.key); }
    }
  }

  onCopy(e: ClipboardEvent) {
    if (this.editing()) return;
    const text = this.picked().size ? this.pickedTsv() : this.cur()?.text;
    if (text == null) return;
    e.preventDefault();
    e.clipboardData?.setData('text/plain', text);
  }

  onPaste(e: ClipboardEvent) {
    const s = this.sel();
    if (this.editing() || !s) return;
    const text = e.clipboardData?.getData('text/plain');
    const row = this.rows()[s.r], col = this.cols()[s.c];
    if (text == null || !row || !col) return;
    e.preventDefault();
    this.store.editCell(row, col, text.replace(/\r?\n$/, ''));
  }

  // ── Rows ────────────────────────────────────────────────────────────────

  pickRow(ri: number, e: MouseEvent) {
    e.preventDefault();
    this.gridEl().nativeElement.focus({ preventScroll: true });
    const rows = this.rows();
    const id = rows[ri]?.id;
    if (id === undefined) return;
    const next = new Set(this.picked());
    if (e.shiftKey && this.anchor !== null) {
      const [a, b] = [Math.min(this.anchor, ri), Math.max(this.anchor, ri)];
      for (let i = a; i <= b; i++) next.add(rows[i].id);
    } else if (e.ctrlKey || e.metaKey) {
      next.has(id) ? next.delete(id) : next.add(id);
      this.anchor = ri;
    } else {
      next.clear();
      next.add(id);
      this.anchor = ri;
    }
    this.sel.set(null);
    this.picked.set(next);
  }

  private pickedRows() { const p = this.picked(); return this.rows().filter(r => p.has(r.id)); }

  private pickedTsv() { return exportRows(this.store.root, this.store.view(), this.pickedRows(), this.cols(), 'tsv'); }

  copyPicked() { this.copy(this.pickedTsv(), 'rows'); }

  deletePicked() {
    this.store.deleteRows(this.pickedRows());
    this.picked.set(new Set());
  }

  addRow() {
    const id = this.store.addRow();
    if (id === null) return;
    queueMicrotask(() => {
      const r = this.rows().findIndex(x => x.id === id);
      if (r < 0) return;
      this.scrollTo(r, 0);
      this.windowRows();
      this.startEdit(r, 0);
    });
  }

  // ── Columns ─────────────────────────────────────────────────────────────

  openMenu(c: Col, e: MouseEvent) {
    if (this.menuCol()?.id === c.id) { this.menuCol.set(null); return; }
    const th = (e.currentTarget as HTMLElement).closest('th')!.getBoundingClientRect();
    const host = (e.currentTarget as HTMLElement).closest('app-data-grid')!.getBoundingClientRect();
    const y = th.bottom - host.top + 4;
    this.menuPos.set({ x: Math.max(0, Math.min(th.left - host.left, host.width - 330)), y, h: Math.max(240, host.height - y - 8) });
    this.menuCol.set(c);
  }

  startResize(c: Col, e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    this.resizing = { id: c.id, x: e.clientX, w: this.width(c) };
  }

  onResizeMove(e: MouseEvent) {
    const r = this.resizing;
    if (!r) return;
    this.widths.update(w => ({ ...w, [r.id]: Math.max(60, Math.min(900, r.w + e.clientX - r.x)) }));
  }

  autoFit(c: Col) {
    let w = c.label.length * 8 + 70;
    for (const r of this.store.view().rows.slice(0, 2000)) w = Math.max(w, cellText(cellValue(this.store.root, r, c)).length * 7.4 + 26);
    this.widths.update(x => ({ ...x, [c.id]: Math.min(900, Math.round(w)) }));
  }

  async copy(text: string, what: string) {
    await this.clip.copy(text, what);
  }

  /** Path of a cell, for the parent (e.g. to focus after navigation). */
  focus() { this.gridEl().nativeElement.focus({ preventScroll: true }); }
  pathOf(p: Path) { return pathString(p); }
}
