import { Component, ChangeDetectionStrategy, ElementRef, ViewChild, OnDestroy, inject } from '@angular/core';
import { HandoffService } from '../../../lib/handoff.service';
import { DecimalPipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  JsonNodeComponent, ExpandCommand, SearchState, JsonViewContext, childPath, jsonLineCount,
} from './json-node.component';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob, formatBytes } from '../../../lib/files';
import { readText, writeText } from '../../../lib/storage';
import { injectCopy } from '../../../lib/clipboard.service';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { MOD, TOO_DEEP, nestedTooDeep } from '../../../lib/platform';
import { parseJson, layoutJson, toJson } from '../../../lib/json';

const FONT_KEY = 'app.jsonViewer.fontSize';
const FONT_MIN = 10, FONT_MAX = 24, FONT_DEFAULT = 13;
/** Text box padding (px) — the gutter and the error band line up with it. */
const TEXT_PAD = 8;

type Tab = 'viewer' | 'text';

interface Stats { kind: string; keys: number; depth: number; }

/** Synthetic example shown by "Try a sample" — no real data. */
const SAMPLE = {
  orderId: 'ORD-2026-000123',
  status: 'confirmed',
  createdAt: 1796801400000,
  customer: { name: 'Alex Sample', email: 'alex@example.com', loyaltyTier: 'gold' },
  delivery: { method: 'courier', shippedOn: '2026-12-20', expectedOn: '2026-12-23', days: 3, parcels: 1 },
  price: { currency: 'USD', total: 129.5, taxesIncluded: true, discountCode: null },
  items: [
    { sku: 'MUG-01', label: 'Coffee mug', qty: 3 },
    { sku: 'LAMP-02', label: 'Desk lamp', qty: 1 },
  ],
  tags: ['direct', 'mobile-app'],
};

@Component({
    selector: 'app-json-formatter',
    imports: [DropZoneComponent, ToolHeaderComponent, JsonNodeComponent, DecimalPipe, MatButtonModule, MatButtonToggleModule, MatDividerModule, MatFormFieldModule, MatIconModule, MatInputModule, MatTooltipModule],
    providers: [JsonViewContext],
    host: { '(keydown)': 'onKey($event)' },
    styleUrl: './json-formatter.component.scss',
    changeDetection: ChangeDetectionStrategy.Eager,
    templateUrl: './json-formatter.component.html'
})
export class JsonFormatterComponent implements OnDestroy {
  constructor() {
    inject(HandoffService).receive('/json-formatter', h => { this.tab = 'text'; this.load(h.text ?? ''); });
  }

  readonly ctx = inject(JsonViewContext);
  private host = inject(ElementRef<HTMLElement>);
  readonly mod = MOD;

  @ViewChild('ta') ta?: ElementRef<HTMLTextAreaElement>;
  @ViewChild('gutter') gutter?: ElementRef<HTMLElement>;
  @ViewChild('tree') tree?: ElementRef<HTMLElement>;
  @ViewChild('searchBox') searchBox?: ElementRef<HTMLInputElement>;

  tab: Tab = 'text';
  text = '';
  /** Parsed value for the Viewer; `undefined` when nothing valid is loaded. */
  parsed: unknown = undefined;
  error = '';
  /** 1-based position of the parse error, 0 when unknown. */
  errorLine = 0;
  errorCol = 0;
  private errorPos = -1;
  stats: Stats | null = null;
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  aboutOpen = false;
  /** Soft-wrap the text box; on after "Remove white space" so the single line fits the window. */
  wrapped = false;
  expandCmd: ExpandCommand | null = null;
  caretLine = 1;
  caretCol = 1;
  scrollTop = 0;
  gutterText = '1';
  private gutterLines = 1;
  lineCount = 1;
  private validateTimer: ReturnType<typeof setTimeout> | null = null;

