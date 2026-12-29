import { ChangeDetectionStrategy, Component, ElementRef, HostListener, OnDestroy, computed, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Handoff, HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveFile, savePdf, savePng, saveSvg, toPng } from './export';
import { tidy } from './layout';
import { COLOURS, Chart, Colour, Dir, FEdge, FNode, FONT, INK, LINE, Pt, SHAPES, Shape, Side, WIRE, bounds, colourOf, linesOf, make, newChart, outline, port, shapeOf, snap, textCentre, textWidth, uid } from './model';
import { Guide, addNext, align, clone, connect, free, insertOn, patchEdge, patchNodes, remove, resize, setShape, setText } from './ops';
import { Route, arrowOf, labelBox, middle, pathOf, routeAll, sideTowards } from './route';
import { loadCharts, readChart, saveChart } from './store';
import { TEMPLATES, Template } from './templates';
import { stepsToChart, treeToChart } from './text-parse';
import { ToastService } from '../../../lib/toast.service';
import { ClipboardService } from '../../../lib/clipboard.service';
import { LOCALE } from '../../../lib/locale';

type Drag =
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | { kind: 'move'; start: Pt; from: Map<string, Pt>; before: Chart }
  | { kind: 'size'; id: string; start: Pt; w: number; h: number; before: Chart }
  | { kind: 'box'; start: Pt; end: Pt; base: Set<string> }
  | { kind: 'link'; from: string; side: Side; at: Pt; over: string | null; sx: number; sy: number }
  | { kind: 'end'; edge: string; which: 'from' | 'to'; at: Pt; over: string | null }
  | { kind: 'new'; shape: Shape; sx: number; sy: number; x: number; y: number; on: boolean };

const STEPS_EG = TEMPLATES[0].text;
const SIDES: Side[] = ['n', 'e', 's', 'w'];

