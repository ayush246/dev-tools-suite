import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSliderModule } from '@angular/material/slider';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { FileDropComponent } from '../shared/file-drop.component';
import { ToolGuideComponent } from '../shared/tool-guide.component';
import { XCell, XSheet, saveExcel, xDate } from '../shared/save';
import { LANGS, Lang, ownLang } from '../ocr/ocr-engine';
import { date } from '../shared/table';
import * as pdf from './convert';
import { Item, docx, joinPages, median, pageTable, toBlocks, value } from './layout';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { PasswordAskComponent } from '../shared/password-ask.component';
import { formatBytes, baseName, saveBlob } from '../../../lib/files';
import { LOCALE } from '../../../lib/locale';

type Job = 'excel' | 'word' | 'small' | 'stamp' | 'pictures';
interface Done { title: string; note: string; tables?: { name: string; rows: string[][] }[]; text?: string; save: () => void }

@Component({
  selector: 'app-pdf-convert',
  imports: [PasswordAskComponent, DropZoneComponent, ToolHeaderComponent, FileDropComponent, ToolGuideComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatProgressBarModule, MatSelectModule, MatSliderModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './pdf-convert.component.scss',
  templateUrl: './pdf-convert.component.html',
})
export class PdfConvertComponent implements OnDestroy {
  readonly JOBS: { id: Job; label: string; about: string; icon: string; go: string }[] = [
    { id: 'excel', label: 'Tables to Excel', about: 'Statements, bills, price lists', icon: 'table_view', go: 'Convert to Excel' },
    { id: 'word', label: 'Text to Word', about: 'Edit letters and agreements', icon: 'article', go: 'Convert to Word' },
    { id: 'small', label: 'Make it smaller', about: 'For email and upload limits', icon: 'compress', go: 'Make it smaller' },
    { id: 'stamp', label: 'Page numbers or watermark', about: 'Such as Draft or Confidential', icon: 'branding_watermark', go: 'Add to the PDF' },
    { id: 'pictures', label: 'Pages to pictures', about: 'One JPG or PNG for each page', icon: 'photo_library', go: 'Make pictures' },
  ];
  readonly job = signal<Job>('excel');
  readonly name = signal('');
  readonly size = signal(0);
  readonly total = signal(0);
  readonly range = signal('');
  readonly opening = signal(false);
  readonly working = signal('');
  readonly progress = signal(0);
  readonly error = signal('');
  readonly done = signal<Done | null>(null);

  readonly lang = signal<Lang>(ownLang());
  readonly LANGS = LANGS;
  readonly together = signal(true);
  readonly joinWrapped = signal(true);
  readonly level = signal<'light' | 'medium' | 'smallest'>('medium');
  readonly kind = signal<'jpg' | 'png'>('jpg');
  readonly sharp = signal(150);
  readonly st = signal<pdf.Stamp>({ numbers: true, place: 'center', style: 'of', start: 1, mark: '', strength: 20 });

  readonly pages = computed(() => pdf.pageList(this.range(), this.total()));
  readonly current = computed(() => this.JOBS.find(j => j.id === this.job())!);
  readonly ready = computed(() => !!this.pages() && (this.job() !== 'stamp' || this.st().numbers || !!this.st().mark.trim()));
  readonly Math = Math;
  private readonly preview = viewChild<ElementRef<HTMLElement>>('preview');
  private bytes = new Uint8Array();
  /** Opened with its password, but the owner doesn't allow changes. */
  private barred = false;
  private readonly asker = viewChild.required(PasswordAskComponent);
  private doc: PDFDocumentProxy | null = null;
  private cache = new Map<string, Item[]>();
  private run = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor() { inject(HandoffService).receive('/pdf-convert', h => { const f = h.file ?? h.files?.[0]; if (f) void this.open(f); }); }
  ngOnDestroy() { this.close(); }

  async example() { this.opening.set(true); try { await this.open(await pdf.samplePdf()); } finally { this.opening.set(false); } }
  readonly kb = formatBytes;
  count(n: number, w: string) { return `${n.toLocaleString(LOCALE)} ${w}${n === 1 ? '' : 's'}`; }

  async open(f: File) {
    this.opening.set(true); this.error.set('');
    try {
      let bytes = new Uint8Array(await f.arrayBuffer()), barred = false;
      if (!/%PDF-/.test(new TextDecoder('latin1').decode(bytes.subarray(0, 1024)))) throw new Error('Choose a PDF file.');
      const doc = await pdf.openPdf(bytes).catch(async e => {
        if (!(e instanceof pdf.LockedError)) throw e;
        const { unlockWith } = await import('../shared/pdf-lock'), got = await unlockWith(why => this.asker().ask(f.name, why), bytes, 'locked', false);
        if (!got) return null;
        bytes = new Uint8Array(got.bytes); barred = !got.mayChange;
        return pdf.openPdf(bytes);
      });
      if (!doc) return;
      this.close();
      this.barred = barred; this.bytes = bytes; this.doc = doc; this.name.set(f.name); this.size.set(f.size); this.total.set(doc.numPages);
      this.show();
    } catch (e) { this.error.set((e as Error).message); } finally { this.opening.set(false); }
  }
  close() {
    this.cancel(); void this.doc?.loadingTask.destroy(); this.doc = null; this.bytes = new Uint8Array(); this.cache.clear();
    this.total.set(0); this.range.set(''); this.done.set(null); this.error.set('');
  }
  pick(j: Job) { this.cancel(); this.job.set(j); this.changed(); }
  changed() { this.done.set(null); this.error.set(''); this.show(); }
  stamp(p: Partial<pdf.Stamp>) { this.st.update(s => ({ ...s, ...p })); this.changed(); }
  cancel() { this.run++; if (this.working()) { this.working.set(''); void pdf.stopReading(); } }

  /** The first chosen page, with the stamp on it when that's the job. */
  private show() {
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      const doc = this.doc, pages = this.pages();
      if (!doc || !pages) return;
      const run = this.run;
      let shown = doc, own = false;
      try {
        if (this.job() === 'stamp' && this.ready()) { shown = await pdf.openPdf(await pdf.stamp(this.bytes, this.st(), pages)); own = true; }
        const page = await shown.getPage(pages[0]), vp = page.getViewport({ scale: 1 }), c = await pdf.renderPage(page, Math.min(2, 900 / Math.max(vp.width, vp.height)));
        const box = this.preview()?.nativeElement;
        if (run === this.run && box) { c.setAttribute('aria-label', `Page ${pages[0]}`); c.style.cssText = 'max-width:100%;height:auto;max-height:78vh;border-radius:8px'; box.replaceChildren(c); }
      } catch { if (this.job() === 'stamp') this.error.set(this.locked); } finally { if (own) void shown.loadingTask.destroy(); }
    }, 250);
  }
  private readonly locked = 'This PDF is locked against changes. Print it to a new PDF, then use that copy.';

  async go() {
    const pages = this.pages(), doc = this.doc;
    if (!pages || !doc || !this.ready()) return;
    const run = ++this.run, job = this.job();
    const step: pdf.Progress = (n, of, what) => { if (run !== this.run) throw new Error('stopped'); this.progress.set((n / Math.max(1, of)) * 100); if (what) this.working.set(what); };
    if (this.barred && (job === 'stamp' || job === 'small')) { this.done.set(null); this.error.set('The owner of this PDF doesn\'t allow changes. Ask them for a copy you can change.'); return; }
    this.done.set(null); this.error.set(''); this.progress.set(0); this.working.set('Working…');
    try {
      const result = await (job === 'excel' ? this.toExcel(pages, step) : job === 'word' ? this.toWord(pages, step) : job === 'small' ? this.toSmall(step) : job === 'stamp' ? this.toStamp(pages) : this.toPictures(pages, step));
      if (run === this.run) this.done.set(result);
    } catch (e) {
      if (run !== this.run) return;
      const m = String((e as Error)?.message ?? '');
      this.error.set(/encrypted/i.test(m) ? this.locked : /memory|too large|allocation/i.test(m) ? 'This PDF is too big to do in one go. Try fewer pages.' : 'That didn\'t work with this PDF. Try fewer pages, or a different copy of the file.');
    } finally { if (run === this.run) this.working.set(''); }
  }

  /** Words and where they sit, read with OCR when a page is only a picture. */
  private async read(pages: number[], step: pdf.Progress) {
    const out: { items: Item[]; scan: boolean; width: number; height: number }[] = [];
    let used = false;
    for (const [i, no] of pages.entries()) {
      step(i, pages.length, `Reading page ${no}`);
      const page = await this.doc!.getPage(no), vp = page.getViewport({ scale: 1 });
      const key = String(no), scanKey = `${no} ${this.lang()}`;
      let items = this.cache.get(key) ?? await pdf.pageItems(page), scan = false;
      this.cache.set(key, items);
      if (items.reduce((n, x) => n + x.s.trim().length, 0) < 10) {
        scan = used = true;
        step(i, pages.length, `Reading page ${no}, which is a scan`);
        const old = this.cache.get(scanKey);
        items = old ?? await pdf.readScan(page, this.lang(), p => { try { step(i + p, pages.length); } catch { /* stopped */ } });
        step(i, pages.length);
        this.cache.set(scanKey, items);
      }
      out.push({ items, scan, width: vp.width, height: vp.height });
      page.cleanup();
    }
    if (used) void pdf.stopReading();
    return out;
  }
  private scans(r: { scan: boolean }[]) { const n = r.filter(p => p.scan).length; return n ? ` ${this.count(n, 'page')} ${n === 1 ? 'was a scan' : 'were scans'}, so check the letters and numbers there.` : ''; }

  private async toExcel(pages: number[], step: pdf.Progress): Promise<Done> {
    const read = await this.read(pages, step), parts = joinPages(read.map(p => pageTable(p.items, this.joinWrapped())), this.together()).filter(p => p.rows.length);
    if (!parts.length) return { title: 'No text found', note: 'There was nothing to read on these pages.', save: () => 0 };
    const no = (i: number) => pages[i - 1];
    const tables = parts.map(p => ({ name: p.from === p.to ? `Page ${no(p.from)}` : `Pages ${no(p.from)}-${no(p.to)}`, rows: p.rows }));
    const cell = (s: string): XCell => { if (/^\d{1,2}[/-](\d{1,2}|[a-z]{3})[/-]\d{2,4}$/i.test(s.trim())) { const d = date(s); if (d) return xDate(d); } return value(s); };
    const sheets = tables.map((t): XSheet => ({ name: t.name, rows: t.rows.map(r => r.map(cell)) }));
    const rows = tables.reduce((n, t) => n + t.rows.length, 0), found = tables.some(t => t.rows.some(r => r.length > 1));
    return {
      title: `${this.count(rows, 'row')} on ${this.count(tables.length, 'sheet')}`, tables: tables.map(t => ({ ...t, rows: t.rows.slice(0, 60) })),
      note: (found ? 'Compare a few rows and the totals with the PDF before you rely on them.' : 'No columns were found, so each line of text is on its own row.') + this.scans(read),
      save: () => void saveExcel(sheets, baseName(this.name()) + '.xlsx'),
    };
  }

  private async toWord(pages: number[], step: pdf.Progress): Promise<Done> {
    const read = await this.read(pages, step), body = median(read.flatMap(p => p.items.map(i => i.size)));
    const blocks = read.map(p => (p.items.length ? toBlocks(p.items, p.width, body) : []));
    const words = read.reduce((n, p) => n + p.items.reduce((k, i) => k + (i.s.match(/\S+/g)?.length ?? 0), 0), 0);
    if (!words) return { title: 'No text found', note: 'There was nothing to read on these pages.', save: () => 0 };
    const { zipSync, strToU8 } = await import('fflate');
    const files = docx(blocks, read[0].width, read[0].height), out = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
    const text = blocks.flat().slice(0, 60).map(b => (b.kind === 'table' ? b.rows.slice(0, 20).map(r => r.join('   ')).join('\n') : (b.bullet ? '• ' : '') + b.runs.map(r => r.s).join(''))).join('\n\n');
    return { title: `About ${this.count(words, 'word')}`, note: 'Text, headings, lists and tables are kept. Pictures, colours and exact positions are not.' + this.scans(read), text, save: () => saveBlob(out, baseName(this.name()) + '.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') };
  }

  private async toSmall(step: pdf.Progress): Promise<Done> {
    const l = this.level();
    const out = l === 'smallest' ? await pdf.flatten(this.doc!, step) : await pdf.shrink(this.bytes, l === 'light' ? 2200 : 1400, l === 'light' ? 0.8 : 0.6, step);
    const saved = 1 - out.length / this.bytes.length;
    if (saved < 0.03) return { title: 'This PDF is already small', note: l === 'smallest' ? `Nothing here would make it smaller than ${this.kb(this.bytes.length)}.` : 'Its pictures can\'t be shrunk much more at this setting. "Smallest" may still help if it holds scans.', save: () => 0 };
    return { title: `${this.kb(this.bytes.length)} is now ${this.kb(out.length)}`, note: `${Math.round(saved * 100)}% smaller.` + (l === 'smallest' ? ' Text can no longer be selected or searched.' : ' Text stays sharp and searchable.'), save: () => saveBlob(out, baseName(this.name()) + '-small.pdf', 'application/pdf') };
  }

  private async toStamp(pages: number[]): Promise<Done> {
    const out = await pdf.stamp(this.bytes, this.st(), pages);
    return { title: `Added to ${this.count(pages.length, 'page')}`, note: 'If the original was digitally signed, that signature no longer counts on this copy.', save: () => saveBlob(out, baseName(this.name()) + (this.st().numbers ? '-numbered.pdf' : '-marked.pdf'), 'application/pdf') };
  }

  private async toPictures(pages: number[], step: pdf.Progress): Promise<Done> {
    const files: Record<string, Uint8Array> = {}, ext = this.kind(), base = baseName(this.name()), pad = String(this.total()).length;
    for (const [i, no] of pages.entries()) {
      step(i, pages.length, `Making picture ${i + 1} of ${pages.length}`);
      const page = await this.doc!.getPage(no), vp = page.getViewport({ scale: 1 });
      const c = await pdf.renderPage(page, Math.min(this.sharp() / 72, 8000 / Math.max(vp.width, vp.height)));
      files[`${base}-${String(no).padStart(pad, '0')}.${ext}`] = new Uint8Array(await (await pdf.toBlob(c, ext === 'jpg' ? 'image/jpeg' : 'image/png', 0.9)).arrayBuffer());
      page.cleanup();
    }
    const names = Object.keys(files), total = names.reduce((n, k) => n + files[k].length, 0);
    const { zipSync } = await import('fflate');
    return {
      title: this.count(names.length, 'picture'), note: this.kb(total) + (names.length > 1 ? ' in total, downloaded together as one zip file.' : '.'),
      save: () => (names.length === 1 ? saveBlob(files[names[0]], names[0], ext === 'jpg' ? 'image/jpeg' : 'image/png') : saveBlob(zipSync(files, { level: 0 }), base + '-pictures.zip', 'application/zip')),
    };
  }
  nothing(d: Done) { return /^No text|already small/.test(d.title); }
}
