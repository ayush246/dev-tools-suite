/**
 * Word, Excel and PowerPoint (.docx/.xlsx/.pptx and macro variants): report the hidden
 * personal details, and remove them while keeping the file valid.
 * Works on the XML text with careful, element-specific edits (no DOM needed, so it runs in tests too).
 */
import { strFromU8, strToU8, unzipSync, zipSync, Zippable } from 'fflate';
import { decodeEntities as decode } from '../../../lib/entities';
import { CleanOptions, Kind, MetaField, MetaReport } from './meta-types';

type Files = Record<string, Uint8Array>;

const text = (f: Files, n: string) => f[n] ? strFromU8(f[n]) : '';
const uniq = <T>(a: T[]) => [...new Set(a)];
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

function el(xml: string, tag: string): string {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`));
  return m ? decode(m[1].replace(/<[^>]+>/g, '')).trim() : '';
}
const attrs = (xml: string, re: RegExp) => uniq([...xml.matchAll(re)].map(m => decode(m[1])).filter(Boolean));

export function ooxmlKind(f: Files): Kind {
  const names = Object.keys(f);
  if (names.some(n => n.startsWith('word/'))) return 'docx';
  if (names.some(n => n.startsWith('xl/'))) return 'xlsx';
  if (names.some(n => n.startsWith('ppt/'))) return 'pptx';
  return 'other';
}

const isWordStory = (n: string) => /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/.test(n);

// ── Report ───────────────────────────────────────────────────────────────────

export function reportOoxml(bytes: Uint8Array): MetaReport {
  let f: Files;
  try { f = unzipSync(bytes); } catch { return { kind: 'other', fields: [], notes: [], cleanable: false, reason: 'This Office file looks damaged or password-protected.' }; }
  const kind = ooxmlKind(f);
  const fields: MetaField[] = [];
  const notes: string[] = [];
  const add = (label: string, value: string, risk: MetaField['risk'] = 'normal', note?: string, keep?: boolean) => {
    if (value) fields.push({ label, value, risk, note, keep });
  };

  const core = text(f, 'docProps/core.xml');
  add('Author', el(core, 'dc:creator'), 'high');
  add('Last edited by', el(core, 'cp:lastModifiedBy'), 'high');
  add('Title', el(core, 'dc:title'), 'high');
  add('Subject', el(core, 'dc:subject'), 'high');
  add('Keywords', el(core, 'cp:keywords'), 'high');
  add('Description', el(core, 'dc:description'), 'high');
  add('Category', el(core, 'cp:category'));
  add('Status', el(core, 'cp:contentStatus'));
  const rev = el(core, 'cp:revision');
  if (+rev > 1) add('Times saved', rev, 'normal', 'Shows how much the file was worked on.');
  add('Last printed', el(core, 'cp:lastPrinted'));
  add('Created', el(core, 'dcterms:created'), 'normal', 'Kept: needed by some programs.', true);
  add('Last saved', el(core, 'dcterms:modified'), 'normal', 'Kept: needed by some programs.', true);

  const app = text(f, 'docProps/app.xml');
  add('Company', el(app, 'Company'), 'high');
  add('Manager', el(app, 'Manager'), 'high');
  const tt = +el(app, 'TotalTime');
  if (tt > 0) add('Total editing time', tt >= 60 ? `${Math.floor(tt / 60)} h ${tt % 60} min` : `${tt} min`);
  const tpl = el(app, 'Template');
  if (tpl && !/^normal(\.dotm?)?$/i.test(tpl)) add('Template', tpl);
  add('Link base address', el(app, 'HyperlinkBase'), 'high');

  const custom = text(f, 'docProps/custom.xml');
  for (const m of custom.matchAll(/<property\b[^>]*\bname="([^"]*)"[^>]*>([\s\S]*?)<\/property>/g)) {
    add(`Custom property “${decode(m[1])}”`, decode(m[2].replace(/<[^>]+>/g, '')).trim() || '(empty)', 'high');
  }

  if (thumbnails(f).length) add('Small picture of the first page', 'present', 'high', 'Can show the document as it was before it was edited.');

  // Comments and the people behind them.
  const commentParts = commentPartNames(f);
  let nComments = 0;
  const authors: string[] = [];
  for (const n of commentParts) {
    const x = text(f, n);
    nComments += count(x, /<w:comment\b/g) + count(x, /<comment\b/g) + count(x, /<threadedComment\b/g) + count(x, /<p:cm\b/g) + count(x, /<p188:cm\b/g);
    authors.push(...attrs(x, /w:author="([^"]*)"/g), ...[...x.matchAll(/<author>([^<]*)<\/author>/g)].map(m => decode(m[1])));
  }
  for (const n of peopleParts(f)) authors.push(...attrs(text(f, n), /(?:w15:author|displayName|name)="([^"]*)"/g));
  if (nComments) add(`Comments (${nComments})`, uniq(authors).length ? 'by ' + uniq(authors).join(', ') : 'present', 'high', 'Comments often contain notes that were never meant for the reader.');
  else if (authors.length) add('People list', uniq(authors).join(', '), 'high');

  if (kind === 'docx') {
    let changes = 0;
    const who: string[] = [];
    for (const n of Object.keys(f).filter(isWordStory)) {
      const x = text(f, n);
      changes += count(x, /<w:(ins|del|moveFrom|moveTo)\b[^>]*w:id=/g) + count(x, /<w:(rPr|pPr|sectPr|tblPr|tcPr|trPr)Change\b/g);
      who.push(...attrs(x, /<w:(?:ins|del|moveFrom|moveTo|rPrChange|pPrChange)\b[^>]*w:author="([^"]*)"/g));
    }
    if (changes) add(`Tracked changes (${changes})`, uniq(who).length ? 'by ' + uniq(who).join(', ') : 'present', 'high', 'Deleted text is still inside the file until changes are accepted.');
    const settingsRels = text(f, 'word/_rels/settings.xml.rels');
    const tplPath = settingsRels.match(/attachedTemplate"[^>]*Target="([^"]*)"/)?.[1] ?? settingsRels.match(/Target="([^"]*)"[^>]*attachedTemplate/)?.[1];
    if (tplPath) add('Template file location', decode(tplPath), 'high', 'Can include a user name or company folder.');
    const hidden = count(text(f, 'word/document.xml'), /<w:vanish\/>/g);
    if (hidden) notes.push(`Hidden text is used in ${hidden} place${hidden === 1 ? '' : 's'}. It isn't removed — show hidden text in Word and check it.`);
  }
  if (kind === 'xlsx') {
    const wb = text(f, 'xl/workbook.xml');
    const abs = wb.match(/<x15ac:absPath\b[^>]*url="([^"]*)"/)?.[1];
    if (abs) add('Folder it was saved in', decode(abs), 'high', 'Often includes the user name. Technical name: x15ac:absPath.');
    const hiddenSheets = [...wb.matchAll(/<sheet\b[^>]*>/g)].filter(m => /\bstate="(hidden|veryHidden)"/.test(m[0])).map(m => decode(m[0].match(/\bname="([^"]*)"/)?.[1] ?? '?'));
    if (hiddenSheets.length) notes.push(`Hidden sheets: ${hiddenSheets.join(', ')}. They aren't removed — unhide and check them before sharing.`);
    if (Object.keys(f).some(n => n.startsWith('xl/externalLinks/'))) notes.push('This workbook links to other files. The link paths can show folder and server names.');
  }
  if (kind === 'pptx') {
    const nNotes = Object.keys(f).filter(n => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n)).filter(n => /<a:t>[^<]+<\/a:t>/.test(text(f, n).replace(/<p:sp>(?:(?!<p:sp>)[\s\S])*?type="sldNum"[\s\S]*?<\/p:sp>/g, ''))).length;
    if (nNotes) notes.push(`Speaker notes on ${nNotes} slide${nNotes === 1 ? '' : 's'}. They aren't removed — check them before sharing.`);
  }
  if (Object.keys(f).some(n => /vbaProject\.bin$/.test(n))) notes.push('This file contains macros. They are kept as they are.');
  return { kind, fields, notes, cleanable: true };
}

