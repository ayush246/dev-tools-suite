import { Component, ChangeDetectionStrategy, ElementRef, ViewChild, inject } from '@angular/core';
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
import { toJson } from '../../../lib/json';

const VIEW_KEY = 'app.urlJson.view';

@Component({
    selector: 'app-url-decode-json',
    imports: [ToolHeaderComponent, JsonNodeComponent, NgTemplateOutlet, MatButtonModule, MatButtonToggleModule, MatIconModule, MatTooltipModule],
    providers: [JsonViewContext],
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './url-decode-json.component.scss',
    templateUrl: './url-decode-json.component.html'
})
export class UrlDecodeJsonComponent {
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

  setInput(v: string) {
    this.input = v;
    this.a = v.trim() ? analyze(v) : null;
    // Keep the same part selected while editing, if it still holds JSON.
    const keep = this.sel && this.a?.jsonParts.find(p => p.kind === this.sel!.kind && p.key === this.sel!.key);
    this.pick(keep || this.a?.jsonParts[0] || null);
  }

  pick(p: Part | null) {
    this.sel = p;
    this.jsonText = p ? toJson(p.json, 2) : '';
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
    const t = await this.clip.paste(this.ta?.nativeElement);
    if (t) this.setInput(t);
  }

  loadSample() { this.setInput(sampleUrl()); }

  clear() { this.setInput(''); this.ta?.nativeElement.focus(); }

  async copy(text: string, key: string) {
    if (!text) return;
    await this.clip.copy(text, key);
  }

  copyValue(v: unknown) {
    this.copy(typeof v === 'string' ? v : toJson(v, 2), 'value');
  }

  selectAll(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'a') { e.preventDefault(); (e.target as HTMLTextAreaElement).select(); }
  }
}
