/** Opening spreadsheets as plain tables, shared by the tools that take an Excel or CSV list. */
import { detectDelimiter, parseCsv } from '../csv-to-json/csv-json';
import { Cell, date, num } from './cell';
import { maxOf } from '../../../lib/values';

export { date, num };
export type { Cell };
export interface Sheet { name: string; grid: Cell[][]; first: number }
export type ColType = 'text' | 'number' | 'date';
/** start = row number (as Excel shows it) of the first data row. */
export interface Table { heads: string[]; rows: Cell[][]; rowNo: number[]; types: ColType[] }

export const ACCEPT = '.xlsx,.xlsm,.xlsb,.xls,.ods,.csv,.tsv,.txt';
export const isBlank = (c: Cell | undefined) => c == null || String(c).trim() === '';
export const text = (c: Cell | undefined) => String(c ?? '').trim();

/** Throws an Error with a message fit to show. */
export async function openSheets(f: File): Promise<Sheet[]> {
  if (/\.(csv|tsv|txt)$/i.test(f.name)) return [sheetFromText(await f.text())];
  const { isSpreadsheetName, readBook, typed, cellAt } = await import('../excel-viewer/sheet');
  if (!isSpreadsheetName(f.name)) throw new Error('Choose an Excel or CSV file.');
  let book;
  try { book = readBook(await f.arrayBuffer()); } catch { throw new Error('This file couldn\'t be read. If it has a password, save a copy without one and try again.'); }
  const out = book.sheets.filter(s => !s.hidden && s.text.length).map(s => ({
    name: s.name, first: s.r0,
    grid: s.text.map((r, i) => r.map((shown, c): Cell => { const v = typed(cellAt(s, i, c)); return typeof v === 'number' || typeof v === 'string' ? v : shown || null; })),
  }));
  if (!out.length) throw new Error('This file has no data in it.');
  return out;
}

export function sheetFromText(t: string): Sheet {
  const clean = t.replace(/^\uFEFF/, '');
  return { name: 'List', first: 0, grid: parseCsv(clean, detectDelimiter(clean)).records.map(r => r.fields) };
}

/** Find the heading row (titles often sit above it), name every column and work out what each holds. */
export function toTable(s: Sheet): Table {
  const g = s.grid, filled = (r: Cell[]) => r.filter(c => !isBlank(c)).length;
  const width = Math.max(0, ...g.slice(0, 200).map(filled));
  let h = g.slice(0, 20).findIndex(r => filled(r) >= Math.max(1, width * 0.6) && r.filter(c => !isBlank(c) && !(typeof c === 'number') && num(c) !== num(c)).length >= filled(r) * 0.7);
  if (h < 0) h = Math.max(0, g.findIndex(r => filled(r) > 0));
  const cols = maxOf(g, r => r.length);
  const seen = new Map<string, number>();
  const heads = Array.from({ length: cols }, (_, c) => {
    const base = text(g[h]?.[c]).replace(/\s+/g, ' ') || `Column ${c + 1}`, n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n > 1 ? `${base} (${n})` : base;
  });
  const rows: Cell[][] = [], rowNo: number[] = [];
  for (let r = h + 1; r < g.length; r++) if (filled(g[r])) { rows.push(g[r]); rowNo.push(r + 1 + s.first); }
  // Leave out columns that have neither a heading nor any data.
  const keep = heads.map((_, c) => !isBlank(g[h]?.[c]) || rows.some(r => !isBlank(r[c])));
  const pick = <T>(a: T[]) => a.filter((_, c) => keep[c]);
  const outRows = rows.map(r => pick(heads.map((_, c) => r[c] ?? null)));
  return { heads: pick(heads), rows: outRows, rowNo, types: pick(heads).map((_, c) => typeOf(outRows, c)) };
}

function typeOf(rows: Cell[][], c: number): ColType {
  let n = 0, nums = 0, dates = 0;
  for (const r of rows.slice(0, 500)) {
    if (isBlank(r[c])) continue;
    n++;
    const v = num(r[c]);
    if (v != null && !Number.isNaN(v)) nums++;
    else if (date(r[c])) dates++;
  }
  return n && nums >= n * 0.8 ? 'number' : n && dates >= n * 0.8 ? 'date' : 'text';
}
