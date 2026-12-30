import {
  PDFDocument, PDFFont, PDFPage, PDFName, StandardFonts, rgb, degrees, BlendMode, LineCapStyle,
  PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown, PDFOptionList,
} from 'pdf-lib';
import { AnnotationMode } from 'pdfjs-dist';
import { FontFace, LINE, Mark, PageItem, Source, TextMark, lineOffsets, total } from './pdf-model';
import { jpegOrientation, loadImage, toJpeg } from '../shared/load-image';

/** A form value the user typed, keyed by source + fully-qualified field name. */
export interface FormValue { src: string; name: string; value: string | boolean }

/** burnErase: erased areas are burned into a page image, so what was under them is gone from the file. */
export interface SaveOptions { keepForm: boolean; stripMeta: boolean; burnErase?: boolean }

export interface Plan {
  hasForm: boolean;
  /** Saving in place keeps form fields fillable; otherwise the file is rebuilt from scratch. */
  canKeepForm: boolean;
  why: string;
  rasterPages: number;
  /** Erase boxes on the pages being saved. */
  erased: number;
}

/** Pages that must be saved as images: redactions always, erased areas when asked. */
const rasterSet = (marks: Mark[], burnErase: boolean) =>
  new Set(marks.filter(m => m.kind === 'redact' || (burnErase && m.kind === 'erase')).map(m => m.page));

