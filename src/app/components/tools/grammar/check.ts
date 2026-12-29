/** Turns Harper's raw results + our own rules into one clean, plain-language list. Pure. */
import { Group, Issue, extraIssues } from './rules';
import { HOUSE_WORDS } from './words';

/** What the worker sends back. Offsets are ordinary string offsets. */
export interface RawLint {
  start: number; end: number; kind: string; message: string; text: string;
  /** kind: 0 replace, 1 remove, 2 insert after. */
  fixes: { kind: number; text: string }[];
}

/** Harper rules that are matters of taste, not mistakes ("a, b and c" is normal in British English). */
export const OFF_RULES = ['OxfordComma', 'NoOxfordComma', 'UseEllipsisCharacter', 'EllipsisLength', 'Dashes', 'SpelledNumbers', 'NumericRangeEnDash'];

const HOUSE = new Set(HOUSE_WORDS);
const HOUSE_LOWER = new Set(HOUSE_WORDS.filter(w => w === w.toLowerCase()));

const STYLE_KINDS = new Set(['Enhancement', 'Readability', 'Style', 'Redundancy', 'Regionalism']);
const SPELL_KINDS = new Set(['Spelling', 'Typo', 'BoundaryError']);

const TITLES: Record<string, string> = {
  Agreement: 'The words don’t match', BoundaryError: 'Check the spacing of this word', Capitalization: 'Check the capital letter', Eggcorn: 'Wrong word', Enhancement: 'Could be clearer',
  Formatting: 'Check the formatting', Grammar: 'Grammar mistake', Malapropism: 'Wrong word', Miscellaneous: 'Check this', Nonstandard: 'Not standard English', Punctuation: 'Check the punctuation',
  Readability: 'Hard to read', Redundancy: 'Extra words', Regionalism: 'Not used everywhere', Repetition: 'Repeated word', Style: 'Could be clearer', Typo: 'Typing mistake', Usage: 'Wrong use of a word', WordChoice: 'Wrong word',
};

