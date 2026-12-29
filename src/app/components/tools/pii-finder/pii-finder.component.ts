import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { HandoffService } from '../../../lib/handoff.service';
import { PII, PII_TYPES, PiiMatch, PiiType, RISK_ORDER, Risk, findPii, maskText, maskValue } from './pii';
import { Extracted, Segment, extractDocx, extractPptx, extractSheets, extractText, kindOf, maskedWorkbook } from './extract';
import { EXAMPLE_TEXT, exampleWorkbook } from './example';
import { saveBlob, formatBytes } from '../../../lib/files';
import { ToastService } from '../../../lib/toast.service';
import { DropZoneComponent } from '../shared/drop-zone.component';

interface Source {
  id: number;
  name: string;
  kind: 'paste' | 'text' | 'sheet' | 'docx' | 'pptx' | 'pdf';
  size: number;
  status: 'reading' | 'done' | 'error';
  error?: string;
  parts?: string;
  notes: string[];
  /** Number of cells / lines / paragraphs checked. */
  checked: number;
  found: Found[];
  file?: File;
  /** SheetJS workbook, kept for the masked copy. */
  wb?: unknown;
}

export interface Found { m: PiiMatch; seg: Segment; src: Source; masked: string; /** Every match in the same segment, so the snippet can mask its neighbours. */ sib: PiiMatch[] }

const ICON: Record<Source['kind'], string> = { paste: 'content_paste', text: 'description', sheet: 'table_chart', docx: 'article', pptx: 'slideshow', pdf: 'picture_as_pdf' };
const SHOW = 300;
const tick = () => new Promise<void>(r => setTimeout(r));

