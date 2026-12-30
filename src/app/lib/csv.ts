/** Writing CSV and tab-separated text. (Reading is in the CSV tool's csv-json.ts.) */

export const csvCell = (s: string, sep = ',') => (s.includes(sep) || /["\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** Spreadsheets run cells that start like a formula. An apostrophe stops that; negative numbers are left alone. */
export const noFormula = (s: string) => (/^[=+@\t\r]|^-(?![\d.])/.test(s) ? `'${s}` : s);

export const csvRows = (rows: string[][], sep = ',') => rows.map(r => r.map(c => csvCell(c, sep)).join(sep)).join('\r\n');

/** For reports people open in a spreadsheet, holding text that came from somewhere else. */
export const safeCsv = (rows: string[][]) => csvRows(rows.map(r => r.map(noFormula)));

/** Tab-separated, ready to paste into a spreadsheet. */
export const tsvRows = (rows: string[][]) => rows.map(r => r.map(c => c.replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');