  // Viewer search
  query = '';
  search: SearchState | null = null;
  hitIdx = 0;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  readonly FONT_MIN = FONT_MIN; readonly FONT_MAX = FONT_MAX; readonly FONT_DEFAULT = FONT_DEFAULT;
  /** Code font size (px) shared by the Text and Viewer tabs; remembered between visits. */
  fontSize = (() => {
    const saved = Number(readText(FONT_KEY));
    return saved >= FONT_MIN && saved <= FONT_MAX ? saved : FONT_DEFAULT;
  })();
  /** Tree row height; ~1.7× the font so rows keep the same airy spacing at every size. */
  get lineHeight() { return Math.round(this.fontSize * 1.7); }
  /** Text editor line height (px) — fixed in px so the gutter and error band line up exactly. */
  get textLineHeight() { return Math.round(this.fontSize * 1.6); }
  get errorTop() { return TEXT_PAD + (this.errorLine - 1) * this.textLineHeight; }

  ngOnDestroy() {
    if (this.validateTimer) clearTimeout(this.validateTimer);
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }

  /** -1 smaller, +1 larger, 0 reset. */
  zoom(step: number) {
    this.fontSize = step === 0 ? FONT_DEFAULT : Math.min(FONT_MAX, Math.max(FONT_MIN, this.fontSize + step));
    writeText(FONT_KEY, String(this.fontSize));
  }


  /** Gutter wide enough for the largest line number. */
  get gutterWidth() {
    const digits = String(this.parsed === undefined ? 1 : jsonLineCount(this.parsed)).length;
    return `calc(${Math.max(digits, 2)}ch + 16px)`;
  }

  get sizeLabel() { return formatBytes(new Blob([this.text]).size); }

  // ── Text bookkeeping ──

  /** Recount lines and rebuild the gutter only when the count changes. */
  private textChanged() {
    let n = 1;
    const t = this.text;
    for (let i = 0; i < t.length; i++) if (t.charCodeAt(i) === 10) n++;
    this.lineCount = n;
    if (n !== this.gutterLines) {
      this.gutterLines = n;
      let s = '';
      for (let i = 1; i <= n; i++) s += i === 1 ? '1' : '\n' + i;
      this.gutterText = s;
    }
  }

  /** Parse `text`; on success store the value, on failure record the error. */
  private parse(report = true): boolean {
    if (!this.text.trim()) { this.parsed = undefined; this.setError(''); this.stats = null; return false; }
    try {
      if (nestedTooDeep(this.text)) throw new Error(TOO_DEEP);
      this.parsed = parseJson(this.text);
      this.setError('');
      this.stats = computeStats(this.parsed);
      return true;
    } catch (e) {
      this.parsed = undefined;
      this.stats = null;
      if (report) this.setError((e as Error).message);
      return false;
    }
  }

  /** Store a parse error, pulling out where it happened. */
  private setError(msg: string) {
    if (!msg) { this.error = ''; this.errorLine = this.errorCol = 0; this.errorPos = -1; return; }
    const m = /position (\d+)/.exec(msg);
    let pos = m ? Number(m[1]) : (/end of (JSON|data) input/i.test(msg) ? this.text.length : -1);
    this.error = msg.replace(/\s*in JSON at position \d+.*$/, '').replace(/^JSON\.parse: /, '');
    if (pos < 0) { this.errorLine = this.errorCol = 0; this.errorPos = -1; return; }
    pos = Math.min(pos, this.text.length);
    let line = 1, lineStart = 0;
    for (let i = 0; i < pos; i++) if (this.text.charCodeAt(i) === 10) { line++; lineStart = i + 1; }
    this.errorPos = pos; this.errorLine = line; this.errorCol = pos - lineStart + 1;
  }

  /** Validate shortly after typing stops (longer pause for big documents). */
  private scheduleValidate() {
    if (this.validateTimer) clearTimeout(this.validateTimer);
    const delay = this.text.length > 2_000_000 ? 800 : 250;
    this.validateTimer = setTimeout(() => { this.validateTimer = null; this.parse(); }, delay);
  }

  /** Set new text and pretty-print it if it is valid JSON. */
  private load(text: string) {
    this.text = text;
    this.wrapped = false;
    if (this.parse(false)) this.text = layoutJson(this.text, '  ');
    else this.parse();
    this.textChanged();
    this.resetView();
  }

