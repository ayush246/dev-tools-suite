import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatSelectModule } from '@angular/material/select';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { ColumnSelectComponent } from '../shared/column-select.component';
import { FileDropComponent } from '../shared/file-drop.component';
import { ToolGuideComponent } from '../shared/tool-guide.component';
import { saveExcel } from '../shared/save';
import { ACCEPT, Sheet, Table, openSheets, sheetFromText, toTable } from '../shared/table';
import { CALCS, COLORS, FONT, Mark, Spec, TYPES, aggregate, cut, draw, example, heightOf, isCode, label, nameOf, suggest } from './chart';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { baseName, saveBlob } from '../../../lib/files';
import { LOCALE } from '../../../lib/locale';

const W = 1000, M = 44, GAP = 36;
interface Placed { id: number; x: number; y: number; w: number; h: number }

@Component({
  selector: 'app-chart-maker',
  imports: [DropZoneComponent, ToolHeaderComponent, FileDropComponent, ToolGuideComponent, ColumnSelectComponent, MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatMenuModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './chart-maker.component.scss',
  templateUrl: './chart-maker.component.html',
})
export class ChartMakerComponent {
  readonly ACCEPT = ACCEPT; readonly TYPES = TYPES; readonly CALCS = CALCS;
  readonly name = signal('');
  readonly title = signal('');
  readonly sheets = signal<Sheet[]>([]);
  readonly sheet = signal(0);
  readonly table = signal<Table | null>(null);
  readonly charts = signal<Spec[]>([]);
  readonly selected = signal(0);
  readonly filterCol = signal(-1);
  readonly filterValues = signal<string[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly tip = signal<{ x: number; y: number; head: string; lines: string[] } | null>(null);
  readonly boxes = signal<Placed[]>([]);
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly fonts = signal(false);
  private marks: Mark[] = [];
  private ids = 1;

  readonly chart = computed(() => this.charts().find(c => c.id === this.selected()) ?? null);
  readonly filter = computed(() => (this.filterCol() >= 0 && this.filterValues().length ? { col: this.filterCol(), values: this.filterValues() } : null));
  readonly options = computed(() => { const t = this.table(), c = this.filterCol(); return t && c >= 0 ? [...new Set(t.rows.map(r => label(r[c])))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).slice(0, 500) : []; });
  readonly data = computed(() => { const t = this.table(), f = this.filter(); return t ? this.charts().map(s => ({ s, name: nameOf(t, s), d: aggregate(t, s, f) })) : []; });
  readonly skipped = computed(() => this.data().find(x => x.s.id === this.selected())?.d.skipped ?? 0);
  readonly isDate = computed(() => { const c = this.chart(), t = this.table(); return !!c && !!t && c.by >= 0 && t.types[c.by] === 'date'; });
  /** Ready-made questions this file can answer, leaving out charts already on the page. */
  readonly ideas = computed(() => {
    const t = this.table(); if (!t) return [];
    const main = suggest(t).find(s => s.value >= 0)?.value ?? -1, nums = t.heads.map((_, c) => c).filter(c => c !== main && t.types[c] === 'number' && !isCode(t.heads[c])).slice(0, 2);
    const D = t.types.indexOf('date'), cats = t.heads.map((_, c) => c).filter(c => { if (t.types[c] !== 'text') return false; const n = new Set(t.rows.map(r => label(r[c]))).size; return n > 1 && n <= Math.max(50, t.rows.length * 0.3); });
    const have = new Set(this.charts().map(s => nameOf(t, s))), out: Omit<Spec, 'id'>[] = [];
    for (const value of [...(main >= 0 ? [main] : []), ...nums, -1]) {
      const base = { title: '', per: 'month' as const, split: -1, value, calc: value < 0 ? 'count' as const : 'sum' as const, top: 10, wide: false };
      if (D >= 0) { out.push({ ...base, type: 'line', by: D, wide: true }); if (cats.length) out.push({ ...base, type: 'column', by: D, split: cats[0], wide: true }); }
      for (const by of cats) out.push({ ...base, type: 'bar', by });
      out.push({ ...base, type: 'number', by: -1 });
    }
    return out.map(s => ({ s, name: nameOf(t, { ...s, id: 0 }), icon: TYPES.find(x => x.id === s.type)!.icon })).filter(x => !have.has(x.name)).slice(0, 9);
  });
  readonly box = computed(() => this.boxes().find(b => b.id === this.selected()) ?? null);

  constructor() {
    inject(HandoffService).receive('/chart-maker', h => { const f = h.file ?? h.files?.[0]; if (f) void this.open(f); else if (h.text) this.paste(h.text); });
    void Promise.all([400, 500, 700].map(w => document.fonts.load(`${w} 16px ${FONT}`))).finally(() => this.fonts.set(true));
    effect(() => {
      const el = this.canvas()?.nativeElement; this.fonts();
      if (!el || !this.table()) return;
      const p = this.layout(), z = Math.max(2, window.devicePixelRatio || 1);
      el.width = W * z; el.height = p.height * z;
      const c = el.getContext('2d')!; c.scale(z, z);
      this.marks = this.render(c, p.rows, 0, p.height, true);
      this.boxes.set(p.rows.flatMap(r => r.items.map(i => ({ id: i.id, x: i.x, y: r.y, w: i.w, h: r.h }))));
      this.tip.set(null);
    });
  }

  async open(f: File) {
    this.busy.set(true); this.error.set('');
    try { this.load(f.name, await openSheets(f)); } catch (e) { this.error.set((e as Error).message); } finally { this.busy.set(false); }
  }
  onPaste(e: ClipboardEvent) { const t = e.clipboardData?.getData('text/plain'); if (t && /[\t\n,]/.test(t.trim())) { e.preventDefault(); this.paste(t); } }
  paste(t: string) { this.load('Pasted rows', [sheetFromText(t)]); }
  example() { this.load('Store revenue', [{ name: 'Example', grid: example(), first: 0 }]); }
  private load(name: string, sheets: Sheet[]) {
    const i = sheets.findIndex(s => { const t = toTable(s); return t.rows.length > 1 && t.heads.length > 1; });
    if (i < 0) { this.error.set('No table found. It needs a row of headings with rows under it.'); return; }
    this.error.set(''); this.name.set(name); this.title.set(baseName(name)); this.sheets.set(sheets); this.useSheet(i);
  }
  useSheet(i: number) {
    const t = toTable(this.sheets()[i]);
    this.sheet.set(i); this.filterCol.set(-1); this.filterValues.set([]); this.table.set(t);
    const c = suggest(t).map((s): Spec => ({ ...s, id: this.ids++ }));
    this.charts.set(c); this.selected.set(c.find(x => x.type !== 'number')?.id ?? c[0]?.id ?? 0);
  }
  close() { this.table.set(null); this.sheets.set([]); this.charts.set([]); this.boxes.set([]); }

  nameFor(s: Spec) { return s.title || nameOf(this.table()!, s); }
  icon(s: Spec) { return TYPES.find(t => t.id === s.type)!.icon; }
  set(p: Partial<Spec>) { this.charts.update(l => l.map(c => (c.id === this.selected() ? { ...c, ...p } : c))); }
  setType(type: Spec['type']) {
    const c = this.chart()!, t = this.table()!, by = type === 'number' ? c.by : c.by >= 0 ? c.by : Math.max(0, t.types.findIndex(x => x !== 'number'));
    this.set({ type, by });
  }
  setValue(value: number) { const c = this.chart()!, number = value >= 0 && this.table()!.types[value] === 'number'; this.set({ value, calc: value < 0 ? 'count' : number ? (c.calc === 'count' ? 'sum' : c.calc) : 'distinct' }); }
  use(s: Omit<Spec, 'id'>) { const id = this.ids++; this.charts.update(l => [...l, { ...s, id }]); this.selected.set(id); }
  add() {
    const t = this.table()!, id = this.ids++, by = Math.max(0, t.types.indexOf('text'));
    this.charts.update(l => [...l, { id, title: '', type: 'column', by, per: 'month', split: -1, value: -1, calc: 'count', top: 10, wide: false }]);
    this.selected.set(id);
  }
  remove() { const l = this.charts(), i = l.findIndex(c => c.id === this.selected()); this.charts.set(l.filter((_, k) => k !== i)); this.selected.set((l[i + 1] ?? l[i - 1])?.id ?? 0); }
  move(by: number) { this.charts.update(l => { const i = l.findIndex(c => c.id === this.selected()), j = i + by; if (j < 0 || j >= l.length) return l; const o = [...l]; [o[i], o[j]] = [o[j], o[i]]; return o; }); }

  // ── The page ─────────────────────────────────────────────────────────────

  private layout() {
    const col = (W - 2 * M - GAP) / 2, rows: { y: number; h: number; items: { id: number; x: number; w: number }[] }[] = [];
    let y = M + 64, open = false;
    for (const { s, d } of this.data()) {
      const h = heightOf(s, d);
      if (!s.wide && open) { const r = rows[rows.length - 1]; r.items.push({ id: s.id, x: M + col + GAP, w: col }); r.h = Math.max(r.h, h); open = false; }
      else { rows.push({ y: 0, h, items: [{ id: s.id, x: M, w: s.wide ? W - 2 * M : col }] }); open = !s.wide; }
    }
    for (const r of rows) { r.y = y; y += r.h + GAP; }
    return { rows, height: Math.max(420, y - GAP + M) };
  }
  private render(c: CanvasRenderingContext2D, rows: ReturnType<ChartMakerComponent['layout']>['rows'], shift: number, height: number, head: boolean): Mark[] {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, height);
    if (head) {
      c.fillStyle = COLORS[0]; c.fillRect(M, M, 4, 40);
      c.fillStyle = '#191919'; c.font = `700 24px ${FONT}`; c.fillText(cut(c, this.title(), W - 2 * M - 20), M + 16, M + 20);
      const f = this.filter(), t = this.table()!, n = f ? t.rows.filter(r => f.values.includes(label(r[f.col]))).length : t.rows.length;
      c.fillStyle = '#666666'; c.font = `400 12px ${FONT}`;
      c.fillText(cut(c, `${n.toLocaleString(LOCALE)} rows` + (f ? ` · ${t.heads[f.col]}: ${f.values.join(', ')}` : ''), W - 2 * M - 20), M + 16, M + 39);
    }
    const all = new Map(this.data().map(x => [x.s.id, x]));
    return rows.flatMap(r => r.items.flatMap(i => { const x = all.get(i.id)!; return draw(c, i.x, r.y - shift, i.w, r.h, x.s, x.d, x.name); }));
  }
  private at(e: MouseEvent) { const r = this.canvas()!.nativeElement.getBoundingClientRect(), z = W / r.width; return { x: (e.clientX - r.left) * z, y: (e.clientY - r.top) * z, z }; }
  hover(e: MouseEvent) {
    const p = this.at(e), m = this.marks.find(k => p.x >= k.x && p.x <= k.x + k.w && p.y >= k.y && p.y <= k.y + k.h);
    const [head, ...lines] = m?.tip.split('\n') ?? [];
    this.tip.set(m ? { x: p.x / p.z, y: p.y / p.z, head, lines } : null);
  }
  click(e: MouseEvent) { const p = this.at(e), b = this.boxes().find(k => p.x >= k.x && p.x <= k.x + k.w && p.y >= k.y && p.y <= k.y + k.h); if (b) this.selected.set(b.id); }
  pc(n: number, of = W) { return (n / of) * 100; }

  private page(rows: Parameters<ChartMakerComponent['render']>[1], shift: number, height: number, head: boolean) {
    const el = document.createElement('canvas'), z = Math.min(2.5, 16000 / height);
    el.width = W * z; el.height = height * z;
    const c = el.getContext('2d')!; c.scale(z, z); this.render(c, rows, shift, height, head);
    return new Promise<Blob>((ok, bad) => el.toBlob(b => (b ? ok(b) : bad(new Error('too big'))), 'image/png'));
  }
  async savePicture() { const p = this.layout(); saveBlob(await this.page(p.rows, 0, p.height, true), `${this.title() || 'report'}.png`); }
  async savePdf() {
    const { PDFDocument } = await import('pdf-lib'), doc = await PDFDocument.create(), H = Math.round((W * 297) / 210), p = this.layout();
    // Break between rows of charts, never through one.
    const pages: { rows: typeof p.rows; shift: number }[] = [];
    for (const r of p.rows) {
      const cur = pages[pages.length - 1];
      if (cur && r.y - cur.shift + r.h <= H - M) cur.rows.push(r); else pages.push({ rows: [r], shift: pages.length ? r.y - M : 0 });
    }
    for (const [i, q] of pages.entries()) {
      const last = q.rows[q.rows.length - 1], h = Math.max(H, last.y - q.shift + last.h + M), k = Math.min(595.28 / W, 841.89 / h);
      doc.addPage([595.28, 841.89]).drawImage(await doc.embedPng(await (await this.page(q.rows, q.shift, h, !i)).arrayBuffer()), { x: (595.28 - W * k) / 2, y: 841.89 - h * k, width: W * k, height: h * k });
    }
    doc.setTitle(this.title());
    saveBlob(await doc.save(), `${this.title() || 'report'}.pdf`, 'application/pdf');
  }
  async saveNumbers() {
    const used = new Set<string>();
    await saveExcel(this.data().map(({ s, d, name }, i) => {
      let n = (s.title || name).replace(/[\\/?*[\]:]/g, ' ').slice(0, 27); if (used.has(n.toLowerCase())) n += ` ${i + 1}`; used.add(n.toLowerCase());
      const by = s.type === 'number' || s.by < 0 ? '' : this.table()!.heads[s.by];
      return { name: n, rows: [[by || 'Result', ...d.series.map(q => q.name || name)], ...d.labels.map((l, r) => [l || name, ...d.series.map(q => q.values[r])])] };
    }), `${this.title() || 'report'}.xlsx`);
  }
}
