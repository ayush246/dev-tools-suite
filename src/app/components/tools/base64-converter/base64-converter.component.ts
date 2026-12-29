import { Component, ChangeDetectionStrategy, ElementRef, ViewChild, OnDestroy, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { tryDecode } from '../protobuf-decoder/wire';
import {
  B64Error, CHARSET_LABEL, Charset, ENCODE_AS_LABEL, EncodeAs, Sniff, Wrap, bytesToText, decode, encode, gunzip, hexDump,
  looksLikeBase64, printable, sniff, textToBytes, wrapOutput,
} from './b64';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob, formatBytes } from '../../../lib/files';
import { readJson, writeJson } from '../../../lib/storage';
import { injectCopy } from '../../../lib/clipboard.service';
import { DropZoneComponent } from '../shared/drop-zone.component';

type Mode = 'encode' | 'decode';
type View = 'text' | 'hex' | 'preview';

interface Options { urlSafe: boolean; pad: boolean; wrap: Wrap; charset: Charset; encodeAs: EncodeAs; pretty: boolean }
const DEFAULTS: Options = { urlSafe: false, pad: true, wrap: 0, charset: 'utf-8', encodeAs: 'plain', pretty: true };
const OPTS_KEY = 'app.base64.options';
/** Show at most this much in the output box; Copy / Download always give everything. */
const SHOW_MAX = 300_000;

interface NextStep { label: string; run: () => void }

