/** Writing Excel files. */
import { saveBlob } from '../../../lib/files';
import type { Cell } from './table';

export type XCell = Cell | { v: number; z?: string; f?: string };
export interface XSheet { name: string; rows: XCell[][]; widths?: number[]; filter?: boolean }
/** Excel serial for an ISO date, as a cell that shows day-month-year. */
export const xDate = (iso: string): XCell => (iso ? { v: Date.parse(iso.slice(0, 10)) / 864e5 + 25569, z: 'dd mmm yyyy' } : null);

export async function saveExcel(sheets: XSheet[], name: string) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(s.rows.map(r => r.map(c => (c && typeof c === 'object' ? { t: 'n', ...c } : c))));
    ws['!cols'] = (s.rows[0] ?? []).map((_, i) => ({ wch: s.widths?.[i] ?? Math.min(40, Math.max(10, ...s.rows.slice(0, 100).map(r => { const c = r[i]; return c == null ? 0 : typeof c === 'object' ? 12 : String(c).length + 2; }))) }));
    if (s.filter && ws['!ref']) ws['!autofilter'] = { ref: ws['!ref'] };
    XLSX.utils.book_append_sheet(wb, ws, s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
  }
  saveBlob(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }), name, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
