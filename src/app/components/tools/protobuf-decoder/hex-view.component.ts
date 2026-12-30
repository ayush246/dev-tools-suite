import { Component, ChangeDetectionStrategy, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, ViewChild } from '@angular/core';
import { hex2 } from '../../../lib/bytes';

export interface ByteRange { start: number; tagEnd: number; valueStart: number; end: number }

const PER_ROW = 16;
const ROW_H = 22;
const OVERSCAN = 8;

interface Cell { i: number; hex: string; ch: string; cls: string }
interface Row { off: number; label: string; cells: Cell[] }

/** Virtualised hex dump that highlights the selected field's tag / length / value bytes. */
@Component({
  selector: 'app-pb-hex',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './hex-view.component.scss',
  templateUrl: './hex-view.component.html',
})
export class HexViewComponent implements OnChanges {
  @Input() bytes: Uint8Array = new Uint8Array();
  @Input() sel: ByteRange | null = null;
  /** Offset where decoding stopped, shown in red to the end. */
  @Input() stopAt: number | null = null;
  @Output() pick = new EventEmitter<number>();
  @ViewChild('sc', { static: true }) sc!: ElementRef<HTMLDivElement>;

  readonly ROW_H = ROW_H;
  total = 0;
  first = 0;
  rows: Row[] = [];

  ngOnChanges(ch: SimpleChanges) {
    this.total = Math.ceil(this.bytes.length / PER_ROW);
    if (ch['sel'] && this.sel) this.reveal(this.sel.start);
    this.build();
  }

  onScroll() { this.build(); }

  private reveal(offset: number) {
    const el = this.sc.nativeElement;
    const y = Math.floor(offset / PER_ROW) * ROW_H;
    if (y < el.scrollTop || y > el.scrollTop + el.clientHeight - ROW_H * 2) el.scrollTop = Math.max(0, y - ROW_H * 2);
  }

  private build() {
    const el = this.sc.nativeElement;
    const visible = Math.ceil((el.clientHeight || 400) / ROW_H);
    const first = Math.max(0, Math.floor(el.scrollTop / ROW_H) - OVERSCAN);
    const last = Math.min(this.total, first + visible + OVERSCAN * 2);
    this.first = first;
    const b = this.bytes, s = this.sel, stop = this.stopAt;
    const rows: Row[] = [];
    for (let r = first; r < last; r++) {
      const off = r * PER_ROW;
      const cells: Cell[] = [];
      for (let i = off; i < Math.min(off + PER_ROW, b.length); i++) {
        const v = b[i];
        let cls = '';
        if (s && i >= s.start && i < s.end) cls = i < s.tagEnd ? 't' : i < s.valueStart ? 'l' : 'v';
        else if (stop != null && i >= stop) cls = 'err';
        cells.push({ i, hex: hex2(v), ch: v >= 0x20 && v < 0x7f ? String.fromCharCode(v) : '.', cls });
      }
      rows.push({ off, label: off.toString(16).padStart(6, '0'), cells });
    }
    this.rows = rows;
  }
}
