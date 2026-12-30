import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { LANGS, Lang, Layout, OcrResult, Rect, buildText, getWorker, ownLang, pdfPages, prepare, recognize, rotated, stopWorker } from './ocr-engine';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob } from '../../../lib/files';
import { readJson, writeJson } from '../../../lib/storage';
import { injectCopy } from '../../../lib/clipboard.service';
import { LockedError } from '../shared/open-pdf';
import { loadImage, toJpeg } from '../shared/load-image';
import { DropZoneComponent } from '../shared/drop-zone.component';

interface Page {
  id: number;
  name: string;
  blob: Blob;
  url: string;
  w: number;
  h: number;
  status: 'waiting' | 'reading' | 'done' | 'error';
  result?: OcrResult;
  /** Text after the user edited it (word boxes no longer line up). */
  edited?: string;
  /** Result came from a selected area only. */
  region?: Rect;
}

const KEY = 'app.ocr';
const LOW = 60;
interface Saved { lang: Lang; enhance: boolean; layout: Layout }
function load(): Saved {
  const s: Saved = { lang: ownLang(), enhance: true, layout: 'lines', ...readJson(KEY, {}) };
  // Older versions saved "eng+hin"; Hindi now always reads English words too.
  return { ...s, lang: LANGS.some(l => l.id === s.lang) ? s.lang : /hin/.test(s.lang) ? 'hin' : 'eng' };
}

