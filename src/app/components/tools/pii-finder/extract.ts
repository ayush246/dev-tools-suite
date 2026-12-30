/**
 * Turns files into small pieces of text ("segments") that remember where they came from,
 * e.g. a spreadsheet cell (Customers!C14), a Word paragraph or a PDF page. No Angular/DOM —
 * SheetJS is passed in so this runs under Node for tests; PDF text lives in the component.
 */
import { unzipSync, strFromU8 } from 'fflate';
import { decodeEntities } from '../../../lib/entities';
import { cellAddress } from './pii';

export type SourceKind = 'text' | 'sheet' | 'docx' | 'pptx' | 'pdf';

export interface Segment {
  text: string;
  /** Human-readable location: "Customers!C14", "Page 3", "Paragraph 12", "Line 40". */
  where: string;
  /** A label that says what the text is (column header) — helps detectors that need context. */
  context?: string;
  /** Spreadsheet cell, for writing a masked copy. */
  sheet?: string; r?: number; c?: number;
}

export interface Extracted {
  kind: SourceKind;
  segments: Segment[];
  /** Plain-language notes, e.g. hidden sheets or "no text found". */
  notes: string[];
  /** Number of sheets / pages / slides, for the file summary. */
  parts?: string;
}

export function kindOf(name: string): SourceKind | 'pdf' | null {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (['xlsx', 'xlsm', 'xls', 'ods', 'csv', 'tsv'].includes(ext)) return 'sheet';
  if (ext === 'docx' || ext === 'docm') return 'docx';
  if (ext === 'pptx' || ext === 'pptm') return 'pptx';
  if (ext === 'pdf') return 'pdf';
  if (['txt', 'log', 'json', 'jsonl', 'ndjson', 'xml', 'eml', 'html', 'htm', 'md', 'yaml', 'yml', 'ini', 'conf', 'sql', 'vcf'].includes(ext)) return 'text';
  return null;
}

/** Line by line, for plain text / logs / JSON / pasted text. */
export function extractText(text: string, kind: 'text' | 'html' | 'eml' = 'text'): Extracted {
  let t = text;
  if (kind === 'eml') t = decodeQuotedPrintable(t);
  if (kind === 'html' || (kind === 'eml' && /<html[\s>]/i.test(t))) {
    t = t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d|table|ul|ol)>/gi, '\n')
      .replace(/<\/(td|th)>/gi, '\t').replace(/<[^>]+>/g, '');
    t = decodeEntities(t);
  }
  const lines = t.split(/\r?\n/);
  const segments: Segment[] = [];
  lines.forEach((line, i) => { if (line.trim()) segments.push({ text: line, where: `Line ${i + 1}` }); });
  return { kind: 'text', segments, notes: [], parts: `${lines.length.toLocaleString()} lines` };
}

function decodeQuotedPrintable(t: string): string {
  if (!/content-transfer-encoding:\s*quoted-printable/i.test(t)) return t;
  // An accented letter is several codes in a row, so each run is read as a whole.
  return t.replace(/=\r?\n/g, '').replace(/(?:=[0-9A-F]{2})+/gi, run => {
    const b = Uint8Array.from(run.slice(1).split('='), h => parseInt(h, 16));
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('latin1').decode(b); }
  });
}

// ── Spreadsheets (SheetJS passed in) ───────────────────────────────────────

/** Minimal slice of the SheetJS API we use (keeps this file free of a hard import). */
export interface XlsxLike {
  read(data: ArrayBuffer | Uint8Array, opts?: Record<string, unknown>): any;
  utils: { decode_range(r: string): { s: { r: number; c: number }; e: { r: number; c: number } }; encode_cell(c: { r: number; c: number }): string; decode_cell(a: string): { r: number; c: number } };
}

export function extractSheets(XLSX: XlsxLike, data: ArrayBuffer | Uint8Array, wbIn?: any): Extracted & { wb: any } {
  const wb = wbIn ?? XLSX.read(data, { cellText: true, cellDates: false, dense: false });
  const segments: Segment[] = [];
  const notes: string[] = [];
  const hidden: string[] = [];
  wb.SheetNames.forEach((name: string, i: number) => {
    const ws = wb.Sheets[name];
    if (wb.Workbook?.Sheets?.[i]?.Hidden) hidden.push(name);
    if (!ws?.['!ref']) return;
    const rg = XLSX.utils.decode_range(ws['!ref']);
    // Header row = first row with text; used as context for each column.
    const header: string[] = [];
    for (let c = rg.s.c; c <= rg.e.c; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r: rg.s.r, c })];
      header[c] = cell ? String(cell.w ?? cell.v ?? '') : '';
    }
    // Only the cells that exist: a sheet can claim to be a million rows long and hold ten.
    for (const at of Object.keys(ws)) {
      const cell = at[0] === '!' ? null : ws[at];
      if (!cell || cell.v == null || cell.v === '') continue;
      const { r, c } = XLSX.utils.decode_cell(at);
      // Numbers: prefer the raw digits (long IDs) over the formatted "4.11E+15".
      const text = cell.t === 'n' && Number.isInteger(cell.v) && Math.abs(cell.v) >= 1e6 ? String(cell.v) : String(cell.w ?? cell.v);
      segments.push({ text, where: cellAddress(name, r, c), context: r === rg.s.r ? '' : header[c], sheet: name, r, c });
    }
  });
  if (hidden.length) notes.push(`Hidden ${hidden.length === 1 ? 'sheet' : 'sheets'}: ${hidden.join(', ')} — checked too. People often forget what's in them.`);
  const n = wb.SheetNames.length;
  return { kind: 'sheet', segments, notes, parts: `${n} ${n === 1 ? 'sheet' : 'sheets'}`, wb };
}