@Component({
  selector: 'app-base64-converter',
  imports: [DropZoneComponent, ToolHeaderComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatSelectModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { '(document:mousedown)': 'onDocDown($event)', '(keydown)': 'onKey($event)' },
  styleUrl: './base64-converter.component.scss',
  templateUrl: './base64-converter.component.html',
})
export class Base64ConverterComponent implements OnDestroy {
  readonly CHARSET_LABEL = CHARSET_LABEL; readonly ENCODE_AS_LABEL = ENCODE_AS_LABEL; readonly SHOW_MAX = SHOW_MAX; readonly size = formatBytes;
  readonly charsets = Object.keys(CHARSET_LABEL) as Charset[];
  readonly encodeAs = Object.keys(ENCODE_AS_LABEL) as EncodeAs[];

  private handoff = inject(HandoffService);
  @ViewChild('ta') ta?: ElementRef<HTMLTextAreaElement>;

  mode: Mode = 'encode';
  input = '';
  file: { name: string; type: string; bytes: Uint8Array } | null = null;
  fileUrl = '';
  o: Options = this.loadOpts();
  optsOpen = false;
  pasted = false;
  switched = false;

  // Encode result
  out = '';
  // Decode result
  bytes: Uint8Array | null = null;
  /** Raw bytes before gunzip, when the data was gzip-compressed. */
  gz: Uint8Array | null = null;
  kind: Sniff | null = null;
  text: string | null = null;
  notes: string[] = [];
  mime = '';
  view: View = 'text';
  tiny = false;
  imgSize = '';
  imageUrl = '';
  hex = '';
  next: NextStep[] = [];

  error = '';
  errorAt = -1;
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  private run = 0;

  constructor() {
    this.handoff.receive('/base64-converter', h => {
      if (h.file) { this.mode = 'encode'; void this.takeFile(h.file); return; }
      this.mode = h.mode === 'encode' ? 'encode' : 'decode';
      this.file = null;
      this.setInput(h.text ?? '');
    });
  }

  ngOnDestroy() { this.revoke(); }

  // ── Input ──────────────────────────────────────────────────────────────────

  setMode(m: Mode) {
    if (m === this.mode) return;
    this.mode = m;
    this.switched = false;
    // A file is only meaningful to encode; text input stays, so flipping direction is cheap.
    if (m === 'decode' && this.file) this.file = null;
    this.process();
  }

  setInput(v: string) {
    this.input = v;
    if (!v.trim()) this.switched = false;
    // Pasting Base64 while in Encode almost always means "decode this".
    if (this.pasted && this.mode === 'encode' && looksLikeBase64(v)) { this.mode = 'decode'; this.switched = true; }
    this.pasted = false;
    this.process();
  }

  undoSwitch() { this.switched = false; this.mode = 'encode'; this.process(); }

  sample() {
    this.file = null;
    if (this.mode === 'encode') this.setInput('Order ORD-24017 · 3 items · Café crème ✓');
    else this.setInput('eyJib29raW5nSWQiOiJCSy0yNDAxNyIsIm5pZ2h0cyI6MywiZ3Vlc3QiOnsibmFtZSI6Ikd1ZXN0IFNhbXBsZSJ9fQ');
  }

  clear() {
    this.input = ''; this.file = null; this.switched = false;
    this.process();
    setTimeout(() => this.ta?.nativeElement.focus());
  }

  async paste() {
    try {
      const t = await navigator.clipboard.readText();
      if (t) { this.pasted = true; this.setInput(t); }
    } catch { this.ta?.nativeElement.focus(); }
  }

  openFile(e: Event) {
    const el = e.target as HTMLInputElement;
    const f = el.files?.[0];
    el.value = '';
    if (f) void this.takeFile(f);
  }

  private async takeFile(f: File) {
    if (this.mode === 'decode') {
      // A .txt of Base64 is decoded; anything else is encoded.
      const t = f.size < 20_000_000 ? await f.text() : '';
      if (t && looksLikeBase64(t)) { this.file = null; this.setInput(t); return; }
      this.mode = 'encode';
    }
    this.file = { name: f.name, type: f.type || 'application/octet-stream', bytes: new Uint8Array(await f.arrayBuffer()) };
    this.input = '';
    this.process();
  }

  // ── Processing ─────────────────────────────────────────────────────────────

  private process() {
    const run = ++this.run;
    this.error = ''; this.errorAt = -1;
    this.out = ''; this.bytes = null; this.gz = null; this.kind = null; this.text = null; this.notes = []; this.mime = ''; this.next = []; this.hex = '';
    this.revoke();

    if (this.mode === 'encode') {
      if (this.file) {
        const k = sniff(this.file.bytes);
        if (k.image) this.fileUrl = URL.createObjectURL(new Blob([this.file.bytes as BlobPart], { type: this.file.type.startsWith('image/') ? this.file.type : k.mime }));
      }
      if (!this.file && !this.input) return;
      try {
        const bytes = this.file ? this.file.bytes : textToBytes(this.input, this.o.charset);
        this.out = encode(bytes, this.o);
      } catch (e) {
        this.error = (e as Error).message;
        this.errorAt = e instanceof B64Error ? e.index : -1;
      }
      return;
    }

    if (!this.input.trim()) return;
    let d;
    try { d = decode(this.input); } catch (e) {
      this.error = (e as Error).message;
      this.errorAt = e instanceof B64Error ? e.index : -1;
      return;
    }
    this.notes = d.notes;
    this.mime = d.mime ?? '';
    this.show(d.bytes);
    if ((this.kind as Sniff | null)?.kind === 'gzip') {
      const raw = d.bytes;
      gunzip(raw).then(inner => {
        if (run !== this.run) return;
        this.show(inner);
        this.gz = raw;
      }).catch(() => { /* not really gzip — keep showing it as bytes */ });
    }
  }

  private show(bytes: Uint8Array) {
    this.revoke();
    this.bytes = bytes;
    this.kind = sniff(bytes);
    const t = bytesToText(bytes, this.o.charset);
    const isText = t !== null && (this.o.charset !== 'utf-8' || printable(t));
    this.text = isText && (!this.kind.image || this.kind.kind === 'svg') ? t : null;
    this.hex = hexDump(bytes);
    if (this.kind.image) this.imageUrl = URL.createObjectURL(new Blob([bytes as BlobPart], { type: this.kind.mime }));
    // Pick the most useful view for what came out.
    this.view = this.imageUrl && this.kind.kind !== 'svg' ? 'preview' : this.text !== null ? 'text' : 'hex';
    this.next = this.nextSteps(bytes);
  }

  private nextSteps(bytes: Uint8Array): NextStep[] {
    const k = this.kind!;
    const steps: NextStep[] = [];
    const asFile = (name: string) => new File([bytes as BlobPart], name, { type: k.mime });
    if (k.kind === 'json') steps.push({ label: 'Open in JSON Formatter', run: () => this.handoff.send({ path: '/json-formatter', text: this.text ?? '' }) });
    if (k.kind === 'text' && this.text && /^ey[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(this.text.trim())) {
      steps.push({ label: 'Decode JWT', run: () => this.handoff.send({ path: '/jwt-decoder', text: this.text!.trim() }) });
    }
    if (k.kind === 'pdf') steps.push({ label: 'Open in PDF Editor', run: () => this.handoff.send({ path: '/pdf-editor', file: asFile('decoded.pdf') }) });
    if (k.image && k.kind !== 'svg') steps.push({ label: 'Open in Image Editor', run: () => this.handoff.send({ path: '/image-editor', file: asFile(`decoded.${k.ext}`) }) });
    if (k.kind === 'zip' && /\.sheet|spreadsheet|xl\//.test(String.fromCharCode(...bytes.subarray(0, 2000)))) {
      steps.push({ label: 'Open in Excel Viewer', run: () => this.handoff.send({ path: '/excel-viewer', file: new File([bytes as BlobPart], 'decoded.xlsx') }) });
    }
    if (k.kind === 'binary' && tryDecode(bytes)) {
      const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' ');
      steps.push({ label: 'Decode as Protobuf', run: () => this.handoff.send({ path: '/protobuf-decoder', text: hex }) });
    }
    return steps;
  }

  private revoke() {
    if (this.imageUrl) { URL.revokeObjectURL(this.imageUrl); this.imageUrl = ''; }
    if (this.fileUrl) { URL.revokeObjectURL(this.fileUrl); this.fileUrl = ''; }
  }

  get displayText(): string {
    const t = this.text ?? '';
    if (this.kind?.kind === 'json' && this.o.pretty) { try { return JSON.stringify(JSON.parse(t), null, 2); } catch { return t; } }
    return t;
  }

  get encodedOutput(): string {
    const mime = this.file?.type || (this.o.charset === 'utf-8' ? 'text/plain;charset=utf-8' : 'text/plain');
    return wrapOutput(this.out, this.o.encodeAs, mime);
  }

  shown(s: string) {
    const v = s === this.out ? this.encodedOutput : s;
    return v.length > SHOW_MAX ? v.slice(0, SHOW_MAX) + '…' : v;
  }

  get truncated() {
    if (this.mode === 'encode') return this.encodedOutput.length > SHOW_MAX;
    return this.view === 'text' && this.text !== null && this.displayText.length > SHOW_MAX;
  }

  get inputMeta(): string {
    if (this.file) return '';
    if (!this.input) return '';
    if (this.mode === 'decode') return `${this.input.replace(/\s/g, '').length.toLocaleString()} characters`;
    try { return `${this.input.length.toLocaleString()} characters · ${formatBytes(textToBytes(this.input, this.o.charset).length)}`; } catch { return ''; }
  }

  get fileMeta(): string {
    if (!this.file) return '';
    return `${formatBytes(this.file.bytes.length)} · ${this.file.type}`;
  }

  get outputMeta(): string {
    if (this.mode === 'encode') {
      if (!this.out) return '';
      const n = this.file ? this.file.bytes.length : (() => { try { return textToBytes(this.input, this.o.charset).length; } catch { return 0; } })();
      const len = this.encodedOutput.length;
      return `${len.toLocaleString()} characters${n ? ` · +${Math.round((this.out.replace(/\n/g, '').length / n - 1) * 100)}% bigger` : ''}`;
    }
    if (!this.bytes || !this.kind) return '';
    return `${this.kind.label}${this.mime && this.mime !== this.kind.mime ? ` (data: URI says ${this.mime})` : ''} · ${formatBytes(this.bytes.length)}`;
  }

  get canCopy() {
    if (this.mode === 'encode') return !!this.out;
    return !!this.bytes && !(this.view === 'preview');
  }

  get canSwap() { return this.mode === 'encode' ? !!this.out : this.text !== null; }

  get downloadTitle() {
    if (this.mode === 'encode') return 'Download as .txt';
    return this.kind ? `Download as .${this.kind.ext}` : 'Download';
  }

  // ── Options ────────────────────────────────────────────────────────────────

  set(p: Partial<Options>) {
    this.o = { ...this.o, ...p };
    writeJson(OPTS_KEY, this.o);
    if ('pretty' in p || 'encodeAs' in p) return;
    this.process();
  }

  resetOpts() { this.set({ ...DEFAULTS }); }

  get changedOpts(): number {
    return (['urlSafe', 'pad', 'wrap', 'charset'] as const).filter(k => this.o[k] !== DEFAULTS[k]).length;
  }

  private loadOpts(): Options {
    return { ...DEFAULTS, ...readJson(OPTS_KEY, {}) };
  }

  // ── Actions ────────────────────────────────────────────────────────────────

  swap() {
    if (!this.canSwap) return;
    const next = this.mode === 'encode' ? this.out : this.text!;
    this.mode = this.mode === 'encode' ? 'decode' : 'encode';
    this.file = null;
    this.switched = false;
    this.setInput(next);
  }

  jumpToError() {
    const ta = this.ta?.nativeElement;
    if (!ta || this.errorAt < 0) return;
    ta.focus();
    ta.setSelectionRange(this.errorAt, Math.min(this.errorAt + 1, ta.value.length));
  }

  async copyOut() {
    let text = '';
    if (this.mode === 'encode') text = this.encodedOutput;
    else if (this.view === 'hex' || this.text === null) text = Array.from(this.bytes ?? [], b => b.toString(16).padStart(2, '0')).join(' ');
    else text = this.displayText;
    if (!text) return;
    await this.clip.copy(text);
  }

  download() {
    let blob: Blob, name: string;
    if (this.mode === 'encode') {
      blob = new Blob([this.encodedOutput], { type: 'text/plain' });
      name = (this.file ? this.file.name : 'encoded') + '.b64.txt';
    } else {
      if (!this.bytes || !this.kind) return;
      blob = new Blob([this.bytes as BlobPart], { type: this.kind.mime });
      name = `decoded.${this.kind.ext}`;
    }
    saveBlob(blob, name);
  }

  onDocDown(e: MouseEvent) {
    if (this.optsOpen && !(e.target as HTMLElement).closest?.('.pop')) this.optsOpen = false;
  }

  onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && this.optsOpen) { this.optsOpen = false; return; }
    if (e.altKey && e.shiftKey && e.code === 'KeyS') { e.preventDefault(); this.swap(); }
  }

  selectAll(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'a') { e.preventDefault(); (e.target as HTMLTextAreaElement).select(); }
  }
}
