import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import {
  Ex, Frame, SAMPLE, Seg, Trace, cleanedTrace, frameKind, frameLabel, guessPackage, hintFor, markdown, parseTraces,
  pkgOf, rootCause, segments, signature, simpleName, summary, yourFrame,
} from './trace';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { readText, removeKey, writeText } from '../../../lib/storage';
import { ToastService } from '../../../lib/toast.service';
import { ClipboardService } from '../../../lib/clipboard.service';
import { DropZoneComponent } from '../shared/drop-zone.component';

const PKG_KEY = 'app.stackTrace.pkg';

interface Group { sig: string; traces: Trace[] }

@Component({
  selector: 'app-stack-trace',
  imports: [DropZoneComponent, ToolHeaderComponent, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatMenuModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(keydown)': 'onKey($event)',
  },
  styleUrl: './stack-trace.component.scss',
  templateUrl: './stack-trace.component.html',
})
export class StackTraceComponent {
  private readonly clipboard = inject(ClipboardService);
  private readonly toast = inject(ToastService);
  readonly SAMPLE = SAMPLE;

  readonly text = signal('');
  readonly reading = signal(false);
  readonly error = signal('');
  readonly pkgInput = signal(readText(PKG_KEY));
  readonly sel = signal(0);
  readonly open = signal<ReadonlySet<string>>(new Set());
  private inputEl = viewChild<ElementRef<HTMLTextAreaElement>>('input');

  readonly traces = computed(() => this.reading() ? parseTraces(this.text()) : []);
  readonly guessed = computed(() => guessPackage(this.traces()));
  readonly appPkg = computed(() => this.pkgInput().trim() || this.guessed());

  readonly groups = computed<Group[]>(() => {
    const map = new Map<string, Trace[]>();
    for (const t of this.traces()) {
      const sig = signature(t, this.appPkg());
      map.set(sig, [...(map.get(sig) ?? []), t]);
    }
    return [...map].map(([sig, traces]) => ({ sig, traces })).sort((a, b) => b.traces.length - a.traces.length);
  });

  readonly cur = computed(() => this.groups()[this.sel()]?.traces[0] ?? null);

  readonly subtitle = computed(() => {
    if (!this.reading()) return 'Find the root cause and your own code in a Java exception';
    const n = this.traces().length;
    const t = this.cur();
    return `${n} ${n === 1 ? 'trace' : 'traces'} found${t ? ` · ${t.chain.length} ${t.chain.length === 1 ? 'exception' : 'exceptions'} in the chain` : ''} · your code: ${this.appPkg() || 'not set'}`;
  });

  constructor() {
    inject(HandoffService).receive('/stack-trace', async h => {
      if (h.text) this.load(h.text);
      else if (h.file) this.load(await h.file.text());
    });
  }

  // ── Loading ─────────────────────────────────────────────────────────────

  load(text: string) {
    this.text.set(text);
    const found = parseTraces(text);
    if (!found.length) {
      this.reading.set(false);
      this.error.set('No Java stack trace found. A trace starts with an exception name (e.g. java.lang.IllegalStateException: …) followed by "at …" lines.');
      return;
    }
    this.error.set('');
    this.sel.set(0);
    this.open.set(new Set());
    this.reading.set(true);
  }

  onPaste(e: ClipboardEvent) {
    const el = e.target as HTMLTextAreaElement;
    if (el.value.trim() && !(el.selectionStart === 0 && el.selectionEnd === el.value.length)) return;
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (parseTraces(text).length) { e.preventDefault(); this.load(text); }
  }

  async pasteClipboard() {
    try {
      const t = await navigator.clipboard.readText();
      if (t.trim()) this.load(t);
    } catch {
      this.inputEl()?.nativeElement.focus();
      this.toast.show('Press Ctrl+V to paste');
    }
  }

  async openFile(input: HTMLInputElement) {
    const f = input.files?.[0];
    input.value = '';
    if (f) this.load(await f.text());
  }

  async readDropped(f: File) { this.load(await f.text()); }

  edit() {
    this.reading.set(false);
    setTimeout(() => this.inputEl()?.nativeElement.focus());
  }

  clear() {
    this.text.set('');
    this.error.set('');
    this.edit();
  }

  setPkg(v: string) {
    this.pkgInput.set(v);
    if (v.trim()) writeText(PKG_KEY, v.trim());
    else removeKey(PKG_KEY);
  }

  pick(i: number) {
    this.sel.set(i);
    this.open.set(new Set());
  }

  // ── View helpers ────────────────────────────────────────────────────────

  root(t: Trace) { return rootCause(t); }
  yours(t: Trace) { return yourFrame(t, this.appPkg()); }
  hint(e: Ex) { return hintFor(e); }
  segs(e: Ex): Seg[] { return segments(e.frames, this.appPkg()); }
  kindOf(f: Frame) { return frameKind(f, this.appPkg()); }
  simple(cls: string) { return simpleName(cls); }
  pkg(cls: string) { return pkgOf(cls); }
  label(f: Frame) { return frameLabel(f); }
  pkgShort(cls: string) { const p = pkgOf(cls); return p ? p + '.' : ''; }
  loc(f: Frame) { return f.file ? `${f.file}${f.line != null ? ':' + f.line : ''}` : f.where ?? ''; }

  whereShort(t: Trace) {
    const f = this.yours(t);
    return f ? `${simpleName(f.cls)}.${f.method}:${f.line ?? '?'}` : simpleName(t.chain[0].cls);
  }

  isOpen(k: string) { return this.open().has(k); }
  toggle(k: string) {
    const s = new Set(this.open());
    s.has(k) ? s.delete(k) : s.add(k);
    this.open.set(s);
  }

  scrollTo(i: number) { document.getElementById('st-ex-' + i)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }

  // ── Copy ────────────────────────────────────────────────────────────────

  async copy(kind: 'summary' | 'clean' | 'md' | 'jira' | 'raw') {
    const t = this.cur();
    if (!t) return;
    const pkg = this.appPkg();
    const text = kind === 'summary' ? summary(t, pkg) : kind === 'clean' ? cleanedTrace(t, pkg)
      : kind === 'md' ? markdown(t, pkg, false) : kind === 'jira' ? markdown(t, pkg, true) : t.raw;
    await this.copyText(text, 'Copied');
  }

  async copyText(text: string, msg: string) {
    if (await this.clipboard.copy(text)) this.toast.show(msg);
  }

  onKey(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !this.reading() && this.text().trim()) { e.preventDefault(); this.load(this.text()); }
  }
}
