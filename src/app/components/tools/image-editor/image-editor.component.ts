import { Component, ChangeDetectionStrategy, ChangeDetectorRef, ElementRef, OnDestroy, ViewChild, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSliderModule } from '@angular/material/slider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import {
  Adjust, Box, LINE, Mark, NO_ADJUST, RedactStyle, TextMark, Tool, FONT, bbox, canvas, clone, compose, cropped, exampleImage, flipped,
  hitTest, isAdjusted, mapMarks, moveMark, resized, rotated, textSize, uid,
} from './image-model';
import { iconFiles } from './favicon';
import { ID_SIZES, IdSize, drawSheet, px } from './id-photo';
import { MatMenuModule } from '@angular/material/menu';
import { Cut, CutoutClient, brush, copyOf, paintCut } from './cutout';
import { shape } from '../calculator/calc';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob, formatBytes } from '../../../lib/files';
import { readJson, writeJson } from '../../../lib/storage';
import { injectCopy } from '../../../lib/clipboard.service';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { loadImage } from '../shared/load-image';

interface Snap { base: HTMLCanvasElement; adjust: Adjust; marks: Mark[] }
type StyleKind = 'redact' | 'highlight' | 'shape' | 'text' | 'step' | null;
type Drag =
  | { k: 'new'; m: Mark; sx: number; sy: number }
  | { k: 'move'; m: Mark; lx: number; ly: number; moved: boolean }
  | { k: 'handle'; m: Mark; orig: Mark; h: string }
  | { k: 'brush'; lx: number; ly: number }
  | { k: 'crop'; mode: string; orig: Box; sx: number; sy: number };
interface Prefs { color: string; hl: string; redact: string; redactStyle: RedactStyle; stroke: number; text: number; step: number; bold: boolean; bg: boolean }

const PREFS = 'app.img.prefs';
const COLORS = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#000000', '#ffffff'];
const HL_COLORS = ['#ffeb3b', '#76ff03', '#ff80ab', '#40c4ff'];
const FILLS = ['#000000', '#ffffff', '#808080'];
const ASPECTS: { k: string; label: string }[] = [{ k: 'free', label: 'Free' }, { k: 'orig', label: 'Original' }, { k: '1:1', label: '1:1' }, { k: '4:3', label: '4:3' }, { k: '16:9', label: '16:9' }];
const TOOLS: { k: Tool; key: string; label: string; short: string; icon: string; gap?: boolean }[] = [
  { k: 'select', key: 'V', label: 'Select & move', short: 'Select', icon: 'arrow_selector_tool' },
  { k: 'crop', key: 'C', label: 'Crop', short: 'Crop', icon: 'crop', gap: true },
  { k: 'cutout', key: 'K', label: 'Remove background', short: 'Background', icon: 'background_replace' },
  { k: 'redact', key: 'R', label: 'Redact (hide private details)', short: 'Redact', icon: 'visibility_off' },
  { k: 'arrow', key: 'A', label: 'Arrow', short: 'Arrow', icon: 'north_east', gap: true },
  { k: 'rect', key: 'B', label: 'Box', short: 'Box', icon: 'crop_square' },
  { k: 'ellipse', key: 'O', label: 'Ellipse', short: 'Ellipse', icon: 'circle' },
  { k: 'highlight', key: 'H', label: 'Highlight', short: 'Highlight', icon: 'ink_highlighter' },
  { k: 'pen', key: 'P', label: 'Pen', short: 'Pen', icon: 'draw' },
  { k: 'text', key: 'T', label: 'Text', short: 'Text', icon: 'title' },
  { k: 'step', key: 'N', label: 'Numbered steps', short: 'Steps', icon: 'counter_1' },
];
const HINTS: Record<Tool, string> = {
  select: 'Click anything you added to select it, then drag to move it · double-click text to change it',
  crop: 'Drag the frame or its handles, or drag a new area · Enter applies, Esc cancels',
  cutout: 'Paint over anything it missed · Erase removes it, Bring back restores it',
  redact: 'Drag a box over anything private: names, emails, card numbers, faces',
  arrow: 'Drag from where the arrow starts to what it points at · hold Shift for straight angles',
  rect: 'Drag to draw a box around something · hold Shift for a square',
  ellipse: 'Drag to circle something · hold Shift for a perfect circle',
  highlight: 'Drag over text or an area to highlight it',
  pen: 'Draw freehand',
  text: 'Click where the text should go · Enter adds a line · Ctrl+Enter or click away to finish',
  step: 'Click to drop numbered markers 1, 2, 3… for step-by-step instructions',
};
const CAPS = [
  { icon: 'visibility_off', title: 'Redact', text: 'Hide names, emails, card numbers or faces with a solid box, pixelation or blur.' },
  { icon: 'north_east', title: 'Annotate', text: 'Arrows, boxes, circles, highlights, text and numbered steps for bug reports.' },
  { icon: 'background_replace', title: 'Remove background', text: 'Cut out a person, product or dish. Keep it transparent or pick a new colour.' },
  { icon: 'crop', title: 'Crop, rotate, resize', text: 'Cut to the part that matters, turn it, and change its size in pixels.' },
  { icon: 'tune', title: 'Adjust', text: 'Brightness, contrast and colour. Save as PNG, JPEG or WebP.' },
  { icon: 'lock', title: 'Stays on your computer', text: 'Everything happens in this browser tab. Nothing is uploaded.' },
];
const KEYS: { title: string; rows: [string, string][] }[] = [
  { title: 'Tools', rows: TOOLS.map(t => [t.key, t.label] as [string, string]) },
  { title: 'Editing', rows: [['Ctrl Z', 'Undo'], ['Ctrl Shift Z', 'Redo'], ['Delete', 'Remove the selected item'], ['Arrow keys', 'Nudge (Shift: 10 px)'], ['Shift + drag', 'Straight / square / circle'], ['Enter', 'Apply crop'], ['Esc', 'Cancel, deselect']] },
  { title: 'Image', rows: [['Ctrl V', 'Paste an image'], ['Ctrl C', 'Copy the edited image'], ['Ctrl S', 'Save'], ['Ctrl + / −', 'Zoom in / out'], ['Ctrl 0', 'Fit to window'], ['?', 'Show this list']] },
];
type EyeDropperCtor = new () => { open(): Promise<{ sRGBHex: string }> };
const BACKDROPS = ['#ffffff', '#000000', '#f3f4f6', '#ffcc09'];
const EYEDROPPER = (globalThis as { EyeDropper?: EyeDropperCtor }).EyeDropper;
const FORMATS = [{ k: 'image/png', label: 'PNG', ext: 'png' }, { k: 'image/jpeg', label: 'JPEG', ext: 'jpg' }, { k: 'image/webp', label: 'WebP', ext: 'webp' }];

