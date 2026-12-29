import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSliderModule } from '@angular/material/slider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { EXT, OutFormat, Result, Settings, compress, decode, hasMetadata, hasTransparency, isHeic, looksLikeImage, outName } from './compress';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob, formatBytes } from '../../../lib/files';
import { readJson, writeJson } from '../../../lib/storage';
import { DropZoneComponent } from '../shared/drop-zone.component';

interface Item {
  id: number;
  file: File;
  status: 'waiting' | 'working' | 'done' | 'error';
  error?: string;
  srcW?: number;
  srcH?: number;
  alpha?: boolean;
  meta?: boolean;
  /** HEIC decoded once to a high-quality JPEG so later runs are fast; also used for "before". */
  decoded?: Blob;
  beforeUrl?: string;
  result?: Result;
}

const KEY = 'app.imageCompressor';
const DEFAULTS: Settings = { format: 'auto', mode: 'quality', quality: 80, targetKB: 500, maxSide: 0, background: '#ffffff', stripMeta: true };
const SIDES = [
  { v: 0, label: 'Keep original size' }, { v: 3840, label: '3840 px (4K)' }, { v: 2560, label: '2560 px' },
  { v: 1920, label: '1920 px (Full HD, websites)' }, { v: 1280, label: '1280 px (email, WhatsApp)' }, { v: 1024, label: '1024 px' },
  { v: 800, label: '800 px (thumbnails)' }, { v: -1, label: 'Custom…' },
];
const TARGETS = [100, 200, 500, 1024, 2048];
const MAX_FILES = 100;

function loadSettings(): Settings {
  return { ...DEFAULTS, ...readJson(KEY, {}) };
}

