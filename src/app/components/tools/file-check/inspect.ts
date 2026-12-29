/**
 * Attachment Safety Check engine: looks at a file's bytes (never opens or runs it) and
 * explains in plain words what it is and what could be dangerous about it.
 */
import { DOC_EXT, FileType, MACRO_EXT, RISKY_EXT, TYPES, detectType, extOf } from './file-types';
import { isOle, readOle } from './ole';
import { macroFacts } from './vba';
import { ZipEntry, listZip, readEntry, readText } from './zip';
import { unzlibSync, inflateSync } from 'fflate';
import { formatBytes } from '../../../lib/files';

export type Level = 'danger' | 'warn' | 'info' | 'ok';
export interface Finding {
  level: Level;
  title: string;
  detail?: string;
  /** Evidence: names, links, keywords. */
  items?: string[];
  /** Items are sentences, not names: show as a list. */
  plain?: boolean;
  /** Technical name for IT (shown only under "For IT"). */
  tech?: string;
}
export interface ZipRow { name: string; size: number; compressed: number; encrypted: boolean; risky: boolean; dir: boolean }
export interface Report {
  type: FileType;
  ext: string;
  verdict: Level;
  findings: Finding[];
  zip?: { rows: ZipRow[]; total: number; partial: boolean };
}

const RANK: Record<Level, number> = { danger: 3, warn: 2, info: 1, ok: 0 };
const KNOWN_EXT = new Set(Object.values(TYPES).flatMap(t => t.exts));
const TEXTISH = new Set(['text', 'xml', 'eml']);
const BIDI = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/;
const BIDI_NAMES: Record<string, string> = { '\u202E': 'RLO', '\u202D': 'LRO', '\u202B': 'RLE', '\u202A': 'LRE', '\u202C': 'PDF', '\u2066': 'LRI', '\u2067': 'RLI', '\u2068': 'FSI', '\u2069': 'PDI', '\u200E': 'LRM', '\u200F': 'RLM', '\u061C': 'ALM' };

const latin1 = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
const utf8 = (b: Uint8Array) => new TextDecoder('utf-8').decode(b);

