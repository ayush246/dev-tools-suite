import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, effect, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatSliderModule } from '@angular/material/slider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { saveBlob } from '../../../lib/files';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { FileDropComponent } from '../shared/file-drop.component';
import { loadImage } from '../shared/load-image';
import { ToolGuideComponent } from '../shared/tool-guide.component';
import { MAX, crop, layouts, place } from './layout';
import { Photo, paint, samples } from './paint';

@Component({
  selector: 'app-collage',
  imports: [ToolHeaderComponent, DropZoneComponent, FileDropComponent, ToolGuideComponent, MatButtonModule, MatButtonToggleModule, MatIconModule, MatSliderModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './collage.component.scss',
  templateUrl: './collage.component.html',
})
export class CollageComponent implements OnDestroy {
  readonly MAX = MAX;
  readonly SHAPES: { id: string; label: string; about: string; w: number; h: number }[] = [
    { id: 'square', label: 'Square', about: '1:1', w: 1, h: 1 }, { id: 'post', label: 'Portrait', about: '4:5', w: 4, h: 5 }, { id: 'story', label: 'Story', about: '9:16', w: 9, h: 16 },
    { id: 'wide', label: 'Wide', about: '16:9', w: 16, h: 9 }, { id: 'photo', label: 'Photo print', about: '3:2', w: 3, h: 2 }, { id: 'page', label: 'Page', about: 'A4', w: 210, h: 297 },
  ];
  readonly COLORS = ['#ffffff', '#111318', '#f3ede2', '#dbe9f6', '#f8d7da'];
  readonly photos = signal<Photo[]>([]);
  readonly layoutId = signal('grid');
  readonly shapeId = signal('square');
  /** In thousandths of the shorter side. */
  readonly gap = signal(15);
  readonly round = signal(0);
  readonly back = signal('#ffffff');
  readonly size = signal(2048);
  readonly type = signal<'jpeg' | 'png'>('jpeg');
  readonly chosen = signal<number | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');

  readonly layouts = computed(() => layouts(this.photos().length));
  readonly layout = computed(() => this.layouts().find(l => l.id === this.layoutId()) ?? this.layouts()[0]);
  readonly shape = computed(() => this.SHAPES.find(s => s.id === this.shapeId())!);
  readonly photo = computed(() => this.photos().find(p => p.id === this.chosen()) ?? null);
  /** Width and height with the longer side at `long`. */
  private dims(long: number) { const { w, h } = this.shape(), k = long / Math.max(w, h); return { w: Math.round(w * k), h: Math.round(h * k) }; }
  readonly saved = computed(() => this.dims(this.size()));
  private cells(w: number, h: number) { return place(this.layout()?.cells ?? [], w, h, (this.gap() / 1000) * Math.min(w, h)); }
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private id = 0;
  private drag: { x: number; y: number; id: number; dx: number; dy: number; roomX: number; roomY: number } | null = null;

  constructor() {
    inject(HandoffService).receive('/collage', h => { const f = h.files ?? (h.file ? [h.file] : []); if (f.length) void this.add(f); });
    effect(() => {
      const c = this.canvas()?.nativeElement, photos = this.photos();
      if (!c || !photos.length) return;
      const { w, h } = this.dims(1400), cells = this.cells(w, h), g = c.getContext('2d')!, at = photos.findIndex(p => p.id === this.chosen());
      if (c.width !== w) c.width = w;
      if (c.height !== h) c.height = h;
      paint(g, w, h, cells, photos, this.back(), (this.round() / 1000) * Math.min(w, h));
      const k = cells[at];
      if (k && photos.length > 1) { g.lineWidth = 8; g.strokeStyle = '#fff'; g.strokeRect(k.x + 4, k.y + 4, k.w - 8, k.h - 8); g.lineWidth = 5; g.strokeStyle = '#257de0'; g.strokeRect(k.x + 4, k.y + 4, k.w - 8, k.h - 8); }
    });
  }
  ngOnDestroy() { this.photos().forEach(p => p.bmp.close()); }

  async add(files: readonly File[]) {
    if (this.busy()) return;
    this.busy.set(true); this.error.set('');
    const room = MAX - this.photos().length, list = files.filter(f => f.type.startsWith('image/') || /\.hei[cf]$/i.test(f.name)), bad: string[] = [];
    for (const f of list.slice(0, room)) {
      try {
        const bmp = await loadImage(f), c = document.createElement('canvas'), s = crop(bmp.width, bmp.height, 1, 1, 1, 0, 0);
        c.width = c.height = 96; c.getContext('2d')!.drawImage(bmp, s.x, s.y, s.w, s.h, 0, 0, 96, 96);
        this.photos.update(p => [...p, { id: ++this.id, name: f.name, bmp, thumb: c.toDataURL('image/jpeg', 0.8), zoom: 1, dx: 0, dy: 0 }]);
      } catch { bad.push(f.name); }
    }
    this.error.set(bad.length ? `Couldn't open ${bad.join(', ')}.` : list.length > room ? `A collage holds up to ${MAX} photos, so some were left out.` : !list.length && files.length ? 'Choose pictures, such as JPG, PNG or HEIC.' : '');
    this.busy.set(false);
  }
  addFrom(el: HTMLInputElement) { void this.add([...(el.files ?? [])]); }
  async example() { await this.add(await samples()); }
  clear() { this.photos().forEach(p => p.bmp.close()); this.photos.set([]); this.chosen.set(null); this.error.set(''); }
  patch(p: Partial<Photo>) { const id = this.chosen(); this.photos.update(l => l.map(x => (x.id === id ? { ...x, ...p } : x))); }
  remove() { const p = this.photo(); if (p) { this.photos.update(l => l.filter(x => x !== p)); p.bmp.close(); this.chosen.set(null); } }
  swap(by: -1 | 1) { const l = [...this.photos()], i = l.findIndex(p => p.id === this.chosen()), j = (i + by + l.length) % l.length; if (i < 0) return; [l[i], l[j]] = [l[j], l[i]]; this.photos.set(l); }
  shuffle() { this.photos.update(l => [...l.slice(1), l[0]]); }

  down(e: PointerEvent) {
    const c = e.currentTarget as HTMLCanvasElement, b = c.getBoundingClientRect(), k = c.width / b.width, x = (e.clientX - b.left) * k, y = (e.clientY - b.top) * k;
    const cells = this.cells(c.width, c.height), i = cells.findIndex(r => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h), p = this.photos()[i];
    this.chosen.set(p?.id ?? null);
    if (!p) return;
    c.setPointerCapture(e.pointerId);
    // How far the photo can move in its cell, in screen pixels, from the middle.
    const s = crop(p.bmp.width, p.bmp.height, cells[i].w, cells[i].h, p.zoom, 0, 0), px = cells[i].w / s.w / k;
    this.drag = { x: e.clientX, y: e.clientY, id: p.id, dx: p.dx, dy: p.dy, roomX: ((p.bmp.width - s.w) / 2) * px, roomY: ((p.bmp.height - s.h) / 2) * px };
  }
  move(e: PointerEvent) {
    const d = this.drag, lim = (n: number) => Math.min(1, Math.max(-1, n));
    if (d) this.patch({ dx: d.roomX > 0.5 ? lim(d.dx - (e.clientX - d.x) / d.roomX) : d.dx, dy: d.roomY > 0.5 ? lim(d.dy - (e.clientY - d.y) / d.roomY) : d.dy });
  }
  up() { this.drag = null; }

  async save() {
    this.busy.set(true); this.error.set('');
    try {
      const { w, h } = this.saved(), c = document.createElement('canvas');
      c.width = w; c.height = h;
      paint(c.getContext('2d')!, w, h, this.cells(w, h), this.photos(), this.back(), (this.round() / 1000) * Math.min(w, h));
      const t = this.type(), blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/' + t, 0.92));
      if (!blob) throw new Error();
      saveBlob(blob, `collage.${t === 'jpeg' ? 'jpg' : 'png'}`);
    } catch { this.error.set('The picture couldn\'t be saved at this size. Try a smaller one.'); } finally { this.busy.set(false); }
  }
}
