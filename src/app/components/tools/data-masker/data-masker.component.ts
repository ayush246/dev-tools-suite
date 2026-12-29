import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { DETECTOR } from './detectors';
import { Format } from './mask';
import { MaskState } from './mask-state';
import { MaskOptionsComponent } from './mask-options.component';
import { MaskReportComponent } from './mask-report.component';
import { SAMPLE_JSON, SAMPLE_LOG } from './samples';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob } from '../../../lib/files';
import { injectCopy } from '../../../lib/clipboard.service';
import { DropZoneComponent } from '../shared/drop-zone.component';

type Tab = 'out' | 'fields' | 'mapping';
const FORMAT_LABEL: Record<Format, string> = { json: 'JSON', ndjson: 'JSON Lines', csv: 'CSV', text: 'Text / log' };
const EXT: Record<Format, [string, string]> = { json: ['json', 'application/json'], ndjson: ['ndjson', 'application/x-ndjson'], csv: ['csv', 'text/csv'], text: ['txt', 'text/plain'] };
/** Above this, the output is shown without highlights to keep typing smooth. */
const HIGHLIGHT_LIMIT = 300_000;

@Component({
  selector: 'app-data-masker',
  imports: [DropZoneComponent, ToolHeaderComponent, MatButtonModule, MatIconModule, MatMenuModule, MatTabsModule, MatTooltipModule, MaskOptionsComponent, MaskReportComponent],
  providers: [MaskState],
  changeDetection: ChangeDetectionStrategy.Eager,
  host: {
    '(document:mousedown)': 'onDocDown($event)', '(keydown.escape)': 'onEsc($event)',
  },
  styleUrl: './data-masker.component.scss',
  templateUrl: './data-masker.component.html',
})
export class DataMaskerComponent {
  readonly state = inject(MaskState);
  private handoff = inject(HandoffService);

  readonly FORMAT_LABEL = FORMAT_LABEL; readonly SAMPLE_JSON = SAMPLE_JSON; readonly SAMPLE_LOG = SAMPLE_LOG;

  readonly tab = signal<Tab>('out');
  readonly pop = signal<'options' | null>(null);
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  readonly result = this.state.result;
  private inputEl = viewChild<ElementRef<HTMLTextAreaElement>>('input');

  readonly plain = computed(() => (this.result()?.output.length ?? 0) > HIGHLIGHT_LIMIT);
  readonly isJson = computed(() => { const f = this.result()?.format; return f === 'json' || f === 'ndjson'; });

  readonly summary = computed(() => {
    const r = this.result();
    if (!r) return '';
    if (!r.masked) return 'Nothing sensitive found';
    const v = `${r.masked.toLocaleString()} ${r.masked === 1 ? 'value' : 'values'} masked`;
    const n = r.fields.filter(f => f.masked).length;
    return r.format === 'text' || !n ? v : `${v} in ${n} ${n === 1 ? 'field' : 'fields'}`;
  });

  constructor() {
    this.handoff.receive('/data-masker', async h => {
      if (h.text) this.state.setInput(h.text);
      else if (h.file) this.state.setInput(await h.file.text(), h.file.name);
      this.tab.set('out');
    });
    // Plain text has no fields view.
    effect(() => { if (this.result()?.format === 'text' && untracked(this.tab) === 'fields') this.tab.set('out'); });
  }

  label(d: keyof typeof DETECTOR) { return DETECTOR[d].label; }

  clear() {
    this.state.clear();
    this.tab.set('out');
    setTimeout(() => this.inputEl()?.nativeElement.focus());
  }

  async pasteClipboard() {
    try {
      const t = await navigator.clipboard.readText();
      if (t) this.state.setInput(t);
    } catch { this.inputEl()?.nativeElement.focus(); }
  }

  async openFile(el: HTMLInputElement) {
    const f = el.files?.[0];
    el.value = '';
    if (f) this.state.setInput(await f.text(), f.name);
  }

  async readDropped(f: File) { this.state.setInput(await f.text(), f.name); }

  async copy() {
    const r = this.result();
    if (!r) return;
    await this.clip.copy(r.output);
  }

  download() {
    const r = this.result();
    if (!r) return;
    const [ext, type] = EXT[r.format];
    const base = (this.state.fileName() ?? 'data').replace(/\.[^.]+$/, '');
    saveBlob(r.output, `${base}-masked.${ext}`, type);
  }

  send(path: string) {
    const r = this.result();
    if (r) this.handoff.send({ path, text: r.output });
  }

  toggle(p: 'options') { this.pop.set(this.pop() === p ? null : p); }

  /** Clicks inside Material overlays (an open select's options) belong to the Options panel. */
  onDocDown(e: MouseEvent) {
    if (this.pop() && !(e.target as HTMLElement).closest('[data-pop], .cdk-overlay-container')) this.pop.set(null);
  }

  /** Escape closes an open select first, then the Options panel. */
  onEsc(e: Event) {
    if ((e.target as HTMLElement).closest('.mat-mdc-select')?.getAttribute('aria-expanded') === 'true') return;
    this.pop.set(null);
  }
}
