import { Component, ChangeDetectionStrategy, ElementRef, ViewChild, OnDestroy, inject } from '@angular/core';
import { HandoffService } from '../../../lib/handoff.service';
import { NgTemplateOutlet } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { JsonNodeComponent, JsonViewContext } from '../json-formatter/json-node.component';
import { Analysis, Part, analyze, sampleUrl } from './url-anatomy';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { readText, writeText } from '../../../lib/storage';
import { injectCopy } from '../../../lib/clipboard.service';

const VIEW_KEY = 'app.urlJson.view';

@Component({
    selector: 'app-url-decode-json',
    imports: [ToolHeaderComponent, JsonNodeComponent, NgTemplateOutlet, MatButtonModule, MatButtonToggleModule, MatIconModule, MatTooltipModule],
    providers: [JsonViewContext],
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './url-decode-json.component.scss',
    templateUrl: './url-decode-json.component.html'
})
export class UrlDecodeJsonComponent implements OnDestroy {
  constructor() {
    inject(HandoffService).receive('/url-json', h => this.setInput(h.text ?? ''));
  }

  readonly ctx = inject(JsonViewContext);
  @ViewChild('ta') ta?: ElementRef<HTMLTextAreaElement>;

  input = '';
  a: Analysis | null = null;
  sel: Part | null = null;
  jsonText = '';
  view: 'tree' | 'code' = (readText(VIEW_KEY) as 'tree' | 'code') || 'tree';
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;

  ngOnDestroy() { }

  setInput(v: string) {
    this.input = v;
    this.a = v.trim() ? analyze(v) : null;
    // Keep the same part selected while editing, if it still holds JSON.
    const keep = this.sel && this.a?.jsonParts.find(p => p.kind === this.sel!.kind && p.key === this.sel!.key);
    this.pick(keep || this.a?.jsonParts[0] || null);
  }

  pick(p: Part | null) {
    this.sel = p;
    this.jsonText = p ? JSON.stringify(p.json, null, 2) : '';
    this.ctx.selected.set(null);
  }

  get origin() { return this.a?.parts.find(p => p.kind === 'origin'); }
  get pathParts() { return this.a?.parts.filter(p => p.kind === 'path') ?? []; }
  get params() { return this.a?.parts.filter(p => p.kind === 'param') ?? []; }
  get hash() { return this.a?.parts.find(p => p.kind === 'hash'); }
  get selIndex() { return this.a && this.sel ? this.a.jsonParts.indexOf(this.sel) : 0; }

  get sourceText() {
    const p = this.sel;
    if (!p) return '';
    const via = p.via ? ` (${p.via})` : '';
    switch (p.kind) {
      case 'whole': return 'the whole input' + via;
      case 'param': return `?${p.key}` + via;
      case 'hash': return '#fragment' + via;
      case 'path': return `path segment ${this.pathParts.indexOf(p) + 1}` + via;
      default: return '';
    }
  }

  setView(v: 'tree' | 'code') {
    this.view = v;
    writeText(VIEW_KEY, v);
  }

  async paste() {
    try {
      const t = await navigator.clipboard.readText();
      if (t) this.setInput(t);
    } catch { this.ta?.nativeElement.focus(); }
  }

  loadSample() { this.setInput(sampleUrl()); }

  clear() { this.setInput(''); this.ta?.nativeElement.focus(); }

  async copy(text: string, key: string) {
    if (!text) return;
    await this.clip.copy(text, key);
  }

  copyValue(v: unknown) {
    this.copy(typeof v === 'string' ? v : JSON.stringify(v, null, 2), 'value');
  }

  selectAll(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'a') { e.preventDefault(); (e.target as HTMLTextAreaElement).select(); }
  }
}
