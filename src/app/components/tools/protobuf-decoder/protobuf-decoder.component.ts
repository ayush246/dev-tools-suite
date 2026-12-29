import { Component, ChangeDetectionStrategy, ElementRef, ViewChild, OnDestroy, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { PbTreeComponent } from './pb-tree.component';
import { HexViewComponent } from './hex-view.component';
import {
  FORMAT_LABEL, FRAMING_LABEL, Format, FormatChoice, Frame, Framing, FramingChoice, frame, parseInput,
} from './input';
import { As, Decoded, Hints, PbNode, bestRoot, decode, draftProto, resultJson, resultText } from './wire';
import { Schema as SchemaT, SchemaError, describeSchema, parseSchema } from './schema';
import { SAMPLE_PROTO, sampleHex } from './sample';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob } from '../../../lib/files';
import { readText, removeKey, writeJson, writeText } from '../../../lib/storage';
import { injectCopy } from '../../../lib/clipboard.service';
import { DropZoneComponent } from '../shared/drop-zone.component';

const HINTS_KEY = 'app.protobuf.hints';
const SCHEMA_KEY = 'app.protobuf.schema';
const VIEW_KEY = 'app.protobuf.view';
/** Bigger files are kept as bytes instead of being written into the text box as hex. */
const MAX_FILE_AS_TEXT = 64 * 1024;

type View = 'tree' | 'json' | 'text';

function load<T>(key: string, fallback: T): T {
  try { const v = readText(key); return v ? { ...fallback, ...JSON.parse(v) } : fallback; } catch { return fallback; }
}

