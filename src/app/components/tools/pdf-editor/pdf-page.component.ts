import {
  Component, ChangeDetectionStrategy, ElementRef, EventEmitter, Input, NgZone, OnChanges, OnDestroy, OnInit, Output,
  SimpleChanges, ViewChild, inject,
} from '@angular/core';
import { AnnotationMode } from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy, PageViewport, RenderTask } from 'pdfjs-dist';
import {
  ASCENT, Align, Box, DESCENT, FontFace, InkMark, LINE, Mark, PageItem, PageText, RectMark, TextMark, Tool, cloneMark, displaySize, faceOf, fontCss,
  TextStyle, lineAt, lineOffsets, lineSpan, lineW, markBox, moveMark, pageText, scaleInk, total, uid, wordAt,
} from './pdf-model';
import { hex2 } from '../../../lib/bytes';

/** Defaults for new marks. fill: 'auto' = match the page under an erase box, else a hex colour. */
export interface Pen { color: string; size: number; width: number; fill: string; font: FontFace; bold: boolean; italic: boolean; underline: boolean; align: Align }

export interface Signature { strokes: number[][]; w: number; h: number; color: string }
export interface FormChange { key: string; value: string | boolean; storage: [string, string | boolean][] }
interface Widget {
  id: string; name: string; type: 'text' | 'area' | 'check' | 'radio' | 'select';
  box: Box; init: string | boolean; on?: string; options?: { v: string; t: string }[]; readOnly: boolean;
}
type Drag =
  | { k: 'move'; m: Mark; last: [number, number]; sx: number; sy: number; moved: boolean }
  | { k: 'rect'; kind: 'highlight' | 'redact' | 'erase'; a: [number, number]; b: [number, number] }
  | { k: 'ink'; pts: number[]; disp: number[] }
  | { k: 'resize'; m: Mark; orig: Mark; box: Box; anchor: [number, number] };

const pdfjsPages = new WeakMap<PDFDocumentProxy, Map<number, Promise<PDFPageProxy>>>();
export function getPage(doc: PDFDocumentProxy, index: number) {
  let m = pdfjsPages.get(doc);
  if (!m) pdfjsPages.set(doc, (m = new Map()));
  if (!m.has(index)) m.set(index, doc.getPage(index + 1));
  return m.get(index)!;
}
const texts = new WeakMap<PDFPageProxy, Promise<PageText>>();
export function getText(p: PDFPageProxy) {
  if (!texts.has(p)) texts.set(p, pageText(p));
  return texts.get(p)!;
}

@Component({
  selector: 'app-pdf-page',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './pdf-page.component.scss',
  templateUrl: './pdf-page.component.html',
})
export class PdfPageComponent implements OnInit, OnChanges, OnDestroy {
  @Input({ required: true }) item!: PageItem;
  @Input({ required: true }) doc!: PDFDocumentProxy;
  @Input() zoom = 1;
  @Input() marks: Mark[] = [];
  @Input() tool: Tool = 'select';
  @Input() selected: string | null = null;
  @Input() pen: Pen = { color: '#1a1a1a', size: 14, width: 2, fill: 'auto', font: 'sans', bold: false, italic: false, underline: false, align: 'left' };
  /** "Match text" picker: the next click copies the look of the text under it instead of using the tool. */
  @Input() matching = false;
  @Input() signature: Signature | null = null;
  @Input() found: Box[] = [];
  @Input() form = new Map<string, string | boolean>();

  @Output() add = new EventEmitter<Mark[]>();
  @Output() append = new EventEmitter<{ id: string; stroke: number[] }>();
  @Output() checkpoint = new EventEmitter<void>();
  @Output() pick = new EventEmitter<string | null>();
  @Output() remove = new EventEmitter<string>();
  @Output() formChange = new EventEmitter<FormChange>();
  @Output() needSignature = new EventEmitter<void>();
  /** A short message for the status bar (e.g. nothing to edit where you clicked). */
  @Output() notice = new EventEmitter<string>();
  @Output() matched = new EventEmitter<Partial<TextStyle>>();

