import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { CaseId, CleanId, charCount, clean, duration, plainPunctuation, sms, stats, toCase, topWords } from './text-stats';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { injectCopy } from '../../../lib/clipboard.service';

interface Limit { id: string; label: string; max: number; hint: string }

const LIMITS: Limit[] = [
  { id: 'sms', label: 'SMS', max: 160, hint: '160 standard characters per SMS, or 70 if the text has Unicode characters (emoji, curly quotes, Arabic, Chinese…).' },
  { id: 'x', label: 'X post', max: 280, hint: 'X (Twitter) allows 280 characters. Links count as 23, so this is a close estimate.' },
  { id: 'title', label: 'Web page title', max: 60, hint: 'Search engines show about the first 60 characters of a page title.' },
  { id: 'meta', label: 'Meta description', max: 160, hint: 'Search engines show about 155–160 characters of a page description.' },
  { id: 'gbp', label: 'Google Business post', max: 1500, hint: 'Google Business Profile posts allow up to 1,500 characters.' },
  { id: 'insta', label: 'Instagram caption', max: 2200, hint: 'Instagram captions allow up to 2,200 characters.' },
  { id: 'custom', label: 'Custom', max: 0, hint: 'Set your own character limit.' },
];

const CASES: { id: CaseId; label: string; eg: string }[] = [
  { id: 'sentence', label: 'Sentence case', eg: 'The quick brown fox.' },
  { id: 'title', label: 'Title Case', eg: 'The Quick Brown Fox' },
  { id: 'capital', label: 'Capitalise Each Word', eg: 'The Quick Brown Fox' },
  { id: 'upper', label: 'UPPERCASE', eg: 'THE QUICK BROWN FOX' },
  { id: 'lower', label: 'lowercase', eg: 'the quick brown fox' },
];
const DEV_CASES: { id: CaseId; label: string }[] = [
  { id: 'camel', label: 'camelCase' }, { id: 'snake', label: 'snake_case' },
  { id: 'kebab', label: 'kebab-case' }, { id: 'constant', label: 'CONSTANT_CASE' },
];
const CLEANS: { id: CleanId; label: string; icon: string; hint: string }[] = [
  { id: 'spaces', label: 'Remove extra spaces', icon: 'space_bar', hint: 'Double spaces, tabs and spaces at line ends' },
  { id: 'quotes', label: 'Plain quotes and dashes', icon: 'format_quote', hint: '“ ” ‘ ’ – — … become " \' - ...' },
  { id: 'emptyLines', label: 'Remove empty lines', icon: 'format_line_spacing', hint: 'Delete blank lines' },
  { id: 'joinLines', label: 'Join lines into one paragraph', icon: 'wrap_text', hint: 'Fixes text copied from a PDF' },
  { id: 'dupLines', label: 'Remove duplicate lines', icon: 'filter_alt', hint: 'Keep the first copy of each line' },
  { id: 'sortLines', label: 'Sort lines A → Z', icon: 'sort_by_alpha', hint: 'Also removes empty lines' },
];

@Component({
  selector: 'app-word-counter',
  imports: [ToolHeaderComponent, DecimalPipe, MatButtonModule, MatChipsModule, MatDividerModule, MatFormFieldModule, MatIconModule, MatInputModule, MatMenuModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './word-counter.component.scss',
  templateUrl: './word-counter.component.html',
})
export class WordCounterComponent {
  readonly LIMITS = LIMITS;
  readonly CASES = CASES;
  readonly DEV_CASES = DEV_CASES;
  readonly CLEANS = CLEANS;
  readonly Math = Math;
  readonly dur = duration;

  private readonly ta = viewChild.required<ElementRef<HTMLTextAreaElement>>('ta');

  readonly text = signal('');
  /** Selected text (empty = no selection). */
  readonly sel = signal('');
  readonly limitId = signal('sms');
  readonly custom = signal(500);
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  readonly flash = signal('');

  readonly hasSel = computed(() => this.sel().length > 0);
  private readonly target = computed(() => this.sel() || this.text());
  readonly s = computed(() => stats(this.target()));
  readonly fullChars = computed(() => charCount(this.target()));
  readonly smsInfo = computed(() => sms(this.target()));
  readonly smsFill = computed(() => {
    const m = this.smsInfo();
    if (!m.parts) return 0;
    const inPart = m.units - (m.parts - 1) * m.perPart;
    return (inPart / m.perPart) * 100;
  });
  readonly fixable = computed(() => plainPunctuation(this.target()) !== this.target());
  readonly limit = computed(() => LIMITS.find(l => l.id === this.limitId()) ?? LIMITS[0]);
  readonly limitMax = computed(() => (this.limitId() === 'custom' ? this.custom() : this.limit().max));
  readonly top = computed(() => topWords(this.target()));

  constructor() {
    inject(HandoffService).receive('/word-counter', h => { if (h.text != null) { this.text.set(h.text); this.sel.set(''); } });
  }

  syncSel() {
    const el = this.ta().nativeElement;
    this.sel.set(document.activeElement === el || el.selectionStart !== el.selectionEnd ? el.value.slice(el.selectionStart, el.selectionEnd) : '');
  }

  applyCase(id: CaseId) { this.transform(t => toCase(t, id), CASES.find(c => c.id === id)?.label ?? DEV_CASES.find(c => c.id === id)?.label ?? ''); }

  applyClean(id: CleanId) {
    const before = this.text().split('\n').length;
    this.transform(t => clean(t, id), CLEANS.find(c => c.id === id)!.label);
    if (id === 'dupLines' || id === 'emptyLines') {
      const removed = before - this.text().split('\n').length;
      this.say(removed ? `${removed} line${removed === 1 ? '' : 's'} removed` : 'Nothing to remove');
    }
  }

  /**
   * Replace the selection (or everything) through the browser's editing commands so Ctrl+Z
   * still undoes it, then re-select the changed part.
   */
  private transform(fn: (t: string) => string, label: string) {
    const el = this.ta().nativeElement;
    let start = el.selectionStart, end = el.selectionEnd;
    if (start === end) { start = 0; end = el.value.length; }
    const before = el.value.slice(start, end);
    const after = fn(before);
    if (after === before) { this.say('Already done: nothing changed'); return; }
    el.focus();
    el.setSelectionRange(start, end);
    const ok = document.execCommand?.('insertText', false, after);
    if (!ok || el.value.slice(start, start + after.length) !== after) el.setRangeText(after, start, end, 'select');
    else el.setSelectionRange(start, start + after.length);
    this.text.set(el.value);
    this.syncSel();
    this.say(`${label} ✓`);
  }

  private flashTimer?: ReturnType<typeof setTimeout>;
  private say(msg: string) {
    this.flash.set(msg);
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => this.flash.set(''), 2200);
  }

  async copy() {
    await this.clip.copy(this.text());
  }

  async paste() {
    try {
      const t = await navigator.clipboard.readText();
      if (t) { this.text.set(t); this.sel.set(''); }
    } catch {
      this.ta().nativeElement.focus();
      this.say('Press Ctrl+V to paste');
    }
  }

  clear() { this.text.set(''); this.sel.set(''); this.ta().nativeElement.focus(); }

  show(c: string) { return c === ' ' ? '␣' : c === '\t' ? '⇥' : /\s/.test(c) ? '·' : c; }
  codeOf(c: string) { return 'U+' + (c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0'); }
}
