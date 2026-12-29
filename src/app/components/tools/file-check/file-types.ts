/**
 * What a file really is, from its first bytes (its "signature"), not from its name.
 */
import { isOle, readOle } from './ole';
import { isZip, listZip } from './zip';

export type Group = 'program' | 'script' | 'disk' | 'archive' | 'document' | 'webpage' | 'image' | 'text' | 'media' | 'unknown';

export interface FileType {
  id: string;
  /** Plain-language name shown to people. */
  label: string;
  group: Group;
  /** Extensions that honestly describe this type. */
  exts: string[];
}

const T = (id: string, label: string, group: Group, exts: string[]): FileType => ({ id, label, group, exts });

export const TYPES = {
  pe: T('pe', 'Windows program (.exe / .dll)', 'program', ['exe', 'dll', 'scr', 'com', 'cpl', 'sys', 'ocx', 'efi', 'msi']),
  elf: T('elf', 'Linux program', 'program', ['so', 'bin', 'elf', 'out', 'run']),
  macho: T('macho', 'Mac program', 'program', ['app', 'dylib', 'bundle', 'macho']),
  javaClass: T('javaClass', 'Java program code', 'program', ['class']),
  lnk: T('lnk', 'Windows shortcut (.lnk)', 'program', ['lnk']),
  msi: T('msi', 'Windows installer (.msi)', 'program', ['msi', 'msp']),
  onenote: T('onenote', 'OneNote notebook (.one)', 'document', ['one']),
  iso: T('iso', 'Disk image (.iso)', 'disk', ['iso', 'img']),
  vhd: T('vhd', 'Virtual hard disk (.vhd)', 'disk', ['vhd', 'vhdx']),
  cab: T('cab', 'Windows cabinet archive (.cab)', 'archive', ['cab']),
  zip: T('zip', 'ZIP archive', 'archive', ['zip']),
  jar: T('jar', 'Java program (.jar)', 'program', ['jar', 'war', 'ear']),
  apk: T('apk', 'Android app (.apk)', 'program', ['apk', 'aab']),
  docx: T('docx', 'Word document', 'document', ['docx', 'docm', 'dotx', 'dotm']),
  xlsx: T('xlsx', 'Excel workbook', 'document', ['xlsx', 'xlsm', 'xltx', 'xltm', 'xlsb', 'xlam']),
  pptx: T('pptx', 'PowerPoint presentation', 'document', ['pptx', 'pptm', 'potx', 'potm', 'ppsx', 'ppsm']),
  odf: T('odf', 'OpenDocument file', 'document', ['odt', 'ods', 'odp', 'odg']),
  ooxmlOther: T('ooxmlOther', 'Office file', 'document', ['docx', 'xlsx', 'pptx', 'vsdx', 'xps', 'oxps']),
  rar: T('rar', 'RAR archive', 'archive', ['rar']),
  sevenZip: T('sevenZip', '7-Zip archive', 'archive', ['7z']),
  gzip: T('gzip', 'GZIP archive', 'archive', ['gz', 'tgz', 'gzip']),
  pdf: T('pdf', 'PDF document', 'document', ['pdf']),
  doc: T('doc', 'Old Word document (.doc)', 'document', ['doc', 'dot']),
  xls: T('xls', 'Old Excel workbook (.xls)', 'document', ['xls', 'xlt', 'xla']),
  ppt: T('ppt', 'Old PowerPoint file (.ppt)', 'document', ['ppt', 'pps', 'pot']),
  oleEncrypted: T('oleEncrypted', 'Password-protected Office file', 'document', ['docx', 'xlsx', 'pptx', 'docm', 'xlsm', 'pptm', 'doc', 'xls', 'ppt']),
  msg: T('msg', 'Outlook message (.msg)', 'document', ['msg']),
  oleOther: T('oleOther', 'Old Office-type file', 'document', ['doc', 'xls', 'ppt', 'msg', 'vsd', 'pub']),
  rtf: T('rtf', 'Rich Text document (.rtf)', 'document', ['rtf', 'doc']),
  html: T('html', 'Web page (HTML)', 'webpage', ['html', 'htm', 'xhtml', 'shtml', 'mht', 'mhtml']),
  svg: T('svg', 'SVG picture (can contain code)', 'webpage', ['svg', 'svgz']),
  hta: T('hta', 'HTML application (.hta)', 'script', ['hta']),
  script: T('script', 'Script (code that runs)', 'script', ['js', 'jse', 'vbs', 'vbe', 'ps1', 'psm1', 'bat', 'cmd', 'wsf', 'wsh', 'sh', 'py', 'reg', 'scf', 'url', 'inf']),
  eml: T('eml', 'Email message (.eml)', 'document', ['eml']),
  xml: T('xml', 'XML data', 'text', ['xml', 'config', 'plist', 'rss', 'xaml']),
  text: T('text', 'Plain text', 'text', ['txt', 'csv', 'tsv', 'log', 'json', 'md', 'ini', 'cfg', 'yml', 'yaml', 'vcf', 'ics', 'sql', 'xml']),
  jpeg: T('jpeg', 'JPEG picture', 'image', ['jpg', 'jpeg', 'jpe', 'jfif']),
  png: T('png', 'PNG picture', 'image', ['png']),
  gif: T('gif', 'GIF picture', 'image', ['gif']),
  webp: T('webp', 'WebP picture', 'image', ['webp']),
  bmp: T('bmp', 'BMP picture', 'image', ['bmp', 'dib']),
  tiff: T('tiff', 'TIFF picture', 'image', ['tif', 'tiff']),
  heic: T('heic', 'iPhone photo (HEIC)', 'image', ['heic', 'heif', 'hif', 'avif']),
  ico: T('ico', 'Icon', 'image', ['ico', 'cur']),
  mp4: T('mp4', 'Video (MP4 / MOV)', 'media', ['mp4', 'm4v', 'mov', 'm4a', '3gp']),
  mp3: T('mp3', 'Audio (MP3)', 'media', ['mp3']),
  wav: T('wav', 'Audio (WAV)', 'media', ['wav']),
  webm: T('webm', 'Video (WebM / MKV)', 'media', ['webm', 'mkv']),
  empty: T('empty', 'Empty file', 'unknown', []),
  unknown: T('unknown', 'Unknown binary data', 'unknown', []),
} satisfies Record<string, FileType>;

