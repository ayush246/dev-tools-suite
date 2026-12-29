import {
  Component, ChangeDetectionStrategy, ElementRef, ViewChild, AfterViewInit, OnDestroy, OnInit, input, output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { injectCopy } from '../../../lib/clipboard.service';

export type Tool = 'arrow' | 'box' | 'marker' | 'text' | 'blur' | 'pen';
export interface Shape {
  tool: Tool; color: string; x1: number; y1: number; x2: number; y2: number;
  points?: [number, number][]; text?: string; n?: number;
}
export interface AnnotateResult { blob: Blob; shapes: Shape[]; }

const COLORS = ['#e53935', '#fbc02d', '#43a047', '#1e88e5', '#ffffff', '#111111'];

/** Draw the image plus annotations at full image resolution. Blur is applied to the photo, under the marks. */
export function render(ctx: CanvasRenderingContext2D, img: CanvasImageSource, w: number, h: number, shapes: Shape[]) {
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const lw = Math.max(3, Math.round(Math.max(w, h) / 320));
  for (const s of shapes.filter(s => s.tool === 'blur')) pixelate(ctx, img, s, w);
  for (const s of shapes) {
    if (s.tool === 'blur') continue;
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = s.color;
    ctx.lineWidth = lw;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0,0,0,.35)';
    ctx.shadowBlur = lw;
    if (s.tool === 'box') ctx.strokeRect(Math.min(s.x1, s.x2), Math.min(s.y1, s.y2), Math.abs(s.x2 - s.x1), Math.abs(s.y2 - s.y1));
    else if (s.tool === 'arrow') arrow(ctx, s, lw);
    else if (s.tool === 'pen' && s.points?.length) {
      ctx.beginPath();
      s.points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    } else if (s.tool === 'marker') {
      const r = lw * 4.5;
      ctx.beginPath(); ctx.arc(s.x1, s.y1, r, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = contrast(s.color);
      ctx.font = `700 ${Math.round(r * 1.15)}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(s.n ?? 1), s.x1, s.y1 + r * 0.05);
    } else if (s.tool === 'text' && s.text) {
      const size = lw * 6;
      ctx.font = `600 ${size}px system-ui, sans-serif`;
      const pad = size * 0.35, tw = ctx.measureText(s.text).width;
      ctx.beginPath();
      ctx.roundRect(s.x1, s.y1 - size * 0.5 - pad, tw + pad * 2, size + pad * 2, size * 0.3);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = contrast(s.color);
      ctx.textBaseline = 'middle';
      ctx.fillText(s.text, s.x1 + pad, s.y1 + size * 0.05);
    }
    ctx.restore();
  }
}

function arrow(ctx: CanvasRenderingContext2D, s: Shape, lw: number) {
  const a = Math.atan2(s.y2 - s.y1, s.x2 - s.x1), head = lw * 5;
  ctx.beginPath();
  ctx.moveTo(s.x1, s.y1);
  ctx.lineTo(s.x2 - Math.cos(a) * head * 0.6, s.y2 - Math.sin(a) * head * 0.6);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(s.x2, s.y2);
  ctx.lineTo(s.x2 - head * Math.cos(a - 0.45), s.y2 - head * Math.sin(a - 0.45));
  ctx.lineTo(s.x2 - head * Math.cos(a + 0.45), s.y2 - head * Math.sin(a + 0.45));
  ctx.closePath();
  ctx.fill();
}

function pixelate(ctx: CanvasRenderingContext2D, img: CanvasImageSource, s: Shape, w: number) {
  const x = Math.round(Math.min(s.x1, s.x2)), y = Math.round(Math.min(s.y1, s.y2));
  const rw = Math.round(Math.abs(s.x2 - s.x1)), rh = Math.round(Math.abs(s.y2 - s.y1));
  if (rw < 2 || rh < 2) return;
  const block = Math.max(10, Math.round(w / 90));
  const tmp = document.createElement('canvas');
  tmp.width = Math.max(1, Math.ceil(rw / block)); tmp.height = Math.max(1, Math.ceil(rh / block));
  const t = tmp.getContext('2d')!;
  t.drawImage(img, x, y, rw, rh, 0, 0, tmp.width, tmp.height);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tmp, 0, 0, tmp.width, tmp.height, x, y, rw, rh);
  ctx.restore();
}

const contrast = (hex: string) => (['#fbc02d', '#ffffff'].includes(hex) ? '#111' : '#fff');

@Component({
  selector: 'app-annotator',
  imports: [MatButtonModule, MatButtonToggleModule, MatDividerModule, MatIconModule, MatTooltipModule],
  host: { '(document:keydown)': 'onKey($event)' },
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './annotator.component.scss',
  templateUrl: './annotator.component.html',
})
export class AnnotatorComponent implements OnInit, AfterViewInit, OnDestroy {
  readonly source = input.required<Blob>();
  readonly initial = input<Shape[]>([]);
  readonly done = output<AnnotateResult>();
  readonly cancelled = output<void>();

  readonly COLORS = COLORS;
  readonly TOOLS: { id: Tool; label: string; key: string; icon: string }[] = [
    { id: 'arrow', label: 'Arrow', key: 'A', icon: 'north_east' }, { id: 'box', label: 'Box', key: 'B', icon: 'stop' },
    { id: 'marker', label: 'Number', key: 'N', icon: 'tag' }, { id: 'text', label: 'Text', key: 'T', icon: 'title' },
    { id: 'blur', label: 'Blur', key: 'X', icon: 'water_drop' }, { id: 'pen', label: 'Pen', key: 'P', icon: 'edit' },
  ];

  @ViewChild('cv') cv!: ElementRef<HTMLCanvasElement>;
  tool: Tool = 'arrow';
  color = COLORS[0];
  shapes: Shape[] = [];
  redoStack: Shape[] = [];
  textAt: { x: number; y: number; cx: number; cy: number } | null = null;
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;

  private img: ImageBitmap | null = null;
  private draft: Shape | null = null;
  private ctx!: CanvasRenderingContext2D;

  ngOnInit() { this.shapes = [...this.initial()]; }

  async ngAfterViewInit() {
    this.img = await createImageBitmap(this.source());
    const c = this.cv.nativeElement;
    c.width = this.img.width;
    c.height = this.img.height;
    this.ctx = c.getContext('2d')!;
    this.paint();
  }

  ngOnDestroy() { this.img?.close(); }

  private paint() {
    if (!this.img) return;
    render(this.ctx, this.img, this.img.width, this.img.height, this.draft ? [...this.shapes, this.draft] : this.shapes);
  }

  private pos(e: PointerEvent): [number, number] {
    const r = this.cv.nativeElement.getBoundingClientRect();
    return [(e.clientX - r.left) * (this.img!.width / r.width), (e.clientY - r.top) * (this.img!.height / r.height)];
  }

  down(e: PointerEvent) {
    if (!this.img || this.textAt) return;
    const [x, y] = this.pos(e);
    if (this.tool === 'marker') {
      const n = this.shapes.filter(s => s.tool === 'marker').length + 1;
      this.push({ tool: 'marker', color: this.color, x1: x, y1: y, x2: x, y2: y, n });
      return;
    }
    if (this.tool === 'text') {
      const box = document.querySelector('app-annotator .scrim')!.getBoundingClientRect();
      this.textAt = { x, y, cx: e.clientX - box.left, cy: e.clientY - box.top };
      setTimeout(() => document.querySelector<HTMLInputElement>('app-annotator .txt')?.focus());
      return;
    }
    this.cv.nativeElement.setPointerCapture(e.pointerId);
    this.draft = { tool: this.tool, color: this.color, x1: x, y1: y, x2: x, y2: y, points: this.tool === 'pen' ? [[x, y]] : undefined };
  }

  move(e: PointerEvent) {
    if (!this.draft) return;
    const [x, y] = this.pos(e);
    this.draft.x2 = x; this.draft.y2 = y;
    this.draft.points?.push([x, y]);
    this.paint();
  }

  up() {
    const d = this.draft;
    this.draft = null;
    if (!d) return;
    const big = Math.hypot(d.x2 - d.x1, d.y2 - d.y1) > 6 || (d.points?.length ?? 0) > 3;
    if (big) this.push(d); else this.paint();
  }

  commitText(value: string) {
    const at = this.textAt;
    this.textAt = null;
    if (at && value.trim()) this.push({ tool: 'text', color: this.color, x1: at.x, y1: at.y, x2: at.x, y2: at.y, text: value.trim() });
  }

  private push(s: Shape) {
    this.shapes = [...this.shapes, s];
    this.redoStack = [];
    this.paint();
  }

  undo() { const s = this.shapes.at(-1); if (!s) return; this.shapes = this.shapes.slice(0, -1); this.redoStack.push(s); this.paint(); }
  redo() { const s = this.redoStack.pop(); if (!s) return; this.shapes = [...this.shapes, s]; this.paint(); }

  onKey(e: KeyboardEvent) {
    if (this.textAt || (e.target as HTMLElement).tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); this.redo(); return; }
    if (k === 'escape') { this.cancelled.emit(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = this.TOOLS.find(x => x.key.toLowerCase() === k);
    if (t) this.tool = t.id;
  }

  private toBlob(): Promise<Blob> {
    return new Promise((res, rej) => this.cv.nativeElement.toBlob(b => (b ? res(b) : rej(new Error('Export failed'))), 'image/png'));
  }

  copy() { return this.clip.copyImage(this.toBlob()); }

  async finish() { this.done.emit({ blob: await this.toBlob(), shapes: this.shapes }); }
}
