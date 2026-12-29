/**
 * Works out rows, columns and paragraphs from the loose pieces of text in a PDF.
 * A PDF only says "draw this text here", so tables are found from the empty gaps between columns.
 * Pure functions, no Angular.
 */
/** y is the baseline, measured from the top of the page. */
export interface Item { s: string; x: number; y: number; w: number; size: number; bold: boolean; italic: boolean }
export interface CellBox { s: string; x0: number; x1: number; items: Item[] }
export interface Line { y: number; size: number; cells: CellBox[] }

export const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

export function toLines(items: Item[]): Line[] {
  const its = items.filter(i => i.s.trim() && i.size > 0).sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: { y: number; size: number; items: Item[] }[] = [];
  for (const it of its) {
    const r = rows.slice(-4).reverse().find(q => Math.abs(q.y - it.y) < 0.45 * Math.min(q.size, it.size) + 0.5);
    if (r) { r.items.push(it); if (it.size > r.size) { r.size = it.size; r.y = it.y; } } else rows.push({ y: it.y, size: it.size, items: [it] });
  }
  return rows.sort((a, b) => a.y - b.y).map(r => {
    const cells: CellBox[] = [];
    for (const it of r.items.sort((a, b) => a.x - b.x)) {
      const last = cells[cells.length - 1], gap = last ? it.x - last.x1 : 0, s = it.s.replace(/\s+/g, ' ');
      if (last && gap < it.size * 0.95) {
        last.s += (gap > it.size * 0.12 && !/\s$/.test(last.s) && !/^\s/.test(s) ? ' ' : '') + s;
        last.x1 = Math.max(last.x1, it.x + it.w); last.items.push(it);
      } else cells.push({ s, x0: it.x, x1: it.x + it.w, items: [it] });
    }
    for (const c of cells) c.s = c.s.trim();
    return { y: r.y, size: r.size, cells };
  });
}

/** Column edges: the vertical strips that no cell touches. Returns the start of each column. */
export function findColumns(lines: Line[]): number[] {
  const counts = lines.map(l => l.cells.length).filter(n => n > 1);
  if (counts.length < 2) return [];
  const typical = median(counts), use = lines.filter(l => l.cells.length >= Math.max(2, typical * 0.5));
  const cells = use.flatMap(l => l.cells), size = median(use.map(l => l.size)), W = Math.ceil(Math.max(...cells.map(c => c.x1))) + 2;
  const gaps = (list: CellBox[], allow: number): [number, number][] => {
    const cover = new Int32Array(W + 1), out: [number, number][] = [];
    for (const c of list) for (let i = Math.max(0, Math.round(c.x0)); i < Math.round(c.x1); i++) cover[i]++;
    let from = -1, seen = false;
    for (let i = 0; i <= W; i++) {
      if (cover[i] > allow) { if (seen && from >= 0 && i - from >= Math.max(2, size * 0.35)) out.push([from, i]); from = -1; seen = true; }
      else if (from < 0) from = i;
    }
    return out;
  };
  // Headings that stretch over several columns would hide the gaps, so they are set aside first.
  const rough = gaps(cells, Math.floor(use.length * 0.1));
  const kept = cells.filter(c => !rough.some(([a, b]) => c.x0 <= a + 0.5 && c.x1 >= b - 0.5));
  const cuts = gaps(kept, 0);
  return cuts.length ? [Math.min(...cells.map(c => c.x0)), ...cuts.map(([a, b]) => (a + b) / 2)] : [];
}

export function toRow(l: Line, cols: number[]): string[] {
  const out = cols.map(() => '');
  for (const c of l.cells) {
    let best = 0, most = -1;
    cols.forEach((a, i) => { const o = Math.min(c.x1, cols[i + 1] ?? Infinity) - Math.max(c.x0, i ? a : -Infinity); if (o > most + 0.5) { most = o; best = i; } });
    // A cell that crosses columns belongs where it starts.
    const start = cols.findIndex((_, i) => c.x0 < (cols[i + 1] ?? Infinity) - 1);
    const spans = c.x1 > (cols[start + 1] ?? Infinity) + 4 && c.x1 > (cols[start + 2] ?? Infinity);
    const at = spans ? start : best;
    out[at] += (out[at] ? ' ' : '') + c.s;
  }
  return out;
}