@Component({
  selector: 'app-pii-finder',
  imports: [DropZoneComponent, ToolHeaderComponent, MatButtonModule, MatIconModule, MatMenuModule, MatProgressBarModule, MatSlideToggleModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pii-finder.component.html',
  styleUrl: './pii-finder.component.scss',
})
export class PiiFinderComponent {
  private readonly toast = inject(ToastService);
  private handoff = inject(HandoffService);
  readonly PII = PII;
  readonly ICON = ICON;
  readonly TYPES = PII_TYPES;
  readonly GROUPS: { risk: Risk; label: string }[] = [{ risk: 'high', label: 'High risk' }, { risk: 'medium', label: 'Medium' }, { risk: 'low', label: 'Low' }];

  readonly paste = signal('');
  readonly sources = signal<Source[]>([]);
  readonly busy = signal<{ name: string; pct: number } | null>(null);
  readonly filter = signal<PiiType | 'high' | null>(null);
  readonly reveal = signal(false);
  readonly limit = signal(SHOW);
  private nextId = 1;
  private pasteTimer?: ReturnType<typeof setTimeout>;
  readonly pasteSrc = signal<Source | null>(null);
  /** Empty-state "and N more" types, and the extra advice lines. */
  readonly moreTypes = signal(false);
  readonly moreAdvice = signal(false);
  readonly otherCount = PII_TYPES.filter(t => t.risk !== 'high').length;

  constructor() {
    this.handoff.receive('/pii-finder', h => {
      if (h.text) this.setPaste(h.text, true);
      const files = h.files ?? (h.file ? [h.file] : []);
      if (files.length) this.addFiles(files);
    });
  }

  /** Every source including the pasted text, in display order. */
  readonly all = computed(() => { const p = this.pasteSrc(); return p ? [p, ...this.sources()] : this.sources(); });
  readonly found = computed(() => this.all().flatMap(s => s.found));
  readonly hasInput = computed(() => this.all().length > 0 || !!this.busy());
  /** Anything typed or opened: switches from the centred empty layout to input + results. */
  readonly active = computed(() => this.hasInput() || this.paste().length > 0);
  /** Sentence-case singular name, e.g. "Card number", "IP address". */
  typeName(t: PiiType) { const s = PII[t].one; return s[0].toUpperCase() + s.slice(1); }
  readonly counts = computed(() => {
    const c = new Map<PiiType, number>();
    for (const f of this.found()) c.set(f.m.type, (c.get(f.m.type) ?? 0) + 1);
    return c;
  });
  readonly tiles = computed(() => PII_TYPES.filter(t => this.counts().has(t.id)).map(t => ({ t, n: this.counts().get(t.id)! })));
  readonly highCount = computed(() => this.found().filter(f => PII[f.m.type].risk === 'high').length);
  readonly shown = computed(() => {
    const f = this.filter();
    const list = this.found().filter(x => !f || (f === 'high' ? PII[x.m.type].risk === 'high' : x.m.type === f));
    return list.sort((a, b) => RISK_ORDER[PII[a.m.type].risk] - RISK_ORDER[PII[b.m.type].risk]);
  });
  readonly verdict = computed(() => {
    const n = this.found().length;
    if (!n) return 'No personal data found';
    return `Found ${n.toLocaleString()} ${n === 1 ? 'piece' : 'pieces'} of personal data`;
  });

  // ── Input ────────────────────────────────────────────────────────────────

  setPaste(text: string, now = false) {
    this.paste.set(text);
    clearTimeout(this.pasteTimer);
    const run = () => {
      const t = this.paste();
      if (!t.trim()) { this.pasteSrc.set(null); return; }
      const ex = extractText(t);
      const src: Source = { id: 0, name: 'Pasted text', kind: 'paste', size: t.length, status: 'done', parts: ex.parts, notes: [], checked: ex.segments.length, found: [] };
      src.found = this.scanSync(ex.segments, src);
      this.pasteSrc.set(src);
      this.limit.set(SHOW);
    };
    if (now) run(); else this.pasteTimer = setTimeout(run, 300);
  }

  private scanSync(segs: Segment[], src: Source): Found[] {
    const out: Found[] = [];
    for (const seg of segs) this.scanSeg(seg, src, out);
    return out;
  }

  private scanSeg(seg: Segment, src: Source, out: Found[]) {
    const ms = findPii(seg.text, seg.context);
    for (const m of ms) out.push({ m, seg, src, masked: maskValue(m.type, m.value), sib: ms });
  }

  pick(input: HTMLInputElement) {
    if (input.files?.length) this.addFiles([...input.files]);
    input.value = '';
  }

  async addFiles(files: File[]) {
    for (const file of files) {
      const src: Source = { id: this.nextId++, name: file.name, kind: (kindOf(file.name) ?? 'text') as Source['kind'], size: file.size, status: 'reading', notes: [], checked: 0, found: [], file };
      this.sources.update(s => [...s, src]);
      if (!kindOf(file.name) && !/^text\//.test(file.type)) {
        this.done(src, { status: 'error', error: 'This kind of file can\'t be checked. Try a spreadsheet, Word, PowerPoint, PDF or text file.' });
        continue;
      }
      try {
        this.busy.set({ name: file.name, pct: 0 });
        await tick();
        const ex = await this.extract(file, src);
        src.parts = ex.parts;
        src.notes = ex.notes;
        src.checked = ex.segments.length;
        // Scan in slices so a 50,000-row sheet doesn't freeze the page.
        const found: Found[] = [];
        for (let i = 0; i < ex.segments.length; i += 4000) {
          for (const seg of ex.segments.slice(i, i + 4000)) this.scanSeg(seg, src, found);
          this.busy.set({ name: file.name, pct: Math.round(((i + 4000) / ex.segments.length) * 100) });
          await tick();
        }
        this.done(src, { status: 'done', found });
      } catch (e) {
        this.done(src, { status: 'error', error: e instanceof Error && e.message ? e.message : 'This file could not be read. It may be damaged or password-protected.' });
      }
    }
    this.busy.set(null);
    this.limit.set(SHOW);
  }

  private done(src: Source, patch: Partial<Source>) {
    Object.assign(src, patch);
    this.sources.update(s => s.map(x => (x.id === src.id ? { ...src } : x)));
    // Found items point at their source; keep them pointing at the new object.
    const fresh = this.sources().find(x => x.id === src.id)!;
    for (const f of fresh.found) f.src = fresh;
  }

  private async extract(file: File, src: Source): Promise<Extracted> {
    const kind = kindOf(file.name);
    const buf = new Uint8Array(await file.arrayBuffer());
    if (kind === 'sheet') {
      const XLSX = await import('xlsx');
      const r = extractSheets(XLSX as never, buf);
      src.wb = r.wb;
      return r;
    }
    if (kind === 'docx') return extractDocx(buf);
    if (kind === 'pptx') return extractPptx(buf);
    if (kind === 'pdf') return this.extractPdf(buf, file.name);
    const ext = file.name.toLowerCase().split('.').pop();
    return extractText(new TextDecoder().decode(buf), ext === 'eml' ? 'eml' : ext === 'html' || ext === 'htm' ? 'html' : 'text');
  }

  private async extractPdf(data: Uint8Array, name: string): Promise<Extracted> {
    const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist');
    if (!GlobalWorkerOptions.workerSrc) GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
    let doc;
    try {
      doc = await getDocument({ data, standardFontDataUrl: '/pdfjs/standard_fonts/', cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, isEvalSupported: false }).promise;
    } catch (e) {
      throw new Error((e as Error)?.name === 'PasswordException' ? 'This PDF is password-protected. Open it, save a copy without a password, and try again.' : 'This PDF could not be read.');
    }
    const segments: Segment[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      let line = '';
      for (const it of tc.items as { str?: string; hasEOL?: boolean }[]) {
        if (it.str == null) continue;
        line += it.str;
        if (it.hasEOL) { if (line.trim()) segments.push({ text: line, where: `Page ${p}` }); line = ''; }
      }
      if (line.trim()) segments.push({ text: line, where: `Page ${p}` });
      page.cleanup();
      this.busy.set({ name, pct: Math.round((p / doc.numPages) * 50) });
      if (p % 5 === 0) await tick();
    }
    const n = doc.numPages;
    await doc.destroy();
    const notes = segments.length ? [] : ['No text found. This looks like a scanned PDF — run it through Text from Image (OCR) first, then paste the text here.'];
    return { kind: 'pdf', segments, notes, parts: `${n} ${n === 1 ? 'page' : 'pages'}` };
  }

  remove(src: Source) {
    if (src.kind === 'paste') { this.paste.set(''); this.pasteSrc.set(null); }
    else this.sources.update(s => s.filter(x => x.id !== src.id));
    const f = this.filter();
    if (f && f !== 'high' && !this.counts().has(f)) this.filter.set(null);
  }

  clear() {
    this.paste.set('');
    this.pasteSrc.set(null);
    this.sources.set([]);
    this.filter.set(null);
    this.reveal.set(false);
    this.moreAdvice.set(false);
  }

  async example() {
    this.clear();
    this.setPaste(EXAMPLE_TEXT, true);
    const XLSX = await import('xlsx');
    const data = exampleWorkbook(XLSX as never);
    this.addFiles([new File([data as BlobPart], 'Example customer list.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })]);
  }

  // ── Results ──────────────────────────────────────────────────────────────

  setFilter(f: PiiType | 'high' | null) { this.filter.set(this.filter() === f ? null : f); this.limit.set(SHOW); }

  shownValue(f: Found) { return this.reveal() ? f.m.value : f.masked; }

  /** The text around a finding, with the value masked unless revealed. */
  snippet(f: Found): { pre: string; val: string; post: string } {
    const t = f.seg.text, s = f.m.start, e = f.m.end;
    let before = t.slice(0, s), after = t.slice(e);
    if (!this.reveal()) {
      before = maskText(before, f.sib.filter(m => m.end <= s), '•');
      after = maskText(after, f.sib.filter(m => m.start >= e).map(m => ({ ...m, start: m.start - e, end: m.end - e })), '•');
    }
    const pre = before.slice(-32), post = after.slice(0, 32);
    return { pre: (before.length > 32 ? '…' : '') + pre, val: this.shownValue(f), post: post + (after.length > 32 ? '…' : '') };
  }

  canMask(s: Source) { return s.status === 'done' && s.found.length > 0 && (s.kind === 'paste' || s.kind === 'text' || s.kind === 'sheet'); }
  maskHint(s: Source) {
    if (s.kind === 'pdf') return 'For PDFs, use PDF Editor → Redact to black out the items found';
    if (s.kind === 'docx' || s.kind === 'pptx') return 'Masked copies are made for text and spreadsheet files. Edit this file in Word / PowerPoint using the list.';
    return '';
  }

  async downloadMasked(s: Source) {
    if (s.kind === 'sheet' && s.wb) {
      const XLSX = await import('xlsx');
      const byCell = new Map<string, Found[]>();
      for (const f of s.found) { const k = `${f.seg.sheet}|${f.seg.r}|${f.seg.c}`; byCell.set(k, [...(byCell.get(k) ?? []), f]); }
      const cells = [...byCell.values()].map(fs => ({ sheet: fs[0].seg.sheet!, r: fs[0].seg.r!, c: fs[0].seg.c!, masked: maskText(fs[0].seg.text, fs.map(f => f.m), 'X') }));
      const out = maskedWorkbook(XLSX, s.wb, cells, s.name);
      saveBlob(out.data as BlobPart, out.name, out.type);
    } else {
      const text = s.kind === 'paste' ? this.paste() : await s.file!.text();
      const masked = text.split(/(\r?\n)/).map(part => (/^\r?\n$/.test(part) ? part : maskText(part, findPii(part), 'X'))).join('');
      const dot = s.name.lastIndexOf('.');
      saveBlob(masked, s.kind === 'paste' ? 'pasted text (masked).txt' : `${dot > 0 ? s.name.slice(0, dot) : s.name} (masked)${dot > 0 ? s.name.slice(dot) : ''}`, 'text/plain');
    }
    this.toast.show('Masked copy downloaded. Check it before you share it.');
  }

  openInMasker() { this.handoff.send({ path: '/data-masker', text: this.paste() }); }

  exportCsv() {
    const q = (v: string) => (/[",\n]/.test(v) || /^[=+\-@]/.test(v) ? `"${(/^[=+\-@]/.test(v) ? "'" : '') + v.replace(/"/g, '""')}"` : v);
    const rows = [['File', 'Location', 'Type', 'Risk', 'Value (masked)', 'How sure']];
    for (const f of this.shown()) rows.push([f.src.name, f.seg.where, this.typeName(f.m.type) + (f.m.note ? ` (${f.m.note})` : ''), PII[f.m.type].risk, maskValue(f.m.type, f.m.value, 'X'), f.m.checked ? 'Confirmed (check digit)' : 'Possible']);
    saveBlob('\ufeff' + rows.map(r => r.map(q).join(',')).join('\r\n'), 'personal-data-report.csv', 'text/csv');
    this.toast.show('Report downloaded (values are masked)');
  }

  readonly sizeText = formatBytes;
  /** Sheets / pages / slides — skipped when it would just repeat the "checked" count. */
  partsText(s: Source) { return s.kind === 'pptx' || s.kind === 'pdf' || (s.kind === 'sheet' && !/\.(csv|tsv)$/i.test(s.name)) ? s.parts : ''; }
  checkedText(s: Source) {
    const unit = s.kind === 'sheet' ? 'cells' : s.kind === 'pdf' || s.kind === 'paste' || s.kind === 'text' ? 'lines' : s.kind === 'pptx' ? 'text boxes' : 'paragraphs';
    return `${s.checked.toLocaleString()} ${unit}`;
  }
}
