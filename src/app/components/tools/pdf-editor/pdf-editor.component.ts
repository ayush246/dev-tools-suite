import { Component, ChangeDetectionStrategy, ChangeDetectorRef, ElementRef, OnDestroy, ViewChild, inject, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatSelectModule } from '@angular/material/select';
import { MatSliderModule } from '@angular/material/slider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import { HandoffService } from '../../../lib/handoff.service';
import {
  Box, FINDERS, HL_COLORS, INK_COLORS, InkMark, Mark, PageItem, Source, TextStyle, Tool, cloneMark, displaySize, findIn, rangeBoxes, total, uid,
} from './pdf-model';
import { FormChange, Pen, PdfPageComponent, PdfThumbComponent, Signature, getPage, getText } from './pdf-page.component';
import { SignPadComponent } from './sign-pad.component';
import { FormValue, buildPdf, imageToPdf, plan, samplePdf } from './pdf-export';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob, formatBytes } from '../../../lib/files';
import { PasswordAskComponent } from '../shared/password-ask.component';
import { readJson, writeJson } from '../../../lib/storage';
import { ClipboardService } from '../../../lib/clipboard.service';

GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

interface Snap { pages: PageItem[]; marks: Mark[] }
interface Prefs {
  text: { color: string; size: number } & Partial<Omit<TextStyle, 'color' | 'size'>>; draw: { color: string; width: number }; highlight: { color: string };
  erase?: { fill: string };
}
interface Hit { page: PageItem; n: number; text: string; boxes: Box[] }

const PREFS = 'app.pdf.prefs';
const FILLS = ['#ffffff', '#f5f5f5', '#fff8e1', '#000000'];
const GAP = 16;
const TEXT_KEYS = ['color', 'size', 'font', 'bold', 'italic', 'underline', 'align'] as const;
type StyleChange = Partial<TextStyle> & { width?: number; fill?: string };
/** Chrome / Edge only: a system colour picker that reads any pixel on screen. */
type EyeDropperCtor = new () => { open(): Promise<{ sRGBHex: string }> };
const EYEDROPPER = (globalThis as { EyeDropper?: EyeDropperCtor }).EyeDropper;
const TOOLS: { k: Tool; key: string; label: string; short: string; icon: string; gap?: boolean }[] = [
  { k: 'select', key: 'V', label: 'Select & move', short: 'Select', icon: 'arrow_selector_tool' },
  { k: 'text', key: 'T', label: 'Add text', short: 'Add text', icon: 'title', gap: true },
  { k: 'edit', key: 'X', label: 'Edit existing text', short: 'Edit text', icon: 'edit_note' },
  { k: 'erase', key: 'E', label: 'Erase (white-out)', short: 'Erase', icon: 'ink_eraser' },
  { k: 'highlight', key: 'H', label: 'Highlight', short: 'Highlight', icon: 'ink_highlighter', gap: true },
  { k: 'draw', key: 'D', label: 'Draw', short: 'Draw', icon: 'edit' },
  { k: 'sign', key: 'S', label: 'Sign', short: 'Sign', icon: 'signature' },
  { k: 'redact', key: 'R', label: 'Redact', short: 'Redact', icon: 'visibility_off', gap: true },
];
/** What the start screen says the editor can do. */
const CAPS = [
  { icon: 'signature', title: 'Fill in and sign', text: 'Type straight into form fields and add a drawn signature.' },
  { icon: 'edit_note', title: 'Change existing text', text: 'Retype a line in a matching font, or white-out anything.' },
  { icon: 'title', title: 'Add text and mark up', text: 'Add text, highlight lines, draw freehand.' },
  { icon: 'visibility_off', title: 'Redact for real', text: 'Black out names, emails or phone numbers. The text underneath is removed.' },
  { icon: 'library_books', title: 'Organise pages', text: 'Combine files, reorder, rotate, delete or extract pages.' },
  { icon: 'key', title: 'Add or remove a password', text: 'Open a locked PDF with its password, and save it with or without one.' },
  { icon: 'verified_user', title: 'Stays on your computer', text: 'Everything happens in this browser tab. Nothing is uploaded.' },
];
const KEYS: { title: string; rows: [string, string][] }[] = [
  { title: 'Tools', rows: [...TOOLS.map(t => [t.key, t.label] as [string, string]), ['M', 'Match the look of text on the page']] },
  { title: 'Editing', rows: [['Ctrl Z', 'Undo'], ['Ctrl Shift Z', 'Redo'], ['Delete', 'Remove the selected item'], ['Ctrl Enter', 'Finish typing text'], ['Esc', 'Cancel, deselect, back to Select']] },
  { title: 'View and file', rows: [['Ctrl + / −', 'Zoom in / out'], ['Ctrl 0', 'Fit to width'], ['Ctrl F', 'Find & redact'], ['Ctrl S', 'Save a copy'], ['?', 'Show this list']] },
];
const HINTS: Record<Tool, string> = {
  select: 'Click something you added to select it, then drag to move it · double-click your text to change it',
  text: 'Click where the text should go · Enter adds a line · Ctrl+Enter or click away to finish',
  edit: 'Click a line of the PDF\'s own text to retype it in a matching font',
  erase: 'Click a word, swipe across a line or drag a box to blank it out · for private text use Redact',
  highlight: 'Click a word, swipe across a line, or drag a box',
  draw: 'Draw freehand · quick strokes in a row stay together as one drawing',
  sign: 'Click where your signature goes · drag its corner to resize',
  redact: 'Click a word, swipe across a line or drag a box · Find & redact catches every email or phone number',
};