export function hostOf(url: string): string | null {
  const m = url.trim().match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?([^/:?#\s]+)/i);
  return m ? m[1].toLowerCase() : null;
}
const uniq = <T>(a: T[]) => [...new Set(a)];

export function inspect(name: string, b: Uint8Array): Report {
  const type = detectType(b, name);
  const ext = extOf(name);
  const f: Finding[] = [];
  nameChecks(name, ext, type, f);
  typeChecks(type, ext, f);

  let zip: Report['zip'];
  try {
    switch (type.id) {
      case 'zip': case 'jar': case 'apk': zip = zipChecks(b, f); break;
      case 'docx': case 'xlsx': case 'pptx': case 'ooxmlOther': ooxmlChecks(b, ext, f); break;
      case 'odf': odfChecks(b, f); break;
      case 'pdf': pdfChecks(b, f); break;
      case 'doc': case 'xls': case 'ppt': case 'oleOther': case 'msg': oleChecks(b, f); break;
      case 'rtf': rtfChecks(b, f); break;
      case 'html': case 'svg': case 'hta': webChecks(b, type.id, f); break;
      case 'onenote': oneNoteChecks(b, f); break;
    }
  } catch {
    f.push({ level: 'warn', title: 'Part of this file could not be read', detail: 'It may be damaged, or built to confuse checks like this one. Treat it with care.' });
  }
  if (type.group !== 'program' && type.id !== 'unknown' && hasHiddenProgram(b)) {
    f.push({ level: 'danger', title: 'A Windows program is hidden inside', detail: 'This file contains the code of a Windows program. Normal documents and pictures never do.' });
  }

  const verdict = f.reduce<Level>((v, x) => RANK[x.level] > RANK[v] ? x.level : v, 'ok');
  if (verdict === 'ok') f.push({ level: 'ok', title: okText(type), detail: 'No warning signs found. Only open it if you expected it from someone you know.' });
  f.sort((a, z) => RANK[z.level] - RANK[a.level]);
  return { type, ext, verdict, findings: f, zip };
}

function okText(t: FileType): string {
  switch (t.group) {
    case 'image': return 'A normal picture';
    case 'media': return 'A normal audio or video file';
    case 'text': return 'Plain text — it can\'t run anything';
    case 'document': return `A ${t.label.toLowerCase()} with no risky parts`;
    case 'archive': return 'An archive with nothing risky inside';
    default: return 'Nothing risky found';
  }
}

// ── Name tricks ──────────────────────────────────────────────────────────────

function nameChecks(name: string, ext: string, type: FileType, f: Finding[]) {
  if (BIDI.test(name)) {
    const shown = name.replace(new RegExp(BIDI.source, 'g'), c => `⟨${BIDI_NAMES[c] ?? 'hidden'}⟩`);
    f.push({ level: 'danger', title: 'The name uses a hidden character that flips the text', detail: `What you see as the end of the name is not the real ending. The real name is: ${shown} — so it really ends in “.${ext || '?'}”.` });
  }
  const base = name.split(/[\\/]/).pop() ?? name;
  if (/[\s\u00A0\u2000-\u200B\u3000_]{5,}\.[A-Za-z0-9]{1,6}$/.test(base) || /\.[A-Za-z0-9]{2,5}[\s\u00A0\u2000-\u200B\u3000]{3,}\S/.test(base)) {
    f.push({ level: RISKY_EXT.has(ext) ? 'danger' : 'warn', title: 'Lots of blank space is hiding the end of the name', detail: `Windows shows only the start of long names, so the real ending “.${ext}” can scroll out of view.` });
  }
  const parts = base.replace(/\s+/g, ' ').split('.');
  if (parts.length >= 3) {
    const inner = parts[parts.length - 2].trim().toLowerCase();
    if (DOC_EXT.has(inner) && (RISKY_EXT.has(ext) || type.group === 'program' || type.group === 'script')) {
      f.push({ level: 'danger', title: `Fake double ending: “.${inner}.${ext}”`, detail: `It pretends to be a .${inner} file, but the last ending is what counts: this is a .${ext} file.` });
    }
  }
  if (!ext) {
    if (type.group === 'program' || type.group === 'script') f.push({ level: 'danger', title: 'No ending in the name, but it is a program', detail: 'Files with no ending hide what they are.' });
    return;
  }
  if (KNOWN_EXT.has(ext) && !type.exts.includes(ext) && !(TEXTISH.has(type.id) && !RISKY_EXT.has(ext)) && type.id !== 'unknown' && type.id !== 'empty') {
    const bad = type.group === 'program' || type.group === 'script' || type.group === 'disk';
    f.push({
      level: bad ? 'danger' : 'warn',
      title: `The name says .${ext}, but it is really a ${type.label.replace(/\s*\(.*\)$/, '')}`,
      detail: bad ? 'A program dressed up as a document is a classic trick to get you to run it.' : 'A file whose name doesn\'t match its contents is unusual. Ask the sender about it.',
    });
  }
}

// ── What the type itself means ───────────────────────────────────────────────

function typeChecks(t: FileType, ext: string, f: Finding[]) {
  switch (t.group) {
    case 'program':
      f.push({ level: 'danger', title: t.id === 'lnk' ? 'This is a shortcut that can run any command' : 'This is a program', detail: t.id === 'lnk'
        ? 'Shortcuts sent by email are used to run hidden commands when you double-click them.'
        : 'Opening it runs it on your computer, with your access. Programs should never arrive as email attachments.' });
      return;
    case 'script':
      f.push({ level: 'danger', title: t.id === 'hta' ? 'This is a web page that runs as a program' : 'This is a script — code that runs when opened', detail: 'Double-clicking it runs commands on your computer.', tech: t.id === 'hta' ? 'HTML Application (.hta)' : 'Script file' });
      return;
    case 'disk':
      f.push({ level: 'danger', title: 'This is a disk image', detail: 'Opening it adds a drive to your computer. Scammers use disk images to slip programs past email protection.' });
      return;
  }
  if (RISKY_EXT.has(ext) && (t.group === 'text' || t.group === 'unknown')) {
    f.push({ level: 'danger', title: `Files ending in .${ext} run when opened`, detail: 'Windows treats this ending as something to run, whatever is inside.' });
  }
  if (MACRO_EXT.has(ext)) f.push({ level: 'warn', title: `“.${ext}” files can contain macros`, detail: 'Macros are small programs inside Office files. Never click “Enable content” or “Enable macros” on a file you were sent.' });
  if (t.id === 'oleEncrypted') f.push({ level: 'warn', title: 'Password-protected Office file — can\'t look inside', detail: 'Scammers lock files with a password (given in the email) so email scanners can\'t check them. Ask the sender why a password was needed.' });
  if (t.id === 'eml' || t.id === 'msg') f.push({ level: 'info', title: 'This is an email saved as a file', detail: 'To check the email itself, paste it into the Suspicious Email Checker.' });
  if (t.id === 'unknown') f.push({ level: 'warn', title: 'Couldn\'t tell what this file is', detail: 'It isn\'t a common document, picture or archive. Don\'t open it unless you know what it is.' });
  if (t.id === 'cab' || t.id === 'rar' || t.id === 'sevenZip' || t.id === 'gzip') f.push({ level: 'info', title: `${t.label}: contents can\'t be listed here`, detail: 'Only ZIP archives can be looked inside. Extract it carefully and check the files inside too.' });
}

// ── ZIP ──────────────────────────────────────────────────────────────────────

const NESTED = /\.(zip|rar|7z|iso|img|vhdx?|cab|gz|tgz|tar|arj|ace|z)$/i;
function zipChecks(b: Uint8Array, f: Finding[]): Report['zip'] {
  const { entries, partial } = listZip(b);
  const files = entries.filter(e => !e.dir);
  const rows: ZipRow[] = entries.slice(0, 500).map(e => ({ name: e.name, size: e.size, compressed: e.compressed, encrypted: e.encrypted, dir: e.dir, risky: !e.dir && RISKY_EXT.has(extOf(e.name)) }));
  const risky = files.filter(e => RISKY_EXT.has(extOf(e.name)));
  const enc = files.filter(e => e.encrypted);
  if (risky.length) f.push({ level: 'danger', title: `Contains ${risky.length === 1 ? 'a program or script' : risky.length + ' programs or scripts'}`, detail: 'These would run if you open them after extracting.', items: risky.slice(0, 20).map(e => e.name) });
  const dbl = files.filter(e => { const p = e.name.split('/').pop()!.split('.'); return p.length >= 3 && DOC_EXT.has(p[p.length - 2].toLowerCase()) && RISKY_EXT.has(extOf(e.name)); });
  if (dbl.length) f.push({ level: 'danger', title: 'Files inside use a fake double ending', items: dbl.slice(0, 10).map(e => e.name) });
  if (enc.length) f.push({ level: risky.length ? 'danger' : 'warn', title: enc.length === files.length ? 'The ZIP is password-protected' : `${enc.length} file${enc.length === 1 ? ' is' : 's are'} password-protected`,
    detail: 'Email scanners can\'t look inside password-protected ZIPs, which is why scammers send them with the password in the email.' });
  const nested = files.filter(e => NESTED.test(e.name));
  if (nested.length) f.push({ level: 'warn', title: 'Archives inside the archive', detail: 'Packing archives inside archives is a common way to hide what is really in there. Check the inner files too.', items: nested.slice(0, 10).map(e => e.name) });
  const total = files.reduce((s, e) => s + e.size, 0), comp = files.reduce((s, e) => s + e.compressed, 0);
  if (total > 1e9 || (comp > 0 && total / comp > 100 && total > 1e8)) f.push({ level: 'warn', title: 'Unpacks to a huge size', detail: `${formatBytes(comp)} grows to ${formatBytes(total)} when extracted (a "zip bomb" can freeze your computer).` });
  const trav = files.filter(e => e.name.includes('../') || e.name.includes('..\\') || /^([a-z]:|\/|\\)/i.test(e.name));
  if (trav.length) f.push({ level: 'warn', title: 'Some files try to unpack outside the folder', detail: 'Their paths point to other places on your computer.', items: trav.slice(0, 10).map(e => e.name) });
  if (partial) f.push({ level: 'info', title: 'The file list may be incomplete', detail: 'The archive looks damaged or cut short.' });
  return { rows, total: files.length, partial };
}

// ── Office (OOXML) ───────────────────────────────────────────────────────────

interface Rel { source: string; type: string; target: string; external: boolean }
function rels(b: Uint8Array, entries: ZipEntry[]): Rel[] {
  const out: Rel[] = [];
  for (const e of entries.filter(x => x.name.endsWith('.rels')).slice(0, 3000)) {
    const xml = readText(b, e, 8e6) ?? '';
    for (const m of xml.matchAll(/<(?:\w+:)?Relationship\b([^>]*)\/?>/g)) {
      const a = m[1];
      const attr = (k: string) => (a.match(new RegExp(`\\b${k}\\s*=\\s*"([^"]*)"`)) ?? a.match(new RegExp(`\\b${k}\\s*=\\s*'([^']*)'`)))?.[1] ?? '';
      out.push({ source: e.name, type: attr('Type').split('/').pop() ?? '', target: decodeXml(attr('Target')), external: /^external$/i.test(attr('TargetMode')) });
    }
  }
  return out;
}
const decodeXml = (s: string) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d));