@Component({
  selector: 'app-image-editor',
  imports: [DropZoneComponent, ToolHeaderComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatDividerModule, MatFormFieldModule, MatIconModule, MatInputModule, MatMenuModule,
    MatProgressBarModule, MatSliderModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { '(keydown)': 'key($event)', '(document:paste)': 'paste($event)', '(document:mousedown)': 'onDocDown($event)',
    },
  styleUrl: './image-editor.component.scss',
  templateUrl: './image-editor.component.html',
})
export class ImageEditorComponent implements OnDestroy {
  readonly ID_SIZES = ID_SIZES; readonly TOOLS = TOOLS; readonly CAPS = CAPS; readonly KEYS = KEYS; readonly ASPECTS = ASPECTS; readonly FILLS = FILLS; readonly FORMATS = FORMATS;
  readonly EYEDROPPER = EYEDROPPER; readonly BACKDROPS = BACKDROPS;
  readonly ADJ: { k: 'brightness' | 'contrast' | 'saturation'; label: string }[] = [
    { k: 'brightness', label: 'Brightness' }, { k: 'contrast', label: 'Contrast' }, { k: 'saturation', label: 'Saturation' },
  ];

  @ViewChild('cv') cv?: ElementRef<HTMLCanvasElement>;
  @ViewChild('ov') ov?: ElementRef<SVGSVGElement>;
  @ViewChild('view') view?: ElementRef<HTMLElement>;
  @ViewChild('ed') ed?: ElementRef<HTMLTextAreaElement>;
  @ViewChild('file') fileInput?: ElementRef<HTMLInputElement>;

  private host = inject(ElementRef<HTMLElement>);
  private cdr = inject(ChangeDetectorRef);

  base: HTMLCanvasElement | null = null;
  adjust: Adjust = { ...NO_ADJUST };
  marks: Mark[] = [];
  name = 'image';
  tool: Tool = 'select';
  selected: string | null = null;
  editing: TextMark | null = null;
  private editStart = '';
  zoom = 1; fit = true;
  pop: '' | 'style' | 'image' | 'save' | 'keys' = '';
  undoStack: Snap[] = []; redoStack: Snap[] = [];
  dirty = false; confirmClose = false;
  loading = false; error = '';
  private readonly clip = injectCopy(2000);
  readonly copied = this.clip.what;
  notice = '';
  crop: Box | null = null; aspect = 'free'; own: [number, number] = [4, 5];
  readonly shape = shape;
  idPhoto: IdSize | null = null;
  rw = 0; rh = 0; lockRatio = true;
  adjusting = false;
  saveName = 'image'; format = 'image/png'; quality = 90;
  stepStart = 0;
  prefs: Prefs = { color: '#e53935', hl: '#ffeb3b', redact: '#000000', redactStyle: 'box', stroke: 3, text: 20, step: 14, bold: true, bg: false };

  /** Background removal: progress while it runs (null = idle), and the touch-up brush. */
  cutPct: number | null = null;
  cutKeep = false; cutSize = 24;
  cutAt: [number, number] | null = null;
  private cutter = new CutoutClient();
  private cutRun = 0;
  /** Parts of each cut-out base image, so undo and redo bring back the right mask. */
  private cuts = new WeakMap<HTMLCanvasElement, Cut>();

  private drag: Drag | null = null;
  private raf = 0;
  private noticeTimer?: ReturnType<typeof setTimeout>;
  private replaceArmed = 0;
  private ro?: ResizeObserver;

  constructor() {
    inject(HandoffService).receive('/image-editor', h => { const f = h.file ?? h.files?.[0]; if (f) void this.openFile(f, true); });
    Object.assign(this.prefs, readJson(PREFS, {}));
  }

  ngOnDestroy() {
    this.cutter.stop();
    this.ro?.disconnect();
    cancelAnimationFrame(this.raf);
    clearTimeout(this.noticeTimer);
  }

  // ── Derived ────────────────────────────────────────────────────────────────

  get W() { return this.base?.width ?? 1; }
  get H() { return this.base?.height ?? 1; }
  /** Image pixels per "step" of thickness / size, so defaults look the same on any image size. */
  get unit() { return Math.max(0.5, Math.min(this.W, this.H) / 600); }
  get adjusted() { return isAdjusted(this.adjust); }
  get subtitle() { return `${this.name} · ${this.W} × ${this.H} px${this.dirty ? ' · edited' : ''}`; }
  get zoomPct() { return Math.round(this.zoom * 100); }
  get fmt() { return FORMATS.find(f => f.k === this.format)!; }
  get hs() { return 5 / this.zoom; }
  get pad() { return 3 / this.zoom; }
  get cropW() { return this.crop ? Math.round(this.crop[2] - this.crop[0]) : 0; }
  get cropH() { return this.crop ? Math.round(this.crop[3] - this.crop[1]) : 0; }
  get selMark() { return this.selected ? this.marks.find(m => m.id === this.selected) ?? null : null; }
  get summary() {
    const r = this.marks.filter(m => m.kind === 'redact').length, a = this.marks.length - r;
    const parts = [r ? `${r} redaction${r === 1 ? '' : 's'}` : '', a ? `${a} annotation${a === 1 ? '' : 's'}` : ''].filter(Boolean);
    if (!parts.length) return this.dirty ? 'Edited · not saved yet' : 'No changes yet';
    return parts.join(' · ') + (this.dirty ? ' · not saved yet' : '');
  }
  get optIcon() {
    const m = this.selMark;
    if (!m) return TOOLS.find(t => t.k === this.tool)!.icon;
    return TOOLS.find(t => t.k === m.kind)?.icon ?? 'draw';
  }
  get optTitle() {
    const m = this.selMark;
    if (!m) return TOOLS.find(t => t.k === this.tool)!.label;
    const names: Record<string, string> = { redact: 'redaction', arrow: 'arrow', rect: 'box', ellipse: 'ellipse', highlight: 'highlight', pen: 'drawing', text: 'text', step: 'step marker' };
    return 'Selected ' + names[m.kind];
  }
  get hintText() {
    if (this.notice) return this.notice;
    const m = this.selMark;
    if (m) return `Drag to move it · ${m.kind === 'text' ? 'double-click to change the words · ' : ''}drag a handle to resize · arrow keys nudge · Esc to deselect`;
    if (this.tool === 'redact' && this.prefs.redactStyle !== 'box') return HINTS.redact + ' · pixelate and blur suit faces; use a solid box for text';
    return HINTS[this.tool];
  }

  // ── Style ──────────────────────────────────────────────────────────────────

  private kindOf(k: string): StyleKind {
    return k === 'redact' ? 'redact' : k === 'highlight' ? 'highlight' : k === 'text' ? 'text' : k === 'step' ? 'step'
      : k === 'arrow' || k === 'rect' || k === 'ellipse' || k === 'pen' ? 'shape' : null;
  }
  get styleKind(): StyleKind { const m = this.selMark; return this.kindOf(m ? m.kind : this.tool); }
  get styleColor(): string {
    const m = this.selMark;
    if (m) return m.color;
    const k = this.styleKind;
    return k === 'redact' ? this.prefs.redact : k === 'highlight' ? this.prefs.hl : this.prefs.color;
  }
  get styleColors() { return this.styleKind === 'highlight' ? HL_COLORS : COLORS; }
  get styleRedact(): RedactStyle { const m = this.selMark; return m?.kind === 'redact' ? m.style ?? 'box' : this.prefs.redactStyle; }
  get styleBold() { const m = this.selMark; return m?.kind === 'text' ? m.bold : this.prefs.bold; }
  get styleBg() { const m = this.selMark; return m?.kind === 'text' ? m.bg : this.prefs.bg; }
  /** Slider value: thickness or size in "units". */
  get styleLevel() {
    const m = this.selMark, u = this.unit;
    if (m) return Math.max(1, Math.round((m.kind === 'text' || m.kind === 'step' ? m.size : 'width' in m ? m.width : 1) / u));
    const k = this.styleKind;
    return k === 'text' ? this.prefs.text : k === 'step' ? this.prefs.step : this.prefs.stroke;
  }
  get stylePx() { return Math.round(this.styleLevel * this.unit); }
  get styleLabel() {
    const k = this.styleKind;
    if (k === 'redact') return { box: 'Solid box', pixelate: 'Pixelate', blur: 'Blur' }[this.styleRedact];
    if (k === 'shape') return `Thickness ${this.styleLevel}`;
    if (k === 'text') return `${this.stylePx} px${this.styleBold ? ' · bold' : ''}`;
    if (k === 'step') return `Next: ${this.nextStep}`;
    return 'Colour';
  }
  maxStep() { return Math.max(0, ...this.marks.map(m => (m.kind === 'step' ? m.n : 0))); }
  get nextStep() { return Math.max(this.maxStep(), this.stepStart) - this.stepStart + 1; }

  setStyle(s: { color?: string; level?: number; bold?: boolean; bg?: boolean; style?: RedactStyle }) {
    const m = this.selMark, k = this.styleKind, u = this.unit;
    if (m) {
      this.checkpoint();
      if (s.color) m.color = s.color;
      if (s.level) {
        if (m.kind === 'text' || m.kind === 'step') m.size = s.level * u;
        else if ('width' in m) m.width = s.level * u;
      }
      if (m.kind === 'text') { if (s.bold !== undefined) m.bold = s.bold; if (s.bg !== undefined) m.bg = s.bg; }
      if (m.kind === 'redact' && s.style) m.style = s.style;
    }
    // New marks follow whatever was picked last.
    const p = this.prefs;
    if (s.color) { if (k === 'redact') p.redact = s.color; else if (k === 'highlight') p.hl = s.color; else p.color = s.color; }
    if (s.level) { if (k === 'text') p.text = s.level; else if (k === 'step') p.step = s.level; else p.stroke = s.level; }
    if (s.bold !== undefined) p.bold = s.bold;
    if (s.bg !== undefined) p.bg = s.bg;
    if (s.style) p.redactStyle = s.style;
    this.prefs = { ...p };
    writeJson(PREFS, this.prefs);
    this.draw();
  }

  async dropper() {
    if (!EYEDROPPER) return;
    try { const { sRGBHex } = await new EYEDROPPER().open(); this.setStyle({ color: sRGBHex }); this.cdr.detectChanges(); } catch { /* cancelled */ }
  }

  // ── Opening ────────────────────────────────────────────────────────────────

  picked(e: Event) {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (f) void this.openFile(f, true);
  }

  /** Replacing an edited image needs the same action twice within a few seconds. */
  private mayReplace(how: string) {
    if (!this.base || !this.dirty || Date.now() - this.replaceArmed < 5000) return true;
    this.replaceArmed = Date.now();
    this.flash(`Your edits aren't saved. ${how} again to replace this image anyway.`);
    return false;
  }

  async openFile(f: File, confirmed = false) {
    if (!confirmed && !this.mayReplace('Drop it')) return;
    if (!f.type.startsWith('image/') && !/\.(png|jpe?g|gif|webp|bmp|avif|svg|ico|hei[cf])$/i.test(f.name)) {
      this.error = `"${f.name}" isn't an image. Try a PNG, JPEG, WebP, GIF or BMP.`;
      return;
    }
    this.loading = true; this.error = '';
    try {
      const bmp = await loadImage(f);
      const c = canvas(bmp.width, bmp.height);
      c.getContext('2d')!.drawImage(bmp, 0, 0);
      bmp.close();
      this.load(c, f.name.replace(/\.[^.]+$/, '') || 'image');
    } catch {
      this.error = `Couldn't open "${f.name}". It may be damaged, or a kind of image the browser can't read. Save it as JPEG or PNG and try again.`;
    } finally {
      this.loading = false;
      this.cdr.detectChanges();
    }
  }

  example() { this.load(exampleImage(), 'sample-order-screen'); }

  private load(c: HTMLCanvasElement, name: string) {
    this.idPhoto = null; this.base = c; this.name = name; this.saveName = name + '-edited';
    this.marks = []; this.adjust = { ...NO_ADJUST }; this.undoStack = []; this.redoStack = [];
    this.selected = null; this.editing = null; this.tool = 'select'; this.crop = null; this.pop = '';
    this.dirty = false; this.confirmClose = false; this.stepStart = 0; this.error = '';
    this.cutPct = null; this.cutRun++;
    this.rw = c.width; this.rh = c.height;
    this.fit = true;
    this.cdr.detectChanges();
    this.watchView();
    this.fitView();
    this.view?.nativeElement.focus({ preventScroll: true });
  }

  close() {
    if (this.dirty && !this.confirmClose) { this.confirmClose = true; setTimeout(() => { this.confirmClose = false; this.cdr.detectChanges(); }, 4000); return; }
    this.cutPct = null; this.cutRun++;
    this.base = null; this.marks = []; this.undoStack = []; this.redoStack = []; this.dirty = false; this.confirmClose = false; this.pop = '';
    this.ro?.disconnect();
  }

  paste(e: ClipboardEvent) {
    const el = this.host.nativeElement as HTMLElement;
    if (!el.offsetParent) return;                                            // another tool is showing
    if ((e.target as HTMLElement).closest?.('input, textarea, [contenteditable]')) return;
    const item = [...(e.clipboardData?.items ?? [])].find(i => i.kind === 'file' && i.type.startsWith('image/'));
    const f = item?.getAsFile();
    if (!f) { if (!this.base) this.error = 'The clipboard has no image. Take a screenshot or copy an image first.'; return; }
    e.preventDefault();
    if (!this.mayReplace('Paste')) return;
    void this.openFile(new File([f], 'pasted-image.png', { type: f.type }), true);
  }

  // ── View ───────────────────────────────────────────────────────────────────

  private watchView() {
    this.ro?.disconnect();
    const v = this.view?.nativeElement;
    if (!v) return;
    this.ro = new ResizeObserver(() => { if (this.fit) { this.fitView(); this.cdr.detectChanges(); } });
    this.ro.observe(v);
  }

  fitView() {
    const v = this.view?.nativeElement;
    this.fit = true;
    if (!v || !this.base) return;
    const z = Math.min((v.clientWidth - 48) / this.W, (v.clientHeight - 48) / this.H, 1);
    this.zoom = Math.max(0.02, z);
    this.draw();
  }
  zoomBy(f: number) { this.fit = false; this.zoom = Math.min(8, Math.max(0.02, this.zoom * f)); }
  wheel(e: WheelEvent) {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    this.zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1);
  }

  /** Repaint on the next frame (the canvas is the image at full size; CSS scales it). */
  draw() {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => {
      const c = this.cv?.nativeElement;
      if (!c || !this.base) return;
      if (c.width !== this.W || c.height !== this.H) { c.width = this.W; c.height = this.H; }
      compose(c.getContext('2d')!, this.base, this.adjust, this.marks, this.editing?.id);
    });
  }

  // ── History ────────────────────────────────────────────────────────────────

  checkpoint() {
    if (!this.base) return;
    this.undoStack.push({ base: this.base, adjust: { ...this.adjust }, marks: this.marks.map(clone) });
    // Every brush stroke or crop keeps a full picture, so big photos get fewer steps.
    const kept = () => [...new Set(this.undoStack.map(s => s.base))].reduce((n, b) => n + b.width * b.height, 0);
    while (this.undoStack.length > 60 || (this.undoStack.length > 3 && kept() > 150e6)) this.undoStack.shift();
    this.redoStack = [];
    this.dirty = true;
  }
  private restore(s: Snap) {
    const resized = s.base.width !== this.W || s.base.height !== this.H;
    this.base = s.base; this.adjust = s.adjust; this.marks = s.marks;
    this.selected = null; this.editing = null;
    if (this.tool === 'cutout' && !this.cut) this.setTool('select');
    this.rw = this.W; this.rh = this.H;
    if (resized && this.fit) this.fitView(); else this.draw();
  }
  private snap(): Snap { return { base: this.base!, adjust: { ...this.adjust }, marks: this.marks.map(clone) }; }
  undo() { const s = this.undoStack.pop(); if (!s) return; this.redoStack.push(this.snap()); this.restore(s); this.dirty = true; }
  redo() { const s = this.redoStack.pop(); if (!s) return; this.undoStack.push(this.snap()); this.restore(s); this.dirty = true; }

  // ── Tools ──────────────────────────────────────────────────────────────────

  setTool(t: Tool) {
    if (this.editing) this.commitText();
    this.tool = t;
    this.selected = null;
    if (this.pop === 'style') this.pop = '';
    this.crop = t === 'crop' ? [0, 0, this.W, this.H] : null;
    if (t === 'crop') this.aspect = 'free';
    this.cutPct = null; this.cutAt = null; this.cutRun++;
    if (t === 'cutout' && !this.cut) void this.removeBackground();
    this.view?.nativeElement.focus({ preventScroll: true });
    this.draw();
  }

  toggle(p: 'style' | 'image' | 'save' | 'keys') {
    this.pop = this.pop === p ? '' : p;
    if (this.pop === 'image') { this.rw = this.W; this.rh = this.H; }
  }
  onDocDown(e: MouseEvent) {
    if (this.pop && !(e.target as HTMLElement).closest?.('.pop, .cdk-overlay-container')) this.pop = '';
  }

  flash(msg: string) {
    this.notice = msg;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => { this.notice = ''; this.cdr.detectChanges(); }, 5000);
  }

  deleteSelected() {
    if (!this.selected) return;
    this.checkpoint();
    this.marks = this.marks.filter(m => m.id !== this.selected);
    this.selected = null;
    this.draw();
    this.view?.nativeElement.focus({ preventScroll: true });
  }

  // ── Selection handles ──────────────────────────────────────────────────────

  get selBox(): Box | null { const m = this.selMark; return m && m !== this.editing ? bbox(m) : null; }
  get selHandles(): { k: string; x: number; y: number; cur: string }[] {
    const m = this.selMark;
    if (!m || m === this.editing) return [];
    if (m.kind === 'arrow') return [{ k: 'p1', x: m.x1, y: m.y1, cur: 'move' }, { k: 'p2', x: m.x2, y: m.y2, cur: 'move' }];
    const b = bbox(m), p = this.pad;
    if (m.kind === 'text' || m.kind === 'step' || m.kind === 'pen') return [{ k: 'se', x: b[2] + p, y: b[3] + p, cur: 'nwse-resize' }];
    return [
      { k: 'nw', x: b[0], y: b[1], cur: 'nwse-resize' }, { k: 'ne', x: b[2], y: b[1], cur: 'nesw-resize' },
      { k: 'sw', x: b[0], y: b[3], cur: 'nesw-resize' }, { k: 'se', x: b[2], y: b[3], cur: 'nwse-resize' },
    ];
  }
  get cropHandles(): { k: string; x: number; y: number; cur: string }[] {
    const c = this.crop;
    if (!c) return [];
    const mx = (c[0] + c[2]) / 2, my = (c[1] + c[3]) / 2;
    const corners = [
      { k: 'nw', x: c[0], y: c[1], cur: 'nwse-resize' }, { k: 'ne', x: c[2], y: c[1], cur: 'nesw-resize' },
      { k: 'sw', x: c[0], y: c[3], cur: 'nesw-resize' }, { k: 'se', x: c[2], y: c[3], cur: 'nwse-resize' },
    ];
    if (this.ratio) return corners;
    return [...corners, { k: 'n', x: mx, y: c[1], cur: 'ns-resize' }, { k: 's', x: mx, y: c[3], cur: 'ns-resize' },
      { k: 'w', x: c[0], y: my, cur: 'ew-resize' }, { k: 'e', x: c[2], y: my, cur: 'ew-resize' }];
  }

  // ── Pointer ────────────────────────────────────────────────────────────────

  private pt(e: PointerEvent | MouseEvent): [number, number] {
    const r = this.ov!.nativeElement.getBoundingClientRect();
    return [(e.clientX - r.left) / this.zoom, (e.clientY - r.top) / this.zoom];
  }
  private capture(e: PointerEvent) { try { this.ov?.nativeElement.setPointerCapture(e.pointerId); } catch { /* ignore */ } }

  down(e: PointerEvent) {
    if (e.button !== 0 || !this.base) return;
    if (this.editing) { this.commitText(); return; }
    this.view?.nativeElement.focus({ preventScroll: true });
    const t = e.target as Element;
    const [x, y] = this.pt(e);
    if (this.tool === 'cutout') {
      if (!this.cut) return;
      this.recut({});
      this.drag = { k: 'brush', lx: x, ly: y };
      this.capture(e);
      this.stroke(x, y);
      return;
    }
    if (this.tool === 'crop') { this.cropDown(t.getAttribute('data-crop'), x, y); this.capture(e); return; }

    const h = t.getAttribute('data-h');
    const sel = this.selMark;
    if (h && sel) { this.checkpoint(); this.drag = { k: 'handle', m: sel, orig: clone(sel), h }; this.capture(e); return; }

    const hit = hitTest(this.marks, x, y, 6 / this.zoom);
    if (this.tool === 'select' || (hit && hit === sel)) {
      this.selected = hit?.id ?? null;
      if (hit) { this.drag = { k: 'move', m: hit, lx: x, ly: y, moved: false }; this.capture(e); }
      return;
    }
    const u = this.unit, p = this.prefs;
    switch (this.tool) {
      case 'text': {
        e.preventDefault();
        if (hit?.kind === 'text') { this.startEdit(hit); return; }
        const size = p.text * u;
        const m: TextMark = { id: uid(), kind: 'text', x, y: y - size * 0.6, text: '', size, color: p.color, bold: p.bold, bg: p.bg };
        this.checkpoint();
        this.marks.push(m);
        this.startEdit(m, true);
        return;
      }
      case 'step': {
        this.checkpoint();
        const m: Mark = { id: uid(), kind: 'step', x, y, n: this.nextStep, size: p.step * u, color: p.color };
        this.marks.push(m);
        this.selected = null;
        this.draw();
        return;
      }
    }
    let m: Mark;
    if (this.tool === 'arrow') m = { id: uid(), kind: 'arrow', x1: x, y1: y, x2: x, y2: y, color: p.color, width: p.stroke * u };
    else if (this.tool === 'pen') m = { id: uid(), kind: 'pen', pts: [x, y], color: p.color, width: p.stroke * u };
    else {
      const kind = this.tool as 'rect' | 'ellipse' | 'highlight' | 'redact';
      const color = kind === 'redact' ? p.redact : kind === 'highlight' ? p.hl : p.color;
      m = { id: uid(), kind, x, y, w: 0, h: 0, color, width: p.stroke * u, ...(kind === 'redact' ? { style: p.redactStyle } : {}) };
    }
    this.checkpoint();
    this.marks.push(m);
    this.selected = null;
    this.drag = { k: 'new', m, sx: x, sy: y };
    this.capture(e);
  }

  move(e: PointerEvent) {
    const d = this.drag;
    if (this.tool === 'cutout') this.cutAt = this.pt(e);
    if (!d) return;
    let [x, y] = this.pt(e);
    if (d.k === 'brush') { this.stroke(x, y); return; }
    if (d.k === 'crop') { this.cropMove(d, x, y); return; }
    const m = d.m;
    if (d.k === 'move') {
      if (!d.moved) { if (Math.hypot(x - d.lx, y - d.ly) * this.zoom < 3) return; this.checkpoint(); d.moved = true; }
      moveMark(m, x - d.lx, y - d.ly);
      d.lx = x; d.ly = y;
    } else if (d.k === 'new') {
      if (m.kind === 'pen') { const p = m.pts; if (Math.hypot(x - p[p.length - 2], y - p[p.length - 1]) * this.zoom >= 1.5) p.push(x, y); }
      else if (m.kind === 'arrow') {
        if (e.shiftKey) [x, y] = this.snap45(m.x1, m.y1, x, y);
        m.x2 = x; m.y2 = y;
      } else if ('w' in m) this.boxTo(m, d.sx, d.sy, x, y, e.shiftKey && m.kind !== 'redact' && m.kind !== 'highlight');
    } else {
      const o = d.orig;
      if (m.kind === 'arrow' && o.kind === 'arrow') {
        const [ax, ay] = d.h === 'p1' ? [o.x2, o.y2] : [o.x1, o.y1];
        if (e.shiftKey) [x, y] = this.snap45(ax, ay, x, y);
        if (d.h === 'p1') { m.x1 = x; m.y1 = y; } else { m.x2 = x; m.y2 = y; }
      } else if ('w' in m && 'w' in o) {
        const ax = d.h.includes('w') ? o.x + o.w : o.x, ay = d.h.includes('n') ? o.y + o.h : o.y;
        this.boxTo(m, ax, ay, x, y, e.shiftKey && m.kind !== 'redact' && m.kind !== 'highlight');
      } else {
        const b = bbox(o), k = Math.max(0.1, (x - b[0]) / Math.max(1, b[2] - b[0]));
        if (m.kind === 'text' && o.kind === 'text') m.size = Math.max(4, o.size * k);
        else if (m.kind === 'step' && o.kind === 'step') { m.size = Math.max(4, o.size * k); m.x = b[0] + m.size; m.y = b[1] + m.size; }
        else if (m.kind === 'pen' && o.kind === 'pen') m.pts = o.pts.map((v, i) => (i % 2 ? b[1] + (v - b[1]) * k : b[0] + (v - b[0]) * k));
      }
    }
    this.draw();
  }

  up() {
    const d = this.drag;
    this.drag = null;
    if (!d || d.k === 'crop' || d.k === 'brush') return;
    if (d.k === 'new') {
      const m = d.m, b = bbox(m), tiny = 4 / this.zoom;
      const small = m.kind === 'arrow' ? Math.hypot(m.x2 - m.x1, m.y2 - m.y1) < tiny : m.kind === 'pen' ? false : b[2] - b[0] < tiny || b[3] - b[1] < tiny;
      if (small) {
        this.marks = this.marks.filter(k => k !== m);
        this.undoStack.pop();
        if (m.kind !== 'pen' && m.kind !== 'arrow') this.flash('Drag to draw it: press, move, then let go.');
      } else if (m.kind !== 'pen') this.selected = m.id;
    }
    this.draw();
  }

  dbl(e: MouseEvent) {
    const [x, y] = this.pt(e);
    const hit = hitTest(this.marks, x, y, 6 / this.zoom);
    if (hit?.kind === 'text') this.startEdit(hit);
  }

  private snap45(ax: number, ay: number, x: number, y: number): [number, number] {
    const a = Math.round(Math.atan2(y - ay, x - ax) / (Math.PI / 4)) * (Math.PI / 4), l = Math.hypot(x - ax, y - ay);
    return [ax + Math.cos(a) * l, ay + Math.sin(a) * l];
  }
  private boxTo(m: { x: number; y: number; w: number; h: number }, ax: number, ay: number, x: number, y: number, square: boolean) {
    let w = x - ax, h = y - ay;
    if (square) { const s = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * s; h = Math.sign(h || 1) * s; }
    m.x = Math.min(ax, ax + w); m.y = Math.min(ay, ay + h); m.w = Math.abs(w); m.h = Math.abs(h);
  }

  // ── Text editing ───────────────────────────────────────────────────────────

  private startEdit(m: TextMark, fresh = false) {
    this.selected = null;
    this.editing = m;
    this.editStart = fresh ? '\u0000' : m.text;
    if (!fresh) this.checkpoint();
    this.draw();
    this.cdr.detectChanges();
    setTimeout(() => { const el = this.ed?.nativeElement; if (el) { el.focus(); if (!fresh) el.select(); } });
  }
  edStyle(m: TextMark) {
    const z = this.zoom, pad = m.bg ? textSize(m).pad * z : 0;
    return {
      left: m.x * z + 'px', top: m.y * z + 'px', fontSize: m.size * z + 'px', lineHeight: LINE, fontFamily: FONT, fontWeight: m.bold ? '700' : '400', color: m.color,
      background: m.bg ? (m.color && this.onBg(m.color)) : 'transparent', boxShadow: m.bg ? `0 0 0 ${pad}px ${this.onBg(m.color)}` : 'none',
    };
  }
  private onBg(c: string) { const n = parseInt(c.slice(1, 7), 16); return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 150 ? '#1a1a1a' : '#ffffff'; }
  edInput(e: Event) { if (this.editing) this.editing.text = (e.target as HTMLTextAreaElement).value; }
  edKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      this.commitText();
      this.view?.nativeElement.focus({ preventScroll: true });
    }
  }
  commitText() {
    const m = this.editing;
    if (!m) return;
    this.editing = null;
    if (!m.text.trim()) {
      this.marks = this.marks.filter(k => k !== m);
      if (this.editStart === '\u0000') this.undoStack.pop();
    } else if (m.text === this.editStart) this.undoStack.pop();
    else this.selected = m.id;
    this.draw();
  }

  // ── Crop ───────────────────────────────────────────────────────────────────

  get ratio(): number | null {
    switch (this.aspect) {
      case 'orig': return this.W / this.H;
      case '1:1': return 1;
      case '4:3': return 4 / 3;
      case '16:9': return 16 / 9;
      case 'own': return this.own[0] / this.own[1];
      default: return this.idSize ? this.idSize.w / this.idSize.h : null;
    }
  }
  get idSize(): IdSize | undefined { return ID_SIZES.find(s => s.id === this.aspect); }
  /** The size of the last ID photo, while the picture still has that shape. */
  get idReady(): IdSize | null { const s = this.idPhoto; return s && Math.abs(this.W / this.H - s.w / s.h) < 0.01 ? s : null; }
  setAspect(a: string) {
    this.aspect = a;
    const r = this.ratio, c = this.crop;
    if (!r || !c) return;
    // Largest frame of that shape inside the image, centred on the current one.
    let w = this.W, h = w / r;
    if (h > this.H) { h = this.H; w = h * r; }
    const cx = Math.min(Math.max((c[0] + c[2]) / 2, w / 2), this.W - w / 2), cy = Math.min(Math.max((c[1] + c[3]) / 2, h / 2), this.H - h / 2);
    this.crop = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
  }
  setOwn(w: string, h: string) { if (+w > 0 && +h > 0) { this.own = [+w, +h]; this.setAspect('own'); } }
  private cropDown(mode: string | null, x: number, y: number) {
    const c = this.crop ?? [0, 0, this.W, this.H];
    this.drag = { k: 'crop', mode: mode ?? 'new', orig: [...c] as Box, sx: x, sy: y };
  }
  private cropMove(d: Extract<Drag, { k: 'crop' }>, x: number, y: number) {
    const W = this.W, H = this.H, o = d.orig, cl = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
    x = cl(x, 0, W); y = cl(y, 0, H);
    if (d.mode === 'move') {
      const dx = cl(x - d.sx, -o[0], W - o[2]), dy = cl(y - d.sy, -o[1], H - o[3]);
      this.crop = [o[0] + dx, o[1] + dy, o[2] + dx, o[3] + dy];
      return;
    }
    let ax: number, ay: number;
    if (d.mode === 'new') { ax = d.sx; ay = d.sy; }
    else if (d.mode.length === 1) {
      // Edge handle: move one side only.
      const c: Box = [...o] as Box;
      if (d.mode === 'n') c[1] = Math.min(y, o[3] - 1); if (d.mode === 's') c[3] = Math.max(y, o[1] + 1);
      if (d.mode === 'w') c[0] = Math.min(x, o[2] - 1); if (d.mode === 'e') c[2] = Math.max(x, o[0] + 1);
      const r = this.ratio;
      if (r) {
        // Keep the shape: the other two sides move along, evenly.
        const tall = d.mode === 'n' || d.mode === 's', mid = tall ? (o[0] + o[2]) / 2 : (o[1] + o[3]) / 2, max = 2 * Math.min(mid, (tall ? W : H) - mid);
        const long = tall ? c[3] - c[1] : c[2] - c[0], other = Math.min(max, tall ? long * r : long / r), side = tall ? other / r : other * r;
        if (tall) { c[0] = mid - other / 2; c[2] = mid + other / 2; if (d.mode === 'n') c[1] = c[3] - side; else c[3] = c[1] + side; }
        else { c[1] = mid - other / 2; c[3] = mid + other / 2; if (d.mode === 'w') c[0] = c[2] - side; else c[2] = c[0] + side; }
      }
      this.crop = c;
      return;
    } else { ax = d.mode.includes('w') ? o[2] : o[0]; ay = d.mode.includes('n') ? o[3] : o[1]; }
    let w = x - ax, h = y - ay;
    const r = this.ratio;
    if (r) {
      const sx = Math.sign(w || 1), sy = Math.sign(h || 1);
      if (Math.abs(w) / r > Math.abs(h)) h = sy * Math.abs(w) / r; else w = sx * Math.abs(h) * r;
      // Keep it inside the image.
      const maxW = sx > 0 ? W - ax : ax, maxH = sy > 0 ? H - ay : ay;
      const k = Math.min(1, maxW / Math.max(1e-6, Math.abs(w)), maxH / Math.max(1e-6, Math.abs(h)));
      w *= k; h *= k;
    }
    this.crop = [Math.min(ax, ax + w), Math.min(ay, ay + h), Math.max(ax, ax + w), Math.max(ay, ay + h)];
  }
  applyCrop() {
    const c = this.crop;
    if (!c || !this.base) return;
    const b: Box = [Math.round(c[0]), Math.round(c[1]), Math.round(c[2]), Math.round(c[3])], photo = this.idSize;
    if (b[2] - b[0] < 2 || b[3] - b[1] < 2) { this.flash('That area is too small to crop to.'); return; }
    if (!photo && b[0] === 0 && b[1] === 0 && b[2] === this.W && b[3] === this.H) { this.setTool('select'); return; }
    this.checkpoint();
    const keep = this.marks.filter(m => { const k = bbox(m); return k[2] > b[0] && k[0] < b[2] && k[3] > b[1] && k[1] < b[3]; });
    this.marks = mapMarks(keep, (x, y) => [x - b[0], y - b[1]]);
    this.geometry(c => { const kx = c.width / this.W, ky = c.height / this.H; return cropped(c, [b[0] * kx, b[1] * ky, b[2] * kx, b[3] * ky]); });
    if (photo) {
      const small = b[3] - b[1] < px(photo.h) * 0.7, sx = px(photo.w) / this.W, sy = px(photo.h) / this.H;
      this.marks = mapMarks(this.marks, (x, y) => [x * sx, y * sy], (sx + sy) / 2);
      this.geometry(k => resized(k, px(photo.w), px(photo.h)));
      this.idPhoto = photo; this.format = 'image/jpeg'; this.quality = 95;
      this.flash(small ? 'Done, but the original is small, so the print may look soft. Try a larger photo.' : `Now ${photo.label}, sharp enough to print. Press Save for one photo or a sheet of them.`);
    }
    this.afterGeometry();
    this.setTool('select');
  }

  // ── Image operations ───────────────────────────────────────────────────────

  /** Apply a shape change to the image, and to the parts behind a removed background. */
  private geometry(f: (c: HTMLCanvasElement) => HTMLCanvasElement) {
    const cut = this.cut, next = f(this.base!);
    if (cut) this.cuts.set(next, { src: f(cut.src), mask: f(cut.mask), bg: cut.bg });
    this.base = next;
  }
  private afterGeometry() {
    this.rw = this.W; this.rh = this.H;
    this.selected = null;
    if (this.fit) this.fitView(); else this.draw();
  }
  rotate(cw: boolean) {
    if (!this.base) return;
    this.checkpoint();
    const W = this.W, H = this.H;
    this.marks = mapMarks(this.marks, cw ? (x, y) => [H - y, x] : (x, y) => [y, W - x]);
    this.geometry(c => rotated(c, cw));
    this.afterGeometry();
  }
  flip(horizontal: boolean) {
    if (!this.base) return;
    this.checkpoint();
    const W = this.W, H = this.H;
    this.marks = mapMarks(this.marks, horizontal ? (x, y) => [W - x, y] : (x, y) => [x, H - y]);
    this.geometry(c => flipped(c, horizontal));
    this.afterGeometry();
  }
  sizeInput(which: 'w' | 'h', e: Event) {
    const v = Math.max(1, Math.round(Number((e.target as HTMLInputElement).value) || 1));
    if (which === 'w') { this.rw = v; if (this.lockRatio) this.rh = Math.max(1, Math.round(v * this.H / this.W)); }
    else { this.rh = v; if (this.lockRatio) this.rw = Math.max(1, Math.round(v * this.W / this.H)); }
  }
  scaleTo(p: number) { this.rw = Math.max(1, Math.round(this.W * p / 100)); this.rh = Math.max(1, Math.round(this.H * p / 100)); }
  applyResize() {
    if (!this.base || (this.rw === this.W && this.rh === this.H)) return;
    if (this.rw * this.rh > 16384 * 16384 / 4) { this.flash('That size is too large for the browser to handle.'); return; }
    this.checkpoint();
    const sx = this.rw / this.W, sy = this.rh / this.H;
    this.marks = mapMarks(this.marks, (x, y) => [x * sx, y * sy], (sx + sy) / 2);
    this.geometry(c => resized(c, this.rw, this.rh));
    this.afterGeometry();
    this.flash(`Resized to ${this.W} × ${this.H} px.`);
  }
  adjustInput(k: 'brightness' | 'contrast' | 'saturation', e: Event) {
    if (!this.adjusting) { this.checkpoint(); this.adjusting = true; }
    this.adjust = { ...this.adjust, [k]: Number((e.target as HTMLInputElement).value) };
    this.draw();
  }
  resetAdjust() { this.checkpoint(); this.adjust = { ...NO_ADJUST }; this.draw(); }

  // ── Background removal ─────────────────────────────────────────────────────

  get cut(): Cut | null { return (this.base && this.cuts.get(this.base)) ?? null; }
  get brushPx() { return this.cutSize * this.unit; }

  private async removeBackground() {
    const base = this.base!, run = this.cutRun;
    this.cutPct = 0;
    let cut: Cut | null = null, failed = false;
    try {
      cut = await this.cutter.run(base, p => { if (run === this.cutRun) { this.cutPct = p; this.cdr.detectChanges(); } });
    } catch { failed = true; }
    if (run !== this.cutRun || this.base !== base) return;                    // another tool or image was picked meanwhile
    this.cutPct = null;
    if (!cut) {
      this.setTool('select');
      this.flash(failed ? 'Background removal couldn\'t start. Check your connection and try again.' : 'No clear subject found. It works best with one main person, dish or object.');
    } else {
      this.checkpoint();
      this.swap(cut);
    }
    this.cdr.detectChanges();
  }

  private swap(cut: Cut) {
    const next = canvas(this.W, this.H);
    paintCut(next, cut);
    this.cuts.set(next, cut);
    this.base = next;
    this.draw();
  }
  /** Start a new undo step with its own copy of the mask. */
  recut(change: Partial<Cut>) {
    const c = this.cut;
    if (!c) return;
    this.checkpoint();
    this.swap({ ...c, mask: copyOf(c.mask), ...change });
  }
  private stroke(x: number, y: number) {
    const c = this.cut, d = this.drag;
    if (!c || d?.k !== 'brush') return;
    paintCut(this.base!, c, brush(c, this.cutKeep, this.brushPx, d.lx, d.ly, x, y));
    d.lx = x; d.ly = y;
    this.draw();
  }

  // ── Output ─────────────────────────────────────────────────────────────────

  private flat(type = 'image/png'): HTMLCanvasElement {
    const c = canvas(this.W, this.H);
    compose(c.getContext('2d')!, this.base!, this.adjust, this.marks);
    if (type !== 'image/jpeg') return c;
    const j = canvas(this.W, this.H), x = j.getContext('2d')!;
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, j.width, j.height); x.drawImage(c, 0, 0);
    return j;
  }

  async copy() {
    if (!this.base) return;
    if (this.editing) this.commitText();
    const png = new Promise<Blob>((ok, bad) => this.flat().toBlob(b => (b ? ok(b) : bad(new Error('encode'))), 'image/png'));
    if (await this.clip.copyImage(png)) this.flash('Copied. Paste it into a chat, email or ticket.');
    this.cdr.detectChanges();
  }

  save() {
    if (!this.base) return;
    if (this.editing) this.commitText();
    const f = this.fmt;
    this.flat(f.k).toBlob(b => {
      if (!b) { this.flash(`This browser can't save ${f.label}. Try PNG.`); this.cdr.detectChanges(); return; }
      const name = `${(this.saveName.trim() || 'image').replace(/\.(png|jpe?g|webp)$/i, '')}.${f.ext}`;
      saveBlob(b, name);
      this.dirty = false; this.pop = '';
      this.flash(`Saved ${name} (${formatBytes(b.size)}).`);
      this.cdr.detectChanges();
    }, f.k, this.quality / 100);
  }

  /** A 10 × 15 cm print full of the ID photo. */
  printSheet() {
    const s = this.idReady;
    if (!s) return;
    drawSheet(this.flat('image/jpeg'), s).toBlob(b => { if (b) saveBlob(b, `${this.saveName.trim() || 'photo'}-sheet.jpg`); this.pop = ''; this.flash('Saved the sheet. Print it on 10 × 15 cm (4 × 6 in) photo paper, without "Fit to page".'); this.cdr.detectChanges(); }, 'image/jpeg', 0.95);
  }
  async icons() {
    if (!this.base) return;
    const { zipSync } = await import('fflate');
    saveBlob(zipSync(await iconFiles(this.flat())), 'website-icons.zip', 'application/zip');
    this.pop = '';
    this.flash('Saved the icons, with a note on how to add them to your website.');
    this.cdr.detectChanges();
  }

  // ── Keyboard ───────────────────────────────────────────────────────────────

  key(e: KeyboardEvent) {
    if (!this.base) return;
    const typing = (e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]');
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && k === 's') { e.preventDefault(); this.toggle('save'); return; }
    if (e.key === 'Escape') {
      if (this.pop) { this.pop = ''; return; }
      if (this.tool === 'crop' || this.tool === 'cutout') { this.setTool('select'); return; }
      if (this.selected) { this.selected = null; return; }
      if (!typing) this.setTool('select');
      return;
    }
    if (typing) return;
    if (e.key === 'Enter' && this.tool === 'crop') { e.preventDefault(); this.applyCrop(); return; }
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); this.redo(); return; }
    if (mod && k === 'c' && !window.getSelection()?.toString()) { e.preventDefault(); void this.copy(); return; }
    if (mod && (k === '=' || k === '+')) { e.preventDefault(); this.zoomBy(1.25); return; }
    if (mod && k === '-') { e.preventDefault(); this.zoomBy(1 / 1.25); return; }
    if (mod && k === '0') { e.preventDefault(); this.fitView(); return; }
    if (mod || e.altKey) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.selected) { e.preventDefault(); this.deleteSelected(); return; }
    const nudge: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const sel = this.selMark;
    if (nudge[e.key] && sel) {
      e.preventDefault();
      this.checkpoint();
      const s = e.shiftKey ? 10 : 1;
      moveMark(sel, nudge[e.key][0] * s, nudge[e.key][1] * s);
      this.draw();
      return;
    }
    if (e.key === '?') { e.preventDefault(); this.toggle('keys'); return; }
    const t = TOOLS.find(x => x.key.toLowerCase() === k);
    if (t) { e.preventDefault(); this.setTool(t.k); }
  }
}