@Component({
  selector: 'app-protobuf-decoder',
  imports: [DropZoneComponent, ToolHeaderComponent, PbTreeComponent, HexViewComponent, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule, MatMenuModule, MatSelectModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { '(document:mousedown)': 'onDocDown($event)', '(keydown.escape)': 'pop = null' },
  styleUrl: './protobuf-decoder.component.scss',
  templateUrl: './protobuf-decoder.component.html',
})
export class ProtobufDecoderComponent implements OnDestroy {
  readonly FORMAT_LABEL = FORMAT_LABEL; readonly FRAMING_LABEL = FRAMING_LABEL; readonly SAMPLE_PROTO = SAMPLE_PROTO;
  readonly formats = Object.keys(FORMAT_LABEL) as Format[];
  readonly framings = Object.keys(FRAMING_LABEL) as Framing[];

  @ViewChild('ta') ta?: ElementRef<HTMLTextAreaElement>;
  @ViewChild('tree') tree?: PbTreeComponent;

  input = '';
  fileName = '';
  private fileBytes: Uint8Array | null = null;
  formatChoice: FormatChoice = 'auto';
  framingChoice: FramingChoice = 'auto';

  bytes: Uint8Array | null = null;
  format: Format | null = null;
  framing: Framing | null = null;
  private frames: Frame[] = [];
  result: Decoded | null = null;
  error = '';
  selected: PbNode | null = null;
  view: View = (readText(VIEW_KEY) as View) || 'tree';
  outText = '';

  hints: Hints = load<Hints>(HINTS_KEY, { as: {}, labels: {} });
  schemaText = '';
  schema: SchemaT | null = null;
  schemaError = '';
  rootChoice = 'auto';
  autoRoot: string | null | undefined;

  pop: 'schema' | 'help' | null = null;
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  private runTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    const saved = load(SCHEMA_KEY, { text: '', root: 'auto' });
    this.rootChoice = saved.root;
    this.applySchemaText(saved.text);
    inject(HandoffService).receive('/protobuf-decoder', h => {
      if (h.file) void this.takeFile(h.file);
      else this.setInput(h.text ?? '');
    });
  }

  ngOnDestroy() { clearTimeout(this.runTimer); }

  // ── Input ──────────────────────────────────────────────────────────────────

  setInput(v: string) {
    this.input = v;
    this.fileName = '';
    this.fileBytes = null;
    clearTimeout(this.runTimer);
    if (v.length > 200_000) this.runTimer = setTimeout(() => this.run(true), 200);
    else this.run(true);
  }

  setFormat(f: FormatChoice) { this.formatChoice = f; this.run(true); }
  setFraming(f: FramingChoice) { this.framingChoice = f; this.run(true); }

  loadSample() {
    this.setInput(sampleHex());
    this.selected = null;
  }

  clear() {
    this.setInput('');
    setTimeout(() => this.ta?.nativeElement.focus());
  }

  async paste() {
    try {
      const t = await navigator.clipboard.readText();
      if (t) this.setInput(t);
    } catch { this.ta?.nativeElement.focus(); }
  }

  openFile(e: Event) {
    const el = e.target as HTMLInputElement;
    const f = el.files?.[0];
    el.value = '';
    if (f) void this.takeFile(f);
  }

  async dropFile(f: File) {
    if (!/\.proto$/i.test(f.name)) return this.takeFile(f);
    this.setSchema(await f.text());
    this.pop = 'schema';
  }

  private async takeFile(f: File) {
    const b = new Uint8Array(await f.arrayBuffer());
    // A text file of hex/base64 is read as text; anything binary is used as-is.
    const asText = b.length < 5_000_000 && !b.some(x => x < 9 || (x > 13 && x < 32)) ? new TextDecoder().decode(b) : null;
    if (asText !== null && /^[\s0-9a-fA-F,:x[\]{}()+/=_\\'"-]+$/.test(asText.trim())) { this.setInput(asText.trim()); return; }
    this.formatChoice = 'auto';
    if (b.length <= MAX_FILE_AS_TEXT) { this.setInput(Array.from(b, x => x.toString(16).padStart(2, '0')).join(' ')); return; }
    this.input = '';
    this.fileName = `${f.name} · ${b.length.toLocaleString()} bytes`;
    this.fileBytes = b;
    this.run(true);
  }

  // ── Decoding ───────────────────────────────────────────────────────────────

  /** Re-read the input (bytesChanged) or just re-decode with new names / types / schema. */
  private run(bytesChanged: boolean) {
    this.error = '';
    if (bytesChanged) {
      this.bytes = null; this.format = null; this.framing = null; this.result = null;
      try {
        if (this.fileBytes) { this.bytes = this.fileBytes; this.format = null; }
        else if (this.input.trim()) {
          const p = parseInput(this.input, this.formatChoice);
          this.bytes = p.bytes; this.format = p.format;
        }
        if (this.bytes?.length) {
          const fr = frame(this.bytes, this.framingChoice);
          this.framing = fr.framing; this.frames = fr.frames;
        }
      } catch (e) {
        this.error = (e as Error).message;
        this.selected = null;
        return;
      }
      this.autoRoot = undefined;
    }
    if (!this.bytes?.length) { this.result = null; this.selected = null; this.outText = ''; return; }

    if (this.schema && this.rootChoice === 'auto' && this.autoRoot === undefined) this.autoRoot = bestRoot(this.bytes, this.frames, this.schema);
    const root = this.schema ? (this.rootChoice === 'auto' ? this.autoRoot ?? null : this.rootChoice) : null;
    this.result = decode(this.bytes, this.frames, this.hints, this.schema, root);
    if (!this.result.roots.length && this.result.stop) {
      this.error = `These bytes don't look like Protobuf: ${this.result.stop.message}.`;
      this.result = null;
    }
    // Keep the same field selected across re-decodes.
    this.selected = this.selected && this.result ? this.find(this.result.roots, n => n.key === this.selected!.key) : null;
    this.refreshOut();
  }

  private find(nodes: PbNode[], test: (n: PbNode) => boolean): PbNode | null {
    for (const n of nodes) {
      if (test(n)) return n;
      if (n.children) { const f = this.find(n.children, test); if (f) return f; }
    }
    return null;
  }

  private refreshOut() {
    if (!this.result) { this.outText = ''; return; }
    this.outText = this.view === 'text' ? resultText(this.result.roots) : this.view === 'json' ? JSON.stringify(resultJson(this.result.roots), null, 2) : '';
  }

  get resultMeta(): string {
    if (!this.result) return '';
    const r = this.result.roots;
    const parts: string[] = [];
    if (r[0]?.frame) parts.push(`${r.filter(x => !x.frame?.trailer).length} messages · ${this.framing === 'grpc' ? 'gRPC' : 'length-delimited'}`);
    else parts.push(`${r.length} field${r.length === 1 ? '' : 's'}`);
    const root = this.schema ? (this.rootChoice === 'auto' ? this.autoRoot ?? null : this.rootChoice) : null;
    if (root) parts.push(`as ${this.short(root)}`);
    else if (this.schema) parts.push('no schema message fits — showing best guesses');
    if (this.result.stop || this.hasErrors(r)) parts.push('partly decoded');
    return parts.join(' · ');
  }

  private hasErrors(nodes: PbNode[]): boolean { return nodes.some(n => !!n.error || (!!n.children && this.hasErrors(n.children))); }

  short(full: string) { return full.slice(full.lastIndexOf('.') + 1); }

  // ── Tree interactions ──────────────────────────────────────────────────────

  select(n: PbNode | null) { this.selected = n; }

  pickByte(offset: number) {
    if (!this.result) return;
    let best: PbNode | null = null;
    const walk = (nodes: PbNode[]) => {
      for (const n of nodes) {
        if (offset >= n.start && offset < n.end) { best = n; if (n.children) walk(n.children); return; }
      }
    };
    walk(this.result.roots);
    if (best) {
      if (this.view !== 'tree') this.setView('tree');
      this.selected = best;
    }
  }

  rename(path: string, name: string) {
    if (name) this.hints.labels[path] = name; else delete this.hints.labels[path];
    this.saveHints();
    this.run(false);
  }

  readAs(path: string, as: As | null) {
    if (as) this.hints.as[path] = as; else delete this.hints.as[path];
    this.saveHints();
    this.run(false);
  }

  get hintCount() { return Object.keys(this.hints.as).length + Object.keys(this.hints.labels).length; }

  resetHints() {
    this.hints = { as: {}, labels: {} };
    this.saveHints();
    this.pop = null;
    this.run(false);
  }

  private saveHints() {
    writeJson(HINTS_KEY, this.hints);
  }

  // ── Schema ─────────────────────────────────────────────────────────────────

  get schemaSummary() { return this.schema ? describeSchema(this.schema) : ''; }

  setSchema(text: string) {
    this.applySchemaText(text);
    this.saveSchema();
    this.autoRoot = undefined;
    this.run(false);
  }

  private applySchemaText(text: string) {
    this.schemaText = text;
    this.schemaError = '';
    this.schema = null;
    if (!text.trim()) return;
    try {
      const s = parseSchema(text);
      if (!s.order.length) { this.schemaError = 'No message definitions found.'; return; }
      this.schema = s;
      if (this.rootChoice !== 'auto' && !s.messages.has(this.rootChoice)) this.rootChoice = 'auto';
    } catch (e) {
      this.schemaError = e instanceof SchemaError ? e.message : `Couldn't read the schema: ${(e as Error).message}`;
    }
  }

  setRoot(root: string) {
    this.rootChoice = root;
    this.saveSchema();
    this.run(false);
  }

  private saveSchema() {
    try {
      if (this.schemaText.trim()) writeJson(SCHEMA_KEY, { text: this.schemaText, root: this.rootChoice });
      else removeKey(SCHEMA_KEY);
    } catch { /* ignore */ }
  }

  openProto(e: Event) {
    const el = e.target as HTMLInputElement;
    const f = el.files?.[0];
    el.value = '';
    if (f) void f.text().then(t => this.setSchema(t));
  }

  // ── Output ─────────────────────────────────────────────────────────────────

  setView(v: View) {
    this.view = v;
    writeText(VIEW_KEY, v);
    this.refreshOut();
  }

  copyOut() {
    if (!this.result) return;
    this.copy(this.view === 'text' ? resultText(this.result.roots) : JSON.stringify(resultJson(this.result.roots), null, 2), 'out');
  }

  copyProto() {
    if (!this.result) return;
    this.copy(draftProto(this.result.roots), 'proto');
  }

  download() {
    if (!this.result) return;
    const blob = new Blob([JSON.stringify(resultJson(this.result.roots), null, 2)], { type: 'application/json' });
    saveBlob(blob, 'protobuf-decoded.json');
    this.pop = null;
  }

  // ── Misc ───────────────────────────────────────────────────────────────────

  toggle(p: 'schema' | 'help') { this.pop = this.pop === p ? null : p; }

  onDocDown(e: MouseEvent) {
    // Clicks in a Material overlay (the message-type select inside the schema panel) belong to the panel.
    if (this.pop && !(e.target as HTMLElement).closest?.('.pop, .cdk-overlay-container')) this.pop = null;
  }

  async copy(text: string, key: string) {
    await this.clip.copy(text, key);
  }

  selectAll(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'a') { e.preventDefault(); (e.target as HTMLTextAreaElement).select(); }
  }
}
