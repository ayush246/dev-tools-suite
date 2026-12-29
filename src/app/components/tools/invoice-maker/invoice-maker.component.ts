import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, effect, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { saveBlob, today } from '../../../lib/files';
import { LETTER } from '../../../lib/locale';
import { readJson, writeJson } from '../../../lib/storage';
import { ToastService } from '../../../lib/toast.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { openPdf, renderPage } from '../pdf-convert/convert';
import * as inv from './invoice';

const KEY = 'app.invoice';
const HOME: Record<string, string> = { US: 'USD', GB: 'GBP', CA: 'CAD', AU: 'AUD', NZ: 'NZD', IN: 'INR', ZA: 'ZAR', SG: 'SGD', JP: 'JPY', CN: 'CNY', BR: 'BRL', MX: 'MXN', CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK', PL: 'PLN', AE: 'AED', DE: 'EUR', FR: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR', IE: 'EUR', PT: 'EUR', BE: 'EUR', AT: 'EUR', FI: 'EUR', GR: 'EUR' };
const later = (days: number) => { const d = new Date(Date.parse(today()) + days * 864e5); return d.toISOString().slice(0, 10); };
const line = (): inv.Line => ({ text: '', qty: '1', price: '', tax: '' });
const blank = (): inv.Invoice => ({
  kind: 'Invoice', number: 'INV-001', date: today(), due: later(30), from: '', to: '', logo: '', currency: HOME[/-([A-Z]{2})\b/.exec(navigator.language)?.[1] ?? ''] ?? 'USD',
  taxName: 'Tax', tax: '', ownTax: false, discount: '', paid: '', lines: [line()], pay: '', notes: '', color: '#3b5bdb', paper: LETTER ? 'letter' : 'a4',
});