@Component({
  selector: 'app-pdf-editor',
  imports: [PasswordAskComponent, ToolHeaderComponent, PdfPageComponent, PdfThumbComponent, SignPadComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatDividerModule,
    MatFormFieldModule, MatIconModule, MatInputModule, MatMenuModule, MatSelectModule, MatSliderModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { '(keydown)': 'key($event)', '(document:mousedown)': 'onDocDown($event)', '(dragover)': 'dragOver($event)', '(dragleave)': 'dragging = false', '(drop)': 'drop($event)' },
  styleUrl: './pdf-editor.component.scss',
  templateUrl: './pdf-editor.component.html',
})
export class PdfEditorComponent implements OnDestroy {
  private readonly clipboard = inject(ClipboardService);
  readonly EYEDROPPER = EYEDROPPER;
  readonly ALIGNS: { k: TextStyle['align']; label: string; icon: string }[] = [
    { k: 'left', label: 'Align left', icon: 'format_align_left' }, { k: 'center', label: 'Centre', icon: 'format_align_center' }, { k: 'right', label: 'Align right', icon: 'format_align_right' },
  ];
  readonly MATCH_HINT = 'Click any text on the page to copy its font, size and colour · Esc cancels';
  readonly CAPS = CAPS; readonly KEYS = KEYS;
  readonly TOOLS = TOOLS; readonly HINTS = HINTS; readonly FILLS = FILLS; readonly FINDERS = FINDERS; readonly total = total;
  readonly EMPTY: Mark[] = []; readonly EMPTY_BOX: Box[] = [];

  @ViewChild('file') fileInput!: ElementRef<HTMLInputElement>;
  @ViewChild('view') view?: ElementRef<HTMLDivElement>;
  private cdr = inject(ChangeDetectorRef);

  sources = new Map<string, Source>();
  pages: PageItem[] = [];
  marks: Mark[] = [];
  byPage = new Map<string, Mark[]>();
  form = new Map<string, string | boolean>();
  fileName = '';
  loading = false;
  error = '';
  dragging = false;

  tool: Tool = 'select';
  selected: string | null = null;
  prefs: Prefs = { text: { color: INK_COLORS[0], size: 14 }, draw: { color: INK_COLORS[1], width: 2 }, highlight: { color: HL_COLORS[0] } };
  signature: Signature | null = null;
  showPad = false;
  pop: '' | 'style' | 'find' | 'save' | 'keys' = '';
  /** Put on the saved copy; '' for none. */
  password = ''; showPassword = false; hadPassword = false;
  private readonly asker = viewChild.required(PasswordAskComponent);

  zoom = 1.2;
  fit = true;
  current = 0;
  private tops: number[] = [];

  undoStack: Snap[] = [];
  redoStack: Snap[] = [];
  dirty = false;
  confirmClose = false;

  railSel = new Set<string>();
  private lastClick = 0;
  railDragId = '';
  dropAt = -1;

  finder = '';
  query = '';
  hits: Hit[] = [];
  foundByPage = new Map<string, Box[]>();
  findStatus = '';
  noText = 0;
  private findRun = 0;
  private findTimer?: ReturnType<typeof setTimeout>;

  saveName = '';
  keepForm = true;
  stripMeta = true;
  burnErase = false;
  notice = '';
  private noticeTimer?: ReturnType<typeof setTimeout>;
  saving = false;
  saveProgress = '';
  saveNotes: string[] = [];
  saveError = '';

  private ro?: ResizeObserver;
  private closeTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    Object.assign(this.prefs, readJson(PREFS, {}));
    this.updatePen();
    inject(HandoffService).receive('/pdf-editor', h => {
      const files = h.files ?? (h.file ? [h.file] : []);
      if (files.length) void this.open(files, false);
    });
  }

  ngOnDestroy() {
    this.ro?.disconnect();
    for (const s of this.sources.values()) void s.doc.destroy();
  }

  // ── Opening ────────────────────────────────────────────────────────────────

  openPicker(append: boolean) {
    this.fileInput.nativeElement.dataset['append'] = append ? '1' : '';
    this.fileInput.nativeElement.click();
  }

  picked(e: Event) {
    const input = e.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length) void this.open(files, input.dataset['append'] === '1');
  }

  async example() {
    const bytes = await samplePdf();
    await this.open([new File([bytes as Uint8Array<ArrayBuffer>], 'sample-order.pdf', { type: 'application/pdf' })], false);
  }

  /** The bytes without a password, after asking for it when there is one. Null when the person cancels. */
  private async unlocked(name: string, bytes: Uint8Array): Promise<Uint8Array | null> {
    let first: 'locked' | 'owner' = 'locked';
    try {
      const doc = await getDocument({ data: bytes.slice(), isEvalSupported: false }).promise, meta = await doc.getMetadata().catch(() => null);
      await doc.destroy();
      if (!(meta?.info as { EncryptFilterName?: string } | undefined)?.EncryptFilterName) return bytes;
      first = 'owner';
    } catch (e) { if ((e as Error).name !== 'PasswordException') throw e; }
    const { unlockPdf, unlockWith } = await import('../shared/pdf-lock');
    if (first === 'owner') { const free = await unlockPdf(bytes, ''); if (free !== 'wrong' && free.mayChange) return free.bytes; }
    const got = await unlockWith(why => { this.cdr.detectChanges(); return this.asker().ask(name, why); }, bytes, first, true);
    if (got) this.hadPassword = true;
    return got?.bytes ?? null;
  }

  async open(files: File[], append: boolean, at = -1) {
    this.error = '';
    this.loading = true;
    if (!append) this.reset();
    const added: PageItem[] = [];
    const problems: string[] = [];
    for (const f of files) {
      try {
        const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
        if (!isPdf && !f.type.startsWith('image/')) { problems.push(`${f.name} isn't a PDF or an image.`); continue; }
        const bytes = isPdf ? await this.unlocked(f.name, new Uint8Array(await f.arrayBuffer())) : await imageToPdf(f);
        if (!bytes) continue;
        added.push(...(await this.addSource(f.name, bytes)));
      } catch (e) {
        problems.push(`${f.name} couldn't be opened: ${(e as Error).message}`);
      }
    }
    this.loading = false;
    if (added.length) {
      if (this.pages.length) this.checkpoint();
      const i = at < 0 ? this.pages.length : at;
      this.pages = [...this.pages.slice(0, i), ...added, ...this.pages.slice(i)];
      if (!this.fileName) {
        this.fileName = files[0].name;
        this.saveName = files[0].name.replace(/\.[^.]+$/, '') + '-edited.pdf';
        this.dirty = false;
        // Focus the document so tool shortcuts (V, T, X, E…) work straight away.
        setTimeout(() => { this.watchView(); if (!document.activeElement || document.activeElement === document.body) this.view?.nativeElement.focus({ preventScroll: true }); });
      }
      this.relayout();
    }
    if (problems.length) {
      this.error = problems.join(' ');
      if (this.pages.length) alert(this.error);
    }
    this.cdr.detectChanges();
  }

  private async addSource(name: string, bytes: Uint8Array): Promise<PageItem[]> {
    const doc = await getDocument({
      data: bytes.slice(), standardFontDataUrl: '/pdfjs/standard_fonts/', cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, isEvalSupported: false,
    }).promise;
    const meta = await doc.getMetadata().catch(() => null);
    const info = (meta?.info ?? {}) as { IsAcroFormPresent?: boolean };
    const id = uid();
    this.sources.set(id, { id, name, bytes, doc, hasForm: !!info.IsAcroFormPresent });
    const items: PageItem[] = [];
    for (let i = 0; i < doc.numPages; i++) {
      const p = await getPage(doc, i);
      items.push({ id: uid(), src: id, index: i, base: p.rotate % 360, rot: 0, view: p.view as [number, number, number, number] });
    }
    return items;
  }

  private reset() {
    for (const s of this.sources.values()) void s.doc.destroy();
    this.sources = new Map();
    this.pages = []; this.marks = []; this.byPage = new Map(); this.form = new Map();
    this.undoStack = []; this.redoStack = []; this.dirty = false;
    this.selected = null; this.railSel = new Set(); this.fileName = ''; this.pop = '';
    this.hits = []; this.foundByPage = new Map(); this.saveNotes = []; this.saveError = '';
    this.password = ''; this.hadPassword = false;
    this.current = 0; this.fit = true; this.tool = 'select'; this.updatePen();
    this.ro?.disconnect();
  }

  close() {
    if (this.dirty && !this.confirmClose) {
      this.confirmClose = true;
      clearTimeout(this.closeTimer);
      this.closeTimer = setTimeout(() => { this.confirmClose = false; this.cdr.detectChanges(); }, 4000);
      return;
    }
    this.confirmClose = false;
    this.reset();
  }

  get subtitle() {
    const n = this.sources.size;
    const size = [...this.sources.values()].reduce((a, s) => a + s.bytes.length, 0);
    return `${this.fileName}${n > 1 ? ` + ${n - 1} more` : ''} · ${this.pages.length} page${this.pages.length === 1 ? '' : 's'} · ${formatBytes(size)}${this.dirty ? ' · edited' : ''}`;
  }

  // ── Drag and drop of files ────────────────────────────────────────────────

  dragOver(e: DragEvent) {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    this.dragging = true;
  }

  drop(e: DragEvent) {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    this.dragging = false;
    const files = [...e.dataTransfer.files];
    if (files.length) void this.open(files, this.pages.length > 0, this.dropAt);
    this.dropAt = -1;
  }

  // ── View, zoom, scrolling ─────────────────────────────────────────────────

  private watchView() {
    const v = this.view?.nativeElement;
    if (!v) return;
    this.ro?.disconnect();
    this.ro = new ResizeObserver(() => { if (this.fit) { this.fitWidth(); this.cdr.detectChanges(); } });
    this.ro.observe(v);
  }

  fitWidth() {
    const v = this.view?.nativeElement;
    this.fit = true;
    if (!v || !this.pages.length) return;
    const widest = Math.max(...this.pages.map(p => displaySize(p)[0]));
    this.setZoom(Math.max(0.3, Math.min(1.6, (v.clientWidth - 64) / widest)), true);
  }

  zoomBy(k: number) { this.setZoom(Math.max(0.25, Math.min(6, this.zoom * k)), false); }

  private setZoom(z: number, fit: boolean) {
    const v = this.view?.nativeElement;
    // Keep the same spot in the document under the middle of the view (or stay at the top).
    const top = !v || v.scrollTop < 4;
    const ratio = v && v.scrollHeight ? (v.scrollTop + v.clientHeight / 2) / v.scrollHeight : 0;
    this.zoom = z;
    this.fit = fit;
    this.layout();
    if (v && !top) setTimeout(() => { v.scrollTop = ratio * v.scrollHeight - v.clientHeight / 2; });
  }

  /** After pages change: re-fit when fitting to width, else just recompute positions. */
  private relayout() { if (this.fit && this.view) this.fitWidth(); else this.layout(); }

  private layout() {
    let y = 24;
    this.tops = this.pages.map(p => { const t = y; y += Math.round(displaySize(p)[1] * this.zoom) + GAP; return t; });
  }

  onScroll() {
    const v = this.view!.nativeElement;
    const mid = v.scrollTop + v.clientHeight / 3;
    let i = 0;
    while (i + 1 < this.tops.length && this.tops[i + 1] <= mid) i++;
    this.current = i;
  }

  wheel(e: WheelEvent) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    this.zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1);
  }

  goTo(p: PageItem) {
    const i = this.pages.indexOf(p);
    const v = this.view?.nativeElement;
    if (i < 0 || !v) return;
    v.scrollTo({ top: this.tops[i] - 12, behavior: 'smooth' });
  }

  thumbH(p: PageItem) { const [w, h] = displaySize(p); return Math.round((96 * h) / w); }

  // ── Tools and style ────────────────────────────────────────────────────────

  setTool(t: Tool) {
    this.tool = t;
    this.matching = false;
    this.updatePen();
    this.selected = null;
    if (this.pop === 'style') this.pop = '';
    if (t === 'sign' && !this.signature) this.showPad = true;
  }

  private get selMark() { return this.selected ? this.marks.find(m => m.id === this.selected) ?? null : null; }
  get selMarkPublic() { return this.selMark; }

  /** What the style button edits: the selected mark, else the active tool. */
  get styleKind(): 'text' | 'draw' | 'highlight' | 'sign' | 'erase' | null {
    const m = this.selMark;
    if (m) return m.kind === 'text' ? 'text' : m.kind === 'ink' ? (m.sign ? 'sign' : 'draw') : m.kind === 'highlight' || m.kind === 'erase' ? m.kind : null;
    if (this.tool === 'edit') return 'text';
    return this.tool === 'text' || this.tool === 'draw' || this.tool === 'highlight' || this.tool === 'sign' || this.tool === 'erase' ? this.tool : null;
  }
  get styleColor() {
    const m = this.selMark;
    if (m) return m.color;
    const k = this.styleKind;
    if (k === 'erase') return this.prefs.erase?.fill ?? 'auto';
    return k === 'text' ? this.prefs.text.color : k === 'draw' ? this.prefs.draw.color : this.prefs.highlight.color;
  }
  /** The text look being edited: the selected text mark, else the Add text defaults. */
  get txt(): Partial<TextStyle> { const m = this.selMark; return m?.kind === 'text' ? m : this.prefs.text; }
  get styleSize() {
    const m = this.selMark;
    if (m?.kind === 'text') return m.size;
    if (m?.kind === 'ink') return Math.round(m.width * 2) / 2;
    return this.styleKind === 'text' ? this.prefs.text.size : this.prefs.draw.width;
  }
  get styleColors() { return this.styleKind === 'highlight' ? HL_COLORS : INK_COLORS; }
  get styleLabel() {
    const k = this.styleKind;
    if (k === 'erase') return this.styleColor === 'auto' ? 'Fill: match page' : 'Fill colour';
    if (k === 'text') return `${{ sans: 'Sans', serif: 'Serif', mono: 'Mono' }[this.txt.font ?? 'sans']} · ${this.styleSize} pt`;
    return k === 'sign' ? 'Signature' : k === 'draw' ? `${this.styleSize} pt line` : k === 'highlight' ? 'Colour' : '';
  }
  get styleTip() {
    const k = this.styleKind;
    return k === 'text' ? 'Font, colour, size, bold / italic / underline, alignment, and match text on the page'
      : k === 'erase' ? 'What colour erased areas are filled with' : k === 'sign' ? 'Draw a new signature' : k === 'draw' ? 'Pen colour and line width' : 'Highlighter colour';
  }

  // ── The options row: what is active and what to do next ─────────────────

  private static readonly KIND: Record<string, [string, string]> = {
    text: ['title', 'Selected text'], highlight: ['ink_highlighter', 'Selected highlight'], redact: ['visibility_off', 'Selected redaction'],
    erase: ['ink_eraser', 'Selected erased area'], ink: ['edit', 'Selected drawing'], sign: ['signature', 'Selected signature'],
  };
  private get selKind() { const m = this.selMark; return m ? (m.kind === 'ink' && m.sign ? 'sign' : m.kind) : ''; }
  get optIcon() { return this.selMark ? PdfEditorComponent.KIND[this.selKind][0] : TOOLS.find(t => t.k === this.tool)!.icon; }
  get optTitle() { return this.selMark ? PdfEditorComponent.KIND[this.selKind][1] : TOOLS.find(t => t.k === this.tool)!.label; }
  get hasForm() { return [...this.sources.values()].some(s => s.hasForm); }
  get hintText() {
    if (this.notice) return this.notice;
    if (this.matching) return this.MATCH_HINT;
    const m = this.selMark;
    if (m) {
      const how = m.kind === 'text' ? 'double-click to change the words' : 'drag the corner handle to resize';
      return `Drag to move it · ${how} · Esc to deselect`;
    }
    if (this.tool === 'select' && this.hasForm) return 'Click a form field to type in it · ' + HINTS.select;
    return HINTS[this.tool];
  }

  deleteSelected() {
    if (!this.selected) return;
    this.checkpoint();
    this.removeMark(this.selected);
    this.view?.nativeElement.focus({ preventScroll: true });
  }

  get zoomPct() { return Math.round((this.zoom / (4 / 3)) * 100); }

  /** Defaults handed to pages for new marks (a stable object, rebuilt on change). */
  pen: Pen = { color: INK_COLORS[0], size: 14, width: 2, fill: 'auto', font: 'sans', bold: false, italic: false, underline: false, align: 'left' };
  private updatePen() {
    const t = this.tool;
    const color = t === 'text' ? this.prefs.text.color : t === 'highlight' ? this.prefs.highlight.color : this.prefs.draw.color;
    this.pen = { color, size: this.prefs.text.size, width: this.prefs.draw.width, fill: this.prefs.erase?.fill ?? 'auto',
      font: this.prefs.text.font ?? 'sans', bold: !!this.prefs.text.bold, italic: !!this.prefs.text.italic, underline: !!this.prefs.text.underline,
      align: this.prefs.text.align ?? 'left' };
  }

  setStyle(s: StyleChange, kind = this.styleKind) {
    const text = TEXT_KEYS.filter(key => s[key] !== undefined && s[key] !== '' && s[key] !== 0).map(key => [key, s[key]]);
    const m = this.selMark;
    if (m) {
      this.checkpoint();
      if (s.color) m.color = s.color;
      if (s.fill && s.fill !== 'auto' && m.kind === 'erase') m.color = s.fill;
      if (m.kind === 'text') Object.assign(m, Object.fromEntries(text));
      if (s.width && m.kind === 'ink') m.width = s.width;
      return;
    }
    const k = kind;
    if (k === 'erase' && s.fill) this.prefs.erase = { fill: s.fill };
    if (k === 'text') Object.assign(this.prefs.text, Object.fromEntries(text));
    if (k === 'draw') Object.assign(this.prefs.draw, s.color ? { color: s.color } : {}, s.width ? { width: s.width } : {});
    if (k === 'highlight' && s.color) this.prefs.highlight.color = s.color;
    this.prefs = { ...this.prefs };
    this.updatePen();
    writeJson(PREFS, this.prefs);
  }

  sizeInput(e: Event) {
    const el = e.target as HTMLInputElement;
    const v = Math.round(Math.min(200, Math.max(4, Number(el.value) || this.styleSize)) * 2) / 2;
    el.value = String(v);
    this.setStyle({ size: v });
  }

  /** Screen colour picker (Chrome / Edge), for the text / line colour or the erase fill. */
  async dropper(what: 'color' | 'fill') {
    if (!EYEDROPPER) return;
    try {
      const { sRGBHex } = await new EYEDROPPER().open();
      this.setStyle(what === 'fill' ? { fill: sRGBHex } : { color: sRGBHex });
      this.cdr.detectChanges();
    } catch { /* cancelled */ }
  }

  // ── Match text: copy the look of text on the page ──────────────────────────

  matching = false;
  startMatch() {
    this.pop = '';
    this.matching = !this.matching;
    this.view?.nativeElement.focus({ preventScroll: true });
  }

  onMatched(s: Partial<TextStyle>) {
    this.matching = false;
    const m = this.selMark;
    if (m?.kind !== 'text') {
      if (this.tool !== 'text' && this.tool !== 'edit') this.setTool('text');
      // Underline is never read from the page; keep the user's choice for new text.
      delete s.underline;
    }
    this.setStyle(s, 'text');
    const face = { sans: 'Sans', serif: 'Serif', mono: 'Mono' }[s.font ?? 'sans'];
    const look = [face, s.bold && 'bold', s.italic && 'italic', `${s.size} pt`].filter(Boolean).join(' · ');
    this.flash(m?.kind === 'text' ? `Matched: ${look}` : `Matched: ${look} · click where the new text should go`);
  }

  flash(msg: string) {
    this.notice = msg;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => { this.notice = ''; this.cdr.detectChanges(); }, 5000);
  }

  useSignature(s: Signature) {
    this.signature = s;
    this.showPad = false;
    this.tool = 'sign';
  }

  toggle(p: 'style' | 'find' | 'save' | 'keys') {
    this.pop = this.pop === p ? '' : p;
    if (this.pop === 'save') { this.saveNotes = []; this.saveError = ''; }
    if (this.pop === 'find') setTimeout(() => (document.querySelector('app-pdf-editor .pop input.q') as HTMLInputElement | null)?.focus());
  }

  onDocDown(e: MouseEvent) {
    // Clicks in a Material overlay (the Find popover's select panel) belong to the open popover.
    if (this.pop && !(e.target as HTMLElement).closest?.('.pop, .cdk-overlay-container')) this.pop = '';
  }

  // ── Marks and history ──────────────────────────────────────────────────────

  private snap(): Snap { return { pages: this.pages.map(p => ({ ...p })), marks: this.marks.map(cloneMark) }; }

  checkpoint() {
    this.undoStack.push(this.snap());
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
    this.dirty = true;
  }

  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push(this.snap());
    this.restore(s);
  }

  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push(this.snap());
    this.restore(s);
  }

  private restore(s: Snap) {
    // Keep page objects whose content didn't change so their canvases aren't re-rendered.
    const old = new Map(this.pages.map(p => [p.id, p]));
    this.pages = s.pages.map(p => { const o = old.get(p.id); return o && o.rot === p.rot ? o : p; });
    this.marks = s.marks;
    this.selected = null;
    this.reindex();
    this.relayout();
  }

  private reindex() {
    const m = new Map<string, Mark[]>();
    for (const k of this.marks) (m.get(k.page) ?? m.set(k.page, []).get(k.page)!).push(k);
    this.byPage = m;
  }

  get markSummary() {
    if (!this.marks.length) return '';
    const r = this.marks.filter(m => m.kind === 'redact').length;
    const x = this.marks.filter(m => m.kind === 'erase').length;
    const n = this.marks.length - r - x;
    return [n ? `${n} edit${n === 1 ? '' : 's'}` : '', x ? `${x} erased` : '', r ? `${r} redaction${r === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
  }

  onAdd(ms: Mark[]) {
    this.checkpoint();
    this.marks.push(...ms);
    this.reindex();
  }

  onAppend(a: { id: string; stroke: number[] }) {
    const m = this.marks.find(k => k.id === a.id) as InkMark | undefined;
    if (!m) return;
    this.checkpoint();
    m.strokes = [...m.strokes, a.stroke];
  }

  removeMark(id: string) {
    this.marks = this.marks.filter(m => m.id !== id);
    if (this.selected === id) this.selected = null;
    this.reindex();
  }

  onForm(c: FormChange) {
    this.form.set(c.key, c.value);
    this.dirty = true;
    const src = this.sources.get(c.key.split('|')[0]);
    if (!src) return;
    for (const [id, value] of c.storage) src.doc.annotationStorage.setValue(id, { value });
  }

  // ── Pages ──────────────────────────────────────────────────────────────────

  rotatePages(ids: string[]) {
    this.checkpoint();
    const set = new Set(ids);
    this.pages = this.pages.map(p => (set.has(p.id) ? { ...p, rot: (p.rot + 90) % 360 } : p));
    this.relayout();
  }

  deletePages(ids: string[]) {
    const set = new Set(ids);
    if (this.pages.every(p => set.has(p.id))) { alert('A PDF needs at least one page. Use Close to start over.'); return; }
    this.checkpoint();
    this.pages = this.pages.filter(p => !set.has(p.id));
    this.marks = this.marks.filter(m => !set.has(m.page));
    this.railSel = new Set();
    this.reindex();
    this.relayout();
    this.current = Math.min(this.current, this.pages.length - 1);
  }

  thumbClick(e: MouseEvent, i: number) {
    const id = this.pages[i].id;
    if (e.shiftKey) {
      const [a, b] = [Math.min(this.lastClick, i), Math.max(this.lastClick, i)];
      this.railSel = new Set(this.pages.slice(a, b + 1).map(p => p.id));
    } else if (e.ctrlKey || e.metaKey) {
      const s = new Set(this.railSel.size ? this.railSel : [this.pages[this.current].id]);
      s.has(id) ? s.delete(id) : s.add(id);
      this.railSel = s;
    } else {
      this.railSel = new Set([id]);
      this.goTo(this.pages[i]);
    }
    this.lastClick = i;
  }

  thumbDrag(e: DragEvent, p: PageItem) {
    this.railDragId = p.id;
    e.dataTransfer?.setData('text/x-app-page', p.id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  }

  railOver(e: DragEvent) {
    const files = e.dataTransfer?.types.includes('Files');
    if (!this.railDragId && !files) return;
    e.preventDefault();
    const ths = [...(e.currentTarget as HTMLElement).querySelectorAll('.th')] as HTMLElement[];
    let at = ths.length;
    for (let i = 0; i < ths.length; i++) {
      const r = ths[i].getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) { at = i; break; }
    }
    this.dropAt = at;
  }

  railDrop(e: DragEvent) {
    if (!this.railDragId) return; // files fall through to the host handler, which uses dropAt
    e.preventDefault();
    e.stopPropagation();
    const moving = this.railSel.has(this.railDragId) && this.railSel.size > 1 ? this.pages.filter(p => this.railSel.has(p.id)) : this.pages.filter(p => p.id === this.railDragId);
    const at = this.dropAt;
    this.railDragId = '';
    this.dropAt = -1;
    const before = this.pages.slice(0, at).filter(p => !moving.includes(p));
    const after = this.pages.slice(at).filter(p => !moving.includes(p));
    const next = [...before, ...moving, ...after];
    if (next.every((p, i) => p === this.pages[i])) return;
    this.checkpoint();
    this.pages = next;
    this.layout();
  }

  // ── Find & redact ──────────────────────────────────────────────────────────

  search() {
    clearTimeout(this.findTimer);
    this.findTimer = setTimeout(() => void this.runSearch(), 200);
  }

  private async runSearch() {
    const run = ++this.findRun;
    this.hits = []; this.foundByPage = new Map(); this.noText = 0;
    if (!this.finder && !this.query.trim()) { this.findStatus = ''; return; }
    const hits: Hit[] = [];
    let noText = 0;
    for (let i = 0; i < this.pages.length; i++) {
      if (run !== this.findRun) return;
      const p = this.pages[i];
      if (i % 5 === 0) { this.findStatus = `Searching page ${i + 1} of ${this.pages.length}…`; this.cdr.detectChanges(); }
      const t = await getText(await getPage(this.sources.get(p.src)!.doc, p.index));
      if (!t.runs.length) noText++;
      for (const m of findIn(t, this.query, this.finder)) hits.push({ page: p, n: i + 1, text: m.text.replace(/\s+/g, ' '), boxes: rangeBoxes(t, m.from, m.to) });
    }
    if (run !== this.findRun) return;
    this.hits = hits;
    this.noText = noText;
    const m = new Map<string, Box[]>();
    for (const h of hits) (m.get(h.page.id) ?? m.set(h.page.id, []).get(h.page.id)!).push(...h.boxes);
    this.foundByPage = m;
    const pagesHit = new Set(hits.map(h => h.page.id)).size;
    this.findStatus = hits.length ? `${hits.length} match${hits.length === 1 ? '' : 'es'} on ${pagesHit} page${pagesHit === 1 ? '' : 's'}. Check them below, then redact.` : 'No matches.';
    this.cdr.detectChanges();
  }

  redactAll() {
    if (!this.hits.length) return;
    this.checkpoint();
    for (const h of this.hits) for (const b of h.boxes) {
      this.marks.push({ id: uid(), page: h.page.id, kind: 'redact', x: b[0], y: b[1], w: b[2] - b[0], h: b[3] - b[1], color: '#000000' });
    }
    this.reindex();
    this.hits = []; this.foundByPage = new Map(); this.findStatus = ''; this.pop = '';
  }

  // ── Text ───────────────────────────────────────────────────────────────────

  async copyText(all: boolean) {
    const list = all ? this.pages : [this.pages[this.current]];
    const parts: string[] = [];
    for (const p of list) {
      const t = await getText(await getPage(this.sources.get(p.src)!.doc, p.index));
      parts.push(all ? `--- Page ${this.pages.indexOf(p) + 1} ---\n${t.text.trim()}` : t.text.trim());
    }
    await this.clipboard.copy(parts.join('\n\n'));
  }

  // ── Saving ─────────────────────────────────────────────────────────────────

  get savePlan() { return plan(this.sources, this.pages, this.marks, this.burnErase); }
  get rasterNote() {
    const n = this.savePlan.rasterPages;
    const redact = this.marks.some(m => m.kind === 'redact'), erase = this.burnErase && this.marks.some(m => m.kind === 'erase');
    const what = redact && erase ? 'the black boxes and erased areas' : redact ? 'the black boxes' : 'the erased areas';
    return `${n === 1 ? '1 page will be saved as an image' : `${n} pages will be saved as images`}, so what's under ${what} is really gone.`;
  }

  private formValues(): FormValue[] {
    return [...this.form].map(([k, value]) => { const i = k.indexOf('|'); return { src: k.slice(0, i), name: k.slice(i + 1), value }; });
  }

  async save(pages = this.pages, name = this.saveName) {
    if (this.saving) return;
    this.saving = true; this.saveError = ''; this.saveNotes = []; this.saveProgress = '';
    try {
      const ids = new Set(pages.map(p => p.id));
      const { bytes, notes } = await buildPdf(this.sources, pages, this.marks.filter(m => ids.has(m.page)), this.formValues(),
        { keepForm: this.keepForm, stripMeta: this.stripMeta, burnErase: this.burnErase },
        (d, t) => { this.saveProgress = `${d}/${t}`; this.cdr.detectChanges(); });
      const out = this.password ? await (await import('../shared/pdf-lock')).lockPdf(bytes, this.password) : bytes;
      saveBlob(out as Uint8Array<ArrayBuffer>, /\.pdf$/i.test(name) ? name : name + '.pdf', 'application/pdf');
      this.saveNotes = notes;
      if (pages === this.pages) this.dirty = false;
      if (!notes.length && this.pop === 'save') this.pop = '';
    } catch (e) {
      this.saveError = `Couldn't save: ${(e as Error).message}`;
      this.pop = 'save';
    } finally {
      this.saving = false;
      this.cdr.detectChanges();
    }
  }

  extract() {
    const pages = this.pages.filter(p => this.railSel.has(p.id));
    const nums = pages.map(p => this.pages.indexOf(p) + 1);
    void this.save(pages, this.saveName.replace(/(-edited)?\.pdf$/i, '') + `-pages-${nums.join('-')}.pdf`);
  }

  // ── Keyboard ───────────────────────────────────────────────────────────────

  key(e: KeyboardEvent) {
    if (!this.pages.length || this.showPad) return;
    const typing = (e.target as HTMLElement).closest?.('input, textarea, select, mat-select, [contenteditable]');
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 's') { e.preventDefault(); void this.save(); return; }
    if (mod && k === 'f') { e.preventDefault(); this.pop = ''; this.toggle('find'); return; }
    if (e.key === 'Escape' && this.matching) { this.matching = false; return; }
    if (e.key === 'Escape') { this.pop = ''; this.selected = null; this.railSel = new Set(); if (!typing) this.setTool('select'); return; }
    if (typing) return;
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); this.redo(); return; }
    if (mod && (k === '=' || k === '+')) { e.preventDefault(); this.zoomBy(1.2); return; }
    if (mod && k === '-') { e.preventDefault(); this.zoomBy(1 / 1.2); return; }
    if (mod && k === '0') { e.preventDefault(); this.fitWidth(); return; }
    if (mod || e.altKey) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.selected) {
      e.preventDefault();
      this.checkpoint();
      this.removeMark(this.selected);
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.railSel.size && (e.target as HTMLElement).closest?.('.rail')) {
      this.deletePages([...this.railSel]);
      return;
    }
    if (k === 'm') { e.preventDefault(); this.startMatch(); return; }
    if (e.key === '?') { e.preventDefault(); this.toggle('keys'); return; }
    const t = TOOLS.find(x => x.key.toLowerCase() === k);
    if (t) { e.preventDefault(); this.setTool(t.k); }
  }
}
