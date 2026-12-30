import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild, viewChildren } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatSliderModule } from '@angular/material/slider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { DESIGNS, El, FONT, ImageEl, LOOKS, Page, Pictures, SIZES, TextEl, build, nextId, paint, rebuild, seenIds, sizeOf, textHeight, wifiCode } from './poster';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { saveBlob } from '../../../lib/files';
import { loadImage } from '../shared/load-image';

type Drag = { mode: 'move' | 'size' | 'width'; x: number; y: number; from: El; moved: boolean };
const SWATCHES = ['#1f1f1f', '#ffffff', '#3d5af1', '#ffcc09', '#6b6b6b', '#c62828', '#2e7d32', '#1f5fa8', '#fef9e7'];

@Component({
  selector: 'app-poster-maker',
  imports: [DropZoneComponent, ToolHeaderComponent, MatButtonModule, MatButtonToggleModule, MatIconModule, MatMenuModule, MatSliderModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:resize)': 'measure()' },
  styleUrl: './poster-maker.component.scss',
  templateUrl: './poster-maker.component.html',
})
export class PosterMakerComponent {
  readonly Math = Math;
  readonly DESIGNS = DESIGNS; readonly SIZES = SIZES; readonly LOOKS = LOOKS; readonly SWATCHES = SWATCHES;
  readonly page = signal<Page | null>(null);
  readonly startSize = signal<string>('square');
  /** Once something is moved or restyled by hand, typing no longer lays the page out again. */
  readonly touched = signal(false);
  readonly sel = signal<string>('');
  readonly undoN = signal(0);
  readonly redoN = signal(0);
  readonly error = signal('');
  readonly guide = signal<{ v: boolean; h: boolean }>({ v: false, h: false });
  readonly zoom = signal(0.5);
  readonly size = computed(() => sizeOf(this.page()?.size ?? 'square'));
  readonly el = computed(() => this.page()?.els.find(e => this.id(e) === this.sel()) ?? null);
  readonly texts = computed(() => (this.page()?.els ?? []).filter((e): e is TextEl => e.k === 'text' && !e.key?.startsWith('l-')));
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly stage = viewChild<ElementRef<HTMLElement>>('stage');
  private readonly thumbs = viewChildren<ElementRef<HTMLCanvasElement>>('thumb');
  private readonly photo = viewChild<ElementRef<HTMLInputElement>>('photo');
  private readonly ready = signal(0);
  private pics: Pictures = new Map();
  private past: { page: Page; touched: boolean }[] = [];
  private future: { page: Page; touched: boolean }[] = [];
  private lastKey = '';
  private drag: Drag | null = null;
  private replacing = '';

  constructor() {
    inject(HandoffService).receive('/poster-maker', h => { const f = h.file ?? h.files?.[0]; if (!f) return; if (!this.page()) this.begin('offer'); void this.take(f); });
    void Promise.all([400, 500, 700].map(w => document.fonts.load(`${w} 40px ${FONT}`, 'A₹'))).finally(() => this.ready.update(n => n + 1));
    effect(() => {
      this.ready(); const p = this.page(), c = this.canvas()?.nativeElement;
      if (!p || !c) return;
      const s = sizeOf(p.size), z = Math.min(1, this.zoom() * Math.max(1, window.devicePixelRatio || 1));
      c.width = Math.round(s.w * z); c.height = Math.round(s.h * z);
      paint(c.getContext('2d')!, p, this.pics, z, false);
    });
    effect(() => {
      this.ready(); const s = sizeOf(this.startSize());
      this.thumbs().forEach((t, i) => { const z = 220 / Math.max(s.w, s.h), c = t.nativeElement; c.width = Math.round(s.w * z); c.height = Math.round(s.h * z); paint(c.getContext('2d')!, build(DESIGNS[i].id, s.id, LOOKS[i % 3].id), this.pics, z, true); });
    });
    effect(() => { if (this.stage() && this.size()) this.measure(); });
  }
  id(e: El) { return e.key ?? String(e.id); }
  measure() { const b = this.stage()?.nativeElement, s = this.size(); if (b && b.clientWidth) this.zoom.set(Math.max(0.1, Math.min(1, (b.clientWidth - 48) / s.w, Math.max(300, b.clientHeight - 48) / s.h))); }