const thumbnails = (f: Files) => Object.keys(f).filter(n => /^docProps\/thumbnail\.\w+$/i.test(n));

function commentPartNames(f: Files): string[] {
  return Object.keys(f).filter(n =>
    /^word\/comments(Extended|Ids|Extensible)?\.xml$/.test(n) ||
    /^xl\/comments\d*\.xml$/.test(n) || /^xl\/threadedComments\/[^/]+\.xml$/.test(n) ||
    /^ppt\/comments\/[^/]+\.xml$/.test(n));
}
function peopleParts(f: Files): string[] {
  return Object.keys(f).filter(n => /^word\/people\.xml$/.test(n) || /^xl\/persons\/[^/]+\.xml$/.test(n) || /^ppt\/(commentAuthors|authors)\.xml$/.test(n));
}

// ── Clean ────────────────────────────────────────────────────────────────────

/** Resolves a relationship target to a part name. */
function resolve(relsPath: string, target: string): string {
  if (/^[a-z]+:/i.test(target)) return target;
  if (target.startsWith('/')) return target.slice(1);
  const base = relsPath.replace(/(^|\/)_rels\/[^/]+$/, '');
  const parts = (base ? base + '/' + target : target).split('/');
  const out: string[] = [];
  for (const p of parts) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p); }
  return out.join('/');
}