// ── Word / PowerPoint (ZIP of XML) ─────────────────────────────────────────

/** Paragraphs of a WordprocessingML or DrawingML part. */
export function paragraphs(xml: string, ns: 'w' | 'a'): string[] {
  const re = ns === 'w'
    ? /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>|<\/w:p>/g
    : /<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>|<a:(br)\b[^>]*\/>|<\/a:p>/g;
  const out: string[] = [];
  let cur = '';
  for (const m of xml.matchAll(re)) {
    if (m[1] != null) cur += decodeEntities(m[1]);
    else if (m[2]) cur += m[2] === 'tab' ? '\t' : ' ';
    else { out.push(cur); cur = ''; }
  }
  if (cur) out.push(cur);
  return out;
}

const num = (s: string) => +(s.match(/(\d+)\.xml$/)?.[1] ?? 0);

export function extractDocx(data: Uint8Array): Extracted {
  const files = unzipSync(data, { filter: f => /^word\/(document|header\d*|footer\d*|comments|footnotes|endnotes)\.xml$/.test(f.name) });
  if (!files['word/document.xml']) throw new Error('This doesn\'t look like a Word document.');
  const segments: Segment[] = [];
  const add = (part: string, label: (i: number) => string) => {
    paragraphs(strFromU8(files[part]), 'w').forEach((p, i) => { if (p.trim()) segments.push({ text: p, where: label(i + 1) }); });
  };
  add('word/document.xml', i => `Paragraph ${i}`);
  const ORDER = ['header', 'footer', 'footnotes', 'endnotes', 'comments'];
  const rank = (k: string) => ORDER.findIndex(o => k.startsWith('word/' + o)) * 1000 + num(k);
  for (const k of Object.keys(files).sort((a, b) => rank(a) - rank(b))) {
    const m = k.match(/^word\/(header|footer|comments|footnotes|endnotes)(\d*)\.xml$/);
    if (!m) continue;
    const name = { header: 'Header', footer: 'Footer', comments: 'Comment', footnotes: 'Footnote', endnotes: 'Endnote' }[m[1]]!;
    add(k, i => (m[1] === 'header' || m[1] === 'footer') ? `${name}${m[2] ? ' ' + m[2] : ''}` : `${name} ${i}`);
  }
  const n = paragraphs(strFromU8(files['word/document.xml']), 'w').filter(p => p.trim()).length;
  return { kind: 'docx', segments, notes: [], parts: `${n} ${n === 1 ? 'paragraph' : 'paragraphs'}` };
}

export function extractPptx(data: Uint8Array): Extracted {
  const files = unzipSync(data, { filter: f => /^ppt\/(slides\/slide\d+\.xml|notesSlides\/notesSlide\d+\.xml|notesSlides\/_rels\/notesSlide\d+\.xml\.rels)$/.test(f.name) });
  const slides = Object.keys(files).filter(k => /^ppt\/slides\/slide\d+\.xml$/.test(k)).sort((a, b) => num(a) - num(b));
  if (!slides.length) throw new Error('This doesn\'t look like a PowerPoint file.');
  const segments: Segment[] = [];
  for (const k of slides) for (const p of paragraphs(strFromU8(files[k]), 'a')) if (p.trim()) segments.push({ text: p, where: `Slide ${num(k)}` });
  for (const k of Object.keys(files).filter(k => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(k)).sort((a, b) => num(a) - num(b))) {
    const rels = files[k.replace('notesSlides/', 'notesSlides/_rels/') + '.rels'];
    const slide = rels ? strFromU8(rels).match(/slides\/slide(\d+)\.xml/)?.[1] : String(num(k));
    // Skip the slide-number placeholder text that every notes page has.
    for (const p of paragraphs(strFromU8(files[k]), 'a')) if (p.trim() && !/^\d+$/.test(p.trim())) segments.push({ text: p, where: `Slide ${slide} notes` });
  }
  return { kind: 'pptx', segments, notes: [], parts: `${slides.length} ${slides.length === 1 ? 'slide' : 'slides'}` };
}

// ── Masked copies ───────────────────────────────────────────────────────────

export interface CellMask { sheet: string; r: number; c: number; masked: string }

/**
 * Write masked values into the workbook's cells (formulas are dropped, or Excel would
 * recalculate the real value) and return the file bytes in the original format.
 */
export function maskedWorkbook(XLSX: any, wb: any, cells: CellMask[], name: string): { data: Uint8Array | string; name: string; type: string } {
  for (const m of cells) {
    const ws = wb.Sheets[m.sheet];
    ws[XLSX.utils.encode_cell({ r: m.r, c: m.c })] = { t: 's', v: m.masked };
  }
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name, ext = (dot > 0 ? name.slice(dot + 1) : 'xlsx').toLowerCase();
  if (ext === 'csv' || ext === 'tsv') {
    const text = XLSX.utils.sheet_to_csv(wb.Sheets[wb.SheetNames[0]], { FS: ext === 'tsv' ? '\t' : ',' });
    return { data: text, name: `${base} (masked).${ext}`, type: ext === 'tsv' ? 'text/tab-separated-values' : 'text/csv' };
  }
  const bookType = ext === 'xls' ? 'biff8' : ext === 'ods' ? 'ods' : 'xlsx';
  const outExt = ext === 'xls' ? 'xls' : ext === 'ods' ? 'ods' : 'xlsx';
  return {
    data: new Uint8Array(XLSX.write(wb, { bookType, type: 'array' })), name: `${base} (masked).${outExt}`,
    type: outExt === 'ods' ? 'application/vnd.oasis.opendocument.spreadsheet' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
}
