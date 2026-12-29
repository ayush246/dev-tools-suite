import { Component, ChangeDetectionStrategy, OnDestroy, inject } from '@angular/core';
import { HandoffService } from '../../../lib/handoff.service';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { md5 } from './md5';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { injectCopy } from '../../../lib/clipboard.service';
import { formatBytes } from '../../../lib/files';

type Mode = 'hash' | 'hmac';
type Source = 'text' | 'file';
type InEnc = 'utf8' | 'hex' | 'base64';
type OutFmt = 'hex' | 'HEX' | 'base64';

interface Algo { id: string; label: string; subtle?: AlgorithmIdentifier; legacy?: boolean; }

const HASH_ALGOS: Algo[] = [
  { id: 'md5', label: 'MD5', legacy: true },
  { id: 'sha1', label: 'SHA-1', subtle: 'SHA-1', legacy: true },
  { id: 'sha256', label: 'SHA-256', subtle: 'SHA-256' },
  { id: 'sha384', label: 'SHA-384', subtle: 'SHA-384' },
  { id: 'sha512', label: 'SHA-512', subtle: 'SHA-512' },
];
const HMAC_ALGOS: Algo[] = HASH_ALGOS.filter(a => a.subtle);

interface Result { algo: Algo; bytes: Uint8Array; }

// ── Byte helpers ──
const toHex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
const toB64 = (b: Uint8Array) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); };

function decode(input: string, enc: InEnc): Uint8Array {
  if (enc === 'utf8') return new TextEncoder().encode(input);
  if (enc === 'hex') {
    const h = input.replace(/\s+/g, '').replace(/^0x/i, '');
    if (!/^([0-9a-fA-F]{2})*$/.test(h)) throw new Error('Not valid hex. Use pairs of 0-9 / a-f characters.');
    return new Uint8Array(h.match(/../g)?.map(p => parseInt(p, 16)) ?? []);
  }
  let b = input.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (b.length % 4) b += '='.repeat(4 - (b.length % 4));
  let bin: string;
  try { bin = atob(b); } catch { throw new Error('Not valid Base64.'); }
  return Uint8Array.from(bin, ch => ch.charCodeAt(0));
}

/** Pull the signature out of common header formats: "sha256=…", Stripe "t=…,v1=…", etc. */
function normaliseExpected(raw: string): string {
  const s = raw.trim();
  const v1 = s.match(/(?:^|,)\s*v1=([^,\s]+)/);
  if (v1) return v1[1];
  return s.replace(/^(sha(1|256|384|512)|md5|v\d)=/i, '').trim();
}

