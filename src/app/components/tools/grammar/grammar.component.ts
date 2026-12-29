import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { HlTextareaComponent, Range } from '../regex-tester/hl-textarea.component';
import { RawLint, applyAll, buildIssues, shiftIssues, splice } from './check';
import { Group, Issue } from './rules';
import { LOCALE } from '../../../lib/locale';
import { readJson, writeJson } from '../../../lib/storage';
import { ToastService } from '../../../lib/toast.service';
import { ClipboardService } from '../../../lib/clipboard.service';

export type Dialect = 'American' | 'British' | 'Australian' | 'Canadian' | 'Indian';
interface Settings { dialect: Dialect; style: boolean; words: string[] }

const KEY = 'app.grammar';
const MAX = 200_000;

const EXAMPLE = `Dear Mr. Clark,

Thank you for you're email. Your order are confirmed and will arrive in 2 day's.

We has recieved your payment of $79.98. The staffs at our store will help you with the pickup, but we did not received your signed form yet. Kindly send it and we will revert back at the earliest.

One of the customer told us that there parcel arrived early. We look forward to see you!

Warm regards,
Customer care team`;

const GROUPS: { id: Group; label: string; icon: string }[] = [
  { id: 'spelling', label: 'Spelling', icon: 'spellcheck' },
  { id: 'grammar', label: 'Grammar', icon: 'match_word' },
  { id: 'style', label: 'Clearer wording', icon: 'lightbulb' },
  { id: 'name', label: 'Names to check', icon: 'person' },
];

const DIALECTS: { id: Dialect; label: string; eg: string }[] = [
  { id: 'American', label: 'American English', eg: 'color, center' }, { id: 'British', label: 'British English', eg: 'colour, centre' },
  { id: 'Australian', label: 'Australian English', eg: 'colour, arvo' }, { id: 'Canadian', label: 'Canadian English', eg: 'colour, toque' }, { id: 'Indian', label: 'Indian English', eg: 'colour, lakh' },
];
/** The kind of English the browser is set to; British when it doesn't say. */
const OWN: Dialect = ({ US: 'American', AU: 'Australian', CA: 'Canadian', IN: 'Indian' } as Record<string, Dialect>)[LOCALE.slice(-2).toUpperCase()] ?? 'British';

function loadSettings(): Settings {
  const d: Settings = { dialect: OWN, style: true, words: [] };
  try {
    const s = readJson(KEY, {});
    return {
      dialect: DIALECTS.some(x => x.id === s.dialect) ? s.dialect : d.dialect,
      style: s.style !== false,
      words: Array.isArray(s.words) ? s.words.filter((w: unknown): w is string => typeof w === 'string').slice(0, 5000) : [],
    };
  } catch { return d; }
}