  private resetView() {
    this.scrollTop = 0;
    this.ctx.selected.set(null);
    this.clearSearch();
    setTimeout(() => {
      const ta = this.ta?.nativeElement;
      if (ta) { ta.scrollTop = 0; ta.scrollLeft = 0; }
      if (this.gutter) this.gutter.nativeElement.scrollTop = 0;
      this.updateCaret();
    });
  }

  onInput(value: string) {
    this.text = value;
    this.textChanged();
    this.scheduleValidate();
    this.updateCaret();
  }

  onScroll() {
    const ta = this.ta?.nativeElement;
    if (!ta) return;
    this.scrollTop = ta.scrollTop;
    if (this.gutter) this.gutter.nativeElement.scrollTop = ta.scrollTop;
  }

  updateCaret() {
    const ta = this.ta?.nativeElement;
    if (!ta || this.text.length > 3_000_000) return;
    const pos = ta.selectionStart;
    let line = 1, lineStart = 0;
    for (let i = 0; i < pos; i++) if (this.text.charCodeAt(i) === 10) { line++; lineStart = i + 1; }
    this.caretLine = line; this.caretCol = pos - lineStart + 1;
  }

  goToError() {
    if (this.tab !== 'text') { this.tab = 'text'; this.goToErrorSoon(); return; }
    const ta = this.ta?.nativeElement;
    if (!ta || this.errorPos < 0) return;
    ta.focus();
    ta.setSelectionRange(this.errorPos, Math.min(this.errorPos + 1, this.text.length));
    ta.scrollTop = Math.max(0, this.errorTop - ta.clientHeight / 2);
    this.onScroll();
    this.updateCaret();
  }
  goToErrorSoon() { setTimeout(() => this.goToError()); }


  // ── Actions ──

  openViewer() {
    if (this.validateTimer) { clearTimeout(this.validateTimer); this.validateTimer = null; }
    this.parse();
    this.expandCmd = null;
    this.tab = 'viewer';
    if (this.query) this.runSearch();
    // The textarea that had focus is gone; keep focus inside the tool so its shortcuts keep working.
    setTimeout(() => { if (!this.host.nativeElement.contains(document.activeElement) || document.activeElement === document.body) this.tree?.nativeElement.focus({ preventScroll: true }); });
  }

  format() {
    if (this.parse()) { this.text = layoutJson(this.text, '  '); this.wrapped = false; this.textChanged(); }
    else this.goToErrorSoon();
  }

  removeWhiteSpace() {
    if (this.parse()) { this.text = layoutJson(this.text, ''); this.wrapped = true; this.textChanged(); }
    else this.goToErrorSoon();
  }

  clear() {
    this.text = '';
    this.wrapped = false;
    this.parsed = undefined;
    this.stats = null;
    this.setError('');
    this.textChanged();
    this.resetView();
  }

  loadSample() { this.load(JSON.stringify(SAMPLE)); }

  async paste() {
    const t = await this.clip.paste(this.ta?.nativeElement);
    if (t) this.load(t);
  }

  handlePaste(e: ClipboardEvent) {
    const pasted = e.clipboardData?.getData('text') ?? '';
    const ta = e.target as HTMLTextAreaElement;
    // Replacing the whole content (or an empty box) → auto-format; otherwise let the browser insert normally.
    const replacesAll = !ta.value || (ta.selectionStart === 0 && ta.selectionEnd === ta.value.length);
    if (!replacesAll) return;
    e.preventDefault();
    this.load(pasted);
  }

  async copy() {
    await this.clip.copy(this.text);
  }

  async copyPath(path: string) { await this.clip.copy(path, 'path'); }
  async copyValue(v: unknown) { await this.clip.copy(toJson(v, 2), 'value'); }

  download() {
    saveBlob(this.text, 'data.json', 'application/json');
  }

  setAll(open: boolean) {
    this.expandCmd = { open, seq: (this.expandCmd?.seq ?? 0) + 1 };
  }

  private readFile(file: File) {
    const fr = new FileReader();
    fr.onload = ev => {
      this.load(ev.target?.result as string);
      this.tab = 'text';
    };
    fr.readAsText(file);
  }

  handleFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) this.readFile(file);
    input.value = '';
  }

  // ── Viewer search ──

  onSearch(q: string) {
    this.query = q;
    if (this.searchTimer) clearTimeout(this.searchTimer);
    if (!q.trim()) { this.clearSearch(); return; }
    this.searchTimer = setTimeout(() => this.runSearch(), 150);
  }

  private clearSearch() {
    this.query = '';
    this.search = null;
    this.hitIdx = 0;
    this.ctx.activeHit.set(null);
    if (this.searchBox) this.searchBox.nativeElement.value = '';
  }

  private runSearch() {
    if (this.parsed === undefined || !this.query.trim()) return;
    this.search = findInJson(this.parsed, this.query.trim().toLowerCase());
    this.hitIdx = 0;
    this.focusHit();
  }

  stepHit(dir: number) {
    const n = this.search?.order.length ?? 0;
    if (!n) return;
    this.hitIdx = (this.hitIdx + dir + n) % n;
    this.focusHit();
  }

  /** Highlight the current match and scroll it into view once the tree has rendered it. */
  private focusHit() {
    const path = this.search?.order[this.hitIdx] ?? null;
    this.ctx.activeHit.set(path);
    if (!path) return;
    setTimeout(() => {
      this.tree?.nativeElement.querySelector(`[data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
  }

  onSearchKey(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); this.stepHit(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.clearSearch(); }
  }

  // ── Keyboard shortcuts (only while this tool has focus) ──

  onKey(e: KeyboardEvent) {
    const mod = e.ctrlKey || e.metaKey;
    if (e.altKey && e.shiftKey && !mod && e.code === 'KeyF') { e.preventDefault(); if (this.text) this.format(); }
    else if (e.altKey && e.shiftKey && !mod && e.code === 'KeyM') { e.preventDefault(); if (this.text) this.removeWhiteSpace(); }
    else if (mod && !e.shiftKey && !e.altKey && e.key === 'Enter') {
      e.preventDefault();
      if (this.tab === 'text') this.openViewer(); else { this.tab = 'text'; setTimeout(() => this.ta?.nativeElement.focus()); }
    } else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f' && this.tab === 'viewer' && this.parsed !== undefined) {
      e.preventDefault();
      this.searchBox?.nativeElement.focus();
      this.searchBox?.nativeElement.select();
    } else if (e.key === 'Escape' && this.aboutOpen) {
      this.aboutOpen = false;
    }
  }
}

/** Root kind, total keys/items and nesting depth — for the status bar. */
function computeStats(v: unknown): Stats {
  let keys = 0, depth = 0;
  const walk = (x: unknown, d: number) => {
    if (x === null || typeof x !== 'object') return;
    if (d > depth) depth = d;
    for (const c of Object.values(x)) { keys++; walk(c, d + 1); }
  };
  walk(v, 1);
  const kind = v === null ? 'null' : Array.isArray(v) ? 'Array' : typeof v === 'object' ? 'Object' : typeof v;
  return { kind, keys, depth };
}

/** Every node whose object key or primitive value contains `q` (lower-case), plus the containers to open. */
function findInJson(root: unknown, q: string): SearchState {
  const hits = new Set<string>(), open = new Set<string>(), order: string[] = [];
  const stack: string[] = [];
  const walk = (v: unknown, path: string, key: string | undefined) => {
    let match = key !== undefined && key.toLowerCase().includes(q);
    if (!match && (v === null || typeof v !== 'object')) {
      const s = v === null ? 'null' : typeof v === 'string' ? `"${v}"` : String(v);
      match = s.toLowerCase().includes(q);
    }
    if (match) {
      hits.add(path); order.push(path);
      for (const a of stack) open.add(a);
    }
    if (v !== null && typeof v === 'object') {
      const arr = Array.isArray(v);
      stack.push(path);
      Object.entries(v).forEach(([k, c], i) => walk(c, childPath(path, arr ? i : k, arr), arr ? undefined : k));
      stack.pop();
    }
  };
  walk(root, '$', undefined);
  return { q, hits, open, order };
}
