import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TableStore } from './table-store';
import { Col, cellText, cellValue, colStats, kindOf, pathString } from './table';
import { injectCopy } from '../../../lib/clipboard.service';

/** Popover under a column header: what's in the column, plus sort / filter / rename / hide / delete. */
@Component({
  selector: 'app-column-menu',
  imports: [MatButtonModule, MatDividerModule, MatFormFieldModule, MatIconModule, MatInputModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { '(document:mousedown)': 'onDocDown($event)', '(document:keydown.escape)': 'closed.emit()' },
  styleUrl: './column-menu.component.scss',
  templateUrl: './column-menu.component.html',
})
export class ColumnMenuComponent {
  readonly store = inject(TableStore);
  private host = inject(ElementRef<HTMLElement>);
  readonly col = input.required<Col>();
  readonly x = input(0);
  readonly y = input(0);
  readonly maxH = input(560);
  readonly closed = output<void>();

  private readonly clip = injectCopy();
  readonly copied = this.clip.what;

  readonly stats = computed(() => { this.store.version(); return colStats(this.store.root, this.store.view().rows, this.col()); });
  /** e.g. `$.data.orders[*].customer.name`, or `$.page.*` for a record. */
  readonly path = computed(() => {
    const base = pathString(this.store.path());
    if (this.col().isKey) return base + '.* (keys)';
    return base + (this.store.view().kind === 'record' ? '.*' : '[*]') + pathString(this.col().rel).slice(1);
  });
  readonly sortDir = computed(() => this.store.sort()?.colId === this.col().id ? this.store.sort()!.dir : 0);
  readonly canReshape = computed(() => this.store.view().kind === 'objects' && !this.col().isKey && this.col().rel.length > 0);
  readonly lastKey = computed(() => String(this.col().rel[this.col().rel.length - 1] ?? ''));

  num(n: number) { return Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: 2 }); }
  pct(n: number) { return Math.round((n / Math.max(1, this.stats().count)) * 100); }
  kinds() { return this.stats().kinds.map(k => `${k.kind} ${k.count}`).join(', '); }

  sortBy(dir: 1 | -1) { this.store.sort.set(this.sortDir() === dir ? null : { colId: this.col().id, dir }); }

  filterEq(text: string) {
    this.store.addFilter({ colId: this.col().id, label: `${this.col().label} = ${text}`, test: t => t === text });
    this.closed.emit();
  }

  filterEmpty(empty: boolean) {
    const isEmpty = (v: unknown) => { const k = kindOf(v); return k === 'missing' || k === 'null' || v === ''; };
    this.store.addFilter({ colId: this.col().id, label: `${this.col().label} ${empty ? 'is empty' : 'not empty'}`, test: (_, v) => isEmpty(v) === empty });
    this.closed.emit();
  }

  filterContains(q: string) {
    const needle = q.trim().toLowerCase();
    if (!needle) return;
    this.store.addFilter({ colId: this.col().id, label: `${this.col().label} contains “${q.trim()}”`, test: t => t.toLowerCase().includes(needle) });
    this.closed.emit();
  }

  rename(name: string) {
    this.store.renameColumn(this.col(), name);
    this.closed.emit();
  }

  async copyValues() {
    const text = this.store.rows().map(r => cellText(cellValue(this.store.root, r, this.col()))).join('\n');
    await this.clip.copy(text);
  }

  onDocDown(e: MouseEvent) {
    if (!this.host.nativeElement.contains(e.target as Node)) this.closed.emit();
  }
}
