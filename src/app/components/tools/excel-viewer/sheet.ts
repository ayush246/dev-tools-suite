/**
 * Excel Viewer & Converter — engine. Reads workbooks with SheetJS entirely in the browser
 * and turns a sheet into CSV / TSV / JSON / Markdown / SQL, or builds a workbook from CSV/JSON text.
 */
import * as XLSX from 'xlsx';
import { detectDelimiter, isNum, parseCsv } from '../csv-to-json/csv-json';
import { pad2 } from '../../../lib/values';
import { csvCell } from '../../../lib/csv';
import { parseJson, toJson } from '../../../lib/json';

export { XLSX };

/** Columns beyond this are not shown or exported (Excel allows 16,384; real data almost never needs that). */
export const MAX_COLS = 500;

export interface SheetView {
  name: string;
  hidden: boolean;
  /** Origin of the used range: row/column numbers of text[0][0] (0-based). */
  r0: number;
  c0: number;
  /** Displayed text of every cell in the used range, exactly as Excel would show it. */
  text: string[][];
  cols: number;
  truncatedCols: boolean;
  ws: XLSX.WorkSheet;
}

export interface Book { wb: XLSX.WorkBook; sheets: SheetView[]; }

export const ACCEPT = '.xlsx,.xlsm,.xlsb,.xls,.ods,.fods,.csv,.tsv,.numbers';
export const isSpreadsheetName = (n: string) => /\.(xlsx|xlsm|xlsb|xls|ods|fods|numbers)$/i.test(n);

export function readBook(data: ArrayBuffer): Book {
  const wb = XLSX.read(data, { type: 'array', dense: true, cellFormula: true, cellNF: true, cellText: true });
  return { wb, sheets: wb.SheetNames.map((name, i) => view(wb, name, i)) };
}

function view(wb: XLSX.WorkBook, name: string, i: number): SheetView {
  const ws = wb.Sheets[name];
  const hidden = !!wb.Workbook?.Sheets?.[i]?.Hidden;
  if (!ws?.['!ref']) return { name, hidden, r0: 0, c0: 0, text: [], cols: 0, truncatedCols: false, ws };
  const range = XLSX.utils.decode_range(ws['!ref']);
  const width = range.e.c - range.s.c + 1;
  const cols = Math.min(width, MAX_COLS);
  const data = (ws['!data'] ?? []) as (XLSX.CellObject | undefined)[][];
  const text: string[][] = [];
  // A sheet can claim to be a million rows long; `data` ends at the last row that holds anything.
  for (let r = range.s.r, end = Math.min(range.e.r, data.length - 1); r <= end; r++) {
    const src = data[r];
    const row = new Array<string>(cols);
    for (let c = 0; c < cols; c++) row[c] = display(src?.[range.s.c + c]);
    text.push(row);
  }
  // Trim trailing empty rows (formatting often stretches the used range far below the data).
  while (text.length && text[text.length - 1].every(v => v === '')) text.pop();
  return { name, hidden, r0: range.s.r, c0: range.s.c, text, cols, truncatedCols: width > MAX_COLS, ws };
}

function display(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.t === 'z') return '';
  if (cell.w != null) return String(cell.w);
  if (cell.v == null) return ''; // e.g. a formula saved without its calculated value
  try { return String(XLSX.utils.format_cell(cell) ?? cell.v); } catch { return String(cell.v); }
}

export function cellAt(s: SheetView, row: number, col: number): XLSX.CellObject | undefined {
  const data = s.ws['!data'] as (XLSX.CellObject | undefined)[][] | undefined;
  return data?.[s.r0 + row]?.[s.c0 + col];
}

export const colName = (c: number) => XLSX.utils.encode_col(c);
export const address = (s: SheetView, row: number, col: number) => XLSX.utils.encode_cell({ r: s.r0 + row, c: s.c0 + col });


/** Excel serial date → ISO text, without going through JS Date (which would shift by the local time zone). */
function serialToIso(v: number): string {
  const p = XLSX.SSF.parse_date_code(v);
  if (!p) return String(v);
  const time = `${pad2(p.H)}:${pad2(p.M)}:${pad2(Math.round(p.S))}`;
  if (v < 1) return time;
  const date = `${p.y}-${pad2(p.m)}-${pad2(p.d)}`;
  return v % 1 === 0 ? date : `${date}T${time}`;
}

/** The cell's value as a typed JSON value: numbers stay numbers, dates become ISO text, empty becomes null. */
export function typed(cell: XLSX.CellObject | undefined): string | number | boolean | null {
  if (!cell || cell.t === 'z' || cell.v == null) return null;
  if (cell.t === 'n' && typeof cell.v === 'number' && cell.z && XLSX.SSF.is_date(String(cell.z))) return serialToIso(cell.v);
  if (cell.t === 'd' && cell.v instanceof Date) return cell.v.toISOString();
  if (cell.t === 'e') return cell.w ?? '#ERROR';
  return cell.v as string | number | boolean;
}

export function cellKind(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.t === 'z' || cell.v == null) return 'empty';
  if (cell.t === 'n' && cell.z && XLSX.SSF.is_date(String(cell.z))) return 'date';
  return ({ n: 'number', s: 'text', b: 'boolean', e: 'error', d: 'date' } as Record<string, string>)[cell.t] ?? cell.t;
}

/** Header names from the first row: blanks become the column letter, duplicates get _2, _3. */
export function headerNames(s: SheetView): string[] {
  const seen = new Map<string, number>();
  return Array.from({ length: s.cols }, (_, c) => {
    const base = (s.text[0]?.[c] ?? '').trim() || colName(s.c0 + c);
    const k = seen.get(base) ?? 0;
    seen.set(base, k + 1);
    return k ? `${base}_${k + 1}` : base;
  });
}