export function plan(sources: Map<string, Source>, pages: PageItem[], marks: Mark[], burnErase = false): Plan {
  const used = [...new Set(pages.map(p => p.src))];
  const hasForm = used.some(s => sources.get(s)?.hasForm);
  const raster = rasterSet(marks, burnErase);
  const rasterPages = pages.filter(p => raster.has(p.id)).length;
  const ids = new Set(pages.map(p => p.id));
  const erased = marks.filter(m => m.kind === 'erase' && ids.has(m.page)).length;
  let why = '';
  if (used.length > 1) why = 'files were combined';
  else if (rasterPages) why = 'some pages are saved as images';
  else if (used.length === 1 && (pages.length !== sources.get(used[0])!.doc.numPages || pages.some((p, i) => p.index !== i))) why = 'pages were removed or reordered';
  return { hasForm, canKeepForm: hasForm && !why, why, rasterPages, erased };
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const hex = (c: string) => rgb(parseInt(c.slice(1, 3), 16) / 255, parseInt(c.slice(3, 5), 16) / 255, parseInt(c.slice(5, 7), 16) / 255);

/** The standard fonts only cover WinAnsi; swap what they can't write. */
function cleaner(font: PDFFont, notes: Set<string>) {
  const ok = new Set(font.getCharacterSet());
  return (s: string) => {
    let out = '';
    for (const ch of s.replace(/₹\s?/g, 'Rs. ')) {
      const cp = ch.codePointAt(0)!;
      if (ch === '\n' || ok.has(cp)) out += ch;
      else { out += '?'; notes.add(`"${ch}" can't be written with the built-in font and was saved as "?".`); }
    }
    return out;
  };
}

function fillForm(doc: PDFDocument, src: string, values: FormValue[], clean: (s: string) => string, notes: Set<string>) {
  const form = doc.getForm();
  for (const v of values) {
    if (v.src !== src) continue;
    const f = form.getFieldMaybe(v.name);
    if (!f) continue;
    try {
      if (f instanceof PDFTextField) f.setText(String(v.value) ? clean(String(v.value)) : undefined);
      else if (f instanceof PDFCheckBox) v.value ? f.check() : f.uncheck();
      else if ((f instanceof PDFRadioGroup || f instanceof PDFDropdown || f instanceof PDFOptionList) && v.value) f.select(String(v.value));
    } catch {
      notes.add(`Couldn't fill the field "${v.name}".`);
    }
  }
}

// The 14 standard fonts need no embedding of font files and cover what "Edit text" can match.
const STD: Record<string, StandardFonts> = {
  sans: StandardFonts.Helvetica, 'sans-b': StandardFonts.HelveticaBold,
  'sans-i': StandardFonts.HelveticaOblique, 'sans-bi': StandardFonts.HelveticaBoldOblique,
  serif: StandardFonts.TimesRoman, 'serif-b': StandardFonts.TimesRomanBold,
  'serif-i': StandardFonts.TimesRomanItalic, 'serif-bi': StandardFonts.TimesRomanBoldItalic,
  mono: StandardFonts.Courier, 'mono-b': StandardFonts.CourierBold,
  'mono-i': StandardFonts.CourierOblique, 'mono-bi': StandardFonts.CourierBoldOblique,
};
const faceKey = (m: { font?: FontFace; bold?: boolean; italic?: boolean }) =>
  `${m.font ?? 'sans'}${m.bold || m.italic ? '-' : ''}${m.bold ? 'b' : ''}${m.italic ? 'i' : ''}`;
type Fonts = (m: TextMark) => PDFFont;

async function embedFonts(doc: PDFDocument, marks: Mark[]): Promise<{ fonts: Fonts; base: PDFFont }> {
  const map = new Map<string, PDFFont>();
  const keys = new Set(['sans', ...marks.filter((m): m is TextMark => m.kind === 'text').map(faceKey)]);
  for (const k of keys) map.set(k, await doc.embedFont(STD[k]));
  return { fonts: m => map.get(faceKey(m))!, base: map.get('sans')! };
}

/** Line by line, so each line can be aligned and underlined. Offsets are in the mark's rotated frame. */
function drawTextMark(page: PDFPage, m: TextMark, font: PDFFont, clean: (s: string) => string) {
  const lines = m.text.split('\n').map(clean);
  const width = (l: string) => font.widthOfTextAtSize(l, m.size);
  const offs = lineOffsets(m, width);
  const r = (m.rot * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const at = (dx: number, dy: number) => ({ x: m.x + dx * c - dy * s, y: m.y + dx * s + dy * c });
  const color = hex(m.color);
  lines.forEach((l, i) => {
    const dy = -i * m.size * LINE;
    if (l) page.drawText(l, { ...at(offs[i], dy), size: m.size, font, color, rotate: degrees(m.rot) });
    if (m.underline && l.trim()) {
      const uy = dy - m.size * 0.12;
      page.drawLine({ start: at(offs[i], uy), end: at(offs[i] + width(l), uy), thickness: Math.max(0.5, m.size * 0.06), color });
    }
  });
}

function drawMarks(page: PDFPage, marks: Mark[], fonts: Fonts, clean: (s: string) => string) {
  for (const m of marks) {
    if (m.kind === 'highlight') page.drawRectangle({ x: m.x, y: m.y, width: m.w, height: m.h, color: hex(m.color), opacity: 0.45, blendMode: BlendMode.Multiply });
    else if (m.kind === 'redact') page.drawRectangle({ x: m.x, y: m.y, width: m.w, height: m.h, color: rgb(0, 0, 0) });
    else if (m.kind === 'erase') page.drawRectangle({ x: m.x, y: m.y, width: m.w, height: m.h, color: hex(m.color) });
    else if (m.kind === 'text') {
      if (!m.text.trim()) continue;
      drawTextMark(page, m, fonts(m), clean);
    } else if (m.kind === 'ink') {
      for (const s of m.strokes) {
        if (s.length < 2) continue;
        const pts = s.length === 2 ? [...s, s[0] + 0.1, s[1]] : s;
        let d = `M ${pts[0]} ${-pts[1]}`;
        for (let i = 2; i < pts.length; i += 2) d += ` L ${pts[i]} ${-pts[i + 1]}`;
        page.drawSvgPath(d, { x: 0, y: 0, borderColor: hex(m.color), borderWidth: m.width, borderLineCap: LineCapStyle.Round });
      }
    }
  }
}

/** Render a page to a JPEG with redaction (and, when asked, erase) boxes burned in; what was underneath is gone. */
async function rasterize(src: Source, item: PageItem, marks: Mark[], burnErase: boolean): Promise<Uint8Array> {
  const page = await src.doc.getPage(item.index + 1);
  const v1 = page.getViewport({ scale: 1, rotation: 0 });
  const scale = Math.min(2.5, 4000 / Math.max(v1.width, v1.height));
  const vp = page.getViewport({ scale, rotation: 0 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp, annotationMode: AnnotationMode.ENABLE_STORAGE, intent: 'print' }).promise;
  for (const m of marks) {
    if (m.kind !== 'redact' && !(burnErase && m.kind === 'erase')) continue;
    ctx.fillStyle = m.kind === 'redact' ? '#000' : m.color;
    const [a, b, c, d] = vp.convertToViewportRectangle([m.x, m.y, m.x + m.w, m.y + m.h]);
    ctx.fillRect(Math.min(a, c) - 1, Math.min(b, d) - 1, Math.abs(c - a) + 2, Math.abs(d - b) + 2);
  }
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('Could not render page'))), 'image/jpeg', 0.9));
  canvas.width = canvas.height = 0;
  return new Uint8Array(await blob.arrayBuffer());
}

function stripMetadata(doc: PDFDocument) {
  (doc.context.trailerInfo as { Info?: unknown }).Info = undefined;
  doc.catalog.delete(PDFName.of('Metadata'));
}

// ── Build ────────────────────────────────────────────────────────────────────