/** Deletes parts and every relationship / content-type entry that points at them. */
function removeParts(f: Files, gone: Set<string>) {
  for (const n of gone) delete f[n];
  for (const n of Object.keys(f).filter(x => x.endsWith('.rels'))) {
    const x = text(f, n);
    const y = x.replace(/<Relationship\b[^>]*\/>/g, r => {
      const t = r.match(/Target="([^"]*)"/)?.[1];
      if (!t || /TargetMode="External"/.test(r)) return r;
      return gone.has(resolve(n, decode(t))) ? '' : r;
    });
    if (y !== x) f[n] = strToU8(y);
  }
  const ct = text(f, '[Content_Types].xml');
  if (ct) f['[Content_Types].xml'] = strToU8(ct.replace(/<Override\b[^>]*\/>/g, o => {
    const p = o.match(/PartName="([^"]*)"/)?.[1];
    return p && gone.has(decode(p).replace(/^\//, '')) ? '' : o;
  }));
  // Relationship files of removed parts.
  for (const n of gone) {
    const i = n.lastIndexOf('/');
    const rels = (i >= 0 ? n.slice(0, i + 1) : '') + '_rels/' + n.slice(i + 1) + '.rels';
    delete f[rels];
  }
}

function blank(xml: string, tags: string[]): string {
  for (const t of tags) {
    xml = xml.replace(new RegExp(`<${t}(\\s[^>]*)?>[\\s\\S]*?</${t}>`, 'g'), `<${t}$1></${t}>`);
  }
  return xml;
}
const drop = (xml: string, tags: string[]) => tags.reduce((x, t) => x.replace(new RegExp(`<${t}(\\s[^>]*)?(/>|>[\\s\\S]*?</${t}>)`, 'g'), ''), xml);

/** Accepts all tracked changes in one Word XML part. */
export function acceptChanges(xml: string): string {
  // Property-change records: the old formatting is thrown away.
  for (const t of ['rPrChange', 'pPrChange', 'sectPrChange', 'tblPrChange', 'tblPrExChange', 'tcPrChange', 'trPrChange', 'tblGridChange', 'numberingChange']) {
    xml = xml.replace(new RegExp(`<w:${t}\\b[^>]*/>`, 'g'), '').replace(new RegExp(`<w:${t}\\b[^>]*>[\\s\\S]*?</w:${t}>`, 'g'), '');
  }
  // Whole table rows that were deleted.
  xml = xml.replace(/<w:tr\b[^>]*>(?:(?!<w:tr[\s>])[\s\S])*?<w:trPr>(?:(?!<\/w:trPr>)[\s\S])*?<w:del\b[^>]*\/>[\s\S]*?<\/w:tr>/g, '');
  // Deleted and moved-away text disappears.
  // (Opening tags only — "<w:del .../>" on a paragraph mark is a marker, handled below.)
  xml = xml.replace(/<w:del(?:\s[^>]*[^/])?>[\s\S]*?<\/w:del>/g, '').replace(/<w:moveFrom(?:\s[^>]*[^/])?>[\s\S]*?<\/w:moveFrom>/g, '');
  // Inserted and moved-here text stays, without the wrapper.
  xml = xml.replace(/<w:(ins|moveTo)\b[^>]*[^/]>|<w:(ins|moveTo)>/g, '').replace(/<\/w:(ins|moveTo)>/g, '');
  // Leftover markers (paragraph marks, cells, move ranges).
  xml = xml.replace(/<w:(ins|del|moveFrom|moveTo|cellIns|cellDel|cellMerge)\b[^>]*\/>/g, '')
    .replace(/<w:(moveFromRangeStart|moveFromRangeEnd|moveToRangeStart|moveToRangeEnd)\b[^>]*\/>/g, '');
  return xml;
}

function stripCommentMarks(xml: string): string {
  return xml
    .replace(/<w:commentRange(Start|End)\b[^>]*\/>/g, '')
    .replace(/<w:r(?:\s[^>]*)?>(?:(?!<\/w:r>)[\s\S])*?<w:commentReference\b[^>]*\/>(?:(?!<\/w:r>)[\s\S])*?<\/w:r>/g, '')
    .replace(/<w:commentReference\b[^>]*\/>/g, '');
}