  @ViewChild('cv', { static: true }) cv!: ElementRef<HTMLCanvasElement>;
  @ViewChild('ov', { static: true }) ov!: ElementRef<SVGSVGElement>;
  @ViewChild('ed') ed?: ElementRef<HTMLTextAreaElement>;

  readonly ASCENT = ASCENT; readonly LINE = LINE; readonly fontCss = fontCss;
  private host = inject(ElementRef<HTMLElement>);
  private zone = inject(NgZone);

  proxy: PDFPageProxy | null = null;
  vp: PageViewport | null = null;
  matrix = '';
  w = 0; h = 0;
  widgets: Widget[] = [];
  editing: TextMark | null = null;
  drag: Drag | null = null;
  tmpRect: [number, number, number, number] = [0, 0, 0, 0];
  inkDisp = '';
  private visible = false;
  private dirty = true;
  private task: RenderTask | null = null;
  private io?: IntersectionObserver;
  private timer?: ReturnType<typeof setTimeout>;
  private lastInk: { id: string; at: number; color: string } | null = null;

  get rectKind() { return this.drag?.k === 'rect' ? this.drag.kind : null; }

  ngOnInit() {
    this.size();
    this.io = new IntersectionObserver(es => {
      for (const e of es) {
        this.visible = e.isIntersecting;
        if (this.visible) this.render();
        else this.release();
      }
    }, { rootMargin: '1200px 0px' });
    this.io.observe(this.host.nativeElement);
    getPage(this.doc, this.item.index).then(async p => {
      this.proxy = p;
      this.size();
      this.render();
      this.widgets = await this.loadWidgets(p);
    });
  }