@Component({
  selector: 'app-invoice-maker',
  imports: [ToolHeaderComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatSelectModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './invoice-maker.component.scss',
  templateUrl: './invoice-maker.component.html',
})
export class InvoiceMakerComponent implements OnDestroy {
  private readonly toast = inject(ToastService);
  readonly KINDS: inv.Kind[] = ['Invoice', 'Quote', 'Receipt', 'Credit note'];
  readonly COLORS = ['#3b5bdb', '#0b7285', '#2b8a3e', '#c2410c', '#a61e4d', '#6741d9', '#343a40'];
  readonly DUE = inv.DUE;
  readonly currencies = (() => {
    const all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('currency') ?? ['USD', 'EUR', 'GBP'], names = new Intl.DisplayNames('en', { type: 'currency' });
    const common = ['USD', 'EUR', 'GBP', 'JPY', 'CNY', 'INR', 'CAD', 'AUD', 'CHF', 'BRL', 'MXN', 'ZAR', 'AED', 'SGD'].filter(c => all.includes(c));
    return [...common, ...all.filter(c => !common.includes(c) && !/^X/.test(c) && names.of(c) !== c)].map(c => ({ id: c, label: `${c} – ${names.of(c)}` }));
  })();
  readonly v = signal<inv.Invoice>(this.restore());
  readonly t = computed(() => inv.totals(this.v()));
  readonly error = signal('');
  readonly saving = signal(false);
  private readonly sheet = viewChild.required<ElementRef<HTMLElement>>('sheet');
  private timer?: ReturnType<typeof setTimeout>;
  private n = 0;

  constructor() { effect(() => { const v = this.v(); clearTimeout(this.timer); this.timer = setTimeout(() => { writeJson(KEY, v); void this.show(v); }, 350); }); }
  ngOnDestroy() { clearTimeout(this.timer); writeJson(KEY, this.v()); }

  /** What was filled in last time, checked piece by piece since it may come from an older version. */
  private restore(): inv.Invoice {
    const b = blank(), s = readJson(KEY, null);
    if (!s || typeof s !== 'object') return b;
    for (const k of Object.keys(b) as (keyof inv.Invoice)[]) if (k !== 'lines' && typeof s[k] === typeof b[k]) (b as unknown as Record<string, unknown>)[k] = s[k];
    if (Array.isArray(s.lines) && s.lines.length) b.lines = s.lines.map((l: Partial<inv.Line> | null) => ({ text: String(l?.text ?? ''), qty: String(l?.qty ?? ''), price: String(l?.price ?? ''), tax: String(l?.tax ?? '') }));
    if (!/^#[0-9a-f]{6}$/i.test(b.color)) b.color = '#3b5bdb';
    if (!this.KINDS.includes(b.kind)) b.kind = 'Invoice';
    return b;
  }

  set(p: Partial<inv.Invoice>) { this.v.update(v => ({ ...v, ...p })); }
  row(i: number, p: Partial<inv.Line>) { this.set({ lines: this.v().lines.map((l, k) => (k === i ? { ...l, ...p } : l)) }); }
  add() { this.set({ lines: [...this.v().lines, line()] }); }
  remove(i: number) { const lines = this.v().lines.filter((_, k) => k !== i); this.set({ lines: lines.length ? lines : [line()] }); }
  money(n: number) { return inv.money(n, this.v().currency); }

  /** Keeps your own details, and moves on to the next number. */
  fresh() {
    const old = this.v(), b = blank();
    this.set({ number: inv.nextNumber(old.number), date: b.date, due: b.due, to: '', lines: b.lines, discount: '', paid: '' });
    this.toast.show('New one started. Your own details were kept.', () => this.v.set(old));
  }
  example() {
    const old = this.v();
    this.v.set({
      ...blank(), currency: old.currency, paper: old.paper, color: old.color, number: 'INV-024', from: 'Corner Shop\n12 Market Street\nhello@cornershop.example', to: 'Mia Clark\n48 River Road\nmia@example.com', taxName: 'Tax', tax: '10', discount: '5',
      lines: [{ text: 'Tea set, hand painted', qty: '2', price: '48.50', tax: '' }, { text: 'Coffee cup, blue', qty: '6', price: '6', tax: '' }, { text: 'Gift wrapping and delivery', qty: '1', price: '12', tax: '' }],
      pay: 'Bank transfer to Corner Shop, account 000123456. Please add INV-024 as the reference.', notes: 'Thank you for your order.',
    });
    this.toast.show('Example filled in.', () => this.v.set(old));
  }

  async logo(el: HTMLInputElement) {
    const f = el.files?.[0];
    el.value = '';
    if (!f) return;
    const url = URL.createObjectURL(f), img = new Image();
    try {
      img.src = url;
      await img.decode();
      // Small enough to remember, and sharp enough to print.
      const w = img.naturalWidth || 600, h = img.naturalHeight || 300, k = Math.min(1, 700 / Math.max(w, h)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      this.set({ logo: c.toDataURL('image/png') }); this.error.set('');
    } catch { this.error.set('This logo couldn\'t be opened. Try a PNG or JPG.'); } finally { URL.revokeObjectURL(url); }
  }

  /** The preview is the real PDF, drawn on screen. */
  private async show(v: inv.Invoice) {
    const n = ++this.n;
    try {
      const doc = await openPdf(await inv.pdf(v)), pages: HTMLCanvasElement[] = [];
      for (let i = 1; i <= Math.min(doc.numPages, 5); i++) { const c = await renderPage(await doc.getPage(i), 1.6); c.setAttribute('role', 'img'); c.setAttribute('aria-label', `Page ${i} of your ${v.kind.toLowerCase()}`); pages.push(c); }
      if (n === this.n) this.sheet().nativeElement.replaceChildren(...pages);
      void doc.loadingTask.destroy();
      this.error.set('');
    } catch { if (n === this.n) this.error.set('The preview couldn\'t be drawn. Check the logo and try again.'); }
  }
  async save() {
    const v = this.v();
    this.saving.set(true);
    try { saveBlob(await inv.pdf(v), `${`${v.kind} ${v.number}`.trim().replace(/[\\/:*?"<>|\s]+/g, '-')}.pdf`, 'application/pdf'); } catch { this.error.set('The PDF couldn\'t be made. Check the logo and try again.'); } finally { this.saving.set(false); }
  }
}