const NUMBER = /^[-(]?(?:[$€£¥₹]|rs\.?|usd|eur|gbp|inr)?\s?-?(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?\)?-?$/i;
/** Amounts become numbers; codes with leading zeros and very long numbers stay as text. */
export function value(s: string): string | number | null {
  const t = s.trim();
  if (!t) return null;
  if (!NUMBER.test(t)) return t;
  const digits = t.replace(/[^\d.]/g, '');
  if (/^0\d/.test(digits) || digits.replace('.', '').length > 15 || !/[.,]/.test(t) && digits.length > 9) return t;
  const n = Number(digits);
  return /^[-(]|-$|^\D*-/.test(t) ? -n : n;
}

export interface PageTable { rows: string[][]; cols: number }
/** Everything on a page as rows. Text outside the table keeps its own row, so nothing is lost. */
export function pageTable(items: Item[], joinWrapped: boolean): PageTable {
  const lines = toLines(items), cols = findColumns(lines);
  if (cols.length < 2) return { rows: lines.map(l => [l.cells.map(c => c.s).join(' ')]), cols: 1 };
  const rows: string[][] = [];
  let prev: Line | null = null;
  for (const l of lines) {
    const row = toRow(l, cols), last = rows[rows.length - 1], filled = row.filter(Boolean).length;
    // The rest of a long description sits right under it, with the first column empty.
    if (joinWrapped && last && prev && !row[0] && last[0] && filled <= 2 && row.every((v, i) => !v || last[i] && !NUMBER.test(v)) && l.y - prev.y < l.size * 1.6) row.forEach((v, i) => { if (v) last[i] += ' ' + v; });
    else rows.push(row);
    prev = l;
  }
  return { rows, cols: cols.length };
}

/** Pages with the same columns become one sheet, with repeated headings removed. */
export function joinPages(pages: PageTable[], together: boolean): { from: number; to: number; rows: string[][] }[] {
  const out: { from: number; to: number; rows: string[][]; cols: number; head: string }[] = [];
  pages.forEach((p, i) => {
    if (!p.rows.length) return;
    const last = out[out.length - 1];
    if (together && last && last.cols === p.cols) {
      const heads = new Set(last.rows.slice(0, 12).filter(r => r.filter(Boolean).length > 1 && !r.some(v => NUMBER.test(v))).map(r => r.join('|')));
      last.rows.push(...p.rows.filter((r, k) => k > 12 || !heads.has(r.join('|')))); last.to = i + 1;
    } else out.push({ from: i + 1, to: i + 1, rows: [...p.rows], cols: p.cols, head: '' });
  });
  return out;
}

// ── For Word ───────────────────────────────────────────────────────────────

export interface Run { s: string; bold: boolean; italic: boolean }
export type Block = { kind: 'para'; runs: Run[]; size: number; heading: 0 | 1 | 2; center: boolean; bullet: boolean } | { kind: 'table'; rows: string[][] };

const runsOf = (items: Item[]): Run[] => {
  const out: Run[] = [];
  let end = -1;
  for (const it of items) {
    const last = out[out.length - 1], space = end >= 0 && it.x - end > it.size * 0.12 && last && !/\s$/.test(last.s) && !/^\s/.test(it.s) ? ' ' : '', s = it.s.replace(/\s+/g, ' ');
    if (last && last.bold === it.bold && last.italic === it.italic) last.s += space + s; else { if (last) last.s += space; out.push({ s, bold: it.bold, italic: it.italic }); }
    end = it.x + it.w;
  }
  return out;
};
const BULLET = /^\s*[•●▪◦‣■·–]\s*/;

export function toBlocks(items: Item[], pageWidth: number, body: number): Block[] {
  const lines = toLines(items), out: Block[] = [];
  const left = Math.min(...lines.map(l => l.cells[0].x0)), right = Math.max(...lines.map(l => l.cells[l.cells.length - 1].x1));
  const para = (ls: Line[]) => {
    let prev: Line | null = null, cur: (Block & { kind: 'para' }) | null = null;
    for (const l of ls) {
      const its = l.cells.flatMap(c => c.items), first = l.cells[0], end = l.cells[l.cells.length - 1].x1, all = runsOf(its), bold = its.every(i => i.bold), words = all.map(r => r.s).join('');
      const heading = l.size > body * 1.5 ? 1 : l.size > body * 1.15 || bold && words.length < 80 && !/[.,:;]$/.test(words) ? 2 : 0;
      const bullet = BULLET.test(words), center = Math.abs((first.x0 + end) / 2 - pageWidth / 2) < 8 && first.x0 - left > 30 && right - end > 30;
      const wasFull = prev && prev.cells[prev.cells.length - 1].x1 > right - Math.max(60, (right - left) * 0.18);
      const joins = cur && prev && !bullet && cur.heading === heading && Math.abs(prev.size - l.size) < 0.6 && l.y - prev.y < l.size * 1.75 && (wasFull && !(first.x0 > left + 14 && !cur.bullet && prev.cells[0].x0 < first.x0 - 8) || cur.center && center && heading);
      if (joins) {
        const last = cur!.runs[cur!.runs.length - 1];
        if (/\p{Ll}-$/u.test(last.s) && /^\p{Ll}/u.test(all[0].s)) last.s = last.s.slice(0, -1); else last.s += ' ';
        for (const r of all) { const q = cur!.runs[cur!.runs.length - 1]; if (q.bold === r.bold && q.italic === r.italic) q.s += r.s; else cur!.runs.push(r); }
      } else { if (bullet) all[0].s = all[0].s.replace(BULLET, ''); out.push(cur = { kind: 'para', runs: all, size: l.size, heading, center, bullet }); }
      prev = l;
    }
  };
  for (let i = 0; i < lines.length;) {
    let j = i;
    while (j < lines.length && (lines[j].cells.length > 1 || j > i && lines[j + 1]?.cells.length > 1 && lines[j].y - lines[j - 1].y < lines[j].size * 2.5) && (j === i || lines[j].y - lines[j - 1].y < lines[j].size * 4)) j++;
    const part = lines.slice(i, j), cols = part.length >= 2 ? findColumns(part) : [];
    if (cols.length >= 2) {
      const rows = part.map(l => toRow(l, cols));
      // Two wide columns of running text are a page layout, not a table: read one, then the other.
      const long = cols.map((_, c) => median(rows.map(r => r[c].length).filter(Boolean)));
      if (cols.length === 2 && part.length > 5 && long.every(n => n > 28)) {
        for (const c of [0, 1]) para(part.map(l => ({ ...l, cells: l.cells.filter(b => (b.x0 >= cols[1] - 1 ? 1 : 0) === c) })).filter(l => l.cells.length));
      } else out.push({ kind: 'table', rows });
      i = j;
    } else { const to = Math.max(j, i + 1); let k = to; while (k < lines.length && lines[k].cells.length < 2) k++; para(lines.slice(i, k)); i = k; }
  }
  return out.filter(b => b.kind === 'table' || b.runs.some(r => r.s.trim()));
}

const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** The parts of a .docx file (a ZIP of XML). */
export function docx(pages: Block[][], width: number, height: number): Record<string, string> {
  const run = (r: Run, extra = '') => `<w:r><w:rPr>${r.bold ? '<w:b/>' : ''}${r.italic ? '<w:i/>' : ''}${extra}</w:rPr><w:t xml:space="preserve">${esc(r.s)}</w:t></w:r>`;
  const line = '<w:top w:val="single" w:sz="4" w:color="BFBFBF"/><w:left w:val="single" w:sz="4" w:color="BFBFBF"/><w:bottom w:val="single" w:sz="4" w:color="BFBFBF"/><w:right w:val="single" w:sz="4" w:color="BFBFBF"/><w:insideH w:val="single" w:sz="4" w:color="BFBFBF"/><w:insideV w:val="single" w:sz="4" w:color="BFBFBF"/>';
  const W = Math.round(width * 20), H = Math.round(height * 20), inner = W - 2000;
  const block = (b: Block) => {
    if (b.kind === 'table') {
      const n = b.rows[0].length, size = b.rows[0].map((_, c) => Math.max(4, Math.min(40, ...[Math.max(...b.rows.map(r => r[c].length))]))), sum = size.reduce((a, c) => a + c, 0), ws = size.map(s => Math.floor((s / sum) * inner));
      return `<w:tbl><w:tblPr><w:tblW w:w="${inner}" w:type="dxa"/><w:tblBorders>${line}</w:tblBorders><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${ws.map(w => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${b.rows.map(r => `<w:tr>${r.map((s, c) => `<w:tc><w:tcPr><w:tcW w:w="${ws[c]}" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:after="0"/>${NUMBER.test(s) && n > 1 ? '<w:jc w:val="right"/>' : ''}</w:pPr>${run({ s, bold: false, italic: false }, '<w:sz w:val="18"/>')}</w:p></w:tc>`).join('')}</w:tr>`).join('')}</w:tbl><w:p/>`;
    }
    const style = b.heading ? `<w:pStyle w:val="Heading${b.heading}"/>` : b.bullet ? '<w:pStyle w:val="Bullet"/>' : '';
    return `<w:p><w:pPr>${style}${b.center ? '<w:jc w:val="center"/>' : ''}</w:pPr>${b.bullet ? '<w:r><w:t>•</w:t></w:r><w:r><w:tab/></w:r>' : ''}${b.runs.map(r => run(b.heading ? { ...r, bold: false } : r, b.heading ? '' : `<w:sz w:val="${Math.round(Math.max(6, Math.min(40, b.size)) * 2)}"/>`)).join('')}</w:p>`;
  };
  const body = pages.map((p, i) => (i ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : '') + p.map(block).join('')).join('');
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
  const head = (n: number, sz: number) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${sz}"/></w:rPr></w:style>`;
  return {
    '[Content_Types].xml': `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${CT}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${CT}.styles+xml"/></Types>`,
    '_rels/.rels': `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/></Relationships>`,
    'word/styles.xml': `${X}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Mangal"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${head(1, 36)}${head(2, 26)}<w:style w:type="paragraph" w:styleId="Bullet"><w:name w:val="Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:tabs><w:tab w:val="left" w:pos="360"/></w:tabs><w:ind w:left="360" w:hanging="360"/></w:pPr></w:style></w:styles>`,
    'word/document.xml': `${X}<w:document ${NS}><w:body>${body}<w:sectPr><w:pgSz w:w="${W}" w:h="${H}"${W > H ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:header="500" w:footer="500" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  };
}
