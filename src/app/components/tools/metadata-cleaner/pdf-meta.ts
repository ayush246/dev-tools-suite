/**
 * PDF hidden details: document info (author, software, dates), XMP metadata, comments and
 * markup, attached files. Cleaning rewrites the PDF and then drops every object that is no
 * longer reachable, so removed details don't linger as orphans (pdf-lib saves all objects).
 */
import type { PDFArray as PDFArrayT, PDFDict as PDFDictT, PDFDocument as PDFDocumentT, PDFObject, PDFRef as PDFRefT } from 'pdf-lib';
import { CleanOptions, MetaField, MetaReport } from './meta-types';

type PdfLib = typeof import('pdf-lib');
const lib = (): Promise<PdfLib> => import('pdf-lib');

/** Annotation types that are people's notes and markup (removed); links and form fields stay. */
const MARKUP = new Set(['Text', 'FreeText', 'Highlight', 'Underline', 'StrikeOut', 'Squiggly', 'Ink', 'Popup', 'Stamp', 'Caret', 'Line', 'Square', 'Circle', 'Polygon', 'PolyLine', 'Sound', 'FileAttachment', 'Redact']);

const INFO_LABEL: Record<string, [string, MetaField['risk'], boolean?]> = {
  Author: ['Author', 'high'], Creator: ['Made with', 'normal'], Producer: ['Converted with', 'normal'], Title: ['Title', 'high'],
  Subject: ['Subject', 'high'], Keywords: ['Keywords', 'high'], CreationDate: ['Created', 'normal'], ModDate: ['Last changed', 'normal'],
};

async function load(bytes: Uint8Array): Promise<{ L: PdfLib; doc: PDFDocumentT }> {
  const L = await lib();
  const doc = await L.PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
  return { L, doc };
}

function str(L: PdfLib, o: PDFObject | undefined): string {
  if (!o) return '';
  if (o instanceof L.PDFString || o instanceof L.PDFHexString) {
    const t = o.decodeText();
    const d = t.match(/^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?/);
    return d ? `${d[1]}-${d[2] ?? '01'}-${d[3] ?? '01'}${d[4] ? ` ${d[4]}:${d[5] ?? '00'}` : ''}` : t.trim();
  }
  if (o instanceof L.PDFName) return o.decodeText();
  return o.toString();
}

function infoDict(L: PdfLib, doc: PDFDocumentT) {
  const ref = doc.context.trailerInfo.Info;
  const d = ref ? doc.context.lookup(ref) : undefined;
  return d instanceof L.PDFDict ? d : undefined;
}

function annots(L: PdfLib, doc: PDFDocumentT) {
  const out: { page: number; arr: PDFArrayT; i: number; type: string; dict: PDFDictT }[] = [];
  doc.getPages().forEach((p, pi) => {
    const arr = p.node.lookup(L.PDFName.of('Annots'));
    if (!(arr instanceof L.PDFArray)) return;
    for (let i = 0; i < arr.size(); i++) {
      const a = arr.lookup(i);
      if (a instanceof L.PDFDict) out.push({ page: pi + 1, arr, i, type: str(L, a.get(L.PDFName.of('Subtype'))), dict: a });
    }
  });
  return out;
}

function embeddedNames(L: PdfLib, doc: PDFDocumentT): string[] {
  const names = doc.catalog.lookup(L.PDFName.of('Names'));
  if (!(names instanceof L.PDFDict)) return [];
  const ef = names.lookup(L.PDFName.of('EmbeddedFiles'));
  const out: string[] = [];
  const walk = (node: unknown, depth = 0) => {
    if (!(node instanceof L.PDFDict) || depth > 20) return;
    const arr = node.lookup(L.PDFName.of('Names'));
    if (arr instanceof L.PDFArray) for (let i = 0; i < arr.size(); i += 2) out.push(str(L, arr.lookup(i)));
    const kids = node.lookup(L.PDFName.of('Kids'));
    if (kids instanceof L.PDFArray) for (let i = 0; i < kids.size(); i++) walk(kids.lookup(i), depth + 1);
  };
  walk(ef);
  return out;
}

