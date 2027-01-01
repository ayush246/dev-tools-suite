import { ChangeDetectionStrategy, Component, OnDestroy, computed, effect, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { toDataURL } from 'qrcode';
import { injectCopy } from '../../../lib/clipboard.service';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { loadImage } from '../shared/load-image';
import * as t from './totp';

@Component({
  selector: 'app-totp',
  imports: [ToolHeaderComponent, DropZoneComponent, MatButtonModule, MatButtonToggleModule, MatIconModule, MatTooltipModule],
  host: { '(paste)': 'pasted($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './totp.component.scss',
  templateUrl: './totp.component.html',
})
export class TotpComponent implements OnDestroy {
  readonly ALGOS: t.Algo[] = ['SHA1', 'SHA256', 'SHA512'];
  readonly copy = injectCopy();
  readonly s = signal<t.Setup>({ ...t.DEFAULTS });
  readonly shown = signal(true);
  readonly error = signal('');
  readonly now = signal(Date.now());
  readonly codes = signal<{ before: string; now: string; next: string } | null>(null);
  readonly typed = signal('');
  readonly off = signal<number | null | undefined>(undefined);
  readonly qr = signal('');

  readonly secret = computed(() => t.fromBase32(this.s().secret));
  readonly bad = computed(() => !!this.s().secret.trim() && !this.secret());
  /** Under 128 bits is less than the standard asks for. */
  readonly short = computed(() => { const k = this.secret(); return !!k && k.length < 10; });
  readonly step = computed(() => t.stepAt(this.now(), this.s().period));
  readonly left = computed(() => this.s().period - (Math.floor(this.now() / 1000) % this.s().period));
  readonly uri = computed(() => (this.secret() ? t.toUri(this.s()) : ''));
  private readonly tick = setInterval(() => this.now.set(Date.now()), 250);

  constructor() {
    inject(HandoffService).receive('/totp', h => { const f = h.file ?? h.files?.[0]; if (f) void this.picture(f); else if (h.text) this.type(h.text); });
    effect(async () => {
      const k = this.secret(), s = this.s(), step = this.step();
      if (!k) { this.codes.set(null); return; }
      const [before, now, next] = await Promise.all([-1, 0, 1].map(d => t.code(k, step + d, s.algo, s.digits)));
      if (s === this.s() && step === this.step()) this.codes.set({ before, now, next });
    });
    effect(async () => {
      const k = this.secret(), typed = this.typed().replace(/\D/g, ''), s = this.s();
      this.step(); // look again when the code changes
      const off = k && typed.length === s.digits ? await t.check(typed, k, Date.now(), s) : undefined;
      if (typed === this.typed().replace(/\D/g, '') && s === this.s()) this.off.set(off);
    });
    effect(async () => {
      const uri = this.uri(), url = uri ? await toDataURL(uri, { margin: 2, width: 480 }).catch(() => '') : '';
      if (uri === this.uri()) this.qr.set(url);
    });
  }
  ngOnDestroy() { clearInterval(this.tick); }

  patch(p: Partial<t.Setup>) { this.error.set(''); this.s.update(s => ({ ...s, ...p })); }
  /** A secret key, or a whole setup link. */
  type(text: string) {
    if (!/^\s*otpauth/i.test(text)) { this.patch({ secret: text }); return; }
    try { const s = t.readUri(text); this.error.set(''); this.s.set(s); } catch (e) { this.error.set((e as Error).message); }
  }
  fresh() { this.patch({ secret: t.newSecret() }); this.shown.set(true); }
  example() { this.error.set(''); this.typed.set(''); this.s.set({ ...t.DEFAULTS, secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', issuer: 'Sample Store', account: 'alex@example.com' }); }
  clear() { this.error.set(''); this.typed.set(''); this.s.set({ ...t.DEFAULTS }); }
  async picture(f: File) {
    this.error.set('');
    try {
      const { decodeQr } = await import('../qr-check/qr-decode'), bmp = await loadImage(f), found = decodeQr(bmp, bmp.width, bmp.height);
      bmp.close();
      if (found) this.type(/^otpauth/i.test(found.text) ? found.text : 'otpauth://' + found.text); else this.error.set('No QR code was found in this picture. Try a sharper one, cut closer to the code.');
    } catch { this.error.set('This picture couldn\'t be opened.'); }
  }
  pasted(e: ClipboardEvent) { const f = [...(e.clipboardData?.files ?? [])].find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); void this.picture(f); } }
  /** "492 817" is easier to read than "492817". */
  split(c: string) { const n = c.length === 8 ? 4 : 3; return c.slice(0, n) + ' ' + c.slice(n); }
  verdict(off: number): string {
    if (!off) return 'Correct, this is the code of this moment.';
    const s = Math.abs(off) * this.s().period, about = s < 120 ? `${s} seconds` : `${Math.round(s / 60)} minutes`;
    return `This code belongs to a time about ${about} ${off < 0 ? 'ago' : 'from now'}. ${Math.abs(off) > 1 ? 'The clock of one of the two devices is probably wrong.' : 'Most services still accept it.'}`;
  }
}
