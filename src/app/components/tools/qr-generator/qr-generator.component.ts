import { Component, ChangeDetectionStrategy, OnDestroy, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { create as qrCreate, toDataURL, toString as qrToString, QRCodeErrorCorrectionLevel } from 'qrcode';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSliderModule } from '@angular/material/slider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { injectCopy } from '../../../lib/clipboard.service';
import { saveBlob, today } from '../../../lib/files';
import { QrEvent, eventText, problem } from './event';

type Kind = 'text' | 'url' | 'wifi' | 'email' | 'phone' | 'sms' | 'vcard' | 'event';

const KINDS: { id: Kind; label: string }[] = [
  { id: 'url', label: 'URL' }, { id: 'text', label: 'Text' }, { id: 'wifi', label: 'Wi-Fi' },
  { id: 'email', label: 'Email' }, { id: 'phone', label: 'Phone' }, { id: 'sms', label: 'SMS' }, { id: 'vcard', label: 'Contact' }, { id: 'event', label: 'Event' },
];

const EC_LEVELS: { id: QRCodeErrorCorrectionLevel; label: string; hint: string }[] = [
  { id: 'L', label: 'L', hint: 'Low (~7% recovery). Smallest code, for screens only.' },
  { id: 'M', label: 'M', hint: 'Medium (~15%). Good default.' },
  { id: 'Q', label: 'Q', hint: 'Quartile (~25%). For print that may get scuffed.' },
  { id: 'H', label: 'H', hint: 'High (~30%). For outdoor or worn surfaces, or a logo over the centre.' },
];

/** Escape for the WIFI: format (\ ; , : " are special). */
const wifiEsc = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');
/** Escape for vCard text values. */
const vcEsc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');