/** Flowchart Maker: drag shapes, or write the steps as a list. Charts are kept in this browser only. */
@Component({
  selector: 'app-flowchart',
  imports: [ToolHeaderComponent, MatButtonModule, MatDividerModule, MatIconModule, MatMenuModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './flowchart.component.html',
  styleUrl: './flowchart.component.scss',
})
export class FlowchartComponent implements OnDestroy {
  private readonly toast = inject(ToastService);
  private readonly clipboard = inject(ClipboardService);
  readonly SHAPES = SHAPES; readonly COLOURS = COLOURS; readonly TEMPLATES = TEMPLATES; readonly SIDES = SIDES;
  readonly FONT = FONT; readonly INK = INK; readonly WIRE = WIRE; readonly LINE = LINE;
  readonly outline = outline; readonly colourOf = colourOf; readonly linesOf = linesOf; readonly textCentre = textCentre; readonly shapeOf = shapeOf;
  readonly pathOf = pathOf; readonly arrowOf = arrowOf; readonly labelBox = labelBox;

  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly svg = viewChild.required<ElementRef<SVGSVGElement>>('svg');

  readonly chart = signal<Chart>(newChart());
  readonly saved = signal<Chart[]>([]);
  readonly view = signal({ x: 0, y: 0, z: 1 });
  readonly sel = signal<ReadonlySet<string>>(new Set());
  readonly selEdge = signal<string | null>(null);
  readonly hover = signal<string | null>(null);
  readonly editing = signal<{ id: string; edge: boolean; text: string; fresh: boolean } | null>(null);
  readonly drag = signal<Drag | null>(null);
  readonly guides = signal<Guide[]>([]);
  readonly routes = signal<Map<string, Route>>(new Map());
  readonly panel = signal(false);
  readonly mode = signal<'steps' | 'tree'>('steps');
  readonly draft = signal('');
  private past = signal<Chart[]>([]);
  private future = signal<Chart[]>([]);
  readonly canUndo = computed(() => this.past().length > 0);
  readonly canRedo = computed(() => this.future().length > 0);
  private clip: { nodes: FNode[]; edges: FEdge[] } | null = null;
  private pasted = 0;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private ro?: ResizeObserver;
  private fitNext = true;

  readonly byId = computed(() => new Map(this.chart().nodes.map(n => [n.id, n])));
  readonly one = computed(() => (this.sel().size === 1 ? this.byId().get([...this.sel()][0]) ?? null : null));
  readonly edge = computed(() => this.chart().edges.find(e => e.id === this.selEdge()) ?? null);
  /** Shape that shows the "+" handles. */
  readonly handles = computed(() => { const d = this.drag(); return this.editing() || (d && d.kind !== 'link') ? null : d?.kind === 'link' ? this.byId().get(d.from) ?? null : this.one(); });
  readonly bar = computed(() => {
    if (this.drag() || this.editing()) return null;
    const v = this.view(), e = this.edge(), r = e && this.routes().get(e.id);
    if (r) {
      const m = middle(r.pts), upright = r.pts.some((p, i) => i > 0 && p.x === m.x && r.pts[i - 1].x === m.x), x = m.x * v.z + v.x;
      // Beside an upright line, so it does not cover the shapes above and below.
      if (upright && x < this.svg().nativeElement.clientWidth - 290) return { x: x + 146, y: m.y * v.z + v.y + 19, up: true };
      return this.place(m.x * v.z + v.x, m.y * v.z + v.y - 14, m.y * v.z + v.y + 14);
    }
    const ns = this.chart().nodes.filter(n => this.sel().has(n.id));
    if (!ns.length) return null;
    const b = bounds(ns), gap = ns.length === 1 ? 34 : 10;
    return this.place((b.x + b.w / 2) * v.z + v.x, b.y * v.z + v.y - gap, (b.y + b.h) * v.z + v.y + gap);
  });
  readonly editBox = computed(() => {
    const e = this.editing(), v = this.view();
    if (!e) return null;
    if (e.edge) {
      const r = this.routes().get(e.id);
      if (!r) return null;
      const l = labelBox(r, e.text || 'Yes');
      return { x: (l.x + l.w / 2) * v.z + v.x - 70, y: l.y * v.z + v.y - 4, w: 140, h: 28, font: 13, line: 20, pad: 4 };
    }
    const n = this.byId().get(e.id);
    if (!n) return null;
    const w = textWidth(n.shape, n.w) + 12, k = linesOf({ ...n, text: e.text }).length * LINE, c = textCentre(n);
    return { x: (c.x - w / 2) * v.z + v.x, y: (c.y - k / 2) * v.z + v.y - 3, w: w * v.z, h: k * v.z + 6, font: 14 * v.z, line: LINE * v.z, pad: 3 };
  });
  readonly linkPath = computed(() => {
    const d = this.drag();
    if (d?.kind !== 'link' && d?.kind !== 'end') return '';
    const e = d.kind === 'end' ? this.chart().edges.find(x => x.id === d.edge) : null;
    const a = this.byId().get(d.kind === 'link' ? d.from : d.which === 'to' ? e!.from : e!.to)!;
    const p = port(a, d.kind === 'link' ? d.side : sideTowards(a, d.at)), over = d.over ? this.byId().get(d.over) : null;
    const q = over ? port(over, sideTowards(over, p)) : d.at;
    return `M${p.x} ${p.y}L${q.x} ${q.y}`;
  });

  constructor() {
    // The canvas must exist first.
    inject(HandoffService).receive('/flowchart', h => setTimeout(() => this.received(h)));
    const s = loadCharts();
    this.saved.set(s.charts);
    const c = s.charts.find(x => x.id === s.open);
    if (c) { this.chart.set(c); this.reroute(); }
  }
  /** From Home: a chart file, or steps written as a list. */
  private received(h: Handoff) {
    if (h.file) void this.readFile(h.file); else if (h.text) this.open(stepsToChart(h.text));
  }
  ngAfterViewInit() {
    // The pane may still be hidden or 0px wide when it is first created.
    this.ro = new ResizeObserver(() => { if (this.fitNext && this.svg().nativeElement.clientWidth) this.fitView(); });
    this.ro.observe(this.svg().nativeElement);
  }
  ngOnDestroy() { this.flush(); this.ro?.disconnect(); }

  // ── State, history, saving ──
  /** Every finished change comes through here. */
  private commit(next: Chart, before = this.chart()) {
    if (next === before) return;
    this.past.update(p => [...p.slice(-99), before]);
    this.future.set([]);
    this.apply(next);
  }
  private apply(next: Chart) {
    this.chart.set({ ...next, updated: Date.now() });
    const ids = this.byId();
    this.sel.update(s => new Set([...s].filter(i => ids.has(i))));
    if (this.selEdge() && !next.edges.some(e => e.id === this.selEdge())) this.selEdge.set(null);
    this.reroute();
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), 400);
  }
  private reroute(moved?: Set<string>) { const c = this.chart(); this.routes.set(routeAll(c.nodes, c.edges, c.dir, moved && this.routes(), moved)); }
  @HostListener('window:pagehide') flush() {
    if (!this.saveTimer) return;
    clearTimeout(this.saveTimer); this.saveTimer = undefined;
    if (!saveChart(this.chart())) this.toast.show('This browser’s storage is full. Download the chart to keep it.');
    this.saved.set(loadCharts().charts);
  }
  undo() { this.stopEdit(); const p = this.past(); if (!p.length) return; this.future.update(f => [...f, this.chart()]); this.past.set(p.slice(0, -1)); this.apply(p[p.length - 1]); }
  redo() { const f = this.future(); if (!f.length) return; this.past.update(p => [...p, this.chart()]); this.future.set(f.slice(0, -1)); this.apply(f[f.length - 1]); }

  // ── Charts ──
  open(c: Chart) {
    this.stopEdit(); this.flush();
    this.chart.set(c); this.past.set([]); this.future.set([]); this.clear(); this.panel.set(false);
    this.reroute(); this.fitView();
    saveChart(c); this.saved.set(loadCharts().charts);
  }
  blank() { this.open(newChart()); }
  useTemplate(t: Template) {
    const c = t.tree ? treeToChart(t.text, t.name) : stepsToChart(t.text, t.name);
    if (this.chart().nodes.length) this.open(c); else { this.commit({ ...c, id: this.chart().id }); this.fitView(); }
    this.toast.show('Double-click any shape to change its words');
  }
  rename(e: Event) { const el = e.target as HTMLInputElement, name = el.value.trim().slice(0, 80) || 'Untitled chart'; el.value = name; if (name !== this.chart().name) this.commit({ ...this.chart(), name }); }
  deleteChart() {
    const c = this.chart();
    this.saveTimer = undefined; saveChart(null, c.id);
    this.saved.set(loadCharts().charts); this.chart.set(newChart()); this.past.set([]); this.future.set([]); this.clear(); this.reroute(); this.fitView();
    this.toast.show(`“${c.name}” deleted`, () => { this.flush(); saveChart(c); this.saved.set(loadCharts().charts); this.open(c); });
  }
  async openFile(e: Event) {
    const el = e.target as HTMLInputElement, f = el.files?.[0];
    el.value = '';
    if (f) await this.readFile(f);
  }
  private async readFile(f: File) {
    let c: Chart | null = null;
    try { if (f.size < 5e6) c = readChart(JSON.parse(await f.text())); } catch { /* not one of ours */ }
    if (!c) { this.toast.show('This is not a chart file from this tool'); return; }
    this.open({ ...c, id: uid(), updated: Date.now() });
    this.saved.set(loadCharts().charts);
  }
  async save(kind: 'png' | 'copy' | 'svg' | 'pdf' | 'file') {
    this.stopEdit();
    const c = this.chart();
    try {
      if (kind === 'png') await savePng(c); else if (kind === 'pdf') await savePdf(c); else if (kind === 'svg') saveSvg(c); else if (kind === 'file') saveFile(c);
      else { if (await this.clipboard.copyImage(toPng(c).then(p => p.blob))) this.toast.show('Picture copied. Paste it into Word, PowerPoint or an email.'); return; }
      this.toast.show('Saved to your Downloads folder');
    } catch { this.toast.show('Could not make the picture. Try “PNG picture” instead, or a smaller chart.'); }
  }

  // ── Written steps ──
  openPanel() {
    this.stopEdit(); this.clear();
    const c = this.chart();
    this.mode.set(c.tree ? 'tree' : 'steps'); this.draft.set(c.src ?? this.draft());
    this.panel.set(true);
    setTimeout(() => this.host.nativeElement.querySelector<HTMLTextAreaElement>('.steps')?.focus());
  }
  example() { this.draft.set(this.mode() === 'tree' ? TEMPLATES.find(t => t.tree)!.text : STEPS_EG); }
  /** Tab indents, as people expect in a list. */
  stepKey(e: KeyboardEvent) {
    const el = e.target as HTMLTextAreaElement;
    if (e.key === 'Escape') { this.panel.set(false); return; }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { this.fromText(); return; }
    if (e.key === 'Enter' && !e.shiftKey) {
      const line = el.value.slice(el.value.lastIndexOf('\n', el.selectionStart - 1) + 1, el.selectionStart), pad = /^ */.exec(line)![0];
      if (pad) { e.preventDefault(); document.execCommand('insertText', false, '\n' + pad); }
    } else if (e.key === 'Tab' && (!e.shiftKey || /(?:^|\n) +[^\n]*$/.test(el.value.slice(0, el.selectionStart)))) {
      e.preventDefault();
      const at = el.value.lastIndexOf('\n', el.selectionStart - 1) + 1, pos = el.selectionStart;
      if (e.shiftKey) { const n = Math.min(2, /^ */.exec(el.value.slice(at))![0].length); el.setSelectionRange(at, at + n); if (n) document.execCommand('delete'); el.setSelectionRange(Math.max(at, pos - n), Math.max(at, pos - n)); }
      else { el.setSelectionRange(at, at); document.execCommand('insertText', false, '  '); el.setSelectionRange(pos + 2, pos + 2); }
    }
  }
  fromText() {
    const t = this.draft(), old = this.chart();
    if (!t.trim()) return;
    const c = this.mode() === 'tree' ? treeToChart(t, old.name) : stepsToChart(t, old.name);
    const had = old.nodes.length;
    this.commit({ ...c, id: old.id });
    this.clear(); this.fitView();
    this.toast.show(had ? 'Chart replaced' : 'Chart ready. Double-click a shape to change its words.', had ? () => { this.undo(); this.fitView(); } : undefined);
  }

  // ── View ──
  private pt(e: { clientX: number; clientY: number }): Pt {
    const r = this.svg().nativeElement.getBoundingClientRect(), v = this.view();
    return { x: (e.clientX - r.left - v.x) / v.z, y: (e.clientY - r.top - v.y) / v.z };
  }
  fitView() {
    const el = this.svg().nativeElement, W = el.clientWidth, H = el.clientHeight;
    this.fitNext = !W;
    if (!W) return;
    const ns = this.chart().nodes;
    if (!ns.length) { this.view.set({ x: W / 2, y: H / 2, z: 1 }); return; }
    const b = bounds(ns), top = 64, z = Math.max(0.2, Math.min(1.1, (W - 100) / b.w, (H - top - 50) / b.h));
    this.view.set({ z, x: (W - b.w * z) / 2 - b.x * z, y: Math.max(top, top + (H - top - 50 - b.h * z) / 2) - b.y * z });
  }
  zoom(k: number, cx = this.svg().nativeElement.clientWidth / 2, cy = this.svg().nativeElement.clientHeight / 2) {
    this.view.update(v => { const z = Math.max(0.2, Math.min(3, v.z * k)); return { z, x: cx - ((cx - v.x) * z) / v.z, y: cy - ((cy - v.y) * z) / v.z }; });
  }
  wheel(e: WheelEvent) {
    e.preventDefault();
    const r = this.svg().nativeElement.getBoundingClientRect(), k = e.deltaMode ? 16 : 1;
    if (e.ctrlKey || e.metaKey) this.zoom(Math.exp(-e.deltaY * k * 0.0025), e.clientX - r.left, e.clientY - r.top);
    else this.view.update(v => ({ ...v, x: v.x - (e.shiftKey ? e.deltaY : e.deltaX) * k, y: v.y - (e.shiftKey ? 0 : e.deltaY) * k }));
  }
  private place(x: number, top: number, bottom: number) {
    const el = this.svg().nativeElement, W = el.clientWidth, up = top > 110;
    return { x: Math.max(150, Math.min(W - 150, x)), y: up ? top : Math.min(bottom, el.clientHeight - 60), up };
  }
  /** Bring a new shape into view. */
  private reveal(id: string) {
    const n = this.byId().get(id), el = this.svg().nativeElement, v = this.view();
    if (!n) return;
    const x1 = n.x * v.z + v.x, y1 = n.y * v.z + v.y, x2 = x1 + n.w * v.z, y2 = y1 + n.h * v.z, m = 40;
    const dx = x1 < m ? m - x1 : x2 > el.clientWidth - m ? el.clientWidth - m - x2 : 0, dy = y1 < 70 ? 70 - y1 : y2 > el.clientHeight - 80 ? el.clientHeight - 80 - y2 : 0;
    if (dx || dy) this.view.set({ ...v, x: v.x + dx, y: v.y + dy });
  }

  // ── Selecting and editing ──
  clear() { this.sel.set(new Set()); this.selEdge.set(null); }
  private pick(id: string) { this.sel.set(new Set([id])); this.selEdge.set(null); }
  edit(id: string, edge = false, text?: string, fresh = false) {
    const cur = edge ? this.chart().edges.find(e => e.id === id)?.label : this.byId().get(id)?.text;
    if (cur === undefined) return;
    if (!edge) this.pick(id);
    this.editing.set({ id, edge, text: text ?? cur, fresh });
    setTimeout(() => { const t = this.host.nativeElement.querySelector<HTMLTextAreaElement>('.edit'); t?.focus(); if (text === undefined) t?.select(); else t?.setSelectionRange(t.value.length, t.value.length); });
  }
  typed(e: Event) { const v = (e.target as HTMLTextAreaElement).value; this.editing.update(x => x && { ...x, text: x.edge ? v.replace(/\n/g, ' ').slice(0, 60) : v.slice(0, 1000) }); }
  stopEdit(save = true) {
    const e = this.editing();
    if (!e) return;
    this.editing.set(null);
    const text = e.text.trim(), c = this.chart();
    if (e.edge) { if (save && text !== c.edges.find(x => x.id === e.id)?.label) this.commit(patchEdge(c, e.id, { label: text })); return; }
    const n = this.byId().get(e.id);
    if (!n) return;
    // Adding a shape and naming it is one step in Undo.
    const next = save && text ? text : n.text || shapeOf(n.shape).text;
    if (next === n.text) return;
    if (e.fresh) this.apply(setText(c, e.id, next)); else this.commit(setText(c, e.id, next));
  }
  editKey(e: KeyboardEvent) {
    e.stopPropagation();
    const id = this.editing()?.id, edge = this.editing()?.edge;
    if (e.key === 'Escape') { this.stopEdit(false); this.focus(); }
    else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.stopEdit(); this.focus(); }
    else if (e.key === 'Tab' && !edge) { e.preventDefault(); this.stopEdit(); this.next(id!); }
  }
  private focus() { this.svg().nativeElement.focus({ preventScroll: true }); }

  /** Add the next connected step and start typing in it. */
  next(id: string, side: Side = this.chart().dir === 'TB' ? 's' : 'e', at?: Pt) {
    const n = this.byId().get(id);
    if (!n) return;
    const r = addNext(this.chart(), n, side, 'step', at);
    this.commit(r.chart); this.reveal(r.id); this.edit(r.id, false, undefined, true);
  }
  addShape(shape: Shape, at?: Pt) {
    this.stopEdit();
    const el = this.svg().nativeElement, c = this.chart(), p = at ?? this.pt({ clientX: el.getBoundingClientRect().left + el.clientWidth / 2, clientY: el.getBoundingClientRect().top + el.clientHeight / 2 });
    let n = make(shape, p.x, p.y);
    if (!at) n = free(c, n);
    this.commit({ ...c, nodes: [...c.nodes, n] });
    this.reveal(n.id); this.edit(n.id, false, undefined, true);
  }
  insert(e: FEdge) { const r = this.routes().get(e.id); if (!r) return; const x = insertOn(this.chart(), e, r); this.commit(x.chart); this.reveal(x.id); this.edit(x.id, false, undefined, true); }
  setShape(s: Shape) { this.commit(setShape(this.chart(), new Set(this.sel()), s)); }
  setColour(c: Colour) { this.commit(patchNodes(this.chart(), new Set(this.sel()), n => ({ ...n, colour: c }))); }
  patchEdge(p: Partial<FEdge>) { const e = this.edge(); if (e) this.commit(patchEdge(this.chart(), e.id, p)); }
  flip() {
    const e = this.edge(), c = this.chart();
    if (!e || c.edges.some(x => x.from === e.to && x.to === e.from)) return;
    this.patchEdge({ from: e.to, to: e.from });
  }
  del() { if (this.sel().size || this.selEdge()) { this.commit(remove(this.chart(), new Set(this.sel()), this.selEdge())); this.clear(); this.focus(); } }
  tidy(dir: Dir = this.chart().dir) { this.stopEdit(); this.commit(tidy(this.chart(), dir)); this.fitView(); }
  private grab() { const s = this.sel(), c = this.chart(); return { nodes: c.nodes.filter(n => s.has(n.id)), edges: c.edges }; }
  private drop(src: { nodes: FNode[]; edges: FEdge[] }, d: number) {
    const x = clone(src.nodes, src.edges, d, d), c = this.chart();
    this.commit({ ...c, nodes: [...c.nodes, ...x.nodes], edges: [...c.edges, ...x.edges] });
    this.sel.set(new Set(x.nodes.map(n => n.id))); this.selEdge.set(null);
  }
  duplicate() { if (this.sel().size) this.drop(this.grab(), 30); }

  // ── Pointer ──
  down(e: PointerEvent) {
    if (e.button === 2) return;
    const t = (e.target as Element).closest<SVGElement>('[data-node],[data-edge],[data-add],[data-size],[data-end]'), d = t?.dataset ?? {}, p = this.pt(e);
    e.preventDefault(); this.stopEdit(); this.focus();
    if (e.button === 1) { this.pan(e); return; }
    if (d['add']) { this.drag.set({ kind: 'link', from: this.one()!.id, side: d['add'] as Side, at: p, over: null, sx: e.clientX, sy: e.clientY }); return; }
    if (d['size']) { const n = this.one()!; this.drag.set({ kind: 'size', id: n.id, start: p, w: n.w, h: n.h, before: this.chart() }); return; }
    if (d['end']) { this.drag.set({ kind: 'end', edge: this.selEdge()!, which: d['end'] as 'from' | 'to', at: p, over: null }); return; }
    if (d['node']) {
      const id = d['node'];
      if (e.shiftKey || e.ctrlKey || e.metaKey) { this.sel.update(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }); this.selEdge.set(null); }
      else if (!this.sel().has(id)) this.pick(id);
      if (this.sel().has(id)) this.drag.set({ kind: 'move', start: p, from: new Map(this.grab().nodes.map(n => [n.id, { x: n.x, y: n.y }])), before: this.chart() });
      return;
    }
    if (d['edge']) { this.sel.set(new Set()); this.selEdge.set(d['edge']); return; }
    if (e.shiftKey) { this.drag.set({ kind: 'box', start: p, end: p, base: new Set(this.sel()) }); return; }
    this.clear(); this.pan(e);
  }
  private pan(e: PointerEvent) { const v = this.view(); this.drag.set({ kind: 'pan', sx: e.clientX, sy: e.clientY, vx: v.x, vy: v.y }); }
  /** Drag a shape out of the list on the left. A plain click adds it in the middle. */
  paletteDown(e: PointerEvent, shape: Shape) { if (e.button) return; (e.target as Element).releasePointerCapture?.(e.pointerId); this.drag.set({ kind: 'new', shape, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, on: false }); }
  private justDropped = false;
  paletteClick(shape: Shape) { if (this.justDropped) { this.justDropped = false; return; } this.addShape(shape); }

  @HostListener('window:pointermove', ['$event']) move(e: PointerEvent) {
    const d = this.drag();
    if (!d) return;
    const p = this.pt(e), v = this.view();
    switch (d.kind) {
      case 'pan': this.view.set({ ...v, x: d.vx + e.clientX - d.sx, y: d.vy + e.clientY - d.sy }); break;
      case 'move': {
        let dx = p.x - d.start.x, dy = p.y - d.start.y;
        if (this.chart() === d.before && Math.hypot(dx, dy) * v.z < 4) return;
        const ids = new Set(d.from.keys()), b = bounds(d.before.nodes.filter(n => ids.has(n.id)));
        const a = e.altKey ? null : align({ ...b, x: b.x + dx, y: b.y + dy }, d.before.nodes.filter(n => !ids.has(n.id)), 6 / v.z);
        dx = a?.guides.some(g => g.x !== undefined) ? dx + a.dx : snap(b.x + dx) - b.x; dy = a?.guides.some(g => g.y !== undefined) ? dy + a.dy : snap(b.y + dy) - b.y;
        this.guides.set(a?.guides ?? []);
        this.chart.set(patchNodes(d.before, ids, n => ({ ...n, x: d.from.get(n.id)!.x + dx, y: d.from.get(n.id)!.y + dy })));
        this.reroute(ids);
        break;
      }
      case 'size': this.chart.set(patchNodes(d.before, new Set([d.id]), n => resize(n, d.w + p.x - d.start.x, d.h + p.y - d.start.y))); this.reroute(new Set([d.id])); break;
      case 'box': {
        const x1 = Math.min(d.start.x, p.x), x2 = Math.max(d.start.x, p.x), y1 = Math.min(d.start.y, p.y), y2 = Math.max(d.start.y, p.y);
        this.drag.set({ ...d, end: p });
        this.sel.set(new Set([...d.base, ...this.chart().nodes.filter(n => n.x < x2 && n.x + n.w > x1 && n.y < y2 && n.y + n.h > y1).map(n => n.id)]));
        break;
      }
      case 'link': this.drag.set({ ...d, at: p, over: this.under(p, d.from) }); break;
      case 'end': { const x = this.edge(); this.drag.set({ ...d, at: p, over: this.under(p, x ? (d.which === 'to' ? x.from : x.to) : '') }); break; }
      case 'new': this.drag.set({ ...d, x: e.clientX, y: e.clientY, on: d.on || Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 5 }); break;
    }
  }
  private under(p: Pt, not: string): string | null {
    const m = 8;
    return [...this.chart().nodes].reverse().find(n => n.id !== not && p.x > n.x - m && p.x < n.x + n.w + m && p.y > n.y - m && p.y < n.y + n.h + m)?.id ?? null;
  }
  @HostListener('window:pointerup', ['$event']) up(e: PointerEvent) {
    const d = this.drag();
    if (!d) return;
    this.drag.set(null); this.guides.set([]);
    const p = this.pt(e), c = this.chart();
    if ((d.kind === 'move' || d.kind === 'size') && c !== d.before) this.commit(c, d.before);
    else if (d.kind === 'link') {
      if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 6) this.next(d.from, d.side);
      else if (d.over) { const x = connect(c, d.from, d.over); if (x === c) this.toast.show('These two are already joined'); else this.commit(x); }
      else this.next(d.from, d.side, p);
    } else if (d.kind === 'end' && d.over) {
      const x = this.edge();
      if (x && !c.edges.some(o => o.id !== x.id && o.from === (d.which === 'from' ? d.over : x.from) && o.to === (d.which === 'to' ? d.over : x.to))) this.patchEdge({ [d.which]: d.over });
    } else if (d.kind === 'new' && d.on) {
      const r = this.svg().nativeElement.getBoundingClientRect();
      this.justDropped = true; setTimeout(() => this.justDropped = false);
      if (e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom) this.addShape(d.shape, p);
    }
  }
  @HostListener('window:pointercancel') cancel() {
    const d = this.drag();
    if (d?.kind === 'move' || d?.kind === 'size') { this.chart.set(d.before); this.reroute(); }
    this.drag.set(null); this.guides.set([]);
  }
  dbl(e: MouseEvent) {
    const t = (e.target as Element).closest<SVGElement>('[data-node],[data-edge],[data-add]'), d = t?.dataset ?? {};
    if (d['add']) return;
    if (d['node']) this.edit(d['node']);
    else if (d['edge']) this.edit(d['edge'], true);
    else this.addShape('step', this.pt(e));
  }

  // ── Keyboard ──
  @HostListener('document:keydown', ['$event']) key(e: KeyboardEvent) {
    const el = this.host.nativeElement, t = e.target as Element;
    if (!el.offsetParent || e.defaultPrevented || t.closest('input,textarea,[contenteditable],.cdk-overlay-container')) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), on = t === document.body || t === this.svg().nativeElement;
    if (!on && !(mod && 'zy'.includes(k))) return;
    const go = (f: () => void) => { e.preventDefault(); f(); };
    if (mod) {
      if (e.altKey) return;
      if (k === 'z') go(() => (e.shiftKey ? this.redo() : this.undo()));
      else if (k === 'y') go(() => this.redo());
      else if (k === 'a') go(() => { this.selEdge.set(null); this.sel.set(new Set(this.chart().nodes.map(n => n.id))); });
      else if ((k === 'c' || k === 'x') && this.sel().size) go(() => { this.clip = this.grab(); this.pasted = 0; if (k === 'x') this.del(); });
      else if (k === 'v' && this.clip) go(() => this.drop(this.clip!, 30 * ++this.pasted));
      else if (k === 'd' && this.sel().size) go(() => this.duplicate());
      return;
    }
    const one = this.one(), edge = this.selEdge();
    if (k === 'delete' || k === 'backspace') go(() => this.del());
    else if (k === 'escape') { if (this.drag()) this.cancel(); else this.clear(); }
    else if (k === 'enter' && (one || edge)) go(() => this.edit(one?.id ?? edge!, !one));
    else if (k === 'tab' && one && !e.shiftKey) go(() => this.next(one.id));
    else if (k.startsWith('arrow') && this.sel().size) go(() => {
      const s = e.shiftKey ? 50 : 10, dx = k === 'arrowleft' ? -s : k === 'arrowright' ? s : 0, dy = k === 'arrowup' ? -s : k === 'arrowdown' ? s : 0;
      this.commit(patchNodes(this.chart(), new Set(this.sel()), n => ({ ...n, x: n.x + dx, y: n.y + dy })));
    });
    else if (one && e.key.length === 1 && e.key !== ' ' && !e.altKey) go(() => this.edit(one.id, false, e.key));
  }

  // ── Template helpers ──
  handleAt(n: FNode, s: Side): Pt { const p = port(n, s), g = 20 / this.view().z; return { x: p.x + (s === 'e' ? g : s === 'w' ? -g : 0), y: p.y + (s === 's' ? g : s === 'n' ? -g : 0) }; }
  sideName(s: Side) { return { n: 'above', s: 'below', e: 'on the right', w: 'on the left' }[s]; }
  rect(a: Pt, b: Pt) { return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }; }
  target(): FNode | null { const d = this.drag(); return (d?.kind === 'link' || d?.kind === 'end') && d.over ? this.byId().get(d.over) ?? null : null; }
  ends(r: Route) { return [{ which: 'from', p: r.pts[0] }, { which: 'to', p: r.pts[r.pts.length - 1] }]; }
  when(t: number) { return new Date(t).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }); }

}
