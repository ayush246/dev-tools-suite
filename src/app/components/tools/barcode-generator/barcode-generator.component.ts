import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { injectCopy } from '../../../lib/clipboard.service';
import { saveBlob } from '../../../lib/files';
import { HandoffService } from '../../../lib/handoff.service';
import { LETTER, LOCALE } from '../../../lib/locale';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { ColumnSelectComponent } from '../shared/column-select.component';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { FileDropComponent } from '../shared/file-drop.component';
import { ACCEPT, Table, openSheets, sheetFromText, text, toTable } from '../shared/table';
import * as b from './barcode';
import { pause } from '../../../lib/platform';

const EXAMPLE = 'Product,Code,Price,Copies\nTea set,TEA-0101,48.50,2\nCoffee cup,CUP-0207,6.00,4\nSugar bowl,BOWL-0310,12.25,1\nTeapot,POT-0044,29.00,2\nMilk jug,JUG-0102,9.75,3';

@Component({
  selector: 'app-barcode-generator',
  imports: [ToolHeaderComponent, FileDropComponent, DropZoneComponent, ColumnSelectComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatProgressBarModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './barcode-generator.component.scss',
  templateUrl: './barcode-generator.component.html',
})
export class BarcodeGeneratorComponent {
  private readonly safe = inject(DomSanitizer);
  readonly KINDS = b.KINDS;
  readonly PAPERS = LETTER ? [...b.PAPERS].sort((x, y) => +y.id.startsWith('us') - +x.id.startsWith('us')) : b.PAPERS;
  readonly ACCEPT = ACCEPT;
  readonly copy = injectCopy();
  readonly mode = signal<'one' | 'many'>('one');
  readonly kind = signal<b.Kind>('code128');
  readonly value = signal('ORD-24017');
  readonly shown = signal(true);
  readonly height = signal(15);
  readonly drawing = signal<b.Drawing | null>(null);
  readonly problem = signal('');

  readonly table = signal<Table | null>(null);
  readonly name = signal('');
  readonly code = signal(0);
  readonly above = signal(-1);
  readonly below = signal(-1);
  readonly copies = signal(-1);
  readonly paper = signal(this.PAPERS[0].id);
  readonly skip = signal(0);
  readonly opening = signal(false);
  readonly error = signal('');
  readonly working = signal(false);
  readonly progress = signal(0);

  readonly about = computed(() => this.KINDS.find(k => k.id === this.kind())!);
  readonly picture = computed(() => { const d = this.drawing(); return d ? this.safe.bypassSecurityTrustUrl('data:image/svg+xml,' + encodeURIComponent(d.svg)) : null; });
  readonly sheet = computed(() => this.PAPERS.find(p => p.id === this.paper())!);
  readonly perPage = computed(() => this.sheet().cols * this.sheet().rows);
  readonly items = computed(() => {
    const t = this.table(), k = this.kind(), good: b.Label[] = [], bad: { row: number; value: string; error: string }[] = [];
    if (!t) return { good, bad };
    const get = (r: Table['rows'][number], c: number) => (c < 0 ? '' : text(r[c]));
    const long = b.fullLength(k, t.rows.map(r => get(r, this.code())).filter(Boolean));
    t.rows.forEach((r, i) => {
      const raw = get(r, this.code());
      if (!raw) return;
      const c = b.clean(k, /^\d+$/.test(raw) ? raw.padStart(long, '0') : raw);
      if ('error' in c) { bad.push({ row: t.rowNo[i], value: raw, error: c.error }); return; }
      const n = this.copies() < 0 ? 1 : Math.min(1000, Math.max(0, Math.round(Number(get(r, this.copies())) || 0)));
      for (let j = 0; j < n && good.length < 20_000; j++) good.push({ value: c.value, above: get(r, this.above()), below: get(r, this.below()) });
    });
    return { good, bad };
  });
  readonly pages = computed(() => Math.ceil((this.items().good.length + this.skip()) / this.perPage()));
  /** The first few labels, drawn as they will print. */
  readonly samples = signal<{ label: b.Label; src: ReturnType<DomSanitizer['bypassSecurityTrustUrl']> }[]>([]);
  private run = 0;

  constructor() {
    inject(HandoffService).receive('/barcode-generator', h => { const f = h.file ?? h.files?.[0]; if (f) void this.open(f); else if (h.text) { this.mode.set('one'); this.value.set(h.text.trim().slice(0, 300)); } });
    effect(done => {
      const c = b.clean(this.kind(), this.value()), look = { height: this.height(), text: this.shown() };
      let live = true;
      done(() => { live = false; });
      if ('error' in c) { this.drawing.set(null); this.problem.set(c.error); return; }
      b.draw(this.kind(), c.value, look).then(d => { if (live) { this.drawing.set(d); this.problem.set(''); } }, (e: Error) => { if (live) { this.drawing.set(null); this.problem.set(e.message); } });
    });
    effect(() => {
      const k = this.kind(), text = this.shown(), run = ++this.run, seen = new Set<string>();
      const first = this.items().good.filter(l => !seen.has(l.value) && seen.add(l.value)).slice(0, 12);
      void Promise.allSettled(first.map(async label => ({ label, src: this.safe.bypassSecurityTrustUrl('data:image/svg+xml,' + encodeURIComponent((await b.draw(k, label.value, { height: 10, text })).svg)) })))
        .then(all => { if (run === this.run) this.samples.set(all.flatMap(x => (x.status === 'fulfilled' ? [x.value] : []))); });
    });
  }

  count(n: number, w: string) { return `${n.toLocaleString(LOCALE)} ${w}${n === 1 ? '' : 's'}`; }
  setKind(k: b.Kind) {
    const old = this.about();
    this.kind.set(k);
    // Swap the sample too, unless something else was typed that still works.
    if (this.value() === old.sample || 'error' in b.clean(k, this.value())) this.value.set(this.about().sample);
  }
  example() { this.load(toTable(sheetFromText(EXAMPLE)), 'Example list'); this.kind.set('code128'); }
  async open(f: File) {
    this.mode.set('many'); this.opening.set(true); this.error.set('');
    try { const t = toTable((await openSheets(f))[0]); if (!t.rows.length) throw new Error('This list has no rows.'); this.load(t, f.name); } catch (e) { this.error.set((e as Error).message); } finally { this.opening.set(false); }
  }
  private load(t: Table, name: string) {
    const find = (re: RegExp, not = -1) => t.heads.findIndex((h, i) => i !== not && re.test(h));
    const code = Math.max(0, find(/code|sku|ean|upc|gtin|isbn|number|\bid\b/i));
    this.mode.set('many'); this.error.set('');
    this.table.set(t); this.name.set(name); this.code.set(code);
    this.above.set(find(/name|product|title|description|item/i, code)); this.below.set(find(/price/i, code)); this.copies.set(find(/copies|quantity|qty|labels/i, code));
  }
  close() { this.table.set(null); this.error.set(''); }

  file(ext: string) { return `barcode-${this.value().trim().replace(/[^\w-]+/g, '-').slice(0, 40)}.${ext}`; }
  async png() { const d = this.drawing(); if (d) saveBlob(await b.png(d, 1200), this.file('png'), 'image/png'); }
  svg() { const d = this.drawing(); if (d) saveBlob(d.svg, this.file('svg'), 'image/svg+xml'); }
  copyPng() { const d = this.drawing(); if (d) void this.copy.copyImage(b.png(d, 1200)); }

  async pdf() {
    await this.busy(async step => saveBlob(await b.labelPdf(this.items().good, this.kind(), this.sheet(), this.shown(), this.skip(), step), 'barcode-labels.pdf', 'application/pdf'));
  }
  async zip() {
    await this.busy(async step => {
      const files: Record<string, Uint8Array> = {}, all = [...new Set(this.items().good.map(l => l.value))];
      for (const [i, v] of all.entries()) {
        if (i % 20 === 0) await step(i);
        const name = v.replace(/[^\w-]+/g, '-').slice(0, 60);
        files[`${name}${files[name + '.png'] ? '-' + (i + 1) : ''}.png`] = new Uint8Array(await (await b.png(await b.draw(this.kind(), v, { height: 15, text: this.shown() }), 1000)).arrayBuffer());
      }
      const { zipSync } = await import('fflate');
      saveBlob(zipSync(files, { level: 0 }), 'barcodes.zip', 'application/zip');
    });
  }
  private async busy(job: (step: (n: number) => Promise<void>) => Promise<void>) {
    this.working.set(true); this.error.set(''); this.progress.set(0);
    try { await job(async n => { this.progress.set((n / this.items().good.length) * 100); await pause(); }); } catch (e) { this.error.set((e as Error).message); } finally { this.working.set(false); }
  }
  whole(v: string, hi: number) { return Math.min(hi, Math.max(0, Math.round(Number(v) || 0))); }
}
