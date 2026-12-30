/** Reading single spreadsheet cells: numbers and dates as people type them. */
import { MONTH_FIRST } from '../../../lib/locale';

export type Cell = string | number | null;

/** The number in a cell; null when blank, NaN when it isn't a number. Accepts currency signs, "(120)" and "120 CR". */
export function num(v: Cell | undefined): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v ?? '').replace(/[$€£¥₹]|\b(?:usd|eur|gbp|inr)\b|\brs\b\.?/gi, '').replace(/\s/g, '');
  // 1.234,56 and 12,5: a comma before the last one or two digits is a decimal.
  s = /^[(-]?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{1,2}[)-]?$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  if (!s || s === '-') return null;
  const neg = /^\(.*\)$/.test(s) || /-$/.test(s) || /^-/.test(s);
  s = s.replace(/[()]|^-|-$/g, '').replace(/(cr|dr)\.?$/i, '');
  return /^\d*\.?\d+$|^\d+\.$/.test(s) ? (neg ? -1 : 1) * Number(s) : NaN;
}

const MONTHS = 'janfebmaraprmayjunjulaugsepoctnovdec';
const month = (s: string) => { const i = MONTHS.indexOf(s.toLowerCase()); return i >= 0 && i % 3 === 0 ? i / 3 + 1 : 0; };

/** → yyyy-mm-dd; '' when blank; null when unreadable. 03/04/2026 is read the way the person's own country writes it. */
export function date(v: Cell | undefined, monthFirst = MONTH_FIRST): string | null {
  const s = String(v ?? '').trim();
  if (!s) return '';
  let y: number, m: number, d: number, k: RegExpExecArray | null;
  if ((k = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s))) [y, m, d] = [+k[1], +k[2], +k[3]];
  else if ((k = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2,4})(?!\d)/.exec(s))) [d, m, y] = monthFirst ? [+k[2], +k[1], +k[3]] : [+k[1], +k[2], +k[3]];
  else if ((k = /^(\d{1,2})[-/. ]?([a-z]{3})[a-z]*[-/., ]*(\d{2,4})(?!\d)/i.exec(s)) && month(k[2])) [d, m, y] = [+k[1], month(k[2]), +k[3]];
  else if ((k = /^([a-z]{3})[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})(?!\d)/i.exec(s)) && month(k[1])) [d, m, y] = [+k[2], month(k[1]), +k[3]];
  else return null;
  if (y < 100) y += 2000;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return t.toISOString().slice(0, 10);
}

/** A number as people type it: "1,250.50", "1 250", "12,5" (a comma before one or two last digits is a decimal). */
export function readNumber(s: string): number | null {
  let t = s.replace(/[^\d.,()+-]/g, '');
  if (!/\d/.test(t)) return null;
  const dot = t.lastIndexOf('.'), comma = t.lastIndexOf(',');
  if (comma > dot && (dot >= 0 || (/,\d{1,2}$/.test(t) && t.indexOf(',') === comma))) t = t.replace(/\./g, '').replace(',', '.');
  t = t.replace(/,/g, '');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
