/** Counting and case helpers for the Word Counter tool. Pure functions, no Angular. */

export interface Stats {
  words: number;
  /** Characters as people see them (an emoji or a Devanagari conjunct counts once). */
  chars: number;
  charsNoSpaces: number;
  sentences: number;
  paragraphs: number;
  lines: number;
  /** Minutes. */
  readMin: number;
  speakMin: number;
}

const wordSeg = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;
const charSeg = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

export function words(text: string): string[] {
  if (wordSeg) {
    const out: string[] = [];
    for (const s of wordSeg.segment(text)) if (s.isWordLike) out.push(s.segment);
    return out;
  }
  return text.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’-]*/gu) ?? [];
}

export function charCount(text: string): number {
  if (!charSeg) return [...text].length;
  let n = 0;
  for (const _ of charSeg.segment(text)) n++;
  return n;
}

export function stats(text: string): Stats {
  const w = words(text).length;
  const chars = charCount(text);
  const charsNoSpaces = charCount(text.replace(/\s+/g, ''));
  const trimmed = text.trim();
  // A sentence ends with . ! ? । (Hindi danda) or … followed by space/end; a non-empty tail counts too.
  const sentences = trimmed ? trimmed.split(/(?<=[.!?।…]["'”’)\]]*)\s+|(?<=[。！？])/).filter(s => /[\p{L}\p{N}]/u.test(s)).length : 0;
  const paragraphs = trimmed ? trimmed.split(/\n\s*\n/).filter(p => p.trim()).length : 0;
  const lines = text ? text.split('\n').length : 0;
  return { words: w, chars, charsNoSpaces, sentences, paragraphs, lines, readMin: w / 238, speakMin: w / 150 };
}

export function duration(min: number): string {
  if (min <= 0) return '0 sec';
  const sec = Math.max(1, Math.round(min * 60));
  if (sec < 60) return `${sec} sec`;
  const m = Math.floor(sec / 60), s = sec % 60;
  if (m < 60) return s ? `${m} min ${s} sec` : `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

// ── SMS ────────────────────────────────────────────────────────────────────

/** GSM 03.38 basic set (one unit each) and the extension table (two units each). */
const GSM_BASIC = new Set(
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'
);
const GSM_EXT = new Set('^{}\\[~]|€\f');

export interface SmsInfo {
  unicode: boolean;
  units: number;
  parts: number;
  perPart: number;
  /** Characters that forced Unicode (max 12, unique). */
  culprits: string[];
  /** The text uses a non-Latin script (Hindi etc.), so Unicode can't be avoided. */
  script: boolean;
}

export function sms(text: string): SmsInfo {
  let units = 0;
  const culprits = new Set<string>();
  for (const ch of text) {
    if (GSM_BASIC.has(ch)) units += 1;
    else if (GSM_EXT.has(ch)) units += 2;
    else culprits.add(ch);
  }
  if (culprits.size) {
    // UCS-2: count UTF-16 code units.
    const n = text.length;
    const perPart = n <= 70 ? 70 : 67;
    const script = [...culprits].some(c => /[\p{L}\p{M}]/u.test(c) && !/\p{Script=Latin}/u.test(c));
    return { unicode: true, units: n, parts: n ? Math.ceil(n / perPart) : 0, perPart, culprits: [...culprits].slice(0, 12), script };
  }
  const perPart = units <= 160 ? 160 : 153;
  return { unicode: false, units, parts: units ? Math.ceil(units / perPart) : 0, perPart, culprits: [], script: false };
}

/** Typographic characters that make an SMS switch to Unicode, with plain replacements. */
export function plainPunctuation(text: string): string {
  return text
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[–—―]/g, '-')
    .replace(/…/g, '...')
    .replace(/[\u00A0\u2002-\u200A\u202F]/g, ' ')
    .replace(/[•·]/g, '-')
    .replace(/[\u200B\uFEFF]/g, '');
}

// ── Case ──────────────────────────────────────────────────────────────────

const SMALL = new Set('a an the and but or nor for so yet at by in of on to up as via vs per from into with'.split(' '));

/** Mostly capitals? Then the text is "shouting" and acronyms can't be told apart. */
function shouting(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length < 4) return false;
  const upper = letters.filter(c => c !== c.toLowerCase()).length;
  return upper / letters.length > 0.6;
}

const isAcronym = (w: string) => w.length > 1 && /\p{Lu}/u.test(w) && w === w.toUpperCase();
const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

/** Replace every word with fn(word, index, isLast), keeping spacing and punctuation. */
function mapWords(text: string, fn: (w: string, i: number, last: boolean) => string): string {
  const re = /[\p{L}\p{N}][\p{L}\p{N}\p{M}'’]*/gu;
  const all = [...text.matchAll(re)];
  let i = 0;
  return text.replace(re, w => { const r = fn(w, i, i === all.length - 1); i++; return r; });
}

export type CaseId = 'upper' | 'lower' | 'title' | 'sentence' | 'capital' | 'camel' | 'snake' | 'kebab' | 'constant';

export function toCase(text: string, id: CaseId): string {
  switch (id) {
    case 'upper': return text.toUpperCase();
    case 'lower': return text.toLowerCase();
    case 'camel':
    case 'snake':
    case 'kebab':
    case 'constant':
      return text.split('\n').map(line => devCase(line, id)).join('\n');
  }
  // Decide "shouting vs acronyms" line by line, so an ALL-CAPS heading or paragraph is fixed
  // while GST or ADR in a normal sentence is kept.
  const lines = text.split('\n');
  const out = lines.map(line => {
    const keepAcronyms = !shouting(line);
    const low = (w: string) => (keepAcronyms && isAcronym(w) ? w : w.toLowerCase());
    if (id === 'capital') return mapWords(line, w => cap(low(w)));
    if (id === 'title') return mapWords(line, (w, i, last) => { const l = low(w); return i > 0 && !last && SMALL.has(l) ? l : cap(l); });
    return mapWords(line, w => { const l = low(w); return l === 'i' || l.startsWith("i'") || l.startsWith('i’') ? cap(l) : l; });
  }).join('\n');
  if (id !== 'sentence') return out;
  // Capitalise the first letter of the text, of each line, and after . ! ? ।
  return out.replace(/(^|[.!?।]\s+|\n\s*)(\p{Ll})/gu, (_, pre: string, c: string) => pre + c.toUpperCase());
}

function devCase(line: string, id: 'camel' | 'snake' | 'kebab' | 'constant'): string {
  const parts = line
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')   // splitCamel → split Camel
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map(p => p.toLowerCase());
  if (!parts.length) return line;
  if (id === 'camel') return parts[0] + parts.slice(1).map(cap).join('');
  if (id === 'snake') return parts.join('_');
  if (id === 'kebab') return parts.join('-');
  return parts.join('_').toUpperCase();
}

// ── Clean-up ──────────────────────────────────────────────────────────────

export type CleanId = 'spaces' | 'joinLines' | 'emptyLines' | 'dupLines' | 'sortLines' | 'quotes';

export function clean(text: string, id: CleanId): string {
  switch (id) {
    case 'spaces': return text.split('\n').map(l => l.replace(/[ \t\u00A0]+/g, ' ').trim()).join('\n');
    case 'joinLines': return text.replace(/\s*\n+\s*/g, ' ').trim();
    case 'emptyLines': return text.split('\n').filter(l => l.trim()).join('\n');
    case 'dupLines': {
      const seen = new Set<string>();
      return text.split('\n').filter(l => { const k = l.trim(); if (!k) return true; if (seen.has(k)) return false; seen.add(k); return true; }).join('\n');
    }
    case 'sortLines': {
      const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
      return text.split('\n').filter(l => l.trim()).sort(coll.compare).join('\n');
    }
    case 'quotes': return plainPunctuation(text);
  }
}

// ── Keywords ──────────────────────────────────────────────────────────────

const STOP = new Set((
  'the a an and or but if then than of to in on at by for with from as is are was were be been being it its this that these those ' +
  'i you he she we they me him her us them my your his our their not no yes do does did done have has had can could will would ' +
  'shall should may might must so such there here what which who whom whose when where why how all any each few more most other ' +
  'some only own same too very just also into about over after before up down out off again once our ours'
).split(' '));

export function topWords(text: string, n = 8): { word: string; count: number; pct: number }[] {
  const all = words(text).map(w => w.toLowerCase());
  if (!all.length) return [];
  const counts = new Map<string, number>();
  for (const w of all) {
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue;
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return [...counts]
    .filter(([, c]) => c > 1)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([word, count]) => ({ word, count, pct: (count / all.length) * 100 }));
}