  // ── Changing the page ────────────────────────────────────────────────────

  begin(design: string) { const i = DESIGNS.findIndex(d => d.id === design); this.past = []; this.future = []; this.touched.set(false); this.sel.set(''); this.page.set(build(design, this.startSize(), LOOKS[i % 3].id)); this.count(); }
  /** `key` groups quick changes of the same thing, such as typing, into one undo step. */
  private keep(key = '') { if (key && key === this.lastKey) return; this.lastKey = key; this.past.push({ page: this.page()!, touched: this.touched() }); if (this.past.length > 80) this.past.shift(); this.future = []; this.count(); }
  private count() { this.undoN.set(this.past.length); this.redoN.set(this.future.length); }
  undo() { this.swap(this.past, this.future); }
  redo() { this.swap(this.future, this.past); }
  private swap(a: typeof this.past, b: typeof this.past) { const s = a.pop(); if (!s) return; b.push({ page: this.page()!, touched: this.touched() }); this.page.set(s.page); this.touched.set(s.touched); this.lastKey = ''; this.count(); }
  private patch(id: string, p: object) { this.page.update(q => ({ ...q!, els: q!.els.map(e => { if (this.id(e) !== id) return e; const n = { ...e, ...p } as El; if (n.k === 'text') n.h = textHeight(n); return n; }) })); }

  setText(t: TextEl, text: string) {
    this.keep('text ' + this.id(t));
    this.patch(this.id(t), { text });
    const p = this.page()!;
    if (t.key === 'net' || t.key === 'pass') { const say = (k: string) => this.texts().find(x => x.key === k)?.text ?? ''; if (p.els.some(e => e.key === 'qr')) this.patch('qr', { text: wifiCode(say('net'), say('pass')) }); }
    if (!this.touched()) this.page.set(rebuild(this.page()!, p.size, p.look));
  }
  style(p: object, key = '') { const e = this.el(); if (!e) return; this.keep(key && key + this.sel()); this.touched.set(true); this.patch(this.sel(), p); }
  setSize(size: string) { const p = this.page()!; if (p.size === size) return; this.keep(); this.page.set(rebuild(p, size, p.look)); this.touched.set(false); }
  setLook(look: string) { const p = this.page()!; this.keep(); this.page.set(rebuild(p, p.size, look)); this.touched.set(false); }
  setBack(bg: string) { this.keep('bg'); this.page.update(p => ({ ...p!, bg })); this.touched.set(true); }
  private insert(e: El) { this.keep(); this.page.update(p => ({ ...p!, els: [...p!.els, e] })); this.sel.set(this.id(e)); }
  add(k: 'text' | 'box' | 'qr') {
    const s = this.size(), u = Math.min(s.w, s.h) / 1080, look = LOOKS.find(l => l.id === this.page()!.look)!, w = (k === 'text' ? 600 : 280) * u, h = w, base = { id: nextId(), x: (s.w - w) / 2, y: (s.h - Math.min(h, 280 * u)) / 2, w, h };
    if (k === 'text') { const t: TextEl = { ...base, k, text: 'New text', size: 48 * u, weight: 500, color: look.ink, align: 'center', label: 'Extra text' }; t.h = textHeight(t); this.insert(t); }
    else if (k === 'box') this.insert({ ...base, k, fill: look.accent, radius: 16 * u });
    else this.insert({ ...base, k, text: 'https://', color: '#1f1f1f' });
  }
  remove() { const id = this.sel(); if (!this.el()) return; this.keep(); this.page.update(p => ({ ...p!, els: p!.els.filter(e => this.id(e) !== id) })); this.sel.set(''); }
  order(front: boolean) { const e = this.el()!; this.keep(); this.touched.set(true); this.page.update(p => { const rest = p!.els.filter(x => x !== e); return { ...p!, els: front ? [...rest, e] : [e, ...rest] }; }); }
  close() { this.page.set(null); this.error.set(''); }

  // ── Photos ───────────────────────────────────────────────────────────────