export function cleanOoxml(bytes: Uint8Array, o: CleanOptions): Uint8Array {
  const f: Files = unzipSync(bytes);
  const kind = ooxmlKind(f);
  const set = (n: string, x: string) => { f[n] = strToU8(x); };

  // Document properties.
  if (f['docProps/core.xml']) {
    let core = text(f, 'docProps/core.xml');
    core = blank(core, ['dc:creator', 'cp:lastModifiedBy', ...(o.docInfo ? ['dc:title', 'dc:subject', 'cp:keywords', 'dc:description', 'cp:category', 'cp:contentStatus'] : [])]);
    core = drop(core, ['cp:lastPrinted']).replace(/<cp:revision>[^<]*<\/cp:revision>/, '<cp:revision>1</cp:revision>');
    set('docProps/core.xml', core);
  }
  if (f['docProps/app.xml']) {
    let app = blank(text(f, 'docProps/app.xml'), ['Company', 'Manager', 'HyperlinkBase']);
    app = app.replace(/<TotalTime>[^<]*<\/TotalTime>/, '<TotalTime>0</TotalTime>')
      .replace(/<Template>([^<]*[\\/][^<]*)<\/Template>/, '<Template></Template>');
    set('docProps/app.xml', app);
  }
  const gone = new Set<string>(thumbnails(f));
  if (f['docProps/custom.xml']) gone.add('docProps/custom.xml');

  if (o.comments) {
    commentPartNames(f).forEach(n => gone.add(n));
    peopleParts(f).forEach(n => gone.add(n));
    if (kind === 'docx') for (const n of Object.keys(f).filter(isWordStory)) set(n, stripCommentMarks(text(f, n)));
    if (kind === 'xlsx') removeNoteDrawings(f, gone);
  }
  if (kind === 'docx') {
    if (o.acceptChanges) for (const n of Object.keys(f).filter(isWordStory)) if (!gone.has(n)) set(n, acceptChanges(text(f, n)));
    // Attached template path (often C:\Users\<name>\…).
    if (f['word/settings.xml']) {
      const rels = text(f, 'word/_rels/settings.xml.rels');
      const id = rels.match(/<Relationship\b[^>]*attachedTemplate[^>]*\/>/)?.[0].match(/Id="([^"]*)"/)?.[1];
      if (id) {
        set('word/settings.xml', text(f, 'word/settings.xml').replace(new RegExp(`<w:attachedTemplate\\b[^>]*r:id="${id}"[^>]*/>`), ''));
        set('word/_rels/settings.xml.rels', rels.replace(/<Relationship\b[^>]*attachedTemplate[^>]*\/>/, ''));
      }
    }
  }
  if (kind === 'xlsx' && f['xl/workbook.xml']) {
    let wb = text(f, 'xl/workbook.xml');
    wb = wb.replace(/<mc:AlternateContent\b[^>]*>(?:(?!<\/mc:AlternateContent>)[\s\S])*?<x15ac:absPath\b[\s\S]*?<\/mc:AlternateContent>/g, '')
      .replace(/<x15ac:absPath\b[^>]*\/>/g, '');
    set('xl/workbook.xml', wb);
  }
  removeParts(f, gone);

  // [Content_Types].xml first keeps strict readers happy.
  const order = ['[Content_Types].xml', ...Object.keys(f).filter(n => n !== '[Content_Types].xml')];
  const z: Zippable = {};
  for (const n of order) if (f[n]) z[n] = [f[n], { level: /\.(png|jpe?g|gif|emf|wmf|bin)$/i.test(n) ? 0 : 6 }];
  return zipSync(z);
}

/** Excel's old-style comment boxes live in VML drawings; drop those that hold only comment notes. */
function removeNoteDrawings(f: Files, gone: Set<string>) {
  for (const relsName of Object.keys(f).filter(n => /^xl\/worksheets\/_rels\/sheet\d*\.xml\.rels$/.test(n))) {
    const sheet = relsName.replace('_rels/', '').replace(/\.rels$/, '');
    const rels = text(f, relsName);
    for (const m of rels.matchAll(/<Relationship\b[^>]*\/>/g)) {
      if (!/vmlDrawing/.test(m[0])) continue;
      const id = m[0].match(/Id="([^"]*)"/)?.[1];
      const target = resolve(relsName, decode(m[0].match(/Target="([^"]*)"/)?.[1] ?? ''));
      const vml = text(f, target);
      const types = [...vml.matchAll(/ObjectType="([^"]*)"/g)].map(x => x[1]);
      if (!vml || types.some(t => t !== 'Note')) continue;
      gone.add(target);
      if (id && f[sheet]) f[sheet] = strToU8(text(f, sheet).replace(new RegExp(`<legacyDrawing\\b[^>]*r:id="${id}"[^>]*/>`), ''));
    }
  }
}
