import { Component, ChangeDetectionStrategy, ElementRef, EventEmitter, Output, ViewChild, AfterViewInit } from '@angular/core';
import type { Signature } from './pdf-page.component';

/** Draw a signature once; it is kept in memory only and stamped with the Sign tool. */
@Component({
  selector: 'app-sign-pad',
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { '(keydown.escape)': 'cancel.emit()' },
  styleUrl: './sign-pad.component.scss',
  templateUrl: './sign-pad.component.html',
})
export class SignPadComponent implements AfterViewInit {
  @Output() done = new EventEmitter<Signature>();
  @Output() cancel = new EventEmitter<void>();
  @ViewChild('cv', { static: true }) cv!: ElementRef<HTMLCanvasElement>;

  readonly colors = ['#1a1a1a', '#1e3a8a'];
  color = '#1e3a8a';
  strokes: number[][] = [];
  cur: number[] | null = null;
  private ctx!: CanvasRenderingContext2D;

  ngAfterViewInit() {
    const c = this.cv.nativeElement, r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    c.width = r.width * dpr; c.height = r.height * dpr;
    this.ctx = c.getContext('2d')!;
    this.ctx.scale(dpr, dpr);
    this.ctx.lineCap = this.ctx.lineJoin = 'round';
    this.ctx.lineWidth = 3;
  }

  private pt(e: PointerEvent) { const r = this.cv.nativeElement.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

  down(e: PointerEvent) {
    this.cv.nativeElement.setPointerCapture(e.pointerId);
    this.cur = this.pt(e);
    this.strokes.push(this.cur);
    this.redraw();
  }

  move(e: PointerEvent) {
    if (!this.cur) return;
    const [x, y] = this.pt(e), n = this.cur.length;
    if (Math.hypot(x - this.cur[n - 2], y - this.cur[n - 1]) < 1.5) return;
    this.cur.push(x, y);
    this.redraw();
  }

  setColor(c: string) { this.color = c; this.redraw(); }
  clear() { this.strokes = []; this.redraw(); }

  private redraw() {
    const c = this.cv.nativeElement;
    this.ctx.clearRect(0, 0, c.width, c.height);
    this.ctx.strokeStyle = this.color;
    for (const s of this.strokes) {
      this.ctx.beginPath();
      this.ctx.moveTo(s[0], s[1]);
      if (s.length === 2) this.ctx.lineTo(s[0] + 0.1, s[1]);
      for (let i = 2; i < s.length; i += 2) this.ctx.lineTo(s[i], s[i + 1]);
      this.ctx.stroke();
    }
  }

  use() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of this.strokes) for (let i = 0; i < s.length; i += 2) {
      x0 = Math.min(x0, s[i]); x1 = Math.max(x1, s[i]); y0 = Math.min(y0, s[i + 1]); y1 = Math.max(y1, s[i + 1]);
    }
    const pad = 3;
    const strokes = this.strokes.map(s => s.map((v, i) => v - (i % 2 ? y0 : x0) + pad));
    this.done.emit({ strokes, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2, color: this.color });
  }
}
