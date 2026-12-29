import {
  AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy, Output, ViewChild, ViewEncapsulation,
} from '@angular/core';

export interface Range { start: number; end: number; cls: string }
export interface Seg { text: string; cls: string }

/** Split text into segments; each carries the classes of every range covering it. */
export function segments(text: string, ranges: Range[]): Seg[] {
  if (!ranges.length) return [{ text, cls: '' }];
  const ev: [number, number, Range][] = [];
  for (const r of ranges) if (r.end > r.start) { ev.push([r.start, 1, r], [r.end, 0, r]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Seg[] = [];
  const active: Range[] = [];
  let pos = 0;
  const flush = (to: number) => {
    if (to > pos) out.push({ text: text.slice(pos, to), cls: active.map(r => r.cls).join(' ') });
    pos = to;
  };
  for (const [at, kind, r] of ev) {
    flush(Math.min(at, text.length));
    if (kind) active.push(r); else active.splice(active.indexOf(r), 1);
  }
  flush(text.length);
  return out;
}

/**
 * A plain <textarea> with a highlight layer drawn behind it (same font, wrapping and scroll),
 * so typing stays native while matches / tokens get colour.
 */
@Component({
  selector: 'app-hl-textarea',
  changeDetection: ChangeDetectionStrategy.Eager,
  encapsulation: ViewEncapsulation.None,
  styleUrl: './hl-textarea.component.scss',
  templateUrl: './hl-textarea.component.html',
})
export class HlTextareaComponent implements OnChanges, AfterViewInit, OnDestroy {
  @Input() value = '';
  @Input() ranges: Range[] = [];
  @Input() placeholder = '';
  @Input() label = '';
  @Input() rows: number | null = null;
  /** Enter does nothing (pattern box). */
  @Input() singleLine = false;
  @Output() valueChange = new EventEmitter<string>();
  @Output() caret = new EventEmitter<number>();
  @Output() pasted = new EventEmitter<void>();
  @ViewChild('ta', { static: true }) ta!: ElementRef<HTMLTextAreaElement>;
  @ViewChild('back', { static: true }) back!: ElementRef<HTMLDivElement>;

  segs: Seg[] = [];
  private ro?: ResizeObserver;

  ngOnChanges() {
    this.segs = segments(this.value, this.ranges);
    queueMicrotask(() => this.sync());
  }

  ngAfterViewInit() {
    // Match the textarea's inner width (it shrinks when a scrollbar appears) so both wrap identically.
    this.ro = new ResizeObserver(() => this.sync());
    this.ro.observe(this.ta.nativeElement);
  }

  ngOnDestroy() { this.ro?.disconnect(); }

  onInput(e: Event) {
    const v = (e.target as HTMLTextAreaElement).value;
    this.value = v;
    this.valueChange.emit(v);
    this.emitCaret();
  }

  onKeydown(e: KeyboardEvent) {
    if (this.singleLine && e.key === 'Enter') e.preventDefault();
    setTimeout(() => this.emitCaret());
  }

  emitCaret() { this.caret.emit(this.ta.nativeElement.selectionStart); }

  sync() {
    const ta = this.ta.nativeElement, b = this.back.nativeElement;
    b.style.width = ta.clientWidth + 'px';
    b.scrollTop = ta.scrollTop;
    b.scrollLeft = ta.scrollLeft;
  }

  /** Select a range and scroll it into view. */
  select(start: number, end: number) {
    const ta = this.ta.nativeElement;
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(start, end);
    // Find the y of the range using the highlight layer's text metrics.
    const span = this.back.nativeElement.querySelector<HTMLElement>('.sel');
    if (span) {
      const y = span.offsetTop;
      if (y < ta.scrollTop || y > ta.scrollTop + ta.clientHeight - 40) ta.scrollTop = Math.max(0, y - ta.clientHeight / 3);
    }
    this.sync();
  }

  focus() { this.ta.nativeElement.focus(); }

  insert(text: string, caretOffset = text.length) {
    const ta = this.ta.nativeElement;
    ta.focus();
    const s = ta.selectionStart, e = ta.selectionEnd;
    ta.setRangeText(text, s, e, 'end');
    ta.setSelectionRange(s + caretOffset, s + caretOffset);
    this.value = ta.value;
    this.valueChange.emit(ta.value);
  }
}