@Component({
  selector: 'app-ocr',
  imports: [DropZoneComponent, ToolHeaderComponent, DecimalPipe, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatMenuModule, MatProgressBarModule, MatSelectModule, MatSlideToggleModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { '(document:paste)': 'onPaste($event)' },
  styleUrl: './ocr.component.scss',
  templateUrl: './ocr.component.html',
})
export class OcrComponent {
  readonly LOW = LOW;
  readonly LANGS = LANGS;
  private readonly el = inject(ElementRef<HTMLElement>);
  private readonly ta = viewChild<ElementRef<HTMLTextAreaElement>>('ta');
  private readonly handoff = inject(HandoffService);

  readonly saved = signal<Saved>(load());
  readonly pages = signal<Page[]>([]);
  readonly index = signal(0);
  readonly busy = signal(false);
  /** The OCR engine itself failed to start (missing files, blocked download): not the picture's fault. */
  readonly engineError = signal(false);
  readonly status = signal('');
  /** Files that couldn't be opened, and why. */
  readonly problems = signal<string[]>([]);
  readonly progress = signal(0);
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  readonly hoverWord = signal(-1);
  readonly drag = signal<Rect | null>(null);
  dragging = false;
  private dragFrom: { x: number; y: number } | null = null;
  private nextId = 1;
  private runId = 0;

  readonly cur = computed(() => this.pages()[this.index()] ?? null);
  readonly text = computed(() => this.textOf(this.cur()));
  readonly anyText = computed(() => this.pages().some(p => this.textOf(p)));
  readonly lowCount = computed(() => this.cur()?.result?.words.filter(w => w.conf < LOW).length ?? 0);

  constructor() {
    this.handoff.receive('/ocr', h => { const fs = h.files ?? (h.file ? [h.file] : []); if (fs.length) void this.addFiles(fs); });
    effect(() => { const s = this.saved(); writeJson(KEY, s); });
    inject(DestroyRef).onDestroy(() => { for (const p of this.pages()) URL.revokeObjectURL(p.url); void stopWorker(); });
  }

  private textOf(p: Page | null): string {
    if (!p) return '';
    if (p.edited != null) return p.edited;
    return p.result ? buildText(p.result, this.saved().layout) : '';
  }

  setOpt(o: Partial<Saved>) {
    const prev = this.saved();
    this.saved.set({ ...prev, ...o });
    // Language or enhancement changes need a fresh read; layout is just a re-format.
    if ((o.lang && o.lang !== prev.lang) || (o.enhance != null && o.enhance !== prev.enhance)) {
      this.pages.update(a => a.map(p => ({ ...p, status: 'waiting' as const, result: undefined, edited: undefined, region: undefined })));
      void this.run();
    }
  }

  async addFiles(list: FileList | File[] | null) {
    const files = [...(list ?? [])];
    if (!files.length) return;
    const first = this.pages().length, bad: string[] = [];
    this.problems.set([]);
    for (const f of files) {
      try {
        if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
          this.busy.set(true);
          this.status.set('Opening PDF…');
          const srcs = await pdfPages(f, (d, n) => { this.status.set(`Preparing page ${d} of ${n}…`); this.progress.set(d / n); });
          for (const s of srcs) await this.addPage(s.name, s.blob);
        } else if (f.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp|gif|bmp|tiff?)$/i.test(f.name)) {
          await this.addPage(f.name || 'Pasted image', f);
        } else bad.push(`${f.name} is not a picture or a PDF.`);
      } catch (e) {
        bad.push(e instanceof LockedError ? `${f.name} has a password. Remove it first, then add the file again.` : `${f.name} could not be opened. It may be damaged.`);
      }
    }
    this.problems.set(bad);
    if (this.pages().length > first) this.index.set(first);
    void this.run();
  }

  private async addPage(name: string, blob: Blob) {
    let b = blob;
    const bmp = await loadImage(blob);
    if (!/image\/(png|jpeg|webp|gif)/.test(blob.type)) {
      // HEIC and friends: convert once so the browser can show it.
      b = await toJpeg(bmp);
    }
    const page: Page = { id: this.nextId++, name, blob: b, url: URL.createObjectURL(b), w: bmp.width, h: bmp.height, status: 'waiting' };
    bmp.close();
    this.pages.update(a => [...a, page]);
  }

  /** Read every waiting page in order. */
  private async run() {
    const id = ++this.runId;
    this.busy.set(true);
    try {
      for (;;) {
        if (id !== this.runId) return;
        const p = this.pages().find(x => x.status === 'waiting');
        if (!p) break;
        await this.read(p, undefined, id);
        if (this.engineError()) break;      // no point trying the other pages
      }
    } finally {
      if (id === this.runId) { this.busy.set(false); this.progress.set(0); }
    }
  }

  private async read(p: Page, region: Rect | undefined, id: number) {
    const all = this.pages();
    const n = all.indexOf(all.find(x => x.id === p.id)!) + 1;
    const label = all.length > 1 ? `Reading page ${n} of ${all.length}` : 'Reading';
    this.patch(p.id, { status: 'reading' });
    try {
      this.status.set('Loading the reader (first time only)…');
      this.progress.set(0);
      let w;
      try {
        w = await getWorker(this.saved().lang, (prog, st) => {
          this.progress.set(prog);
          this.status.set(st.startsWith('recognizing') ? `${label}… ${Math.round(prog * 100)}%` : st.includes('language') ? 'Loading language data…' : 'Starting the reader…');
        });
      } catch (e) {
        console.error('OCR engine failed to start', e);
        this.engineError.set(true);
        if (id === this.runId) this.patch(p.id, { status: 'waiting' });
        return;
      }
      this.engineError.set(false);
      const bmp = await loadImage(p.blob);
      const { canvas, scale } = prepare(bmp, this.saved().enhance);
      bmp.close();
      this.status.set(`${label}…`);
      const result = await recognize(w, canvas, scale, region);
      if (id !== this.runId) return;
      this.patch(p.id, { status: 'done', result, edited: undefined, region });
    } catch (e) {
      console.error('OCR failed', e);
      if (id === this.runId) this.patch(p.id, { status: 'error' });
    }
  }

  retry() { this.engineError.set(false); void this.run(); }

  readPage(pid: number) {
    this.patch(pid, { status: 'waiting', region: undefined, edited: undefined });
    void this.run();
  }

  async readRegion() {
    const p = this.cur(), r = this.drag();
    if (!p || !r) return;
    this.drag.set(null);
    const id = ++this.runId;
    this.busy.set(true);
    await this.read(p, r, id);
    if (id === this.runId) { this.busy.set(false); this.progress.set(0); void this.run(); }
  }

  async rotate(dir: number) {
    const p = this.cur();
    if (!p) return;
    const blob = await rotated(p.blob, dir);
    URL.revokeObjectURL(p.url);
    this.patch(p.id, { blob, url: URL.createObjectURL(blob), w: p.h, h: p.w, status: 'waiting', result: undefined, edited: undefined, region: undefined });
    this.drag.set(null);
    void this.run();
  }

  private patch(id: number, o: Partial<Page>) { this.pages.update(a => a.map(p => (p.id === id ? { ...p, ...o } : p))); }

  edit(v: string) { const p = this.cur(); if (p) this.patch(p.id, { edited: v }); }

  go(i: number) { this.index.set(i); this.drag.set(null); }

  selectWord(i: number) {
    const p = this.cur(), el = this.ta()?.nativeElement;
    if (!p?.result || !el) return;
    this.text();                       // make sure offsets match the current layout
    const w = p.result.words[i];
    this.hoverWord.set(i);
    el.focus();
    el.setSelectionRange(w.start, w.end);
    // Scroll the selection into view.
    const line = el.value.slice(0, w.start).split('\n').length;
    el.scrollTop = Math.max(0, (line - 3) * parseFloat(getComputedStyle(el).lineHeight || '22'));
  }

  // ── Area selection on the picture ──
  private toImage(e: PointerEvent) {
    const svg = e.currentTarget as SVGSVGElement, p = this.cur()!;
    const r = svg.getBoundingClientRect();
    return { x: Math.max(0, Math.min(p.w, ((e.clientX - r.left) / r.width) * p.w)), y: Math.max(0, Math.min(p.h, ((e.clientY - r.top) / r.height) * p.h)) };
  }
  dragStart(e: PointerEvent) {
    if (this.busy() || !this.cur()) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    this.dragging = true;
    this.dragFrom = this.toImage(e);
    this.drag.set({ ...this.dragFrom, w: 0, h: 0 });
  }
  dragMove(e: PointerEvent) {
    if (!this.dragging || !this.dragFrom) return;
    const q = this.toImage(e), a = this.dragFrom;
    this.drag.set({ x: Math.min(a.x, q.x), y: Math.min(a.y, q.y), w: Math.abs(q.x - a.x), h: Math.abs(q.y - a.y) });
  }
  dragEnd() {
    this.dragging = false;
    const d = this.drag();
    if (d && (d.w < 8 || d.h < 8)) this.drag.set(null);
  }

  // ── Output ──
  private allText() {
    const ps = this.pages();
    return ps.length === 1 ? this.textOf(ps[0]) : ps.map((p, i) => `--- Page ${i + 1} ---\n${this.textOf(p)}`).join('\n\n');
  }

  async copy(all: boolean) {
    await this.clip.copy(all ? this.allText() : this.text(), all ? 'all' : 'page');
  }

  download() {
    const name = (this.pages()[0]?.name ?? 'text').replace(/ · page \d+$/, '').replace(/\.[^.]+$/, '') + '.txt';
    saveBlob(this.allText(), name, 'text/plain;charset=utf-8');
  }

  sendTo(path: string) { this.handoff.send({ path, text: this.pages().length > 1 ? this.allText() : this.text() }); }

  clear() {
    this.runId++;
    for (const p of this.pages()) URL.revokeObjectURL(p.url);
    this.pages.set([]);
    this.index.set(0);
    this.drag.set(null);
    this.busy.set(false);
  }

  // ── Input events ──
  onPaste(e: ClipboardEvent) {
    if (!(this.el.nativeElement as HTMLElement).offsetParent) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    const files = [...(e.clipboardData?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    void this.addFiles(files);
  }
}