/** Relative luminance of a #rrggbb colour (WCAG). */
function luminance(hex: string): number {
  const m = hex.replace('#', '').match(/.{2}/g);
  if (!m) return 0;
  const [r, g, b] = m.map(x => {
    const c = parseInt(x, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

@Component({
  selector: 'app-qr-generator',
  imports: [ToolHeaderComponent, FormsModule, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSliderModule, MatTooltipModule],
  styleUrl: './qr-generator.component.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './qr-generator.component.html',
})
export class QrGeneratorComponent implements OnDestroy {
  readonly kinds = KINDS;
  readonly ecLevels = EC_LEVELS;

  kind: Kind = 'url';
  url = '';
  text = '';
  ssid = '';
  wifiSec = 'WPA';
  wifiPass = '';
  wifiHidden = false;
  showPass = false;
  emailTo = ''; emailSubject = ''; emailBody = '';
  phone = ''; smsBody = '';
  vc = { first: '', last: '', org: '', title: '', phone: '', email: '', url: '', address: '' };
  ev: QrEvent = { title: '', allDay: false, day: today(), start: '10:00', lastDay: '', end: '11:00', place: '', notes: '' };

  ec: QRCodeErrorCorrectionLevel = 'M';
  size = 1024;
  margin = 4;
  dark = '#000000';
  light = '#ffffff';

  payload = '';
  previewUrl = '';
  version = 0;
  modules = 0;
  error = '';
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  private run = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(HandoffService).receive('/qr-generator', h => {
      if (!h.text) return;
      this.kind = 'url'; this.url = h.text;
      this.update();
    });
  }

  ngOnDestroy() { clearTimeout(this.timer); }

  get ecHint() { return EC_LEVELS.find(e => e.id === this.ec)!.hint; }
  get payloadBytes() { return new TextEncoder().encode(this.payload).length; }

  /** Build the string that goes into the QR code for the selected type. */
  private buildPayload(): string {
    switch (this.kind) {
      case 'url': return this.url.trim();
      case 'text': return this.text;
      case 'wifi': {
        if (!this.ssid) return '';
        const pass = this.wifiSec === 'nopass' ? '' : `P:${wifiEsc(this.wifiPass)};`;
        return `WIFI:T:${this.wifiSec};S:${wifiEsc(this.ssid)};${pass}${this.wifiHidden ? 'H:true;' : ''};`;
      }
      case 'email': {
        if (!this.emailTo.trim()) return '';
        const q = [this.emailSubject && `subject=${encodeURIComponent(this.emailSubject)}`, this.emailBody && `body=${encodeURIComponent(this.emailBody)}`].filter(Boolean).join('&');
        return `mailto:${this.emailTo.trim()}${q ? '?' + q : ''}`;
      }
      case 'phone': return this.phone.trim() ? `tel:${this.phone.replace(/[^\d+]/g, '')}` : '';
      case 'sms': return this.phone.trim() ? `SMSTO:${this.phone.replace(/[^\d+]/g, '')}:${this.smsBody}` : '';
      case 'event': return eventText(this.ev);
      case 'vcard': {
        const v = this.vc;
        if (!Object.values(v).some(x => x.trim())) return '';
        const lines = ['BEGIN:VCARD', 'VERSION:3.0',
          `N:${vcEsc(v.last)};${vcEsc(v.first)};;;`, `FN:${vcEsc(`${v.first} ${v.last}`.trim())}`];
        if (v.org) lines.push(`ORG:${vcEsc(v.org)}`);
        if (v.title) lines.push(`TITLE:${vcEsc(v.title)}`);
        if (v.phone) lines.push(`TEL;TYPE=CELL:${v.phone.trim()}`);
        if (v.email) lines.push(`EMAIL:${v.email.trim()}`);
        if (v.url) lines.push(`URL:${v.url.trim()}`);
        if (v.address) lines.push(`ADR:;;${vcEsc(v.address)};;;;`);
        lines.push('END:VCARD');
        return lines.join('\n');
      }
    }
  }

  get warnings(): string[] {
    const w: string[] = [];
    if (this.kind === 'url' && this.url.trim()) {
      if (/^http:\/\//i.test(this.url.trim())) w.push('This link uses http://, not https://. Use HTTPS so the connection can\'t be intercepted or redirected, especially on public Wi-Fi.');
      else if (!/^[a-z][a-z0-9+.-]*:/i.test(this.url.trim())) w.push('No scheme (https://). Some scanners will treat this as plain text instead of a link.');
      if (/\b(bit\.ly|tinyurl\.com|t\.co|goo\.gl|is\.gd|cutt\.ly|rb\.gy)\b/i.test(this.url)) w.push('Link shorteners hide the destination, which is what QR phishing ("quishing") relies on. Printed codes should point to your own domain.');
    }
    if (this.kind === 'wifi' && this.wifiSec !== 'nopass' && this.wifiPass) {
      w.push('Anyone who scans this code (or photographs it) can read the Wi-Fi password. Use it for guest networks only, never for staff or back-office networks.');
    }
    if (this.kind === 'wifi' && this.wifiSec === 'WEP') w.push('WEP is broken and can be cracked in minutes. Use WPA2/WPA3.');
    if (this.kind === 'event' && this.ev.title.trim() && problem(this.ev)) w.push(problem(this.ev));
    const ld = luminance(this.dark), ll = luminance(this.light);
    if (ld > ll) w.push('The foreground is lighter than the background (inverted). Many scanners can\'t read inverted codes.');
    else if ((ll + 0.05) / (ld + 0.05) < 4) w.push('Low contrast between foreground and background. Scanners may fail, especially in dim light.');
    if (this.margin < 2) w.push('A quiet zone under 2 modules often stops phones reading the code. 4 is the standard.');
    if (this.version >= 15) w.push(`This is a dense code (version ${this.version}). Shorten the content or print it larger (at least 3–4 cm) so it scans reliably.`);
    return w;
  }

  update() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.render(), 120);
  }

  private async render() {
    const id = ++this.run;
    this.payload = this.buildPayload();
    this.error = '';
    if (!this.payload) { this.previewUrl = ''; this.version = 0; return; }
    try {
      const qr = qrCreate(this.payload, { errorCorrectionLevel: this.ec });
      const url = await toDataURL(this.payload, { errorCorrectionLevel: this.ec, margin: this.margin, width: 512, color: { dark: this.dark, light: this.light } });
      if (id !== this.run) return;
      this.version = qr.version;
      this.modules = qr.modules.size;
      this.previewUrl = url;
    } catch (e) {
      if (id !== this.run) return;
      this.previewUrl = '';
      this.version = 0;
      const msg = (e as Error).message ?? '';
      this.error = /too big|amount of data/i.test(msg)
        ? 'Too much content for a QR code at this error-correction level. Shorten it or choose a lower level.'
        : msg || 'Could not generate a QR code.';
    }
  }

  private get fileBase() { return `qr-${this.kind}`; }

  private opts() {
    return { errorCorrectionLevel: this.ec, margin: this.margin, color: { dark: this.dark, light: this.light } };
  }

  async downloadPng() {
    saveBlob(await this.png(), `${this.fileBase}.png`);
  }

  async downloadSvg() {
    const svg = await qrToString(this.payload, { ...this.opts(), type: 'svg' });
    saveBlob(svg, `${this.fileBase}.svg`, 'image/svg+xml');
  }

  private async png(): Promise<Blob> {
    const dataUrl = await toDataURL(this.payload, { ...this.opts(), width: this.size });
    return (await fetch(dataUrl)).blob();
  }

  async copyImage() {
    await this.clip.copyImage(this.png(), 'img');
  }

  async copyText(t: string) {
    await this.clip.copy(t);
  }

  // ── Styles ──
}
