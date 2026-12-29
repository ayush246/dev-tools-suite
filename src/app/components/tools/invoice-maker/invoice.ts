/** Invoices: the sums, and drawing them on a PDF. */
import type { PDFImage, PDFPage } from 'pdf-lib';
import { formatDay, LOCALE } from '../../../lib/locale';
import { readNumber } from '../shared/cell';
import { PdfText } from '../shared/pdf-text';

export type Kind = 'Invoice' | 'Quote' | 'Receipt' | 'Credit note';
/** `tax`: a rate of its own, or '' for the usual one. */
export interface Line { text: string; qty: string; price: string; tax: string }
/** Numbers are kept as they were typed. */
export interface Invoice {
  kind: Kind; number: string; date: string; due: string; from: string; to: string; logo: string;
  currency: string; taxName: string; tax: string; ownTax: boolean; discount: string; paid: string;
  lines: Line[]; pay: string; notes: string; color: string; paper: 'a4' | 'letter';
}
/** Second date on the page. */
export const DUE: Record<Kind, string> = { Invoice: 'Due', Quote: 'Valid until', Receipt: 'Paid on', 'Credit note': '' };

/** How many decimals this currency has: 2 for most, 0 for yen, 3 for some dinars. */
export const digits = (currency: string) => { try { return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2; } catch { return 2; } };
export function money(n: number, currency: string): string {
  try { return new Intl.NumberFormat(LOCALE, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(n); } catch { return `${currency} ${n.toFixed(2)}`; }
}

export interface Totals { lines: number[]; subtotal: number; discount: number; taxes: { rate: number; base: number; tax: number }[]; total: number; paid: number; left: number }
export function totals(v: Invoice): Totals {
  const z = 10 ** digits(v.currency), r = (n: number) => Math.round((n + Math.sign(n) * 1e-9) * z) / z;
  const lines = v.lines.map(l => r((l.qty.trim() ? readNumber(l.qty) ?? 0 : 1) * (readNumber(l.price) ?? 0)));
  const subtotal = r(lines.reduce((a, b) => a + b, 0)), off = Math.min(100, Math.max(0, readNumber(v.discount) ?? 0)), discount = r((subtotal * off) / 100);
  // Tax is worked out once per rate, on the amount after the discount.
  const by = new Map<number, number>(), usual = Math.max(0, readNumber(v.tax) ?? 0);
  v.lines.forEach((l, i) => { const rate = v.ownTax && l.tax.trim() ? Math.max(0, readNumber(l.tax) ?? 0) : usual; by.set(rate, (by.get(rate) ?? 0) + lines[i]); });
  const taxes = [...by].filter(([rate, sum]) => rate > 0 && sum).sort((a, b) => b[0] - a[0]).map(([rate, sum]) => { const base = r(sum * (1 - off / 100)); return { rate, base, tax: r((base * rate) / 100) }; });
  const total = r(subtotal - discount + taxes.reduce((a, t) => a + t.tax, 0)), paid = Math.max(0, r(readNumber(v.paid) ?? 0));
  return { lines, subtotal, discount, taxes, total, paid, left: r(total - paid) };
}

/** INV-009 → INV-010; the width is kept. */
export const nextNumber = (s: string) => (/\d/.test(s) ? s.replace(/(\d+)(?!.*\d)/, d => String(BigInt(d) + 1n).padStart(d.length, '0')) : s ? s + '-2' : 'INV-001');

const INK = '#1b1d21', SOFT = '#5c6068';

export async function pdf(v: Invoice): Promise<Uint8Array> {
  const { PDFDocument, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create(), pen = await PdfText.on(doc), t = totals(v), cash = (n: number) => money(n, v.currency);
  const [W, H] = v.paper === 'letter' ? [612, 792] : [595.28, 841.89], M = 48, R = W - M, FOOT = 56;
  const n = parseInt(v.color.slice(1), 16), main = rgb((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255), line = rgb(0.86, 0.87, 0.89);
  doc.setTitle(`${v.kind} ${v.number}`.trim()); doc.setAuthor(v.from.split('\n')[0]); doc.setCreationDate(new Date());
  const pages: PDFPage[] = [];
  let page!: PDFPage, y = 0;
  const turn = () => { page = doc.addPage([W, H]); pages.push(page); y = H - M; page.drawRectangle({ x: 0, y: H - 8, width: W, height: 8, color: main }); };
  const put = (s: string, x: number, yy: number, size = 10, o: { bold?: boolean; color?: string; align?: 'left' | 'right' | 'center' } = {}) => pen.draw(page, s, x, yy, { size, ...o });
  turn();

  // Logo or name on the left, kind and number on the right.
  let logo: PDFImage | null = null;
  if (v.logo) { try { logo = /^data:image\/jpe?g/.test(v.logo) ? await doc.embedJpg(v.logo) : await doc.embedPng(v.logo); } catch { /* a damaged picture is left out */ } }
  let left = y - 16;
  if (logo) { const k = Math.min(180 / logo.width, 64 / logo.height); page.drawImage(logo, { x: M, y: y - 8 - logo.height * k, width: logo.width * k, height: logo.height * k }); left = y - 8 - logo.height * k - 24; }
  await put(v.kind.toUpperCase(), R, y - 28, 24, { bold: true, color: v.color, align: 'right' });
  let right = y - 52;
  const facts = [[v.kind === 'Quote' ? 'Quote no.' : 'Number', v.number], ['Date', formatDay(v.date)], [DUE[v.kind], DUE[v.kind] ? formatDay(v.due) : '']].filter(f => f[1]);
  for (const [k, s] of facts) { const shown = pen.fit(s, 150, { size: 10, bold: true }); await put(k, R - 160, right, 10, { color: SOFT, align: 'right' }); await put(shown, R, right, 10, { bold: true, align: 'right' }); right -= 16; }
  const block = async (text: string, x: number, yy: number, wide: number) => {
    const rows = text.trim().split(/\r?\n/).flatMap((r, i) => pen.wrap(r, wide, { size: i ? 10 : 12, bold: !i }).map(s => ({ s, first: !i })));
    for (const r of rows) { await put(r.s, x, yy, r.first ? 12 : 10, { bold: r.first, color: r.first ? INK : SOFT }); yy -= r.first ? 16 : 14; }
    return yy;
  };
  if (v.from.trim()) left = await block(v.from, M, left, 240);
  y = Math.min(left, right) - 20;
  if (v.to.trim()) { await put(v.kind === 'Receipt' ? 'Received from' : v.kind === 'Quote' ? 'For' : 'Bill to', M, y, 10, { color: v.color, bold: true }); y = await block(v.to, M, y - 18, 280) - 14; }

  // The lines. Long ones wrap, and the headings come back on every page.
  const show = v.ownTax && t.taxes.length > 0, X = show ? { qty: R - 230, price: R - 138, tax: R - 92, sum: R - 10 } : { qty: R - 190, price: R - 92, tax: 0, sum: R - 10 };
  const wide = X.qty - 52 - (M + 10);
  const heads = async () => {
    page.drawRectangle({ x: M, y: y - 24, width: R - M, height: 24, color: main });
    const on = { bold: true, color: ink(v.color) };
    await put('Description', M + 10, y - 16, 10, on); await put('Quantity', X.qty, y - 16, 10, { ...on, align: 'right' }); await put('Price', X.price, y - 16, 10, { ...on, align: 'right' });
    if (show) await put(pen.fit(v.taxName || 'Tax', 44, { size: 10, bold: true }), X.tax, y - 16, 10, { ...on, align: 'right' });
    await put('Amount', X.sum, y - 16, 10, { ...on, align: 'right' });
    y -= 24;
  };
  await heads();
  for (const [i, l] of v.lines.entries()) {
    if (!l.text.trim() && !l.price.trim()) continue;
    const rows = pen.wrap(l.text.trim(), wide, { size: 10 }).slice(0, 40), tall = Math.max(1, rows.length) * 14 + 12;
    if (y - tall < FOOT + 8) { turn(); y -= 8; await heads(); }
    for (const [k, s] of rows.entries()) await put(s, M + 10, y - 17 - k * 14);
    const by = readNumber(l.tax) ?? readNumber(v.tax) ?? 0;
    await put(l.qty.trim() ? num(readNumber(l.qty) ?? 0) : '1', X.qty, y - 17, 10, { align: 'right' }); await put(cash(readNumber(l.price) ?? 0), X.price, y - 17, 10, { align: 'right' });
    if (show) await put(`${num(by)}%`, X.tax, y - 17, 10, { align: 'right' });
    await put(cash(t.lines[i]), X.sum, y - 17, 10, { align: 'right' });
    y -= tall;
    page.drawLine({ start: { x: M, y }, end: { x: R, y }, thickness: 0.7, color: line });
  }

  const sums: [string, string][] = [];
  if (t.discount || t.taxes.length) sums.push(['Subtotal', cash(t.subtotal)]);
  if (t.discount) sums.push([`Discount ${num(readNumber(v.discount) ?? 0)}%`, cash(-t.discount)]);
  for (const x of t.taxes) sums.push([`${v.taxName || 'Tax'} ${num(x.rate)}%${t.taxes.length > 1 ? ` of ${cash(x.base)}` : ''}`, cash(x.tax)]);
  const end: [string, string][] = t.paid ? [['Total', cash(t.total)], ['Already paid', cash(-t.paid)]] : [];
  const box = (sums.length + end.length) * 18 + 48;
  if (y - box < FOOT) turn();
  y -= 22;
  for (const [k, s] of [...sums, ...end]) { await put(k, R - 130, y, 10, { color: SOFT, align: 'right' }); await put(s, R - 10, y, 10, { align: 'right' }); y -= 18; }
  const last = v.kind === 'Credit note' ? 'Credit' : t.paid ? 'To pay' : 'Total', big = cash(t.left);
  const barW = Math.max(230, pen.width(big, { size: 14, bold: true }) + pen.width(last, { size: 12, bold: true }) + 44);
  page.drawRectangle({ x: R - barW, y: y - 16, width: barW, height: 28, color: main });
  await put(last, R - barW + 12, y - 6, 12, { bold: true, color: ink(v.color) }); await put(big, R - 10, y - 7, 14, { bold: true, color: ink(v.color), align: 'right' });
  y -= 48;

  for (const [head, text] of [[v.kind === 'Receipt' ? 'Payment' : 'How to pay', v.pay], ['Notes', v.notes]] as const) {
    if (!text.trim()) continue;
    const rows = text.trim().split(/\r?\n/).flatMap(r => pen.wrap(r, R - M, { size: 10 }));
    if (y - 18 - Math.min(rows.length, 3) * 14 < FOOT) { turn(); y -= 24; }
    await put(head, M, y, 10, { bold: true, color: v.color }); y -= 16;
    for (const r of rows) { if (y < FOOT) { turn(); y -= 24; } await put(r, M, y, 10, { color: SOFT }); y -= 14; }
    y -= 12;
  }
  if (pages.length > 1) for (const [i, p] of pages.entries()) { page = p; await put(`${v.number ? v.number + ', page' : 'Page'} ${i + 1} of ${pages.length}`, W / 2, 28, 8, { color: SOFT, align: 'center' }); }
  return doc.save();
}

const num = (n: number) => n.toLocaleString(LOCALE, { maximumFractionDigits: 4 });
/** White or dark letters, whichever reads best on this color. */
function ink(hex: string): string {
  const [r, g, b] = [1, 3, 5].map(i => { const x = parseInt(hex.slice(i, i + 2), 16) / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? INK : '#ffffff';
}