  choose(id = '') { this.replacing = id; this.photo()!.nativeElement.click(); }
  picked(el: HTMLInputElement) { const f = el.files?.[0]; el.value = ''; if (f) void this.take(f); }
  dropFile(f: File) {
    if (/\.json$/i.test(f.name)) void this.reopen(f);
    else if (this.page()) { this.replacing = ''; void this.take(f); }
  }
  private async take(f: File) {
    this.error.set('');
    let bmp: ImageBitmap;
    try { bmp = await loadImage(f); } catch { this.error.set('That picture couldn\'t be opened. Use a JPG, PNG or WebP file.'); return; }
    const z = Math.min(1, 2600 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * z)); c.height = Math.max(1, Math.round(bmp.height * z));
    const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, c.width, c.height);
    const src = 'p' + nextId() + '-' + Date.now().toString(36);
    await this.hold(src, c.toDataURL(/png|webp|gif|svg/.test(f.type) ? 'image/png' : 'image/jpeg', 0.92));
    const els = this.page()!.els, slot = this.replacing ? els.find(e => this.id(e) === this.replacing) : els.find((e): e is ImageEl => e.k === 'image' && !e.src);
    if (slot?.k === 'image') { this.keep(); this.patch(this.id(slot), { src }); this.sel.set(this.id(slot)); }
    else { const s = this.size(), w = s.w * 0.5, h = (w * c.height) / c.width; this.insert({ id: nextId(), k: 'image', x: (s.w - w) / 2, y: (s.h - h) / 2, w, h, src, fit: 'cover', radius: 0 }); }
    this.replacing = '';
  }
  private hold(key: string, url: string) { return new Promise<void>((ok, bad) => { const i = new Image(); i.onload = () => { this.pics.set(key, i); ok(); }; i.onerror = () => bad(new Error('picture')); i.src = url; }); }

  // ── Moving things on the page ────────────────────────────────────────────

  private at(e: PointerEvent | MouseEvent) { const r = this.canvas()!.nativeElement.getBoundingClientRect(), z = this.size().w / r.width; return { x: (e.clientX - r.left) * z, y: (e.clientY - r.top) * z }; }
  private hit(p: { x: number; y: number }) { return [...this.page()!.els].reverse().find(e => p.x >= e.x && p.x <= e.x + e.w && p.y >= e.y && p.y <= e.y + e.h); }
  down(e: PointerEvent, mode: Drag['mode'] = 'move') {
    if (e.button) return;
    const p = this.at(e), cur = this.el(), inside = cur && p.x >= cur.x && p.x <= cur.x + cur.w && p.y >= cur.y && p.y <= cur.y + cur.h;
    const t = mode !== 'move' || inside && !(cur.k === 'image' || cur.k === 'box') ? cur : this.hit(p);
    this.sel.set(t ? this.id(t) : '');
    if (!t) return;
    e.preventDefault(); (e.currentTarget as HTMLElement).focus({ preventScroll: true });
    this.stage()!.nativeElement.setPointerCapture(e.pointerId);
    this.drag = { mode, ...p, from: t, moved: false };
  }
  move(e: PointerEvent) {
    const d = this.drag; if (!d) return;
    const p = this.at(e), s = this.size(), f = d.from; let dx = p.x - d.x, dy = p.y - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4 / this.zoom()) return;
    if (!d.moved) { d.moved = true; this.keep(); this.touched.set(true); }
    if (d.mode === 'move') {
      const near = 8 / this.zoom(), v = Math.abs(f.x + dx + f.w / 2 - s.w / 2) < near, h = Math.abs(f.y + dy + f.h / 2 - s.h / 2) < near;
      if (v) dx = s.w / 2 - f.w / 2 - f.x; if (h) dy = s.h / 2 - f.h / 2 - f.y;
      this.guide.set({ v, h });
      // Always leave a corner on the page, so nothing gets lost.
      this.patch(this.sel(), { x: Math.max(30 - f.w, Math.min(s.w - 30, f.x + dx)), y: Math.max(30 - f.h, Math.min(s.h - 30, f.y + dy)) });
    } else if (d.mode === 'width') this.patch(this.sel(), { w: Math.max(40, f.w + dx) });
    else if (f.k === 'text') { const k = Math.max(0.15, (f.w + dx) / f.w); this.patch(this.sel(), { w: f.w * k, size: Math.max(8, f.size * k) }); }
    else if (f.k === 'qr') { const k = Math.max(30 / f.w, (f.w + dx) / f.w); this.patch(this.sel(), { w: f.w * k, h: f.h * k }); }
    else this.patch(this.sel(), { w: Math.max(4, f.w + dx), h: Math.max(4, f.h + dy) });
  }
  up() { this.drag = null; this.guide.set({ v: false, h: false }); }
  double(e: MouseEvent) { const t = this.hit(this.at(e)); if (t?.k === 'image') this.choose(this.id(t)); else if (t?.k === 'text') document.getElementById('poster-' + this.id(t))?.focus(); }
  key(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
    const t = this.el(); if (!t) return;
    const n = e.shiftKey ? 20 : 4, m = { ArrowLeft: [-n, 0], ArrowRight: [n, 0], ArrowUp: [0, -n], ArrowDown: [0, n] }[e.key];
    if (m) { e.preventDefault(); this.style({ x: t.x + m[0], y: t.y + m[1] }, 'nudge'); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.remove(); }
    else if (e.key === 'Escape') this.sel.set('');
  }

  // ── Saving ───────────────────────────────────────────────────────────────

  private full() { const p = this.page()!, s = this.size(), z = s.mm ? 2 : 1, c = document.createElement('canvas'); c.width = s.w * z; c.height = s.h * z; paint(c.getContext('2d')!, p, this.pics, z, true); return c; }
  private file(ext: string) { return `${DESIGNS.find(d => d.id === this.page()!.design)!.label.toLowerCase().replace(/\W+/g, '-')}-${this.size().id}.${ext}`; }
  save(type: 'png' | 'jpg') { this.full().toBlob(b => { if (b) saveBlob(b, this.file(type)); }, type === 'png' ? 'image/png' : 'image/jpeg', 0.92); }
  async savePdf() {
    const { PDFDocument } = await import('pdf-lib'), d = await PDFDocument.create(), s = this.size(), [w, h] = s.mm ? s.mm.map(m => (m * 72) / 25.4) : [s.w * 0.75, s.h * 0.75];
    const b = await new Promise<Blob>(ok => this.full().toBlob(x => ok(x!), 'image/png'));
    d.addPage([w, h]).drawImage(await d.embedPng(await b.arrayBuffer()), { x: 0, y: 0, width: w, height: h });
    saveBlob(await d.save(), this.file('pdf'), 'application/pdf');
  }
  saveDraft() {
    const p = this.page()!, pics: Record<string, string> = {};
    for (const e of p.els) if (e.k === 'image' && this.pics.has(e.src)) pics[e.src] = this.pics.get(e.src)!.src;
    saveBlob(JSON.stringify({ app: 'poster', v: 1, page: p, touched: this.touched(), pics }), this.file('json'), 'application/json');
  }
  openDraft(el: HTMLInputElement) { const f = el.files?.[0]; el.value = ''; if (f) void this.reopen(f); }
  private async reopen(f: File) {
    this.error.set('');
    try {
      const d = JSON.parse(await f.text()), p = d.page as Page, num = (n: unknown) => typeof n === 'number' && Number.isFinite(n), str = (n: unknown) => typeof n === 'string';
      // Older designs could carry a built-in logo, which no longer exists.
      if (Array.isArray(p?.els)) p.els = p.els.filter(e => (e?.k as string) !== 'logo');
      const fine = /(^|-)poster$/.test(d.app) && SIZES.some(s => s.id === p.size) && DESIGNS.some(x => x.id === p.design) && LOOKS.some(l => l.id === p.look) && str(p.bg) && Array.isArray(p.els) && p.els.length < 500
        && p.els.every(e => num(e.id) && num(e.x) && num(e.y) && num(e.w) && num(e.h) && (e.k === 'text' ? str(e.text) && num(e.size) && e.size > 0 && str(e.color) : e.k === 'image' ? str(e.src) && num(e.radius) : e.k === 'box' ? str(e.fill) && num(e.radius) : e.k === 'qr' ? str(e.text) && str(e.color) : false));
      if (!fine) throw new Error();
      for (const [k, v] of Object.entries(d.pics ?? {})) if (/^data:image\/(png|jpeg);base64,/.test(String(v))) await this.hold(k, String(v));
      seenIds(p.els); this.past = []; this.future = []; this.count(); this.sel.set(''); this.touched.set(!!d.touched); this.page.set(p);
    } catch { this.error.set('This isn\'t a design saved from this tool.'); }
  }
}