const quotes = (s: string) => s.replace(/`([^`]*)`/g, '“$1”').replace(/\s+/g, ' ').trim();

/** Harper sometimes explains with grammar terms. Swap those for something anyone can act on. */
const JARGON = /\b(?:article|determiner|noun|verb|pronoun|adjective|adverb|preposition|participle|infinitive|gerund|singular|plural|tense|possessive|grammatical|clause|idiom|conjunction|modal|auxiliary|subject|compound|hyphenat\w+|nominal|interjection)s?\b/i;
function plain(message: string, word: string, fixes: string[]): string {
  const m = quotes(message);
  if (!JARGON.test(m)) return m.replace(/^(.*[^.?!])$/, '$1.');
  if (!fixes.length) return 'Something looks wrong here. Read this part once more.';
  return fixes[0] === '' ? `“${word.trim()}” is not needed here.` : `Write “${fixes[0].trim()}” here, not “${word.trim()}”.`;
}

export function buildIssues(text: string, raw: RawLint[], opts: { words?: Iterable<string>; style?: boolean } = {}): Issue[] {
  const own = new Set([...(opts.words ?? [])].map(w => w.toLowerCase()));
  const known = (w: string) => {
    const bare = w.replace(/['’]s$/, '');
    return HOUSE.has(bare) || HOUSE_LOWER.has(bare.toLowerCase()) || own.has(bare.toLowerCase()) || own.has(w.toLowerCase());
  };
  const issues: Issue[] = extraIssues(text);

  for (const r of raw) {
    const { start, end } = r, word = text.slice(start, end);
    if (!word || known(word)) continue;
    if (/https?:|www\.|@/.test(around(text, start, end))) continue;
    const fixes = [...new Set(r.fixes.map(f => (f.kind === 1 ? '' : f.kind === 2 ? word + f.text : f.text)))].filter(f => f !== word).slice(0, 4);
    if (r.kind === 'Spelling') {
      // Codes and references (GST12, INV-204, ABC) are not words.
      if (/\d/.test(word) || (/^[A-Z&]{2,6}s?$/.test(word))) continue;
      if (/^[A-Z]/.test(word) && (!isSentenceStart(text, start) || !fixes.length) && !isNearMiss(word, fixes[0])) {
        issues.push({ start, end, text: word, group: 'name', title: 'Is this name right?', why: 'We don’t know this word. If it is a name or brand, add it to your words.', fixes: fixes.filter(f => oneOff(word, f)).slice(0, 2), sure: false });
        continue;
      }
      issues.push({ start, end, text: word, group: 'spelling', title: 'Spelling mistake', why: fixes.length ? 'This word is not in the dictionary. Pick the word you meant.' : 'This word is not in the dictionary.', fixes: fixes.slice(0, 3), sure: isNearMiss(word, fixes[0]) });
      continue;
    }
    const group: Group = STYLE_KINDS.has(r.kind) ? 'style' : SPELL_KINDS.has(r.kind) ? 'spelling' : 'grammar';
    issues.push({ start, end, text: word, group, title: TITLES[r.kind] ?? 'Check this', why: plain(r.message, word, fixes), fixes, sure: fixes.length === 1 && group !== 'style' });
  }

  const wanted = issues.filter(i => opts.style !== false || i.group !== 'style');
  // Overlaps: ours come first (clearer wording), then the longer one.
  const order = new Map(wanted.map((x, i) => [x, i]));
  const kept: Issue[] = [];
  for (const i of [...wanted].sort((a, b) => order.get(a)! - order.get(b)!)) {
    if (!kept.some(k => i.start < k.end && k.start < i.end)) kept.push(i);
  }
  return kept.sort((a, b) => a.start - b.start);
}

/** The run of non-space characters around a range (to spot links and email addresses). */
function around(t: string, s: number, e: number): string {
  while (s > 0 && !/\s/.test(t[s - 1])) s--;
  while (e < t.length && !/\s/.test(t[e])) e++;
  return t.slice(s, e);
}
function isSentenceStart(t: string, s: number): boolean {
  const before = t.slice(Math.max(0, s - 12), s);
  if (/\b(?:Mr|Mrs|Ms|Dr|Shri|Smt|St)\.\s*$/.test(before)) return false;
  return /(?:^|[.!?:\n]["”')]*\s*|[-•*]\s*)$/.test(before) && (s <= 12 || /[.!?:\n•*-]["”')]*\s*$/.test(before));
}
/** "Recieved" → "received": two swapped or one wrong letter in a long word is a typo even with a capital. */
function isNearMiss(w: string, fix?: string): boolean {
  if (!fix || w.length < 6) return false;
  const a = w.toLowerCase(), b = fix.toLowerCase();
  if (a === b) return true;
  if (a.length === b.length && [...a].sort().join('') === [...b].sort().join('')) return true;
  return false;
}

/** At most one letter added, missing or different ("Banglore" → "Bangalore"). */
function oneOff(a: string, b: string): boolean {
  a = a.toLowerCase(); b = b.toLowerCase();
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + (a.length >= b.length ? 1 : 0)) === b.slice(i + (b.length >= a.length ? 1 : 0));
}

/** Apply fixes right to left. Returns the new text. */
export function applyAll(text: string, list: { start: number; end: number; fixes: string[] }[]): string {
  for (const i of [...list].sort((a, b) => b.start - a.start)) text = splice(text, i.start, i.end, i.fixes[0]).text;
  return text;
}

/** Replace a range; removing a word also removes the space it leaves behind. */
export function splice(text: string, start: number, end: number, fix: string): { text: string; start: number; end: number; fix: string } {
  if (fix === '' && /\s/.test(text[end] ?? '') && (start === 0 || /\s/.test(text[start - 1]))) end++;
  return { text: text.slice(0, start) + fix + text.slice(end), start, end, fix };
}

/** Keep results in place while the person types: move the ones after the edit, drop the ones it touched. */
export function shiftIssues(list: Issue[], before: string, after: string): Issue[] {
  let p = 0;
  const max = Math.min(before.length, after.length);
  while (p < max && before[p] === after[p]) p++;
  let s = 0;
  while (s < max - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  const endBefore = before.length - s, delta = after.length - before.length;
  return list.flatMap(i => (i.end < p || (i.end === p && !/\w/.test(after[p] ?? ''))) ? [i] : i.start >= endBefore && i.start >= p ? [{ ...i, start: i.start + delta, end: i.end + delta }] : []);
}