/** Extensions that run code or mount as a drive when double-clicked on Windows/Mac. */
export const RISKY_EXT = new Set([
  'exe', 'scr', 'com', 'pif', 'cpl', 'msi', 'msp', 'msc', 'bat', 'cmd', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'hta', 'ps1', 'psm1',
  'lnk', 'reg', 'jar', 'iso', 'img', 'vhd', 'vhdx', 'appx', 'msix', 'appinstaller', 'dll', 'sys', 'application', 'gadget', 'scf', 'url',
  'chm', 'inf', 'ins', 'isp', 'sct', 'shb', 'xll', 'xlam', 'ppam', 'one', 'library-ms', 'settingcontent-ms', 'dmg', 'pkg', 'app', 'command', 'apk',
]);
/** Extensions people trust: used to spot "invoice.pdf.exe". */
export const DOC_EXT = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'jpg', 'jpeg', 'png', 'gif', 'mp4', 'mp3', 'zip', 'rtf', 'odt', 'html', 'htm', 'eml', 'msg', 'wav']);
export const MACRO_EXT = new Set(['docm', 'dotm', 'xlsm', 'xltm', 'xlam', 'xlsb', 'pptm', 'potm', 'ppsm', 'ppam']);

export function extOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const m = base.trim().match(/\.([A-Za-z0-9_-]{1,20})$/);
  return m ? m[1].toLowerCase() : '';
}

