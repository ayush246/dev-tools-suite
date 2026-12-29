import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { LinkCardComponent } from '../link-check/link-card.component';
import { verdictText } from '../link-check/link-analysis';
import { orgDomains } from '../link-check/org-domains';
import { ReasonListComponent, ShownReason } from '../link-check/reason-list.component';
import { VerdictBannerComponent } from '../link-check/verdict-banner.component';
import { toDataURL } from 'qrcode';
import { QR_EXAMPLES, classifyQr } from './qr-content';
import { Point, decodeQr } from './qr-decode';

type Status = 'idle' | 'reading' | 'found' | 'none' | 'error';

@Component({
  selector: 'app-qr-check',
  imports: [ToolHeaderComponent, MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule, LinkCardComponent, ReasonListComponent, VerdictBannerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:paste)': 'onPaste($event)' },
  templateUrl: './qr-check.component.html',
  styleUrl: './qr-check.component.scss',
})
export class QrCheckComponent implements OnDestroy {
  private readonly host = inject(ElementRef<HTMLElement>);
  readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  readonly EXAMPLES = QR_EXAMPLES;
  readonly verdictText = verdictText;

  readonly status = signal<Status>('idle');
  readonly message = signal('');
  readonly image = signal<{ url: string; w: number; h: number } | null>(null);
  readonly corners = signal<Point[] | null>(null);
  readonly decoded = signal('');
  readonly dragging = signal(false);
  readonly camera = signal(false);
  readonly camError = signal('');
  readonly revealed = signal<Set<number>>(new Set());
  readonly copied = signal(false);
  readonly manual = signal(false);

  private stream: MediaStream | null = null;
  private camTimer?: ReturnType<typeof setTimeout>;
  private objectUrl = '';

