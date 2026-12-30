import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { CleanOptions, DEFAULT_OPTIONS, Kind, MetaField, MetaReport } from './meta-types';
import { saveBlob, formatBytes } from '../../../lib/files';
import { readJson, writeJson } from '../../../lib/storage';
import { ClipboardService } from '../../../lib/clipboard.service';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { pause } from '../../../lib/platform';

interface Row extends MetaField { removed: boolean }
interface Item {
  id: number;
  name: string;
  size: number;
  bytes: Uint8Array;
  status: 'reading' | 'cleaning' | 'done' | 'error';
  report?: MetaReport;
  rows?: Row[];
  cleaned?: Uint8Array;
  error?: string;
  example?: boolean;
}

const KEY = 'app.metadataCleaner';
const MAX_BYTES = 300 * 1024 * 1024;
let nextId = 1;

const KIND_ICON: Record<Kind, string> = { jpeg: 'image', png: 'image', webp: 'image', heic: 'image', docx: 'description', xlsx: 'table', pptx: 'slideshow', pdf: 'picture_as_pdf', other: 'draft' };
const KIND_LABEL: Record<Kind, string> = { jpeg: 'JPG photo', png: 'PNG picture', webp: 'WebP picture', heic: 'iPhone photo (HEIC)', docx: 'Word document', xlsx: 'Excel workbook', pptx: 'PowerPoint', pdf: 'PDF', other: 'File' };
const MIME: Record<Kind, string> = {
  jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', pdf: 'application/pdf', other: 'application/octet-stream',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

function loadOptions(): CleanOptions {
  return { ...DEFAULT_OPTIONS, ...readJson(KEY, {}) };
}
export function cleanedName(n: string) {
  const i = n.lastIndexOf('.');
  return i > 0 ? `${n.slice(0, i)} (cleaned)${n.slice(i)}` : `${n} (cleaned)`;
}
/** Short words for the one-line summary ("location, camera details, author name"). */
export function shortName(label: string): string {
  const l = label.toLowerCase();
  if (/^(location|gps|place)/.test(l)) return 'location';
  if (/^(camera|lens|unique photo)/.test(l)) return l.startsWith('camera owner') ? 'camera owner' : 'camera details';
  if (/^author/.test(l)) return 'author name';
  if (/^last edited by/.test(l)) return 'editor name';
  if (/^people list/.test(l)) return 'names of people';
  if (/^comments and markup/.test(l)) return 'notes and highlights';
  if (/^comment/.test(l)) return 'comments';
  if (/^tracked changes/.test(l)) return 'tracked changes';
  if (/^custom property|^docprops/.test(l)) return 'custom properties';
  if (/^(folder|template file location|link base)/.test(l)) return 'folder paths';
  if (/^small preview/.test(l)) return 'preview picture';
  if (/^extra pictures/.test(l)) return 'extra pictures';
  if (/^(date taken|created|last changed|last saved|last printed|times saved|total editing)/.test(l)) return 'dates and history';
  if (/^(title|subject|keywords|description|category|tags|status)/.test(l)) return 'title and keywords';
  if (/^(edited with|editing program|edit history|original file id|made with|converted with)/.test(l)) return 'editing software';
  if (/^attached files/.test(l)) return 'attached files';
  return l;
}

/** Remove Hidden Info: shows the hidden details in photos, Office files and PDFs, and makes clean copies. All local. */
@Component({
  selector: 'app-metadata-cleaner',
  imports: [DropZoneComponent, ToolHeaderComponent, MatButtonModule, MatIconModule, MatProgressSpinnerModule, MatSlideToggleModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:paste)': 'onPaste($event)' },
  templateUrl: './metadata-cleaner.component.html',
  styleUrl: './metadata-cleaner.component.scss',
})
export class MetadataCleanerComponent {
  private readonly clipboard = inject(ClipboardService);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly KIND_ICON = KIND_ICON;
  readonly KIND_LABEL = KIND_LABEL;
  readonly fmt = formatBytes;

  readonly items = signal<Item[]>([]);
  readonly opts = signal<CleanOptions>(loadOptions());
  readonly zipping = signal(false);
  readonly optsOpen = signal(false);
  /** Files whose full details table is open. */
  readonly open = signal<ReadonlySet<number>>(new Set());
  readonly ready = computed(() => this.items().filter(i => i.status === 'done' && i.cleaned));
  readonly busy = computed(() => this.items().some(i => i.status === 'reading' || i.status === 'cleaning'));
  readonly kinds = computed(() => new Set(this.items().map(i => i.report?.kind)));
  readonly totals = computed(() => {
    let removed = 0, personal = 0;
    for (const i of this.items()) for (const r of i.rows ?? []) if (r.removed) { removed++; if (r.risk === 'high') personal++; }
    return { removed, personal };
  });

  constructor() {
    inject(HandoffService).receive('/metadata-cleaner', h => {
      const files = h.files ?? (h.file ? [h.file] : []);
      if (files.length) this.addFiles(files);
    });
  }

  setOpt<K extends keyof CleanOptions>(k: K, v: CleanOptions[K]) {
    this.opts.update(o => ({ ...o, [k]: v }));
    writeJson(KEY, this.opts());
    // Re-clean the files the option affects.
    for (const i of this.items()) if (i.report?.cleanable && i.status === 'done') this.cleanItem(i.id);
  }

  async addFiles(list: FileList | File[] | null, example = false) {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    for (const f of files) {
      const id = nextId++;
      this.items.update(v => [...v, { id, name: f.name || 'pasted file', size: f.size, bytes: new Uint8Array(0), status: 'reading', example }]);
      await pause();
      try {
        if (f.size > MAX_BYTES) throw new Error('Too big to handle here (over 300 MB).');
        const bytes = new Uint8Array(await f.arrayBuffer());
        const { report } = await import('./meta');
        const rep = await report(bytes);
        this.patch(id, { bytes, report: rep, status: rep.cleanable && rep.fields.some(x => !x.keep) ? 'cleaning' : 'done', rows: rep.fields.map(x => ({ ...x, removed: false })) });
        if (rep.cleanable && rep.fields.some(x => !x.keep)) await this.cleanItem(id);
      } catch (e) {
        this.patch(id, { status: 'error', error: e instanceof Error ? e.message : 'Could not read this file.' });
      }
    }
  }

  private async cleanItem(id: number) {
    const it = this.items().find(i => i.id === id);
    if (!it?.report) return;
    this.patch(id, { status: 'cleaning' });
    try {
      const { clean, report } = await import('./meta');
      const cleaned = await clean(it.bytes, this.opts());
      const after = await report(cleaned);
      const left = new Set(after.fields.map(f => f.label + '\u0000' + f.value));
      const rows = it.report.fields.map(f => ({ ...f, removed: !left.has(f.label + '\u0000' + f.value) }));
      this.patch(id, { status: 'done', cleaned, rows });
    } catch (e) {
      this.patch(id, { status: 'error', error: e instanceof Error ? e.message : 'Could not clean this file.' });
    }
  }

  private patch(id: number, p: Partial<Item>) { this.items.update(v => v.map(i => i.id === id ? { ...i, ...p } : i)); }

  removedCount(i: Item) { return (i.rows ?? []).filter(r => r.removed).length; }
  /** "location, camera details, author name, comments and more" — most personal first. */
  summary(i: Item) {
    const rows = (i.rows ?? []).filter(r => r.removed);
    const names = [...new Set([...rows.filter(r => r.risk === 'high'), ...rows.filter(r => r.risk !== 'high')].map(r => shortName(r.label)))];
    return names.length > 4 ? names.slice(0, 4).join(', ') + ' and more' : names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0] ?? '';
  }
  toggleRows(id: number) {
    this.open.update(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }
  leftRows(i: Item) { return (i.rows ?? []).filter(r => !r.removed && !r.keep); }

  download(i: Item) {
    if (!i.cleaned || !i.report) return;
    this.save(new Blob([i.cleaned as BlobPart], { type: MIME[i.report.kind] }), cleanedName(i.name));
  }

  async downloadAll() {
    const list = this.ready();
    if (list.length === 1) return this.download(list[0]);
    this.zipping.set(true);
    try {
      const { zipSync } = await import('fflate');
      const used = new Set<string>();
      const files: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
      for (const i of list) {
        let n = cleanedName(i.name), k = 2;
        while (used.has(n)) n = cleanedName(i.name).replace(/(\.[^.]+)?$/, ` ${k++}$1`);
        used.add(n);
        files[n] = [i.cleaned!, { level: /^(jpeg|png|webp|docx|xlsx|pptx)$/.test(i.report!.kind) ? 0 : 6 }];
      }
      this.save(new Blob([zipSync(files) as BlobPart], { type: 'application/zip' }), 'cleaned-files.zip');
    } finally { this.zipping.set(false); }
  }

  private save(blob: Blob, name: string) {
    saveBlob(blob, name);
  }

  async example() {
    const ex = await import('./examples');
    const jpeg = await this.exampleJpeg(ex);
    const files = [
      new File([jpeg as BlobPart], 'IMG_2041.jpg', { type: 'image/jpeg' }),
      new File([ex.exampleDocx() as BlobPart], 'Wedding quote (draft).docx'),
      new File([await ex.examplePdf() as BlobPart], 'Price list.pdf', { type: 'application/pdf' }),
    ];
    await this.addFiles(files, true);
  }

  /** Draws a simple picture, saves it as JPEG, then adds made-up location and camera details. */
  private async exampleJpeg(ex: typeof import('./examples')): Promise<Uint8Array> {
    const c = document.createElement('canvas');
    c.width = 480; c.height = 320;
    const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, 0, 320);
    grad.addColorStop(0, '#f6b26b'); grad.addColorStop(0.6, '#e06666'); grad.addColorStop(0.6, '#3d85c6'); grad.addColorStop(1, '#0b5394');
    g.fillStyle = grad; g.fillRect(0, 0, 480, 320);
    g.fillStyle = '#ffe599'; g.beginPath(); g.arc(240, 190, 46, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(255,255,255,.9)'; g.font = '600 22px sans-serif'; g.fillText('Example sunset photo', 20, 40);
    const toJpeg = (cv: HTMLCanvasElement, q: number) => new Promise<Uint8Array>(res => cv.toBlob(async b => res(new Uint8Array(await b!.arrayBuffer())), 'image/jpeg', q));
    const t = document.createElement('canvas');
    t.width = 96; t.height = 64;
    t.getContext('2d')!.drawImage(c, 0, 0, 96, 64);
    return ex.addJpegDetails(await toJpeg(c, 0.85), ex.exampleExif(await toJpeg(t, 0.6)), ex.EXAMPLE_XMP, 'Taken at the beach near home');
  }

  remove(id: number) { this.items.update(v => v.filter(i => i.id !== id)); }
  clear() { this.items.set([]); }

  copy(text: string) { void this.clipboard.copy(text); }

  onPaste(e: ClipboardEvent) {
    if (!this.host.nativeElement.offsetParent) return;
    if ((e.target as HTMLElement)?.closest?.('input, textarea, [contenteditable]')) return;
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length) { e.preventDefault(); this.addFiles(files); }
  }
}