function ooxmlChecks(b: Uint8Array, ext: string, f: Finding[]) {
  const { entries } = listZip(b);
  const by = new Map(entries.map(e => [e.name, e]));
  const vba = entries.filter(e => /(^|\/)vbaProject\.bin$/i.test(e.name));
  if (vba.length) {
    const facts = vba.map(e => readEntry(b, e)).filter((x): x is Uint8Array => !!x).map(macroFacts);
    macroFinding(facts, f);
  } else if (MACRO_EXT.has(ext)) {
    const i = f.findIndex(x => x.title.includes('can contain macros'));
    if (i >= 0) f.splice(i, 1, { level: 'info', title: `Macro-enabled type (.${ext}), but no macros inside`, detail: 'Still, never click “Enable content” on a file you were sent.' });
  }
  const ct = readText(b, by.get('[Content_Types].xml')) ?? '';
  if (/macroEnabled/i.test(ct) && /^(docx|xlsx|pptx)$/.test(ext)) f.push({ level: 'warn', title: 'Says it\'s a normal Office file, but it\'s built for macros', detail: 'The inside is a macro-enabled file renamed to look normal.' });

  const all = rels(b, entries);
  const ext_ = all.filter(r => r.external);
  const remoteTemplate = ext_.filter(r => /attachedTemplate|subDocument|frame/i.test(r.type));
  if (remoteTemplate.length) f.push({ level: 'danger', tech: 'Remote template (external relationship)', title: 'Loads something from the internet when opened', detail: 'The document pulls in a template or page from another place as soon as it opens — a known way to attack computers without macros.', items: uniq(remoteTemplate.map(r => r.target)).slice(0, 10) });
  const oleExt = ext_.filter(r => /oleObject|package/i.test(r.type));
  if (oleExt.length) f.push({ level: 'danger', tech: 'External OLE object link', title: 'Links to an object stored elsewhere', detail: 'An embedded object is loaded from another location when opened.', items: uniq(oleExt.map(r => r.target)).slice(0, 10) });
  const unc = ext_.filter(r => /^(file:|\\\\)/i.test(r.target) && !remoteTemplate.includes(r) && !oleExt.includes(r));
  if (unc.length) f.push({ level: 'danger', tech: 'UNC path (\\\\server\\share)', title: 'Connects to another computer', detail: 'Links to network shares can leak your Windows sign-in to whoever runs that computer.', items: uniq(unc.map(r => r.target)).slice(0, 10) });
  const imgs = ext_.filter(r => /image/i.test(r.type));
  if (imgs.length) f.push({ level: 'warn', title: 'Loads pictures from the internet', detail: 'This tells the sender when and where the file was opened.', items: uniq(imgs.map(r => hostOf(r.target) ?? r.target)).slice(0, 10) });
  const xl = ext_.filter(r => /externalLinkPath|externalLink/i.test(r.type));
  const xlParts = entries.filter(e => /^xl\/externalLinks\/externalLink\d*\.xml$/i.test(e.name));
  const dde = xlParts.some(e => /<(\w+:)?ddeLink\b/.test(readText(b, e) ?? ''));
  if (dde) f.push({ level: 'danger', title: 'Can start programs by itself', detail: 'The workbook has a link that can start a program when it opens or updates.', tech: 'DDE link in xl/externalLinks' });
  else if (xl.length || xlParts.length) f.push({ level: 'warn', title: 'Linked to other workbooks', detail: 'Excel may ask to "update links" — say no unless you know the source.', items: uniq(xl.map(r => r.target)).slice(0, 10) });
  const links = ext_.filter(r => /hyperlink/i.test(r.type));
  if (links.length) f.push({ level: 'info', title: `${links.length} web link${links.length === 1 ? '' : 's'}`, detail: 'Check where links go before clicking (Link Checker).', items: uniq(links.map(r => hostOf(r.target) ?? r.target)).slice(0, 15) });

  // DDE fields in Word, DDE formulas in Excel.
  const wordParts = entries.filter(e => /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(e.name));
  let instr = '';
  for (const e of wordParts) {
    const x = readText(b, e, 32e6) ?? '';
    for (const m of x.matchAll(/<w:instrText[^>]*>([^<]*)<\/w:instrText>/g)) instr += m[1];
    for (const m of x.matchAll(/w:instr="([^"]*)"/g)) instr += ' ' + m[1];
    instr += ' ';
  }
  if (/\bDDE(AUTO)?\b/i.test(instr)) f.push({ level: 'danger', title: 'Has a hidden command that can run programs', detail: 'If Word asks to "update fields" or "start another application", say No.', tech: 'DDE / DDEAUTO field' });
  const inc = instr.match(/\b(INCLUDETEXT|INCLUDEPICTURE)\s+"?(https?:|\\\\)[^\s"]*/gi);
  if (inc) f.push({ level: 'warn', title: 'Pulls content from another location', items: uniq(inc).slice(0, 5) });
  for (const e of entries.filter(x => /^xl\/worksheets\/sheet\d*\.xml$/.test(x.name)).slice(0, 50)) {
    const x = readText(b, e, 32e6) ?? '';
    const ddeF = x.match(/<f[^>]*>[^<]*\b\w+\|'?[^<]*?'?!/);
    if (ddeF) { f.push({ level: 'danger', title: 'A formula tries to run a program', tech: 'DDE formula', items: [decodeXml(ddeF[0].replace(/<f[^>]*>/, '')).slice(0, 120)] }); break; }
  }

  const emb = entries.filter(e => /^(word|xl|ppt)\/embeddings\//.test(e.name) && !e.dir);
  if (emb.length) {
    const bad: string[] = [];
    for (const e of emb.slice(0, 30)) {
      const d = readEntry(b, e, 64e6);
      if (!d) continue;
      if (d[0] === 0x4d && d[1] === 0x5a) { bad.push(e.name.split('/').pop()! + ' (a program)'); continue; }
      if (isOle(d)) {
        const names = readOle(d).names;
        if (names.includes('Ole10Native')) {
          const m = latin1(d).match(/[\w\- ().]{1,80}\.(exe|scr|js|jse|vbs|vbe|hta|bat|cmd|ps1|lnk|jar|wsf|msi|com|pif)(?=\0)/i);
          if (m) bad.push(m[0]);
        }
      }
    }
    if (bad.length) f.push({ level: 'danger', title: 'A program is packed inside the document', detail: 'Double-clicking its icon in the document would run it.', items: bad });
    else f.push({ level: emb.some(e => /\.bin$/i.test(e.name)) ? 'warn' : 'info', title: `${emb.length} embedded object${emb.length === 1 ? '' : 's'}`, detail: 'Objects can be other files placed inside. Don\'t double-click icons inside the document unless you expected them.', items: emb.slice(0, 10).map(e => e.name.split('/').pop()!) });
  }
  if (entries.some(e => /^(word|xl|ppt)\/activeX\//.test(e.name))) f.push({ level: 'warn', title: 'Contains small built-in programs', detail: 'If Office asks to enable controls or content, say no.', tech: 'ActiveX controls' });
}

function macroFinding(facts: ReturnType<typeof macroFacts>[], f: Finding[]) {
  const auto = uniq(facts.flatMap(x => x.autoRun));
  const acts = uniq(facts.flatMap(x => x.actions));
  if (auto.length && acts.length) f.push({ tech: 'VBA macro, auto-run: ' + auto.join(', '), level: 'danger', title: 'Has macros that run as soon as it opens', detail: 'Never click “Enable content”. The macro code can:', items: acts, plain: true });
  else if (auto.length || acts.length) f.push({ tech: 'VBA macro' + (auto.length ? ', auto-run: ' + auto.join(', ') : ''), level: 'danger', title: auto.length ? 'Has macros that run as soon as it opens' : 'Has macros that can change your computer', detail: acts.length ? 'Never click “Enable content”. The macro code can:' : 'Never click “Enable content” or “Enable macros”.', items: acts.length ? acts : auto, plain: acts.length > 0 });
  else f.push({ level: 'warn', tech: 'VBA macros', title: 'Contains macros (small programs)', detail: 'Never click “Enable content” or “Enable macros” on a file you were sent.' });
  const i = f.findIndex(x => x.title.includes('can contain macros'));
  if (i >= 0) f.splice(i, 1);
}

function odfChecks(b: Uint8Array, f: Finding[]) {
  const { entries } = listZip(b);
  if (entries.some(e => /^(Basic|Scripts)\/.+\.(xml|js|py|bsh)$/i.test(e.name) && !/script-lc\.xml|script-lb\.xml/.test(e.name))) {
    f.push({ level: 'warn', title: 'Contains macros (small programs)', detail: 'If asked to enable macros, say no.' });
  }
}

// ── Old Office (OLE) ─────────────────────────────────────────────────────────

function oleChecks(b: Uint8Array, f: Finding[]) {
  const { names } = readOle(b);
  if (names.some(n => /^(_VBA_PROJECT(_CUR)?|VBA|Macros)$/i.test(n))) macroFinding([macroFacts(b)], f);
  if (names.includes('Ole10Native') || names.includes('ObjectPool')) {
    const m = latin1(b).match(/[\w\- ().]{1,80}\.(exe|scr|js|jse|vbs|vbe|hta|bat|cmd|ps1|lnk|jar|wsf|msi|com|pif)(?=\0)/i);
    if (m) f.push({ level: 'danger', title: 'A program is packed inside the document', items: [m[0]] });
    else f.push({ level: 'info', title: 'Contains embedded objects', detail: 'Don\'t double-click icons inside the document unless you expected them.' });
  }
  if (/EQUATION\.3|Equation\.3/.test(latin1(b.subarray(0, 4e6)))) f.push({ level: 'warn', tech: 'Equation.3 OLE object (CVE-2017-11882)', title: 'Contains an old Office part attackers misuse', detail: 'This old part of Office was abused by many attacks. Make sure Office is up to date.' });
}

// ── RTF ──────────────────────────────────────────────────────────────────────

function rtfChecks(b: Uint8Array, f: Finding[]) {
  const t = latin1(b.subarray(0, 64e6));
  const obj = /\\object\b/.test(t), data = /\\objdata\b/.test(t), upd = /\\objupdate\b/.test(t);
  if (data && (upd || /\\objautlink|\\objlink|\\objocx/.test(t))) f.push({ level: 'danger', tech: 'RTF \\objdata with \\objupdate', title: 'Contains an object that starts by itself', detail: 'Embedded objects that update automatically are a common way to attack computers through RTF files.' });
  else if (obj || data) f.push({ level: 'warn', title: 'Contains an embedded object', detail: 'RTF files with objects inside have been used in many attacks. Open only if you expected it.' });
  if (/Equation\.3/i.test(t)) f.push({ level: 'warn', tech: 'Equation.3 object in RTF', title: 'Contains an old Office part attackers misuse', detail: 'Make sure Office is up to date before opening.' });
}

// ── PDF ──────────────────────────────────────────────────────────────────────

/** PDF names may hide letters as #xx codes (/J#61vaScript). */
const normNames = (s: string) => s.replace(/\/[^\s\/\[\]()<>{}%]+/g, m => m.includes('#') ? m.replace(/#([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))) : m);

export function pdfText(b: Uint8Array): { text: string; encrypted: boolean } {
  let text = normNames(latin1(b.subarray(0, 100e6)));
  const encrypted = /\/Encrypt\b/.test(text);
  // Objects inside compressed object streams: inflate them so their keys are visible too.
  let budget = 40e6, count = 0;
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  const extra: string[] = [];
  while ((m = re.exec(text)) && count < 2000 && budget > 0) {
    const dictStart = text.lastIndexOf('<<', m.index);
    const dict = dictStart >= 0 && m.index - dictStart < 4096 ? text.slice(dictStart, m.index) : '';
    const end = text.indexOf('endstream', m.index);
    if (end < 0) break;
    if (/\/FlateDecode/.test(dict) && (/\/Type\s*\/ObjStm/.test(dict) || /\/(JS|JavaScript)\b/.test(text.slice(Math.max(0, dictStart - 200), dictStart)) || dict.length < 120)) {
      const raw = b.subarray(m.index + m[0].length, end);
      let out: Uint8Array | null = null;
      try { out = unzlibSync(raw); } catch { try { out = inflateSync(raw); } catch { out = null; } }
      if (out) { budget -= out.length; count++; extra.push(normNames(latin1(out))); }
    }
    re.lastIndex = end + 9;
  }
  if (extra.length) text += '\n' + extra.join('\n');
  return { text, encrypted };
}

const key = (t: string, k: string) => (t.match(new RegExp(`/${k}(?![A-Za-z0-9])`, 'g')) ?? []).length;

function pdfChecks(b: Uint8Array, f: Finding[]) {
  const { text, encrypted } = pdfText(b);
  const js = key(text, 'JavaScript') + key(text, 'JS');
  const open = key(text, 'OpenAction') > 0;
  const aa = key(text, 'AA');
  if (key(text, 'Launch')) f.push({ level: 'danger', tech: 'PDF /Launch action', title: 'Tries to start a program', detail: 'This PDF contains a "launch" action that can run a program or command on your computer.' });
  if (js) f.push({ level: 'danger', tech: 'PDF JavaScript' + (open ? ' with /OpenAction' : aa ? ' with /AA' : ''), title: open || aa ? 'Runs code as soon as it opens' : 'Contains hidden code', detail: 'Normal PDFs like invoices and menus don\'t need code. Open it only in your browser, not in Adobe Reader, or don\'t open it at all.' });
  const embedded = key(text, 'EmbeddedFile') + key(text, 'EmbeddedFiles');
  if (embedded) {
    const names = uniq([...text.matchAll(/\/(?:UF|F)\s*\(([^)]{1,120}\.[A-Za-z0-9]{1,6})\)/g)].map(x => x[1]));
    const risky = names.filter(n => RISKY_EXT.has(extOf(n)));
    f.push(risky.length
      ? { level: 'danger', title: 'A program is attached inside the PDF', detail: 'Don\'t open attachments inside this PDF.', items: risky }
      : { level: 'warn', title: 'Has files attached inside', detail: 'PDFs can carry other files. Don\'t open them unless you expected them.', items: names.slice(0, 10) });
  }
  if (key(text, 'SubmitForm')) f.push({ level: 'warn', title: 'Can send what you type to a website', detail: 'If it asks for passwords, card numbers or bank details, don\'t fill it in.' });
  if (key(text, 'XFA')) f.push({ level: 'warn', title: 'Uses an old kind of fill-in form', detail: 'Rarely needed, and has been misused in attacks.', tech: 'XFA form' });
  if (key(text, 'RichMedia')) f.push({ level: 'warn', title: 'Contains built-in media', tech: 'RichMedia / Flash' });
  if (key(text, 'GoToR') || key(text, 'GoToE') || key(text, 'ImportData')) f.push({ level: 'warn', title: 'Opens other files when used' });
  if (aa && !js) f.push({ level: 'info', title: 'Has actions that happen when pages open or close', detail: 'Usually harmless (like jumping to a page), but noted for completeness.' });
  const uris = uniq([...text.matchAll(/\/URI\s*\(([^)]{1,2000})\)/g)].map(x => x[1].replace(/\\(.)/g, '$1')));
  if (uris.length) {
    const hosts = uniq(uris.map(u => hostOf(u) ?? u.slice(0, 60)));
    f.push({ level: 'info', title: `${uris.length} web link${uris.length === 1 ? '' : 's'} to ${hosts.length} website${hosts.length === 1 ? '' : 's'}`, detail: 'Before clicking, check where they go (Link Checker).', items: hosts.slice(0, 15) });
  }
  if (encrypted) f.push({ level: 'info', title: 'This PDF is encrypted', detail: 'Some of its contents couldn\'t be checked.' });
}

// ── Web pages & SVG ──────────────────────────────────────────────────────────

function webChecks(b: Uint8Array, id: string, f: Finding[]) {
  const raw = b[0] === 0xff && b[1] === 0xfe ? new TextDecoder('utf-16le').decode(b.subarray(0, 8e6)) : utf8(b.subarray(0, 8e6));
  const t = raw.toLowerCase();
  const pw = /<input[^>]*type\s*=\s*["']?password/.test(t);
  const forms = [...raw.matchAll(/<form\b[^>]*>/gi)];
  const actions = uniq(forms.map(m => (m[0].match(/action\s*=\s*["']?([^"'\s>]+)/i) ?? [])[1]).filter((x): x is string => !!x && /^(https?:)?\/\//i.test(x)).map(a => hostOf(a.startsWith('//') ? 'https:' + a : a) ?? a));
  const script = /<script\b/.test(t) || /\son[a-z]+\s*=\s*["']/.test(t) || /javascript:/.test(t);
  if (id === 'svg' && script) f.push({ level: 'danger', tech: 'SVG with script', title: 'This picture contains code', detail: 'These pictures can run code when opened in a browser. A picture sent by email has no reason to.' });
  if (pw) f.push({ level: 'danger', title: 'Asks for a password', detail: 'An attached web page that asks you to sign in is almost always phishing. Never type your password into it.' });
  if (actions.length) f.push({ level: pw ? 'danger' : 'warn', title: 'Sends what you type to another website', items: actions });
  else if (forms.length && !pw) f.push({ level: 'warn', title: 'Contains a form to fill in', detail: 'Don\'t enter personal, card or bank details into an attached page.' });
  if (id === 'html' && script) f.push({ level: 'warn', tech: 'JavaScript', title: 'Contains code', detail: 'Attached web pages run code when opened in your browser.' });
  if (/http-equiv\s*=\s*["']?refresh/.test(t) || /(window|document|top|self)\.location(\.href)?\s*=|location\.(replace|assign)\s*\(/.test(t)) f.push({ level: 'warn', title: 'Sends you to another website when opened' });
  if (/\b(atob|unescape|decodeuricomponent|fromcharcode|eval)\s*\(/.test(t)) f.push({ level: 'warn', title: 'Hides its contents (scrambled code)', detail: 'Real pages rarely scramble themselves; phishing pages do it to fool scanners.' });
  if (/data:[a-z]+\/[a-z0-9.+-]+;base64,[a-z0-9+/=]{2000,}/i.test(raw)) f.push({ level: 'warn', title: 'Carries hidden content packed inside', detail: 'Large chunks of encoded data can hide files or a whole fake sign-in page.' });
  if (/<iframe\b/.test(t)) f.push({ level: 'warn', title: 'Shows another website inside itself' });
  if (/<(embed|object)\b/.test(t) || /download\s*=/.test(t) && /blob:|data:/.test(t)) f.push({ level: 'warn', title: 'Can drop a file onto your computer', detail: 'Pages that build files and "download" them are used to deliver programs.' });
}

function oneNoteChecks(b: Uint8Array, f: Finding[]) {
  f.push({ level: 'warn', title: 'OneNote files by email are a known trick', detail: 'Scammers hide programs behind a fake "Double-click to view" button in OneNote. Don\'t click anything inside it.' });
  const t = latin1(b.subarray(0, 64e6));
  const m = t.match(/[\w\- ().]{1,80}\.(exe|scr|js|jse|vbs|vbe|hta|bat|cmd|ps1|lnk|jar|wsf|msi|com|pif|chm)\b/i);
  if (m) f.push({ level: 'danger', title: 'A program or script is attached inside', items: [m[0].trim()] });
}

const DOS_STUB = [...'This program cannot be run in DOS mode'].map(c => c.charCodeAt(0));
function hasHiddenProgram(b: Uint8Array): boolean {
  const n = Math.min(b.length, 100e6) - DOS_STUB.length;
  const first = DOS_STUB[0];
  outer: for (let i = 64; i < n; i++) {
    if (b[i] !== first) continue;
    for (let k = 1; k < DOS_STUB.length; k++) if (b[i + k] !== DOS_STUB[k]) continue outer;
    return true;
  }
  return false;
}