  ngOnChanges(ch: SimpleChanges) {
    const it = ch['item'];
    const turned = it && !it.firstChange && total(it.previousValue) !== total(it.currentValue);
    if ((ch['zoom'] && !ch['zoom'].firstChange) || turned) {
      this.size();
      this.dirty = true;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.render(), 80);
    }
  }

  ngOnDestroy() {
    this.io?.disconnect();
    clearTimeout(this.timer);
    this.task?.cancel();
  }

  // ── Rendering ──────────────────────────────────────────────────────────────

  private size() {
    const [dw, dh] = displaySize(this.item);
    this.w = Math.round(dw * this.zoom);
    this.h = Math.round(dh * this.zoom);
    const el = this.host.nativeElement as HTMLElement;
    el.style.width = this.w + 'px';
    el.style.height = this.h + 'px';
    if (this.proxy) {
      this.vp = this.proxy.getViewport({ scale: this.zoom, rotation: total(this.item) });
      this.matrix = `matrix(${this.vp.transform.join(' ')})`;
    }
  }

  private render() {
    if (!this.visible || !this.dirty || !this.proxy || !this.vp) return;
    this.dirty = false;
    this.task?.cancel();
    const c = this.cv.nativeElement;
    let dpr = window.devicePixelRatio || 1;
    while (this.vp.width * this.vp.height * dpr * dpr > 16e6 && dpr > 0.5) dpr /= 1.5;
    c.width = Math.floor(this.vp.width * dpr);
    c.height = Math.floor(this.vp.height * dpr);
    const task = this.proxy.render({
      canvasContext: c.getContext('2d')!, viewport: this.vp, annotationMode: AnnotationMode.ENABLE_FORMS,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
    });
    this.task = task;
    this.zone.runOutsideAngular(() => task.promise.catch(() => { if (this.task === task) this.dirty = true; }));
  }

  private release() {
    if (this.task) { this.task.cancel(); this.task = null; }
    const c = this.cv.nativeElement;
    if (c.width) { c.width = 0; c.height = 0; }
    this.dirty = true;
  }

  // ── Geometry ───────────────────────────────────────────────────────────────

  private local(e: PointerEvent | MouseEvent): [number, number] {
    const r = this.ov.nativeElement.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }
  private toPdf(x: number, y: number): [number, number] { return this.vp!.convertToPdfPoint(x, y) as [number, number]; }
  private toView(b: Box): Box {
    const [a, c, d, e] = this.vp!.convertToViewportRectangle(b) as number[];
    return [Math.min(a, d), Math.min(c, e), Math.max(a, d), Math.max(c, e)];
  }

  get selBox(): Box | null {
    if (!this.vp || !this.selected || this.editing) return null;
    const m = this.marks.find(x => x.id === this.selected);
    return m ? this.toView(markBox(m)) : null;
  }
  get canResize() {
    const m = this.marks.find(x => x.id === this.selected);
    return !!m && m.kind !== 'text';
  }

  lines(m: TextMark) { return m.text.split('\n'); }
  textW(m: TextMark) { return Math.max(4, ...this.lines(m).map(l => lineW(m, l))); }
  offsets(m: TextMark) { return lineOffsets(m); }
  textH(m: TextMark) { return m.size * (ASCENT + DESCENT) + (this.lines(m).length - 1) * m.size * LINE; }
  textTf(m: TextMark) { return `translate(${m.x} ${m.y}) rotate(${m.rot}) scale(1 -1)`; }
  hitW(m: InkMark) { return Math.max(m.width, 10 / this.zoom); }

  editStyle(m: TextMark) {
    if (!this.vp) return {};
    const b = this.toView(markBox(m));
    const fs = m.size * this.zoom;
    return { left: b[0] + 'px', top: b[1] - fs * 0.07 + 'px', fontSize: fs + 'px', color: m.color, fontFamily: fontCss(m), fontWeight: m.bold ? '700' : '400',
      fontStyle: m.italic ? 'italic' : 'normal', textDecoration: m.underline ? 'underline' : 'none', textAlign: m.align ?? 'left' };
  }

  // ── Pointer ────────────────────────────────────────────────────────────────

  async down(e: PointerEvent) {
    if (!this.vp || e.button !== 0) return;
    const t = e.target as Element;
    const [x, y] = this.local(e);
    const p = this.toPdf(x, y);

    if (t.getAttribute('data-handle')) {
      const m = this.marks.find(k => k.id === this.selected)!;
      this.checkpoint.emit();
      const box = this.selBox!;
      this.drag = { k: 'resize', m, orig: cloneMark(m), box, anchor: this.toPdf(box[0], box[1]) };
      this.capture(e);
      return;
    }
    const hit = t.closest('[data-mark]')?.getAttribute('data-mark');
    const m = hit ? this.marks.find(k => k.id === hit) : undefined;
    if (this.matching) {
      e.preventDefault();
      if (m?.kind === 'text') this.matched.emit({ color: m.color, size: m.size, font: m.font ?? 'sans', bold: !!m.bold, italic: !!m.italic, underline: !!m.underline });
      else void this.matchAt(x, y);
      return;
    }
    if (m) {
      if ((this.tool === 'text' || this.tool === 'edit') && m.kind === 'text') { this.startEdit(m); e.preventDefault(); return; }
      this.pick.emit(m.id);
      this.drag = { k: 'move', m, last: p, sx: x, sy: y, moved: false };
      this.capture(e);
      return;
    }
    if (this.editing) return;
    this.pick.emit(null);

    switch (this.tool) {
      case 'text': {
        e.preventDefault();
        const base = this.toPdf(x, y + this.pen.size * ASCENT * this.zoom);
        const mark: TextMark = { id: uid(), page: this.item.id, kind: 'text', x: base[0], y: base[1], size: this.pen.size, color: this.pen.color, text: '', rot: total(this.item),
          font: this.pen.font, bold: this.pen.bold, italic: this.pen.italic, underline: this.pen.underline, align: this.pen.align };
        this.add.emit([mark]);
        this.editing = mark;
        setTimeout(() => this.ed?.nativeElement.focus());
        break;
      }
      case 'edit':
        e.preventDefault();
        void this.editAt(x, y);
        break;
      case 'highlight': case 'redact': case 'erase':
        this.drag = { k: 'rect', kind: this.tool, a: [x, y], b: [x, y] };
        this.tmpRect = [x, y, 0, 0];
        this.capture(e);
        if (this.proxy) void getText(this.proxy);
        break;
      case 'draw':
        this.drag = { k: 'ink', pts: [...p], disp: [x, y] };
        this.inkDisp = `${x},${y}`;
        this.capture(e);
        break;
      case 'sign':
        this.placeSignature(x, y);
        break;
    }
  }

  move(e: PointerEvent) {
    const d = this.drag;
    if (!d || !this.vp) return;
    const [x, y] = this.local(e);
    if (d.k === 'move') {
      if (!d.moved && Math.hypot(x - d.sx, y - d.sy) < 3) return;
      if (!d.moved) { d.moved = true; this.checkpoint.emit(); }
      const p = this.toPdf(x, y);
      moveMark(d.m, p[0] - d.last[0], p[1] - d.last[1]);
      d.last = p;
    } else if (d.k === 'rect') {
      d.b = [x, y];
      this.tmpRect = [Math.min(d.a[0], x), Math.min(d.a[1], y), Math.abs(x - d.a[0]), Math.abs(y - d.a[1])];
    } else if (d.k === 'ink') {
      const n = d.disp.length;
      if (Math.hypot(x - d.disp[n - 2], y - d.disp[n - 1]) < 1.5) return;
      d.disp.push(x, y);
      d.pts.push(...this.toPdf(x, y));
      this.inkDisp += ` ${x},${y}`;
    } else if (d.k === 'resize') {
      const [x0, y0] = [d.box[0], d.box[1]];
      if (d.m.kind === 'ink' && d.orig.kind === 'ink') {
        const k = Math.max(0.1, (x - x0) / Math.max(1, d.box[2] - x0));
        d.m.strokes = d.orig.strokes.map(s => s.slice());
        d.m.width = d.orig.width;
        scaleInk(d.m, k, d.anchor[0], d.anchor[1]);
      } else if (d.m.kind === 'highlight' || d.m.kind === 'redact' || d.m.kind === 'erase') {
        const a = this.toPdf(x0, y0), b = this.toPdf(Math.max(x, x0 + 4), Math.max(y, y0 + 4));
        Object.assign(d.m, { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) });
      }
    }
  }

  async up(e: PointerEvent) {
    const d = this.drag;
    this.drag = null;
    if (!d || !this.vp) return;
    if (d.k === 'ink') {
      if (d.pts.length < 2) return;
      const now = performance.now();
      const last = this.lastInk && this.marks.find(m => m.id === this.lastInk!.id);
      if (last && now - this.lastInk!.at < 1500 && this.lastInk!.color === this.pen.color) this.append.emit({ id: last.id, stroke: d.pts });
      else {
        const m: InkMark = { id: uid(), page: this.item.id, kind: 'ink', strokes: [d.pts], color: this.pen.color, width: this.pen.width };
        this.add.emit([m]);
        this.lastInk = { id: m.id, at: now, color: m.color };
        return;
      }
      this.lastInk!.at = now;
    } else if (d.k === 'rect') {
      const [ax, ay] = d.a, [bx, by] = d.b;
      const colorFor = (b: Box) => d.kind === 'redact' ? '#000000' : d.kind === 'highlight' ? this.pen.color
        : this.pen.fill === 'auto' ? this.sample(b).bg : this.pen.fill;
      const mk = (b: Box): Mark => ({ id: uid(), page: this.item.id, kind: d.kind, x: b[0], y: b[1], w: b[2] - b[0], h: b[3] - b[1], color: colorFor(b) });
      let boxes: Box[] = [];
      if (Math.abs(bx - ax) < 4 && Math.abs(by - ay) < 4) {
        const t = this.proxy ? await getText(this.proxy) : null;
        const p = this.toPdf(ax, ay);
        const w = t && wordAt(t, p[0], p[1]);
        if (w) boxes = [w.box];
      } else if (Math.abs(by - ay) < 10) {
        const t = this.proxy ? await getText(this.proxy) : null;
        const a = this.toPdf(ax, ay), b = this.toPdf(bx, ay);
        if (t && total(this.item) % 180 === 0) boxes = lineSpan(t, Math.min(a[0], b[0]), Math.max(a[0], b[0]), a[1]);
      }
      if (!boxes.length && (Math.abs(bx - ax) >= 4 || Math.abs(by - ay) >= 4)) {
        const a = this.toPdf(ax, ay), b = this.toPdf(bx, by);
        boxes = [[Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]];
      }
      if (boxes.length) this.add.emit(boxes.map(mk));
    }
    void e;
  }

  dbl(e: MouseEvent) {
    const id = (e.target as Element).closest('[data-mark]')?.getAttribute('data-mark');
    const m = id && this.marks.find(k => k.id === id);
    if (m && m.kind === 'text') this.startEdit(m);
  }

  private capture(e: PointerEvent) { (e.currentTarget as Element).setPointerCapture?.(e.pointerId); }

  private placeSignature(x: number, y: number) {
    const s = this.signature;
    if (!s) { this.needSignature.emit(); return; }
    const k = (160 * this.zoom) / s.w; // 160 pt wide
    const strokes = s.strokes.map(st => {
      const out: number[] = [];
      for (let i = 0; i < st.length; i += 2) out.push(...this.toPdf(x + (st[i] - s.w / 2) * k, y + (st[i + 1] - s.h / 2) * k));
      return out;
    });
    const m: InkMark = { id: uid(), page: this.item.id, kind: 'ink', strokes, color: s.color, width: (3 * k) / this.zoom, sign: true };
    this.add.emit([m]);
    this.pick.emit(m.id);
  }

  // ── Edit existing text: blank out the line, retype it on top ───────────────

  private async editAt(x: number, y: number) {
    if (!this.proxy || this.editing) return;
    const t = await getText(this.proxy);
    const p = this.toPdf(x, y);
    const line = lineAt(t, p[0], p[1]);
    if (!line) {
      this.notice.emit(t.runs.length
        ? 'No text right there. Click on a line of text, or use Erase and then Add text.'
        : 'This page has no text layer (scanned?). Use Erase to blank an area, then Add text on top.');
      return;
    }
    const r = line.first;
    const { bg, ink } = this.sample(line.box);
    const font = this.fontInfo(r.font);
    const b = line.box;
    const cover: RectMark = { id: uid(), page: this.item.id, kind: 'erase', x: b[0], y: b[1], w: b[2] - b[0], h: b[3] - b[1], color: bg };
    const mark: TextMark = {
      id: uid(), page: this.item.id, kind: 'text', x: r.x, y: r.y, size: Math.round(r.h * 10) / 10, color: ink, text: line.text, rot: 0,
      font: font.face ?? faceOf(r.family, font.name), bold: font.bold, italic: font.italic,
    };
    this.add.emit([cover, mark]);
    this.editing = mark;
    setTimeout(() => { const el = this.ed?.nativeElement; if (el) { el.focus(); el.select(); } });
  }

  /** Look of the page text under a click: size, colour and the closest built-in face. */
  private async matchAt(x: number, y: number) {
    if (!this.proxy) return;
    const t = await getText(this.proxy);
    const p = this.toPdf(x, y);
    const w = wordAt(t, p[0], p[1]);
    if (!w) {
      this.notice.emit(t.runs.length
        ? 'No text right there. Click on a word to copy its font, size and colour.'
        : 'This page has no text layer (scanned?), so there is no font to copy. Pick the colour with the eyedropper instead.');
      return;
    }
    const f = this.fontInfo(w.run.font);
    this.matched.emit({
      color: this.sample(w.box).ink, size: Math.round(w.run.h * 10) / 10,
      font: f.face ?? faceOf(w.run.family, f.name), bold: f.bold, italic: f.italic, underline: false,
    });
  }

  /** Name, weight and slant of a pdf.js font, once the page has been rendered (fonts load then). */
  private fontInfo(id: string): { name: string; bold: boolean; italic: boolean; face?: FontFace } {
    try {
      const objs = this.proxy?.commonObjs;
      if (objs?.has(id)) {
        const f = objs.get(id) as { name?: string; bold?: boolean; black?: boolean; italic?: boolean; isMonospace?: boolean; isSerifFont?: boolean };
        const name = f.name ?? '';
        // The name wins (it is what the PDF says); pdf.js's flags fill in for subset names like "ABCDEF+F1".
        const byName = /mono|courier|consol|sans|helvet|arial|roboto|verdana|calibri|segoe|tahoma|serif|times|georgia|garamond|cambria|minion|palatino|book/i.test(name);
        return {
          name,
          bold: !!(f.bold || f.black) || /bold|black|heavy|semibold|demi/i.test(name),
          italic: !!f.italic || /italic|oblique/i.test(name),
          face: byName ? undefined : f.isMonospace ? 'mono' : f.isSerifFont ? 'serif' : undefined,
        };
      }
    } catch { /* font not loaded yet */ }
    return { name: '', bold: false, italic: false };
  }

  /**
   * Colours from the rendered page around a PDF-space box: bg = the most common colour on a ring
   * just outside it, ink = the strongest contrasting colour inside it.
   */
  sample(box: Box): { bg: string; ink: string } {
    const fallback = { bg: '#ffffff', ink: '#1a1a1a' };
    const c = this.cv.nativeElement;
    if (!this.vp || !c.width || !this.w) return fallback;
    const k = c.width / this.w;
    const v = this.toView(box);
    const x0 = Math.max(0, Math.floor(v[0] * k) - 3), y0 = Math.max(0, Math.floor(v[1] * k) - 3);
    const x1 = Math.min(c.width - 1, Math.ceil(v[2] * k) + 3), y1 = Math.min(c.height - 1, Math.ceil(v[3] * k) + 3);
    if (x1 <= x0 || y1 <= y0) return fallback;
    let data: Uint8ClampedArray;
    try { data = c.getContext('2d', { willReadFrequently: true })!.getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1).data; }
    catch { return fallback; }
    const W = x1 - x0 + 1, H = y1 - y0 + 1;
    const px = (x: number, y: number) => { const i = (y * W + x) * 4; return [data[i], data[i + 1], data[i + 2]]; };
    // Background: mode of the 2px ring, bucketed to 4 bits per channel, then averaged within the bucket.
    const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
    const take = (x: number, y: number) => {
      const [r, g, b] = px(x, y);
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const e = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
      e.n++; e.r += r; e.g += g; e.b += b;
      buckets.set(key, e);
    };
    for (let x = 0; x < W; x++) for (const y of [0, 1, H - 2, H - 1]) take(x, y);
    for (let y = 2; y < H - 2; y++) for (const x of [0, 1, W - 2, W - 1]) take(x, y);
    const top = [...buckets.values()].sort((a, b) => b.n - a.n)[0];
    if (!top) return fallback;
    const bg = [top.r / top.n, top.g / top.n, top.b / top.n];
    // Ink: average of the 15% of inside pixels furthest from the background.
    const far: { d: number; c: number[] }[] = [];
    for (let y = 3; y < H - 3; y++) for (let x = 3; x < W - 3; x++) {
      const p = px(x, y);
      const d = Math.hypot(p[0] - bg[0], p[1] - bg[1], p[2] - bg[2]);
      if (d > 60) far.push({ d, c: p });
    }
    far.sort((a, b) => b.d - a.d);
    const pick = far.slice(0, Math.max(1, Math.round(far.length * 0.15)));
    const light = bg[0] * 0.299 + bg[1] * 0.587 + bg[2] * 0.114 > 128;
    const ink = far.length
      ? [0, 1, 2].map(i => pick.reduce((s, q) => s + q.c[i], 0) / pick.length)
      : light ? [26, 26, 26] : [255, 255, 255];
    const hex = (c: number[]) => '#' + c.map(v => hex2(Math.round(v))).join('');
    return { bg: hex(bg), ink: hex(ink) };
  }

  // ── Text editing ───────────────────────────────────────────────────────────

  startEdit(m: TextMark) {
    this.checkpoint.emit();
    this.pick.emit(null);
    this.editing = m;
    setTimeout(() => { const t = this.ed?.nativeElement; if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } });
  }

  commit() {
    const m = this.editing;
    if (!m) return;
    this.editing = null;
    if (!m.text.trim()) this.remove.emit(m.id);
  }

  edKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      this.ed?.nativeElement.blur();
      // Hand focus back to the document so tool shortcuts keep working.
      (this.host.nativeElement as HTMLElement).closest<HTMLElement>('.view')?.focus({ preventScroll: true });
    }
  }

  // ── Form fields ────────────────────────────────────────────────────────────

  private async loadWidgets(p: PDFPageProxy): Promise<Widget[]> {
    const anns = await p.getAnnotations({ intent: 'display' });
    const out: Widget[] = [];
    for (const a of anns) {
      if (a.subtype !== 'Widget' || a.hidden || a.pushButton || !a.fieldName) continue;
      const box = a.rect as Box;
      if (a.fieldType === 'Tx') out.push({ id: a.id, name: a.fieldName, type: a.multiLine ? 'area' : 'text', box, init: a.fieldValue ?? '', readOnly: !!a.readOnly });
      else if (a.fieldType === 'Btn' && a.checkBox) out.push({ id: a.id, name: a.fieldName, type: 'check', box, init: !!a.fieldValue && a.fieldValue !== 'Off' && a.fieldValue === a.exportValue, readOnly: !!a.readOnly });
      else if (a.fieldType === 'Btn' && a.radioButton) out.push({ id: a.id, name: a.fieldName, type: 'radio', box, init: a.fieldValue ?? '', on: a.buttonValue, readOnly: !!a.readOnly });
      else if (a.fieldType === 'Ch') {
        const v = Array.isArray(a.fieldValue) ? a.fieldValue[0] ?? '' : a.fieldValue ?? '';
        out.push({ id: a.id, name: a.fieldName, type: 'select', box, init: v, readOnly: !!a.readOnly,
          options: (a.options ?? []).map((o: { exportValue: string; displayValue: string }) => ({ v: o.exportValue, t: o.displayValue })) });
      }
    }
    return out;
  }

  val(f: Widget) {
    const k = `${this.item.src}|${f.name}`;
    return this.form.has(k) ? this.form.get(k)! : f.init;
  }

  pos(f: Widget) {
    if (!this.vp) return {};
    const b = this.toView(f.box);
    const r = total(this.item);
    // Size the input in the page's own orientation, then turn it with the page.
    const [w, h] = r % 180 ? [b[3] - b[1], b[2] - b[0]] : [b[2] - b[0], b[3] - b[1]];
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    return { left: cx - w / 2 + 'px', top: cy - h / 2 + 'px', width: w + 'px', height: h + 'px', transform: r ? `rotate(${r}deg)` : null,
      fontSize: Math.max(8, Math.min(h * 0.62, 13 * this.zoom)) + 'px' };
  }

  setField(f: Widget, value: string | boolean) {
    const same = this.widgets.filter(w => w.name === f.name);
    // What pdf.js needs to paint the value when a page is rendered for saving.
    const storage: [string, string | boolean][] = f.type === 'radio'
      ? same.map(w => [w.id, w === f])
      : same.map(w => [w.id, value]);
    this.formChange.emit({ key: `${this.item.src}|${f.name}`, value, storage });
  }
}