export async function buildPdf(
  sources: Map<string, Source>, pages: PageItem[], marks: Mark[], form: FormValue[], opts: SaveOptions,
  progress?: (done: number, total: number) => void,
): Promise<{ bytes: Uint8Array; notes: string[] }> {
  const notes = new Set<string>();
  const byPage = new Map<string, Mark[]>();
  for (const m of marks) (byPage.get(m.page) ?? byPage.set(m.page, []).get(m.page)!).push(m);
  const burn = !!opts.burnErase;
  const p = plan(sources, pages, marks, burn);

  // In place: one file, original page order, nothing redacted → form stays fillable.
  if (opts.keepForm && p.canKeepForm) {
    const src = sources.get(pages[0].src)!;
    const doc = await PDFDocument.load(src.bytes, { updateMetadata: false });
    const { fonts, base } = await embedFonts(doc, marks);
    const clean = cleaner(base, notes);
    fillForm(doc, src.id, form, clean, notes);
    const all = doc.getPages();
    pages.forEach((item, i) => {
      drawMarks(all[i], byPage.get(item.id) ?? [], fonts, clean);
      all[i].setRotation(degrees(total(item)));
    });
    if (opts.stripMeta) stripMetadata(doc);
    return { bytes: await doc.save(), notes: [...notes] };
  }

  // Fresh file: only what is on the pages you kept is copied — deleted pages and
  // anything under a redaction can't linger in the file.
  const out = await PDFDocument.create({ updateMetadata: false });
  const { fonts, base } = await embedFonts(out, marks);
  const clean = cleaner(base, notes);
  const rasterIds = rasterSet(marks, burn);
  const raster = (item: PageItem) => rasterIds.has(item.id);

  const copied = new Map<string, PDFPage>();
  for (const sid of new Set(pages.map(x => x.src))) {
    const src = sources.get(sid)!;
    const want = pages.filter(x => x.src === sid && !raster(x)).map(x => x.index);
    if (!want.length) continue;
    const lib = await PDFDocument.load(src.bytes, { updateMetadata: false });
    if (lib.getForm().getFields().length) {
      fillForm(lib, sid, form, clean, notes);
      lib.getForm().flatten();
      notes.add(p.why ? `Form fields were flattened into the page because ${p.why}.` : 'Form fields were flattened into the page.');
    }
    if (!opts.stripMeta && sid === pages[0].src) {
      const t = lib.getTitle(), a = lib.getAuthor();
      if (t) out.setTitle(t);
      if (a) out.setAuthor(a);
    }
    const got = await out.copyPages(lib, want);
    want.forEach((idx, k) => copied.set(`${sid}:${idx}`, got[k]));
  }

  let done = 0;
  for (const item of pages) {
    let page: PDFPage;
    if (raster(item)) {
      const src = sources.get(item.src)!;
      const mine = byPage.get(item.id) ?? [];
      const jpg = await out.embedJpg(await rasterize(src, item, mine, burn));
      const [x0, y0, x1, y1] = item.view;
      page = out.addPage([x1 - x0, y1 - y0]);
      page.setMediaBox(x0, y0, x1 - x0, y1 - y0);
      page.drawImage(jpg, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
      if (mine.some(m => m.kind === 'redact')) notes.add('Pages with redactions are saved as images, so the text under the black boxes is really gone (those pages can no longer be searched or selected).');
      else notes.add('Pages with erased areas are saved as images, so what you erased is really gone (those pages can no longer be searched or selected).');
    } else {
      page = out.addPage(copied.get(`${item.src}:${item.index}`)!);
    }
    // Burned-in boxes are already in the page image; everything else is drawn on top.
    drawMarks(page, (byPage.get(item.id) ?? []).filter(m => !raster(item) || (m.kind !== 'redact' && m.kind !== 'erase')), fonts, clean);
    page.setRotation(degrees(total(item)));
    progress?.(++done, pages.length);
  }
  return { bytes: await out.save(), notes: [...notes] };
}

// ── Inputs: images become pages; a synthetic sample ─────────────────────────

export async function imageToPdf(file: File): Promise<Uint8Array> {
  const bmp = await loadImage(file);
  const doc = await PDFDocument.create();
  let w = bmp.width * 0.75, h = bmp.height * 0.75; // 96 dpi → points
  const max = w > h ? [842, 595] : [595, 842];
  const k = Math.min(1, max[0] / w, max[1] / h);
  w *= k; h *= k;
  const bytes = new Uint8Array(await file.arrayBuffer());
  let img;
  // The type comes from the file's name, so a wrongly named picture falls through and is saved again below.
  if (file.type === 'image/png') img = await doc.embedPng(bytes).catch(() => null);
  // A PDF ignores the turn a phone writes into its photos, so those are drawn upright first.
  else if (file.type === 'image/jpeg' && jpegOrientation(bytes) === 1) img = await doc.embedJpg(bytes).catch(() => null);
  img ??= await doc.embedJpg(new Uint8Array(await (await toJpeg(bmp, 0.92)).arrayBuffer()));
  bmp.close();
  doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
  return doc.save();
}

/** Two synthetic pages: an order confirmation and a fillable return form. */
export async function samplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Sample order confirmation');
  const f = await doc.embedFont(StandardFonts.Helvetica);
  const b = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.12, 0.12, 0.14), muted = rgb(0.42, 0.42, 0.46), line = rgb(0.85, 0.85, 0.87);

  const p1 = doc.addPage([595, 842]);
  p1.drawRectangle({ x: 0, y: 782, width: 595, height: 60, color: rgb(0.13, 0.16, 0.22) });
  p1.drawText('Sample Store', { x: 48, y: 806, size: 18, font: b, color: rgb(1, 1, 1) });
  p1.drawText('Order confirmation', { x: 48, y: 730, size: 22, font: b, color: ink });
  p1.drawText('Order ORD-24017 · issued 22 Dec 2026', { x: 48, y: 708, size: 11, font: f, color: muted });
  const rows: [string, string][] = [
    ['Customer', 'Alex Sample'], ['Email', 'alex@example.com'], ['Phone', '+1 202 555 0143'],
    ['Ordered', '22 Dec 2026, 14:00'], ['Delivery', '27 Dec 2026, by 18:00'], ['Items', 'Wireless headphones × 3'],
  ];
  rows.forEach(([k, v], i) => {
    const y = 660 - i * 26;
    p1.drawText(k, { x: 48, y, size: 11, font: f, color: muted });
    p1.drawText(v, { x: 170, y, size: 11, font: f, color: ink });
  });
  p1.drawText('Payment', { x: 48, y: 480, size: 14, font: b, color: ink });
  const charges: [string, string][] = [['Wireless headphones, 3 × $68.00', '$204.00'], ['Tax 12%', '$24.48'], ['Total paid (card ending 4242)', '$228.48']];
  charges.forEach(([k, v], i) => {
    const y = 450 - i * 28;
    p1.drawLine({ start: { x: 48, y: y + 18 }, end: { x: 547, y: y + 18 }, thickness: 0.6, color: line });
    p1.drawText(k, { x: 48, y, size: 11, font: i === 2 ? b : f, color: ink });
    p1.drawText(v, { x: 547 - b.widthOfTextAtSize(v, 11), y, size: 11, font: i === 2 ? b : f, color: ink });
  });
  p1.drawText('Questions? Write to help@example.org or call +1 202 555 0178.', { x: 48, y: 120, size: 10, font: f, color: muted });
  p1.drawText('This is sample data for trying out the PDF Editor.', { x: 48, y: 104, size: 10, font: f, color: muted });

  const p2 = doc.addPage([595, 842]);
  p2.drawText('Return request form', { x: 48, y: 780, size: 22, font: b, color: ink });
  p2.drawText('Please fill in and sign. Fields can be typed into directly.', { x: 48, y: 758, size: 11, font: f, color: muted });
  const form = doc.getForm();
  const field = (label: string, name: string, y: number, value = '') => {
    p2.drawText(label, { x: 48, y: y + 26, size: 10, font: f, color: muted });
    const t = form.createTextField(name);
    if (value) t.setText(value);
    t.addToPage(p2, { x: 48, y, width: 320, height: 22, font: f, borderColor: line, backgroundColor: rgb(0.97, 0.97, 0.98) });
  };
  field('Full name', 'customer.name', 690);
  field('Order number', 'customer.order', 636, 'ORD-24017');
  field('Date received', 'customer.received', 582, '24-12-2026');
  p2.drawText('Reason for return', { x: 48, y: 554, size: 10, font: f, color: muted });
  const id = form.createDropdown('customer.reason');
  id.addOptions(['Damaged', 'Wrong item', 'Changed my mind']);
  id.addToPage(p2, { x: 48, y: 528, width: 200, height: 22, font: f, borderColor: line });
  const agree = form.createCheckBox('customer.agree');
  agree.addToPage(p2, { x: 48, y: 480, width: 14, height: 14, borderColor: muted });
  p2.drawText('I have read and agree to the returns policy.', { x: 70, y: 483, size: 11, font: f, color: ink });
  p2.drawLine({ start: { x: 48, y: 380 }, end: { x: 300, y: 380 }, thickness: 0.8, color: muted });
  p2.drawText('Customer signature', { x: 48, y: 364, size: 10, font: f, color: muted });
  return doc.save();
}