const startsWith = (b: Uint8Array, sig: number[], at = 0) => b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);
const ascii = (b: Uint8Array, s: string, at = 0) => startsWith(b, [...s].map(c => c.charCodeAt(0)), at);

/** Text sniffing on the first 8 KB: mostly printable, no NUL bytes (UTF-16 with BOM also counts). */
export function sniffText(b: Uint8Array): string | null {
  const head = b.subarray(0, 8192);
  if (startsWith(head, [0xff, 0xfe]) || startsWith(head, [0xfe, 0xff])) {
    return new TextDecoder(head[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(head);
  }
  let bad = 0;
  for (const c of head) if (c === 0 || (c < 32 && c !== 9 && c !== 10 && c !== 13 && c !== 12 && c !== 27)) bad++;
  if (bad > head.length * 0.01 || head.includes(0)) return null;
  return new TextDecoder('utf-8').decode(head);
}

export function detectType(b: Uint8Array, name = ''): FileType {
  if (!b.length) return TYPES.empty;
  const ext = extOf(name);
  if (ascii(b, 'MZ')) return TYPES.pe;
  if (startsWith(b, [0x7f, 0x45, 0x4c, 0x46])) return TYPES.elf;
  if ([[0xfe, 0xed, 0xfa, 0xce], [0xfe, 0xed, 0xfa, 0xcf], [0xce, 0xfa, 0xed, 0xfe], [0xcf, 0xfa, 0xed, 0xfe]].some(s => startsWith(b, s))) return TYPES.macho;
  if (startsWith(b, [0xca, 0xfe, 0xba, 0xbe])) return b[7] > 30 && b[7] < 80 ? TYPES.javaClass : TYPES.macho; // class file vs universal binary
  if (startsWith(b, [0x4c, 0, 0, 0, 0x01, 0x14, 0x02, 0])) return TYPES.lnk;
  if (startsWith(b, [0xe4, 0x52, 0x5c, 0x7b, 0x8c, 0xd8, 0xa7, 0x4d, 0xae, 0xb1, 0x53, 0x78, 0xd0, 0x29, 0x96, 0xd3])) return TYPES.onenote;
  if (ascii(b, 'CD001', 0x8001) || ascii(b, 'CD001', 0x8801) || ascii(b, 'CD001', 0x9001)) return TYPES.iso;
  if (ascii(b, 'conectix') || ascii(b, 'vhdxfile') || (b.length >= 512 && ascii(b, 'conectix', b.length - 512))) return TYPES.vhd;
  if (ascii(b, 'MSCF')) return TYPES.cab;
  if (isZip(b)) return zipType(b, ext);
  if (ascii(b, 'Rar!\x1a\x07')) return TYPES.rar;
  if (startsWith(b, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return TYPES.sevenZip;
  if (startsWith(b, [0x1f, 0x8b])) return TYPES.gzip;
  if (pdfStart(b)) return TYPES.pdf;
  if (isOle(b)) return oleType(b);
  if (ascii(b, '{\\rt')) return TYPES.rtf;
  if (startsWith(b, [0xff, 0xd8, 0xff])) return TYPES.jpeg;
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return TYPES.png;
  if (ascii(b, 'GIF87a') || ascii(b, 'GIF89a')) return TYPES.gif;
  if (ascii(b, 'RIFF') && ascii(b, 'WEBP', 8)) return TYPES.webp;
  if (ascii(b, 'RIFF') && ascii(b, 'WAVE', 8)) return TYPES.wav;
  if (ascii(b, 'BM') && b.length > 26 && (b[14] === 12 || b[14] === 40 || b[14] === 56 || b[14] === 108 || b[14] === 124)) return TYPES.bmp;
  if (ascii(b, 'II*\0') || ascii(b, 'MM\0*')) return TYPES.tiff;
  if (ascii(b, 'ftyp', 4)) {
    const brand = String.fromCharCode(...b.subarray(8, 12));
    return /^(heic|heix|hevc|heim|heis|mif1|msf1|avif|avis)$/.test(brand) ? TYPES.heic : TYPES.mp4;
  }
  if (startsWith(b, [0, 0, 1, 0]) && b.length > 6 && b[4] > 0 && b[4] < 64 && ext === 'ico') return TYPES.ico;
  if (ascii(b, 'ID3') || startsWith(b, [0xff, 0xfb]) || startsWith(b, [0xff, 0xf3])) return TYPES.mp3;
  if (startsWith(b, [0x1a, 0x45, 0xdf, 0xa3])) return TYPES.webm;
  const text = sniffText(b);
  if (text !== null) return textType(text, ext);
  return TYPES.unknown;
}

/** PDF header may be preceded by up to 1 KB of junk (readers allow it, and attackers use it). */
function pdfStart(b: Uint8Array): boolean {
  const n = Math.min(b.length - 5, 1024);
  for (let i = 0; i <= n; i++) if (b[i] === 0x25 && ascii(b, '%PDF-', i)) return true;
  return false;
}

function zipType(b: Uint8Array, ext: string): FileType {
  const { entries } = listZip(b, 4000);
  const names = new Set(entries.map(e => e.name));
  if (names.has('[Content_Types].xml')) {
    if ([...names].some(n => n.startsWith('word/'))) return TYPES.docx;
    if ([...names].some(n => n.startsWith('xl/'))) return TYPES.xlsx;
    if ([...names].some(n => n.startsWith('ppt/'))) return TYPES.pptx;
    return TYPES.ooxmlOther;
  }
  if (names.has('mimetype') && names.has('content.xml')) return TYPES.odf;
  if (names.has('AndroidManifest.xml') && names.has('classes.dex')) return TYPES.apk;
  if (names.has('META-INF/MANIFEST.MF') && ([...names].some(n => n.endsWith('.class')) || ext === 'jar')) return TYPES.jar;
  return TYPES.zip;
}

const MSI_CLSIDS = new Set(['000C1084-0000-0000-C000-000000000046', '000C1086-0000-0000-C000-000000000046']);
function oleType(b: Uint8Array): FileType {
  const { names, rootClsid } = readOle(b);
  const has = (n: string) => names.includes(n);
  if (MSI_CLSIDS.has(rootClsid)) return TYPES.msi;
  if (has('EncryptedPackage')) return TYPES.oleEncrypted;
  if (has('WordDocument')) return TYPES.doc;
  if (has('Workbook') || has('Book')) return TYPES.xls;
  if (has('PowerPoint Document')) return TYPES.ppt;
  if (names.some(n => n.startsWith('__substg1.0_'))) return TYPES.msg;
  return TYPES.oleOther;
}

const SCRIPT_EXT = new Set(TYPES.script.exts);
function textType(text: string, ext: string): FileType {
  const t = text.replace(/^\uFEFF/, '').trimStart().slice(0, 4096).toLowerCase();
  if (/<hta:application/.test(t) || ext === 'hta') return TYPES.hta;
  if (SCRIPT_EXT.has(ext)) return TYPES.script;
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype svg[^>]*>\s*)?<svg[\s>]/.test(t)) return TYPES.svg;
  if (/^(<!doctype html|<html[\s>]|<head[\s>]|<body[\s>])/.test(t) || /<(script|form|iframe|body)[\s>]/.test(t) && /<\/?(html|head|body|div|meta)[\s>]/.test(t)) return TYPES.html;
  if (/^(received|return-path|from|delivered-to|mime-version|message-id|x-[\w-]+):/m.test(t.slice(0, 800)) && /^subject:/m.test(t)) return TYPES.eml;
  if (t.startsWith('<?xml')) return TYPES.xml;
  if (/^#!\s*\//.test(t) || /^@echo off/.test(t)) return TYPES.script;
  return TYPES.text;
}
