import { Component, ChangeDetectionStrategy, ChangeDetectorRef, OnDestroy, ViewChild, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { HlTextareaComponent, Range } from './hl-textarea.component';
import { Line, Parsed, Warning, explain, javaNotes, lint, parse, tokens, walk } from './regex-parse';
import { RegexRunner } from './regex-runner';
import { MatchOut, RunResult } from './regex-protocol';
import { LANG_LABEL, Lang, Snippet, snippet } from './codegen';
import { BLOCKS, Block, PRESETS, Preset, SAMPLE_TEXT } from './library';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { readJson, writeJson } from '../../../lib/storage';
import { injectCopy } from '../../../lib/clipboard.service';

type Tab = 'matches' | 'explain' | 'replace' | 'tests' | 'code';
interface Match extends MatchOut { line: number; col: number }
interface Saved { pattern: string; flags: string; replace: string; should: string; shouldNot: string; whole: boolean; lang: Lang; tab: Tab }

const KEY = 'app.regex.state';
const MAX_MATCHES = 5000;
const LIST_MAX = 500;
const FLAGS: { k: string; title: string }[] = [
  { k: 'g', title: 'global — find every match, not just the first' },
  { k: 'i', title: 'ignore case — A and a are the same' },
  { k: 'm', title: 'multiline — ^ and $ match at every line' },
  { k: 's', title: 'dot-all — . also matches line breaks' },
  { k: 'u', title: 'unicode — \\p{…}, \\u{…} and stricter syntax' },
  { k: 'y', title: 'sticky — only match at the exact position' },
];

@Component({
  selector: 'app-regex-tester',
  imports: [ToolHeaderComponent, HlTextareaComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule, MatMenuModule, MatTabsModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { '(document:mousedown)': 'onDocDown($event)', '(keydown.escape)': 'libOpen = false' },
  styleUrl: './regex-tester.component.scss',
  templateUrl: './regex-tester.component.html',
})
export class RegexTesterComponent implements OnDestroy {
  readonly FLAGS = FLAGS; readonly BLOCKS = BLOCKS; readonly LANG_LABEL = LANG_LABEL; readonly LIST_MAX = LIST_MAX;
  readonly langs = Object.keys(LANG_LABEL) as Lang[];
  readonly presetGroups = ['Common', 'By country', 'Dev'].map(name => ({ name, items: PRESETS.filter(p => p.group === name) }));

  @ViewChild('pat', { static: true }) pat!: HlTextareaComponent;
  @ViewChild('txt', { static: true }) txt!: HlTextareaComponent;
  private cdr = inject(ChangeDetectorRef);
  private runner = new RegexRunner();

  // Saved between visits (the test text is not — it may hold real data).
  pattern = '';
  flags = 'g';
  replace = '';
  should = '';
  shouldNot = '';
  whole = true;
  lang: Lang = 'js';
  tab: Tab = 'matches';

  text = '';
  parsed: Parsed | null = null;
  parseFailed = false;
  error = '';
  errorAt = -1;
  warnings: Warning[] = [];
  lines: Line[] = [];
  patternRanges: Range[] = [];
  textRanges: Range[] = [];
  hot: { start: number; end: number } | null = null;
  caretHot: { start: number; end: number } | null = null;

  result: RunResult | null = null;
  matches: Match[] = [];
  timedOut = false;
  sel = -1;
  replaced: string | null = null;
  replacedCount: number | null = null;
  caseResults: { yes: boolean[]; no: boolean[] } = { yes: [], no: [] };
  code: Snippet | null = null;
  codeNotes: string[] = [];

  libOpen = false;
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  private runTimer?: ReturnType<typeof setTimeout>;
  private lineStarts: number[] = [0];

  constructor() {
    this.load();
    inject(HandoffService).receive('/regex-tester', h => {
      const t = (h.text ?? '').trim();
      const m = /^\/(.+)\/([dgimsuyv]*)$/.exec(t);
      if (m) { this.flags = this.normFlags(m[2] || 'g'); this.setPattern(m[1]); }
      else this.setPattern(t);
    });
    this.analyse();
    this.schedule();
  }

  ngOnDestroy() { this.runner.destroy(); clearTimeout(this.runTimer); }

  // ── State ──────────────────────────────────────────────────────────────────

  private load() {
    try {
      const s = readJson(KEY, {}) as Partial<Saved>;
      Object.assign(this, {
        pattern: s.pattern ?? '', flags: this.normFlags(s.flags ?? 'g'), replace: s.replace ?? '', should: s.should ?? '', shouldNot: s.shouldNot ?? '',
        whole: s.whole ?? true, lang: s.lang ?? 'js', tab: s.tab ?? 'matches',
      });
    } catch { /* ignore */ }
  }

  private save() {
    const s: Saved = { pattern: this.pattern, flags: this.flags, replace: this.replace, should: this.should, shouldNot: this.shouldNot, whole: this.whole, lang: this.lang, tab: this.tab };
    writeJson(KEY, s);
  }

  private normFlags(f: string) { return 'dgimsuvy'.split('').filter(c => f.includes(c) && c !== 'd').join(''); }

  setPattern(v: string) { this.pattern = v; this.analyse(); this.schedule(); this.save(); }
  setText(v: string) {
    this.text = v;
    this.lineStarts = [0];
    for (let i = v.indexOf('\n'); i >= 0; i = v.indexOf('\n', i + 1)) this.lineStarts.push(i + 1);
    this.schedule();
  }
  setReplace(v: string) { this.replace = v; this.schedule(); this.save(); }
  setCases(which: 'should' | 'shouldNot', v: string) { this[which] = v; this.schedule(); this.save(); }
  setWhole(v: boolean) { this.whole = v; this.schedule(); this.save(); }
  setLang(l: Lang) { this.lang = l; this.buildCode(); this.save(); }
  setTab(t: Tab) { this.tab = t; this.save(); if (t === 'replace') this.schedule(); }

  get flagList() { return this.flags.split(''); }

  setFlags(list: string[]) {
    this.flags = this.normFlags(list.join(''));
    this.analyse(); this.schedule(); this.save();
  }

  // ── Analysis (sync, on the pattern only) ───────────────────────────────────

  private analyse() {
    this.error = ''; this.errorAt = -1; this.warnings = []; this.lines = []; this.parseFailed = false;
    this.parsed = this.pattern ? parse(this.pattern, this.flags) : null;
    let native = '';
    try { if (this.pattern) new RegExp(this.pattern, this.flags); } catch (e) { native = (e as Error).message.replace(/^Invalid regular expression: \/.*\/[a-z]*: /, ''); }
    const p = this.parsed;
    if (p?.error) {
      this.parseFailed = true;
      // Our parser's message is friendlier; trust the browser if it disagrees.
      if (native) { this.error = p.error.message; this.errorAt = p.error.at; }
    } else if (native) this.error = native;
    if (p && !p.error) {
      this.lines = explain(p.ast, this.pattern, this.flags);
      this.warnings = lint(p.ast, this.pattern);
    }
    this.refreshPattern();
    this.buildCode();
  }

  refreshPattern() {
    const r: Range[] = [];
    if (this.parsed && !this.parsed.error) {
      for (const t of tokens(this.parsed.ast)) r.push({ start: t.start, end: t.end, cls: `t-${t.kind}${t.depth !== undefined ? ' d' + (t.depth % 4) : ''}` });
    }
    if (this.hot) r.push({ start: this.hot.start, end: this.hot.end, cls: 'hot' });
    if (this.errorAt >= 0) r.push({ start: this.errorAt, end: Math.min(this.errorAt + 1, this.pattern.length), cls: 'err' });
    this.patternRanges = r;
  }

  /** Highlight the explanation line for the part of the pattern under the cursor. */
  onCaret(pos: number) {
    let best: { start: number; end: number } | null = null;
    if (this.parsed && !this.parsed.error) {
      walk(this.parsed.ast, n => {
        if (n.type === 'alt') return;
        if (pos >= n.start && pos <= n.end && this.lines.some(l => l.start === n.start && l.end === n.end)) {
          if (!best || n.end - n.start <= best.end - best.start) best = { start: n.start, end: n.end };
        }
      });
    }
    this.caretHot = best;
    this.hot = best;
    this.refreshPattern();
  }

  private buildCode() {
    if (!this.pattern || this.error || !this.parsed) { this.code = null; this.codeNotes = []; return; }
    this.code = snippet(this.lang, this.pattern, this.flags, this.parsed.groups, this.replace ? this.replace : null);
    const extra = this.lang === 'java' ? javaNotes(this.parsed.ast, this.pattern, this.flags, this.parsed.groups) : [];
    this.codeNotes = [...extra, ...this.code.notes];
  }

  // ── Running (worker) ───────────────────────────────────────────────────────

  get shouldList() { return this.should.split('\n').filter(l => l.length); }
  get shouldNotList() { return this.shouldNot.split('\n').filter(l => l.length); }

  private schedule() {
    clearTimeout(this.runTimer);
    this.runTimer = setTimeout(() => this.run(), 60);
  }

  private run() {
    this.buildCode();
    if (!this.pattern || this.error) {
      this.result = null; this.matches = []; this.textRanges = []; this.replaced = null; this.replacedCount = null; this.timedOut = false;
      this.caseResults = { yes: [], no: [] };
      return;
    }
    const yes = this.shouldList, no = this.shouldNotList;
    this.runner.run({
      pattern: this.pattern, flags: this.flags, text: this.text, maxMatches: MAX_MATCHES,
      replace: this.tab === 'replace' ? this.replace : undefined, cases: [...yes, ...no], whole: this.whole,
    }, r => {
      if (r === 'timeout') {
        this.timedOut = true; this.result = null; this.matches = []; this.textRanges = [];
      } else {
        this.timedOut = false;
        this.result = r;
        if (r.error) this.error = r.error;
        this.matches = r.matches.map(m => ({ ...m, ...this.lineCol(m.i) }));
        if (this.sel >= this.matches.length) this.sel = -1;
        this.replaced = r.replaced ?? null;
        this.replacedCount = r.replacedCount ?? null;
        const c = r.cases ?? [];
        this.caseResults = { yes: c.slice(0, yes.length), no: c.slice(yes.length) };
        this.buildTextRanges();
      }
      this.cdr.detectChanges();
    });
  }

  private lineCol(i: number) {
    let lo = 0, hi = this.lineStarts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.lineStarts[mid] <= i) lo = mid; else hi = mid - 1; }
    return { line: lo + 1, col: i - this.lineStarts[lo] + 1 };
  }

  private buildTextRanges() {
    const r: Range[] = [];
    this.matches.forEach((m, k) => {
      r.push({ start: m.i, end: m.i + m.len, cls: `m${k % 2}${k === this.sel ? ' sel' : ''}` });
      m.g.forEach((g, gi) => { if (g && g[1] > g[0]) r.push({ start: g[0], end: g[1], cls: `g g${gi % 5}` }); });
    });
    this.textRanges = r;
  }

  // ── Display helpers ────────────────────────────────────────────────────────

  get matchLabel() {
    const n = this.matches.length;
    if (!this.text) return 'No test text';
    return n ? `${this.result?.truncated ? 'First ' : ''}${n.toLocaleString()} match${n === 1 ? '' : 'es'}` : 'No match';
  }

  get groupLabel() {
    const g = this.parsed?.groups.length ?? 0;
    const parts = g ? [`${g} group${g === 1 ? '' : 's'}`] : [];
    if (this.result && this.text) parts.push(`${this.result.ms < 1 ? '<1' : Math.round(this.result.ms)} ms`);
    return parts.join(' · ');
  }

  get textMeta() {
    if (!this.text) return '';
    const lines = this.lineStarts.length;
    return `${lines.toLocaleString()} line${lines === 1 ? '' : 's'} · ${this.text.length.toLocaleString()} characters`;
  }

  get testsLabel() {
    const total = this.shouldList.length + this.shouldNotList.length;
    if (!total || !this.result) return '';
    const pass = this.caseResults.yes.filter(Boolean).length + this.caseResults.no.filter(x => !x).length;
    return ` ${pass}/${total}`;
  }

  caseOk(expect: boolean, k: number) {
    const v = (expect ? this.caseResults.yes : this.caseResults.no)[k];
    return v === undefined ? false : v === expect;
  }

  get shownMatches() { return this.matches.length > LIST_MAX ? this.matches.slice(0, LIST_MAX) : this.matches; }

  slice(a: number, b: number) { return this.text.slice(a, b); }

  /** Make empty matches and invisible characters readable. */
  visible(s: string) {
    if (!s) return '(empty match)';
    return s.replace(/\n/g, '⏎').replace(/\t/g, '⇥').replace(/^ | $/g, '·');
  }

  groupName(gi: number) {
    const g = this.parsed?.groups[gi];
    return g?.name ? `${g.name}` : `#${gi + 1}`;
  }

  pick(k: number) {
    this.sel = k;
    this.buildTextRanges();
    const m = this.matches[k];
    setTimeout(() => this.txt.select(m.i, m.i + m.len));
  }

  // ── Actions ────────────────────────────────────────────────────────────────

  usePreset(p: Preset) {
    this.libOpen = false;
    this.flags = this.normFlags(p.flags);
    if (!this.text) this.setText(SAMPLE_TEXT);
    this.setPattern(p.pattern);
  }

  insertBlock(b: Block) {
    const ins = b.insert ?? b.code;
    const caret = ins.startsWith('(') && ins.endsWith(')') ? ins.length - 1 : ins.length;
    this.libOpen = false;
    this.pat.insert(ins, caret);
  }

  example() {
    this.setText(SAMPLE_TEXT);
    this.flags = 'gm';
    this.setPattern(PRESETS.find(p => p.name.startsWith('Log line'))!.pattern);
  }

  async paste() {
    try { const t = await navigator.clipboard.readText(); if (t) this.setText(t); } catch { this.txt.focus(); }
  }

  copyMatches(kind: 'list' | 'tsv' | 'json') {
    const groups = this.parsed?.groups ?? [];
    let out: string;
    if (kind === 'list') out = this.matches.map(m => this.slice(m.i, m.i + m.len)).join('\n');
    else if (kind === 'tsv') {
      const clean = (s: string) => s.replace(/[\t\n\r]/g, ' ');
      const head = ['match', ...groups.map(g => g.name ?? `group ${g.index}`), 'line', 'column'];
      out = [head.join('\t'), ...this.matches.map(m => [clean(this.slice(m.i, m.i + m.len)), ...m.g.map(g => (g ? clean(this.slice(g[0], g[1])) : '')), m.line, m.col].join('\t'))].join('\n');
    } else {
      out = JSON.stringify(this.matches.map(m => {
        const o: Record<string, unknown> = { match: this.slice(m.i, m.i + m.len), index: m.i, line: m.line, column: m.col };
        m.g.forEach((g, gi) => { o[groups[gi]?.name ?? String(gi + 1)] = g ? this.slice(g[0], g[1]) : null; });
        return o;
      }), null, 2);
    }
    this.copy(out, kind);
  }

  async copy(text: string, key: string) {
    await this.clip.copy(text, key);
  }

  onDocDown(e: MouseEvent) {
    if (this.libOpen && !(e.target as HTMLElement).closest?.('.lib')) this.libOpen = false;
  }
}