/** Grammar & Spelling Checker: Harper (WebAssembly, in a worker) plus our own rules. The text is never saved. */
@Component({
  selector: 'app-grammar',
  imports: [ToolHeaderComponent, HlTextareaComponent, MatButtonModule, MatDividerModule, MatIconModule, MatMenuModule, MatProgressBarModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './grammar.component.html',
  styleUrl: './grammar.component.scss',
})
export class GrammarComponent implements OnDestroy {
  private readonly clipboard = inject(ClipboardService);
  private readonly toast = inject(ToastService);
  readonly DIALECTS = DIALECTS;
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly box = viewChild(HlTextareaComponent);
  private readonly pane = viewChild<ElementRef<HTMLElement>>('pane');

  readonly text = signal('');
  readonly set = signal(loadSettings());
  readonly state = signal<'idle' | 'loading' | 'checking' | 'done' | 'error'>('idle');
  readonly found = signal<Issue[]>([]);
  /** Ignored for this text only: "group|word". */
  private readonly ignored = signal(new Set<string>());
  readonly filter = signal<Group | ''>('');
  readonly active = signal<Issue | null>(null);
  readonly pop = signal<{ x: number; y: number } | null>(null);

  readonly issues = computed(() => this.found().filter(i => !this.ignored().has(this.key(i))));
  /** Names we don't know are questions, not mistakes. */
  readonly mistakes = computed(() => this.issues().filter(i => i.group === 'spelling' || i.group === 'grammar'));
  readonly sure = computed(() => this.issues().filter(i => i.sure));
  readonly shown = computed(() => this.issues().filter(i => !this.filter() || i.group === this.filter()));
  /** Long texts can have thousands; draw enough to work through. */
  readonly listed = computed(() => this.shown().slice(0, 150));
  readonly chips = computed(() => GROUPS.map(g => ({ ...g, n: this.issues().filter(i => i.group === g.id).length })).filter(g => g.n));
  readonly words = computed(() => this.text().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0);
  readonly notEnglish = computed(() => {
    const letters = this.text().match(/\p{L}/gu)?.length ?? 0, latin = this.text().match(/\p{Script=Latin}/gu)?.length ?? 0;
    return letters > 3 && latin < letters / 2;
  });
  readonly ranges = computed<Range[]>(() => {
    const a = this.active();
    return this.issues().map(i => ({ start: i.start, end: i.end, cls: `gx gx-${i.group}${i === a ? ' cur sel' : ''}` }));
  });

  private worker: Worker | null = null;
  private job = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private warm = false;
  private raw: RawLint[] = [];

  constructor() {
    inject(HandoffService).receive('/grammar', h => this.setText(h.text ?? ''));
  }
  ngOnDestroy() { clearTimeout(this.timer); this.worker?.terminate(); }

  groupOf(g: Group) { return GROUPS.find(x => x.id === g)!; }
  private key(i: Issue) { return `${i.group}|${i.title}|${i.text.toLowerCase()}`; }

  // ── Text ──
  setText(t: string) {
    this.ignored.set(new Set());
    this.found.set([]);
    this.filter.set('');
    this.onText(t);
  }
  onText(t: string) {
    this.found.set(shiftIssues(this.found(), this.text(), t));
    this.text.set(t);
    this.close();
    clearTimeout(this.timer);
    this.job++;
    if (!t.trim()) { this.found.set([]); this.state.set('idle'); return; }
    if (this.state() !== 'loading') this.state.set(this.warm ? 'checking' : 'loading');
    this.timer = setTimeout(() => this.check(), 300);
  }
  check() {
    const text = this.text().slice(0, MAX);
    if (!text.trim()) return;
    this.state.set(this.warm ? 'checking' : 'loading');
    this.worker ??= this.start();
    this.worker.postMessage({ id: ++this.job, text, dialect: this.set().dialect });
  }
  readonly tooLong = computed(() => this.text().length > MAX);
  private start(): Worker {
    const w = new Worker(new URL('./grammar.worker', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }: MessageEvent<{ id: number; lints?: RawLint[]; error?: string }>) => {
      if (data.error === undefined) this.warm = true;
      if (data.id !== this.job) return;
      if (!data.lints) { this.fail(); return; }
      this.raw = data.lints;
      this.rebuild();
      this.state.set('done');
    };
    w.onerror = () => this.fail();
    return w;
  }
  private fail() { this.worker?.terminate(); this.worker = null; this.warm = false; this.state.set('error'); }
  private rebuild() {
    this.active.set(null); this.pop.set(null);
    this.found.set(buildIssues(this.text().slice(0, MAX), this.raw, { words: this.set().words, style: this.set().style }));
    if (this.filter() && !this.issues().some(i => i.group === this.filter())) this.filter.set('');
  }

  // ── Header ──
  example() { this.setText(EXAMPLE); }
  clear() { this.setText(''); this.box()?.focus(); }
  async paste() {
    try { const t = await navigator.clipboard.readText(); if (t) { this.setText(t); return; } } catch { /* blocked: fall through */ }
    this.box()?.focus();
    this.toast.show('Press Ctrl+V to paste your text');
  }
  async copy() {
    if (await this.clipboard.copy(this.text())) this.toast.show('Copied. Paste it back into your email or document.');
  }

  // ── Settings ──
  private save(p: Partial<Settings>) {
    this.set.update(s => ({ ...s, ...p }));
    writeJson(KEY, this.set());
  }
  setDialect(d: Dialect) { this.save({ dialect: d }); this.check(); }
  toggleStyle() { this.save({ style: !this.set().style }); if (this.state() === 'done') this.rebuild(); }
  addWord(i: Issue) {
    const w = i.text.replace(/['’]s$/, '');
    this.save({ words: [...this.set().words.filter(x => x.toLowerCase() !== w.toLowerCase()), w].sort((a, b) => a.localeCompare(b)) });
    this.rebuild();
    this.toast.show(`“${w}” added to your words`);
  }
  removeWord(w: string) { this.save({ words: this.set().words.filter(x => x !== w) }); if (this.state() === 'done') this.rebuild(); }

  // ── Results ──
  ignore(i: Issue) { this.ignored.update(s => new Set(s).add(this.key(i))); this.close(); }

  /** Clicked in the text: open the little menu if the click landed on an underlined word. */
  onCaret(at: number) {
    const ta = this.box()?.ta.nativeElement;
    if (!ta || ta.selectionStart !== ta.selectionEnd) return;
    const i = this.issues().find(x => at >= x.start && at <= x.end) ?? null;
    if (i === this.active()) return;
    this.active.set(i); this.pop.set(null);
    if (i) setTimeout(() => { this.place(); this.host.nativeElement.querySelector('.it.on')?.scrollIntoView({ block: 'nearest' }); });
  }
  /** Clicked a card: show the word in the text. */
  show(i: Issue) {
    this.active.set(i); this.pop.set(null);
    setTimeout(() => this.box()?.select(i.start, i.end));
  }
  private place() {
    const el = this.host.nativeElement.querySelector('.hl-back .cur'), p = this.pane()?.nativeElement;
    if (!el || !p) return;
    const a = el.getClientRects()[0], b = p.getBoundingClientRect();
    if (!a || a.top < b.top || a.bottom > b.bottom - 20) return;
    const below = b.bottom - a.bottom > 190;
    this.pop.set({ x: Math.max(8, Math.min(a.left - b.left, b.width - 308)), y: below ? a.bottom - b.top + 6 : Math.max(8, a.top - b.top - 180) });
  }
  close() { this.active.set(null); this.pop.set(null); }

  /** Replace through the browser's own editing command, so Ctrl+Z works. */
  fix(i: Issue, to: string) {
    const r = splice(this.text(), i.start, i.end, to);
    this.edit(r.start, r.end, r.fix);
  }
  fixSure() {
    const n = this.sure().length;
    this.edit(0, this.text().length, applyAll(this.text(), this.sure()));
    this.toast.show(`Fixed ${n} ${n === 1 ? 'mistake' : 'mistakes'}. Press Ctrl+Z to undo.`);
  }
  private edit(start: number, end: number, to: string) {
    const ta = this.box()?.ta.nativeElement;
    if (!ta) return;
    const next = this.text().slice(0, start) + to + this.text().slice(end), top = ta.scrollTop;
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(start, end);
    if (!document.execCommand(to ? 'insertText' : 'delete', false, to) || ta.value !== next) { ta.value = next; this.box()!.value = next; this.onText(next); }
    ta.scrollTop = top;
  }
}