/** Small page preview for the page rail; renders once when scrolled into view. */
@Component({
  selector: 'app-pdf-thumb',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './pdf-thumb.component.scss',
  templateUrl: './pdf-thumb.component.html',
})
export class PdfThumbComponent implements OnInit, OnChanges, OnDestroy {
  @Input({ required: true }) doc!: PDFDocumentProxy;
  @Input({ required: true }) index!: number;
  @Input() rotation = 0;
  @Input() width = 96;
  @ViewChild('cv', { static: true }) cv!: ElementRef<HTMLCanvasElement>;
  private host = inject(ElementRef<HTMLElement>);
  private io?: IntersectionObserver;
  private seen = false;
  private task: RenderTask | null = null;

  ngOnInit() {
    this.io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting) && !this.seen) { this.seen = true; void this.draw(); } }, { rootMargin: '400px 0px' });
    this.io.observe(this.host.nativeElement);
  }
  ngOnChanges(ch: SimpleChanges) { if (ch['rotation'] && !ch['rotation'].firstChange && this.seen) void this.draw(); }
  ngOnDestroy() { this.io?.disconnect(); this.task?.cancel(); }

  private async draw() {
    const p = await getPage(this.doc, this.index);
    const v1 = p.getViewport({ scale: 1, rotation: this.rotation });
    const vp = p.getViewport({ scale: (this.width * 2) / v1.width, rotation: this.rotation });
    const c = this.cv.nativeElement;
    c.width = vp.width; c.height = vp.height;
    this.task?.cancel();
    this.task = p.render({ canvasContext: c.getContext('2d')!, viewport: vp, annotationMode: AnnotationMode.ENABLE });
    await this.task.promise.catch(() => undefined);
  }
}
