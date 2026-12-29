import { Component, ChangeDetectionStrategy, ChangeDetectorRef, ElementRef, NgZone, OnDestroy, ViewChild, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import {
  ClaimRow, Decoded, Finding, HEADER_INFO, JwtError, SAMPLE_SECRET, Status, VerifyResult, claimMs, claimRows, decodeToken, describeAlg,
  duration, findToken, findings, keyKind, needsSecret, sampleToken, status, verify,
} from './jwt';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { injectCopy } from '../../../lib/clipboard.service';

type Tab = 'claims' | 'header' | 'json';

interface Mark { label: string; pct: number; title: string }

@Component({
  selector: 'app-jwt-decoder',
  imports: [ToolHeaderComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './jwt-decoder.component.scss',
  templateUrl: './jwt-decoder.component.html',
})
export class JwtDecoderComponent implements OnDestroy {
  readonly SAMPLE_SECRET = SAMPLE_SECRET;

  private handoff = inject(HandoffService);
  private zone = inject(NgZone);
  private cdr = inject(ChangeDetectorRef);
  private host = inject(ElementRef<HTMLElement>);
  @ViewChild('ta') ta?: ElementRef<HTMLTextAreaElement>;

  input = '';
  from: string | null = null;
  d: Decoded | null = null;
  error = '';
  tab: Tab = 'claims';
  now = Date.now();

  st: Status | null = null;
  finds: Finding[] = [];
  rows: ClaimRow[] = [];
  headerRows: ClaimRow[] = [];
  marks: Mark[] = [];
  fill: [number, number] = [0, 0];
  lifetime = '';

  /** Secret or public key — memory only, never written anywhere. */
  key = '';
  showKey = false;
  b64Secret = false;
  vr: VerifyResult | null = null;
  verifying = false;
  sampleLoaded = false;
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  private verifyTimer?: ReturnType<typeof setTimeout>;
  private tick?: ReturnType<typeof setInterval>;
  private verifyRun = 0;

  constructor() {
    this.handoff.receive('/jwt-decoder', h => this.setInput(h.text ?? ''));
    // Live countdown: once a second, outside Angular, only while the tool is on screen.
    this.zone.runOutsideAngular(() => {
      this.tick = setInterval(() => {
        if (!this.d?.payload || document.hidden || !this.host.nativeElement.offsetParent) return;
        this.now = Date.now();
        this.refreshTime();
        this.cdr.detectChanges();
      }, 1000);
    });
  }

  ngOnDestroy() { clearInterval(this.tick); clearTimeout(this.verifyTimer); }

  // ── Input ──────────────────────────────────────────────────────────────────

  setInput(v: string) {
    this.input = v;
    this.error = '';
    this.d = null; this.st = null; this.finds = []; this.rows = []; this.headerRows = []; this.marks = []; this.from = null; this.vr = null;
    if (v !== this.sampleText) this.sampleLoaded = false;
    if (!v.trim()) return;
    let f = findToken(v);
    // Something token-shaped that isn't quite a JWT: decode it anyway for a precise error.
    if (!f && /^eyJ[\w.-]*$/.test(v.trim().replace(/^bearer\s+/i, ''))) f = { token: v.trim().replace(/^bearer\s+/i, ''), from: null };
    if (!f) {
      this.error = v.includes('.') ? 'No JWT found. A JWT looks like three Base64url parts joined by dots, starting with "eyJ".' : 'No JWT found in this text.';
      return;
    }
    try {
      this.d = decodeToken(f.token);
    } catch (e) {
      this.error = e instanceof JwtError ? e.message : `Couldn't decode this token: ${(e as Error).message}`;
      return;
    }
    this.from = f.from;
    // Encrypted tokens have no readable claims.
    if (!this.d.payload && this.tab === 'claims') this.tab = 'header';
    this.now = Date.now();
    this.headerRows = claimRows(this.d.header, this.now, HEADER_INFO);
    this.refreshTime();
    this.runVerify();
  }

  private sampleText = '';

  async sample() {
    const t = await sampleToken();
    this.sampleText = t;
    this.setInput(t);
    this.sampleLoaded = true;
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

  /** Everything that depends on the current time. */
  private refreshTime() {
    const d = this.d;
    if (!d) return;
    this.st = status(d, this.now);
    this.finds = findings(d, this.now).filter(f => !(f.text.startsWith('No expiry') && this.st?.title === 'Never expires'));
    if (!d.payload) return;
    this.rows = claimRows(d.payload, this.now);
    this.timeline(d.payload);
  }

  private timeline(p: Record<string, unknown>) {
    const iat = claimMs(p['iat']), nbf = claimMs(p['nbf']), exp = claimMs(p['exp']);
    this.marks = []; this.lifetime = '';
    const start = nbf ?? iat;
    if (exp == null || start == null || exp <= start) return;
    this.lifetime = duration(exp - (iat ?? start));
    const lo = Math.min(start, iat ?? start, this.now), hi = Math.max(exp, this.now);
    const span = hi - lo || 1;
    const pct = (t: number) => ((t - lo) / span) * 100;
    this.fill = [pct(start), pct(exp)];
    const marks: Mark[] = [];
    if (iat != null) marks.push({ label: 'issued', pct: pct(iat), title: new Date(iat).toLocaleString() });
    if (nbf != null && Math.abs(nbf - (iat ?? 0)) > 1000) marks.push({ label: 'valid from', pct: pct(nbf), title: new Date(nbf).toLocaleString() });
    marks.push({ label: 'expires', pct: pct(exp), title: new Date(exp).toLocaleString() });
    marks.push({ label: 'now', pct: pct(this.now), title: new Date(this.now).toLocaleString() });
    this.marks = marks;
  }

  // ── Header helpers ─────────────────────────────────────────────────────────

  get alg(): string { return String(this.d?.header['alg'] ?? ''); }
  get kid(): string { const k = this.d?.header['kid']; return typeof k === 'string' ? k : ''; }
  get algText(): string { return `${this.alg || 'no alg'} · ${describeAlg(this.d?.header['alg'])}`; }
  get algDesc(): string { return describeAlg(this.d?.header['alg']); }
  get isSecret(): boolean { return needsSecret(this.alg); }

  get keyLabel(): string {
    const k = keyKind(this.key);
    return k === 'cert' ? 'X.509 certificate' : k === 'pem' ? 'PEM key' : k === 'jwk' ? 'JWK' : k === 'jwks' ? 'JWK set' : k === 'secret' && this.key.trim() ? 'not a recognised key format' : '';
  }

  get unsigned(): string { return this.d ? `${this.d.segments[0]}.${this.d.segments[1]}.` : ''; }

  get tabJson(): string {
    if (!this.d) return '';
    if (this.tab === 'header') return JSON.stringify(this.d.header, null, 2);
    if (this.tab === 'claims') return JSON.stringify(this.d.payload, null, 2);
    return JSON.stringify({ header: this.d.header, payload: this.d.payload ?? '(encrypted)' }, null, 2);
  }

  // ── Verify ─────────────────────────────────────────────────────────────────

  setKey(v: string) {
    this.key = v;
    clearTimeout(this.verifyTimer);
    this.verifyTimer = setTimeout(() => this.runVerify(), 150);
  }

  runVerify() {
    const d = this.d;
    const run = ++this.verifyRun;
    this.vr = null;
    if (!d || d.encrypted || !this.key.trim()) { this.verifying = false; return; }
    this.verifying = true;
    verify(d, this.key, this.b64Secret)
      .then(r => { if (run === this.verifyRun) this.vr = r; })
      .catch(e => { if (run === this.verifyRun) this.vr = { ok: false, message: `Couldn't check the signature: ${(e as Error).message}` }; })
      .finally(() => { if (run === this.verifyRun) { this.verifying = false; this.cdr.markForCheck(); } });
  }

  // ── Output ─────────────────────────────────────────────────────────────────

  openJson() { if (this.d?.payload) this.handoff.send({ path: '/json-formatter', text: JSON.stringify(this.d.payload, null, 2) }); }

  copyClaim(r: ClaimRow) {
    const src = this.tab === 'header' ? this.d?.header : this.d?.payload;
    const v = src?.[r.key];
    this.copy(typeof v === 'string' ? v : JSON.stringify(v), 'c:' + r.key);
  }

  async copy(text: string, key: string) {
    await this.clip.copy(text, key);
  }

  selectAll(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'a') { e.preventDefault(); (e.target as HTMLTextAreaElement).select(); }
  }
}