  readonly result = computed(() => {
    const d = this.decoded();
    return d ? classifyQr(d, orgDomains()) : null;
  });
  readonly notes = computed<ShownReason[]>(() => this.result()?.notes ?? []);
  /** Notes about the code plus what was found about its link(s), most serious first. */
  readonly why = computed<ShownReason[]>(() => {
    const r = this.result();
    if (!r) return [];
    const rank = { bad: 0, warn: 1, ok: 2, info: 3 } as const;
    const all: ShownReason[] = [...r.notes, ...r.links.flatMap(l => l.reasons)];
    return all.map((x, i) => ({ x, i })).sort((a, b) => rank[a.x.level] - rank[b.x.level] || a.i - b.i).map(o => o.x);
  });
  /** "What to do": three short points, the rest behind "More advice". */
  readonly todo = computed(() => {
    const r = this.result();
    const pay = r?.kind === 'upi' || r?.kind === 'sepa';
    if (r?.verdict === 'bad') return {
      main: ['<b>Don\'t scan it</b> with your phone.', '<b>Don\'t pay or sign in</b> through it.', 'A sticker on a menu or counter? <b>Tell the staff there.</b>'],
      more: ['Check it hasn\'t been stuck over the real code.', 'Never enter a PIN, password or one-time code because a QR code asked.', 'Already typed a password or PIN? Change it straight away.'],
    };
    if (r?.verdict === 'warn') return {
      main: ['Only continue if you <b>expected exactly this</b>.', 'Go to the website or app <b>yourself</b> instead.', 'Never enter a PIN or one-time code for a QR code.'],
      more: ['A sticker on a menu or counter? Check it isn\'t stuck over the real one.', 'Already typed a password or PIN? Change it straight away.'],
    };
    return {
      main: pay ? ['Check the name and amount before you pay.', 'You never need a PIN to <b>receive</b> money.']
        : ['Looks fine — still check it\'s what you expected.', 'Never enter a PIN or one-time code for a QR code.'],
      more: [],
    };
  });
  /** "Website link" → "a website link"; "Email" → "an email". */
  article(label: string): string {
    const l = /^[A-Z]{2}|^Wi-Fi/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1);
    return (/^[aeio]/i.test(l) ? 'an ' : 'a ') + l;
  }
  readonly polygon = computed(() => this.corners()?.map(p => `${p.x},${p.y}`).join(' ') ?? '');

  // ── Input ──
  onPick(e: Event): void {
    const inp = e.target as HTMLInputElement;
    const f = inp.files?.[0];
    if (f) this.readFile(f);
    inp.value = '';
  }
  onDrop(e: DragEvent): void {
    e.preventDefault();
    this.dragging.set(false);
    const f = [...(e.dataTransfer?.files ?? [])].find(x => x.type.startsWith('image/'));
    if (f) this.readFile(f);
    else if (e.dataTransfer?.files?.length) this.fail('That isn\'t a picture. Drop a photo or screenshot of the QR code (PNG, JPG, WebP…).');
  }
  onPaste(e: ClipboardEvent): void {
    if (!this.host.nativeElement.offsetParent) return; // tool hidden (keep-alive)
    const t = e.target as HTMLElement | null;
    if (t && /^(INPUT|TEXTAREA)$/.test(t.tagName)) return;
    const item = [...(e.clipboardData?.items ?? [])].find(i => i.type.startsWith('image/'));
    const f = item?.getAsFile();
    if (f) { e.preventDefault(); this.readFile(f); }
  }
  async pasteButton(): Promise<void> {
    try {
      const items = await navigator.clipboard.read();
      for (const it of items) {
        const type = it.types.find(ty => ty.startsWith('image/'));
        if (type) { this.readFile(new File([await it.getType(type)], 'pasted.png', { type })); return; }
      }
      this.fail('There is no picture on the clipboard. Copy a screenshot first (Windows: Win+Shift+S), then paste.');
    } catch {
      this.fail('Your browser didn\'t allow reading the clipboard. Click here and press Ctrl+V instead.');
    }
  }

  constructor() { inject(HandoffService).receive('/qr-check', h => { if (h.file) void this.readFile(h.file); }); }

  async readFile(f: File): Promise<void> {
    if (!f.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name)) {
      this.fail('That isn\'t a picture. Use a photo or screenshot of the QR code.');
      return;
    }
    if (/heic|heif/i.test(f.type) || /\.hei[cf]$/i.test(f.name)) {
      this.fail('iPhone HEIC photos can\'t be read here. Convert it to JPG with Image Compressor (in Tools), or take a screenshot of it.');
      return;
    }
    this.stopCamera();
    this.status.set('reading');
    this.setUrl(URL.createObjectURL(f));
    try {
      const bmp = await createImageBitmap(f);
      this.image.set({ url: this.objectUrl, w: bmp.width, h: bmp.height });
      // Let the "Reading…" state paint before the (synchronous) decode.
      await new Promise(r => setTimeout(r, 30));
      this.show(decodeQr(bmp, bmp.width, bmp.height));
      bmp.close();
    } catch {
      this.image.set(null);
      this.fail('This picture couldn\'t be opened. Try a PNG or JPG.');
    }
  }

  async example(text: string): Promise<void> {
    this.stopCamera();
    const url = await toDataURL(text, { margin: 2, width: 360, errorCorrectionLevel: 'M' });
    const img = new Image();
    img.src = url;
    await img.decode();
    this.setUrl('');
    this.image.set({ url, w: img.naturalWidth, h: img.naturalHeight });
    this.show(decodeQr(img, img.naturalWidth, img.naturalHeight));
  }

  checkText(v: string): void {
    const t = v.trim();
    if (!t) return;
    this.stopCamera();
    this.setUrl('');
    this.image.set(null);
    this.corners.set(null);
    this.revealed.set(new Set());
    this.decoded.set(t);
    this.status.set('found');
  }

  private show(d: { text: string; corners: Point[] } | null): void {
    this.revealed.set(new Set());
    if (d) {
      this.corners.set(d.corners);
      this.decoded.set(d.text);
      this.status.set('found');
    } else {
      this.corners.set(null);
      this.decoded.set('');
      this.status.set('none');
      this.message.set('No QR code found in this picture. Make sure the whole code is in view, sharp and not too small — crop closer, or take the photo straight on.');
    }
  }

  private fail(msg: string): void { this.status.set('error'); this.message.set(msg); }

  private setUrl(url: string): void {
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = url.startsWith('blob:') ? url : '';
  }

  reset(): void {
    this.stopCamera();
    this.setUrl('');
    this.image.set(null);
    this.corners.set(null);
    this.decoded.set('');
    this.status.set('idle');
  }

  // ── Camera ──
  async startCamera(): Promise<void> {
    this.camError.set('');
    if (!navigator.mediaDevices?.getUserMedia) { this.camError.set('This browser can\'t use a camera here.'); return; }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
    } catch (e) {
      const name = (e as DOMException)?.name;
      this.camError.set(name === 'NotAllowedError' ? 'Camera permission was refused. You can allow it from the camera icon in the address bar, or use a photo instead.'
        : name === 'NotFoundError' ? 'No camera was found on this computer. Use a photo or screenshot instead.'
        : 'The camera couldn\'t be started. Use a photo or screenshot instead.');
      return;
    }
    this.setUrl('');
    this.image.set(null);
    this.decoded.set('');
    this.corners.set(null);
    this.status.set('idle');
    this.camera.set(true);
    await new Promise(r => setTimeout(r));
    const v = this.video()?.nativeElement;
    if (!v) { this.stopCamera(); return; }
    v.srcObject = this.stream;
    await v.play().catch(() => {});
    this.scanLoop();
  }

  private scanLoop(): void {
    clearTimeout(this.camTimer);
    this.camTimer = setTimeout(() => {
      const v = this.video()?.nativeElement;
      if (!this.camera() || !v) return;
      if (!this.host.nativeElement.offsetParent) { this.stopCamera(); return; } // left the tool
      if (v.readyState >= 2 && v.videoWidth) {
        const d = decodeQr(v, v.videoWidth, v.videoHeight, true);
        if (d) {
          const c = document.createElement('canvas');
          c.width = v.videoWidth; c.height = v.videoHeight;
          c.getContext('2d')!.drawImage(v, 0, 0);
          const url = c.toDataURL('image/jpeg', 0.85);
          this.stopCamera();
          this.image.set({ url, w: c.width, h: c.height });
          this.show(d);
          return;
        }
      }
      this.scanLoop();
    }, 220);
  }

  stopCamera(): void {
    clearTimeout(this.camTimer);
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
    this.camera.set(false);
  }

  // ── Result helpers ──
  toggleReveal(i: number): void {
    const s = new Set(this.revealed());
    s.has(i) ? s.delete(i) : s.add(i);
    this.revealed.set(s);
  }
  /** The decoded text, with a Wi-Fi password hidden until revealed. */
  rawShown(): string {
    const d = this.decoded();
    return this.result()?.kind === 'wifi' && !this.revealed().size ? d.replace(/P:((?:\\.|[^;])*)/, 'P:••••••••') : d;
  }
  copy(): void {
    navigator.clipboard?.writeText(this.decoded()).then(() => { this.copied.set(true); setTimeout(() => this.copied.set(false), 1200); }).catch(() => {});
  }

  ngOnDestroy(): void { this.stopCamera(); this.setUrl(''); }
}