export async function reportPdf(bytes: Uint8Array): Promise<MetaReport> {
  const r: MetaReport = { kind: 'pdf', fields: [], notes: ['Black boxes drawn over text don\'t remove the text underneath — anyone can copy it out. To hide text for real, use Redact in the PDF Editor.'], cleanable: true };
  let L: PdfLib, doc: PDFDocumentT;
  try { ({ L, doc } = await load(bytes)); } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    return { ...r, cleanable: false, reason: /encrypt/i.test(msg) ? 'This PDF is password-protected or encrypted, so it can\'t be cleaned here.' : 'This PDF couldn\'t be read. It may be damaged.' };
  }
  if (doc.isEncrypted) return { ...r, cleanable: false, reason: 'This PDF is password-protected or encrypted, so it can\'t be cleaned here.' };
  const info = infoDict(L, doc);
  if (info) {
    for (const [k, v] of info.entries()) {
      const key = k.decodeText();
      const val = str(L, doc.context.lookup(v) ?? v);
      if (!val) continue;
      const [label, risk] = INFO_LABEL[key] ?? [`Extra detail “${key}”`, 'high' as const];
      r.fields.push({ label, value: val.slice(0, 300), risk });
    }
  }
  if (doc.catalog.get(L.PDFName.of('Metadata'))) r.fields.push({ label: 'Second copy of the details', value: 'present', risk: 'normal', note: 'Often repeats the author and editing software. Technical name: XMP.' });
  const pieceInfo = doc.catalog.get(L.PDFName.of('PieceInfo')) || doc.getPages().some(p => p.node.get(L.PDFName.of('PieceInfo')));
  if (pieceInfo) r.fields.push({ label: 'Editing program data', value: 'present', risk: 'normal', note: 'Private data saved by the program that made the PDF.' });
  const a = annots(L, doc);
  const markup = a.filter(x => MARKUP.has(x.type) && x.type !== 'Popup');
  if (markup.length) {
    const who = [...new Set(markup.map(x => str(L, x.dict.lookup(L.PDFName.of('T')))).filter(Boolean))];
    const pages = [...new Set(markup.map(x => x.page))];
    r.fields.push({ label: `Comments and markup (${markup.length})`, value: `${who.length ? 'by ' + who.join(', ') + ' · ' : ''}page${pages.length === 1 ? '' : 's'} ${pages.slice(0, 8).join(', ')}${pages.length > 8 ? '…' : ''}`, risk: 'high', note: 'Sticky notes, highlights and drawings, with the name of whoever added them.' });
  }
  const links = a.filter(x => x.type === 'Link').length;
  if (links) r.fields.push({ label: 'Links', value: String(links), risk: 'normal', keep: true, note: 'Kept: links are part of the document.' });
  const files = embeddedNames(L, doc);
  if (files.length) r.fields.push({ label: `Attached files (${files.length})`, value: files.slice(0, 8).join(', '), risk: 'high', note: 'Files carried inside the PDF.' });
  let formCount = 0;
  try { formCount = doc.getForm().getFields().length; } catch { formCount = 0; }
  if (formCount) r.fields.push({ label: 'Form fields', value: String(formCount), risk: 'normal', keep: true, note: 'Kept. Check what is typed into them before sharing.' });
  return r;
}

export async function cleanPdf(bytes: Uint8Array, o: CleanOptions): Promise<Uint8Array> {
  const { L, doc } = await load(bytes);
  if (doc.isEncrypted) throw new Error('This PDF is password-protected or encrypted, so it can\'t be cleaned here.');
  const N = (s: string) => L.PDFName.of(s);

  // Document info: keep only nothing (an empty Info dict is valid).
  const info = infoDict(L, doc);
  if (info) {
    for (const [k] of info.entries()) {
      const key = k.decodeText();
      if (!o.docInfo && (key === 'Title' || key === 'Subject' || key === 'Keywords')) continue;
      info.delete(k);
    }
  }
  doc.catalog.delete(N('Metadata'));
  doc.catalog.delete(N('PieceInfo'));
  for (const p of doc.getPages()) { p.node.delete(N('PieceInfo')); p.node.delete(N('Metadata')); }

  if (o.pdfMarkup) {
    for (const p of doc.getPages()) {
      const arr = p.node.lookup(N('Annots'));
      if (!(arr instanceof L.PDFArray)) continue;
      const keep = arr.asArray().filter(x => {
        const d = doc.context.lookup(x);
        return !(d instanceof L.PDFDict) || !MARKUP.has(str(L, d.get(N('Subtype'))));
      });
      if (keep.length) p.node.set(N('Annots'), doc.context.obj(keep)); else p.node.delete(N('Annots'));
    }
  }
  if (o.pdfAttachments) {
    const names = doc.catalog.lookup(N('Names'));
    if (names instanceof L.PDFDict) {
      names.delete(N('EmbeddedFiles'));
      if (!names.keys().length) doc.catalog.delete(N('Names'));
    }
    doc.catalog.delete(N('AF'));
  }
  collectGarbage(L, doc);
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}

/** Deletes every indirect object that can't be reached from the trailer (Root, Info). */
function collectGarbage(L: PdfLib, doc: PDFDocumentT) {
  const ctx = doc.context;
  const seen = new Set<string>();
  const stack: PDFObject[] = [ctx.trailerInfo.Root, ctx.trailerInfo.Info].filter((x): x is PDFRefT => !!x);
  while (stack.length) {
    const o = stack.pop()!;
    if (o instanceof L.PDFRef) {
      const k = o.toString();
      if (seen.has(k)) continue;
      seen.add(k);
      const t = ctx.lookup(o);
      if (t) stack.push(t);
    } else if (o instanceof L.PDFDict) {
      for (const [, v] of o.entries()) stack.push(v);
    } else if (o instanceof L.PDFArray) {
      for (const v of o.asArray()) stack.push(v);
    } else if (o instanceof L.PDFStream) {
      stack.push(o.dict);
    }
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref.toString())) ctx.delete(ref);
}