@Component({
  selector: 'app-hash-generator',
  imports: [ToolHeaderComponent, FormsModule, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './hash-generator.component.scss',
  templateUrl: './hash-generator.component.html',
})
export class HashGeneratorComponent implements OnDestroy {
  constructor() {
    inject(HandoffService).receive('/hash-generator', h => {
      if (h.file) { this.source = 'file'; void this.loadFile(h.file); }
      else { this.text = h.text ?? ''; this.setSource('text'); }
    });
  }


  readonly inEncodings: { id: InEnc; label: string }[] = [{ id: 'utf8', label: 'Text (UTF-8)' }, { id: 'hex', label: 'Hex' }, { id: 'base64', label: 'Base64' }];
  readonly outFormats: { id: OutFmt; label: string }[] = [{ id: 'hex', label: 'hex' }, { id: 'HEX', label: 'HEX' }, { id: 'base64', label: 'Base64' }];

  mode: Mode = 'hash';
  source: Source = 'text';
  inputEnc: InEnc = 'utf8';
  keyEnc: InEnc = 'utf8';
  outFmt: OutFmt = 'hex';
  text = '';
  key = '';
  showKey = false;
  expected = '';
  file: File | null = null;
  private fileBytes: Uint8Array | null = null;

  results: Result[] = [];
  error = '';
  private readonly clip = injectCopy();
  readonly copiedKey = this.clip.what;
  private run = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  ngOnDestroy() { clearTimeout(this.timer); }

  get byteCount() {
    try { return decode(this.text, this.inputEnc).length; } catch { return 0; }
  }

  get textWarnings(): string[] {
    if (this.inputEnc !== 'utf8' || !this.text) return [];
    const w: string[] = [];
    if (/\r\n/.test(this.text)) w.push('Has Windows (CRLF) line endings');
    if (/[\r\n]$/.test(this.text)) w.push('Ends with a newline');
    if (/^\s|[ \t]$/.test(this.text)) w.push('Leading or trailing spaces');
    return w;
  }

  get fileSize() { return formatBytes(this.file?.size ?? 0); }

  get emptyHint() {
    if (this.source === 'file' && !this.file) return 'Choose a file to see its hashes.';
    if (this.mode === 'hmac' && !this.key) return 'Enter a secret key to compute HMACs.';
    return 'Results will appear here.';
  }

  setMode(m: Mode) { this.mode = m; this.recompute(true); }
  setSource(s: Source) { this.source = s; this.recompute(true); }

  async onFile(ev: Event) {
    const input = ev.target as HTMLInputElement;
    if (input.files?.[0]) await this.loadFile(input.files[0]);
    input.value = '';
  }
  async onDrop(ev: DragEvent) {
    ev.preventDefault();
    const f = ev.dataTransfer?.files?.[0];
    if (f) await this.loadFile(f);
  }
  private async loadFile(f: File) {
    this.file = f;
    this.fileBytes = new Uint8Array(await f.arrayBuffer());
    this.recompute(true);
  }

  /** Debounced for typing; immediate for button clicks. */
  recompute(now = false) {
    clearTimeout(this.timer);
    if (now) this.compute();
    else this.timer = setTimeout(() => this.compute(), 120);
  }

  private async compute() {
    const id = ++this.run;
    this.error = '';
    let data: Uint8Array;
    try {
      if (this.source === 'file') {
        if (!this.fileBytes) { this.results = []; return; }
        data = this.fileBytes;
      } else {
        data = decode(this.text, this.inputEnc);
      }
    } catch (e) { this.results = []; this.error = `Input: ${(e as Error).message}`; return; }

    try {
      let out: Result[];
      if (this.mode === 'hash') {
        out = await Promise.all(HASH_ALGOS.map(async algo => ({
          algo,
          bytes: algo.subtle ? new Uint8Array(await crypto.subtle.digest(algo.subtle, data as BufferSource)) : md5(data),
        })));
      } else {
        if (!this.key) { if (id === this.run) this.results = []; return; }
        let keyBytes: Uint8Array;
        try { keyBytes = decode(this.key, this.keyEnc); } catch (e) { this.results = []; this.error = `Secret key: ${(e as Error).message}`; return; }
        if (!keyBytes.length) { this.results = []; return; }
        out = await Promise.all(HMAC_ALGOS.map(async algo => {
          const k = await crypto.subtle.importKey('raw', keyBytes as BufferSource, { name: 'HMAC', hash: algo.subtle! }, false, ['sign']);
          return { algo, bytes: new Uint8Array(await crypto.subtle.sign('HMAC', k, data as BufferSource)) };
        }));
      }
      if (id === this.run) this.results = out;
    } catch (e) {
      if (id === this.run) { this.results = []; this.error = (e as Error).message; }
    }
  }

  fmt(r: Result) {
    return this.outFmt === 'base64' ? toB64(r.bytes) : this.outFmt === 'HEX' ? toHex(r.bytes).toUpperCase() : toHex(r.bytes);
  }

  /** Which encoding of this result (if any) equals the expected value. */
  private matchFormat(r: Result): string | null {
    const exp = normaliseExpected(this.expected);
    if (!exp) return null;
    if (exp.toLowerCase() === toHex(r.bytes)) return 'hex';
    const b64 = toB64(r.bytes);
    if (exp === b64 || exp === b64.replace(/=+$/, '')) return 'Base64';
    if (exp === b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')) return 'Base64URL';
    return null;
  }
  isMatch(r: Result) { return !!this.expected.trim() && this.matchFormat(r) !== null; }
  get matchInfo(): string {
    for (const r of this.results) {
      const f = this.matchFormat(r);
      if (f) return `${this.mode === 'hmac' ? 'HMAC-' : ''}${r.algo.label} (${f})`;
    }
    return '';
  }

  clearAll() {
    this.text = ''; this.key = ''; this.expected = ''; this.file = null; this.fileBytes = null;
    this.showKey = false; this.results = []; this.error = '';
  }

  async copy(text: string, key: string) {
    await this.clip.copy(text, key);
  }
}