// ── Exports ──────────────────────────────────────────────────

export type ExportFormat = 'csv' | 'tsv' | 'json' | 'md' | 'sql';

export const EXPORTS: { id: ExportFormat; label: string; hint: string; ext: string; mime: string }[] = [
  { id: 'csv', label: 'CSV', hint: 'Values as displayed', ext: 'csv', mime: 'text/csv' },
  { id: 'tsv', label: 'TSV', hint: 'Pastes straight into a spreadsheet', ext: 'tsv', mime: 'text/tab-separated-values' },
  { id: 'json', label: 'JSON', hint: 'Typed values, dates as ISO', ext: 'json', mime: 'application/json' },
  { id: 'md', label: 'Markdown table', hint: 'For tickets, docs and PRs', ext: 'md', mime: 'text/markdown' },
  { id: 'sql', label: 'SQL INSERT', hint: 'Typed values', ext: 'sql', mime: 'application/sql' },
];

const sqlVal = (v: unknown) => v == null ? 'NULL' : typeof v === 'number' ? String(v) : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : `'${String(v).replace(/'/g, "''")}'`;
const sqlIdent = (s: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(s) ? s : `"${s.replace(/"/g, '""')}"`);

/** `rows` are indexes into s.text (already filtered/sorted by the viewer), excluding the header row. */
export function exportSheet(s: SheetView, fmt: ExportFormat, header: boolean, rows: number[]): string {
  const names = header ? headerNames(s) : Array.from({ length: s.cols }, (_, c) => colName(s.c0 + c));
  const typedRow = (r: number) => Array.from({ length: s.cols }, (_, c) => typed(cellAt(s, r, c)));
  switch (fmt) {
    case 'csv': case 'tsv': {
      const d = fmt === 'csv' ? ',' : '\t';
      const lines = rows.map(r => s.text[r].map(v => csvCell(v, d)).join(d));
      if (header) lines.unshift(s.text[0].map(v => csvCell(v, d)).join(d));
      return lines.join('\n');
    }
    case 'json': {
      const data = header
        ? rows.map(r => Object.fromEntries(typedRow(r).map((v, c) => [names[c], v])))
        : rows.map(typedRow);
      return JSON.stringify(data, null, 2);
    }
    case 'md': {
      const esc = (v: string) => v.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
      const head = `| ${names.map(esc).join(' | ')} |`;
      const sep = `| ${names.map(() => '---').join(' | ')} |`;
      return [head, sep, ...rows.map(r => `| ${s.text[r].map(esc).join(' | ')} |`)].join('\n');
    }
    case 'sql': {
      if (!rows.length) return '';
      const table = sqlIdent(s.name.replace(/\W+/g, '_').replace(/^_|_$/g, '').toLowerCase() || 'sheet');
      const head = `INSERT INTO ${table} (${names.map(sqlIdent).join(', ')}) VALUES`;
      const out: string[] = [];
      for (let i = 0; i < rows.length; i += 500) {
        out.push(`${head}\n${rows.slice(i, i + 500).map(r => `  (${typedRow(r).map(sqlVal).join(', ')})`).join(',\n')};`);
      }
      return out.join('\n\n');
    }
  }
}

/** Every sheet as { sheetName: [rows…] } — header row taken as keys when `header` is on. */
export function exportAllJson(book: Book, header: boolean): string {
  const out: Record<string, unknown> = {};
  for (const s of book.sheets) {
    const rows = Array.from({ length: Math.max(0, s.text.length - (header ? 1 : 0)) }, (_, i) => i + (header ? 1 : 0));
    out[s.name] = JSON.parse(exportSheet(s, 'json', header, rows) || '[]');
  }
  return JSON.stringify(out, null, 2);
}

// ── Building a workbook from pasted data ─────────────────────

/**
 * CSV/TSV or JSON → workbook. JSON may be an array of objects, an array of arrays,
 * or { "Sheet name": [...] } for several sheets. Numbers become numeric cells, except
 * codes with leading zeros (postcodes, phone numbers) which stay text.
 */
export function bookFromText(text: string): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const t = text.trim();
  if (/^[[{]/.test(t)) {
    const data = parseJson(t) as object;
    const sheets: [string, unknown][] = Array.isArray(data)
      ? [['Sheet1', data]]
      : Object.values(data).every(v => Array.isArray(v)) ? Object.entries(data) : [['Sheet1', [data]]];
    for (const [name, rows] of sheets) XLSX.utils.book_append_sheet(wb, sheetFromJson(rows as unknown[]), safeSheetName(name));
    return wb;
  }
  const { records } = parseCsv(t, detectDelimiter(t));
  const aoa = records.map(r => r.fields.map(v => (isNum(v) && !/^[+-]?0\d/.test(v) && v.length < 16 ? Number(v) : v)));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Sheet1');
  return wb;
}

/** Lists, objects and numbers too long for a spreadsheet go in as text. */
const cell = (v: unknown) => (v && typeof v === 'object' ? toJson(v) : typeof v === 'bigint' ? String(v) : v);

function sheetFromJson(rows: unknown[]): XLSX.WorkSheet {
  if (rows.every(r => Array.isArray(r))) return XLSX.utils.aoa_to_sheet((rows as unknown[][]).map(r => r.map(cell)));
  const flat = rows.map(r => (r && typeof r === 'object' && !Array.isArray(r)
    ? Object.fromEntries(Object.entries(r).map(([k, v]) => [k, cell(v)]))
    : { value: cell(r) }));
  return XLSX.utils.json_to_sheet(flat);
}

const safeSheetName = (n: string) => n.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet';