@Component({
  selector: 'app-image-compressor',
  imports: [DropZoneComponent, ToolHeaderComponent, MatButtonModule, MatButtonToggleModule, MatChipsModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressSpinnerModule, MatSelectModule, MatSlideToggleModule, MatSliderModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { '(document:paste)': 'onPaste($event)', '(document:keydown.escape)': 'compare.set(null)' },
  styleUrl: './image-compressor.component.scss',
  templateUrl: './image-compressor.component.html',
})
export class ImageCompressorComponent {
  readonly SIDES = SIDES;
  readonly TARGETS = TARGETS;
  readonly MAX_FILES = MAX_FILES;
  readonly EXT = EXT;
  readonly Math = Math;
  readonly size = formatBytes;
  readonly outName = outName;
  readonly isHeic = isHeic;

  private readonly el = inject(ElementRef<HTMLElement>);
  readonly s = signal<Settings>(loadSettings());
  readonly items = signal<Item[]>([]);
  readonly busy = signal(false);
  readonly compare = signal<Item | null>(null);
  readonly split = signal(50);
  readonly customSide = signal(false);
  sliding = false;
  private nextId = 1;
  private runId = 0;

  readonly doneCount = computed(() => this.items().filter(i => i.status === 'done').length);
  readonly totals = computed(() => {
    let before = 0, after = 0;
    for (const i of this.items()) if (i.result) { before += i.file.size; after += i.result.blob.size; }
    return { before, after };
  });
  readonly sideChoice = computed(() => (this.customSide() ? -1 : SIDES.some(o => o.v === this.s().maxSide) ? this.s().maxSide : -1));
  readonly qualityWord = computed(() => { const q = this.s().quality; return q >= 90 ? 'Best, bigger files' : q >= 70 ? 'Good balance' : q >= 50 ? 'Smaller, some blur' : 'Smallest, visible loss'; });
  readonly formatHint = computed(() => ({
    auto: 'Photos and HEIC become JPG. Pictures with transparent areas stay PNG.',
    jpeg: 'Works everywhere. No transparency: see-through areas become white.',
    webp: 'About 25–35% smaller than JPG at the same quality. Opens in all modern browsers and apps.',
    png: 'Exact copy, keeps transparency. Usually the largest. Good for logos and screenshots with text.',
  } as Record<OutFormat, string>)[this.s().format]);

  constructor() {
    inject(HandoffService).receive('/image-compressor', h => { const fs = h.files ?? (h.file ? [h.file] : []); if (fs.length) this.addFiles(fs); });
    effect(() => { const s = this.s(); writeJson(KEY, s); });
    // Re-run everything when settings change (debounced so slider drags don't queue work).
    let t: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      this.s();
      untracked(() => { clearTimeout(t); if (this.items().length) t = setTimeout(() => this.run(true), 250); });
    });
    inject(DestroyRef).onDestroy(() => { for (const i of this.items()) this.release(i); });
  }

  patch(p: Partial<Settings>) { this.s.update(s => ({ ...s, ...p })); }

  pickSide(v: number) {
    this.customSide.set(v === -1);
    if (v !== -1) this.patch({ maxSide: v });
    else if (SIDES.some(o => o.v === this.s().maxSide)) this.patch({ maxSide: 1600 });
  }

  addFiles(list: FileList | File[] | null) {
    const files = [...(list ?? [])].filter(looksLikeImage);
    if (!files.length) return;
    const room = MAX_FILES - this.items().length;
    const add = files.slice(0, Math.max(0, room)).map(file => ({ id: this.nextId++, file, status: 'waiting' as const }));
    this.items.update(a => [...a, ...add]);
    void this.run(false);
  }

  /** Process items one by one. `all` = settings changed, redo finished ones too. */
  private async run(all: boolean) {
    const id = ++this.runId;
    if (all) this.items.update(a => a.map(i => (i.status === 'error' ? i : { ...i, status: 'waiting' as const })));
    this.busy.set(true);
    try {
      for (;;) {
        if (id !== this.runId) return;
        const it = this.items().find(i => i.status === 'waiting');
        if (!it) break;
        this.update(it.id, { status: 'working' });
        try {
          const src = it.decoded ? new File([it.decoded], it.file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }) : it.file;
          const bmp = await decode(src);
          let decoded = it.decoded, beforeUrl = it.beforeUrl;
          if (isHeic(it.file) && !decoded) {
            decoded = await bitmapToJpeg(bmp);
            beforeUrl = URL.createObjectURL(decoded);
          }
          const alpha = it.alpha ?? hasTransparency(bmp);
          const meta = it.meta ?? await hasMetadata(it.file);
          const result = await compress(it.file, bmp, alpha, meta, this.s());
          const srcW = bmp.width, srcH = bmp.height;
          bmp.close();
          const cur = this.items().find(i => i.id === it.id);
          if (!cur) { URL.revokeObjectURL(result.url); continue; }
          if (id !== this.runId) { URL.revokeObjectURL(result.url); this.update(it.id, { decoded, beforeUrl, alpha, meta, status: 'waiting' }); return; }
          if (cur.result) URL.revokeObjectURL(cur.result.url);
          this.update(it.id, { status: 'done', result, decoded, beforeUrl: beforeUrl ?? URL.createObjectURL(it.file), srcW, srcH, alpha, meta });
        } catch (e) {
          const msg = isHeic(it.file) ? 'Could not read this HEIC photo. It may be a Live Photo or damaged.' : 'Could not read this file as an image.';
          this.update(it.id, { status: 'error', error: e instanceof Error && /format/.test(e.message) ? e.message : msg });
        }
      }
    } finally {
      if (id === this.runId) this.busy.set(false);
    }
  }

  private update(id: number, p: Partial<Item>) {
    this.items.update(a => a.map(i => {
      if (i.id !== id) return i;
      // Keep the first beforeUrl; release a duplicate.
      if (p.beforeUrl && i.beforeUrl && p.beforeUrl !== i.beforeUrl) { URL.revokeObjectURL(p.beforeUrl); p = { ...p, beforeUrl: i.beforeUrl }; }
      return { ...i, ...p };
    }));
  }

  private release(i: Item) {
    if (i.result) URL.revokeObjectURL(i.result.url);
    if (i.beforeUrl) URL.revokeObjectURL(i.beforeUrl);
  }

  remove(it: Item) {
    this.release(it);
    this.items.update(a => a.filter(i => i.id !== it.id));
    if (!this.items().length) this.runId++;
  }

  clear() {
    for (const i of this.items()) this.release(i);
    this.items.set([]);
    this.runId++;
    this.busy.set(false);
  }

  downloadOne(it: Item) {
    if (!it.result) return;
    save(it.result.blob, outName(it.file.name, it.result.mime));
  }

  async downloadAll() {
    const done = this.items().filter(i => i.result);
    if (done.length === 1) return this.downloadOne(done[0]);
    const { zipSync } = await import('fflate');
    const used = new Set<string>();
    const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
    for (const it of done) {
      let name = outName(it.file.name, it.result!.mime);
      for (let n = 2; used.has(name.toLowerCase()); n++) name = name.replace(/(?: \(\d+\))?(\.\w+)$/, ` (${n})$1`);
      used.add(name.toLowerCase());
      entries[name] = [new Uint8Array(await it.result!.blob.arrayBuffer()), { level: 0 }];
    }
    const zip = zipSync(entries);
    save(new Blob([zip as BlobPart], { type: 'application/zip' }), 'compressed-images.zip');
  }

  openCompare(it: Item) { if (it.result && it.beforeUrl) { this.split.set(50); this.compare.set(it); } }

  slide(e: PointerEvent, start = false) {
    if (start) { this.sliding = true; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }
    if (!this.sliding) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    this.split.set(Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)));
  }

  typeOf(f: File) {
    const m = /\.(\w+)$/.exec(f.name);
    return (m?.[1] ?? f.type.split('/')[1] ?? 'image').toUpperCase().replace('JPEG', 'JPG');
  }

  pct(before: number, after: number) {
    if (!before) return '';
    const p = Math.round((1 - after / before) * 100);
    return p > 0 ? `−${p}%` : p === 0 ? '0%' : `+${-p}%`;
  }

  // ── Input ──
  onPaste(e: ClipboardEvent) {
    if (!(this.el.nativeElement as HTMLElement).offsetParent) return;      // another tool is showing
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    const files = [...(e.clipboardData?.files ?? [])].filter(looksLikeImage);
    if (!files.length) return;
    e.preventDefault();
    this.addFiles(files.map((f, i) => (f.name && f.name !== 'image.png' ? f : new File([f], `pasted-image-${Date.now()}${i ? '-' + i : ''}.png`, { type: f.type }))));
  }
}

async function bitmapToJpeg(bmp: ImageBitmap): Promise<Blob> {
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  return new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('decode'))), 'image/jpeg', 0.95));
}

function save(blob: Blob, name: string) {
  saveBlob(blob, name);
}
