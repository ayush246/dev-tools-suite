/**
 * JavaScript regex parser for the tester (pure). Produces an AST with source positions,
 * colour tokens for the pattern editor, a plain-English explanation, lint warnings and
 * notes on what changes when the same pattern is used from Java.
 * It is tolerant: real validity is still decided by `new RegExp`.
 */

export interface Span { start: number; end: number }

export type GroupKind = 'capture' | 'named' | 'noncap' | 'lookahead' | 'neglookahead' | 'lookbehind' | 'neglookbehind' | 'modifiers' | 'atomic';

export type Node =
  | (Span & { type: 'alt'; branches: Node[][]; pipes: number[] })
  | (Span & { type: 'group'; kind: GroupKind; name?: string; index?: number; body: Node; openEnd: number; mods?: string })
  | (Span & { type: 'class'; negated: boolean; items: ClassItem[] })
  | (Span & { type: 'char'; value: string })
  | (Span & { type: 'escape'; kind: EscKind; value: string })
  | (Span & { type: 'dot' })
  | (Span & { type: 'anchor'; value: '^' | '$' })
  | (Span & { type: 'quant'; min: number; max: number; lazy: boolean; possessive: boolean; target: Node });

export type EscKind = 'digit' | 'nondigit' | 'word' | 'nonword' | 'space' | 'nonspace' | 'boundary' | 'nonboundary'
  | 'prop' | 'nonprop' | 'backref' | 'namedref' | 'char' | 'control';

export type ClassItem = (Span & { kind: 'range'; from: string; to: string }) | (Span & { kind: 'char'; value: string }) | (Span & { kind: 'esc'; esc: EscKind; value: string });

export class ParseError extends Error {
  constructor(msg: string, readonly at: number) { super(msg); }
}

export interface Parsed {
  ast: Node;
  groups: { index: number; name?: string; start: number; end: number }[];
  error?: ParseError;
}

export function parse(src: string, flags = ''): Parsed {
  let pos = 0;
  let groupCount = 0;
  const groups: Parsed['groups'] = [];
  const unicode = flags.includes('u') || flags.includes('v');

  const fail = (msg: string, at = pos): never => { throw new ParseError(msg, at); };

  function parseAlt(): Node {
    const start = pos;
    const branches: Node[][] = [[]];
    const pipes: number[] = [];
    while (pos < src.length && src[pos] !== ')') {
      if (src[pos] === '|') { pipes.push(pos); pos++; branches.push([]); continue; }
      branches[branches.length - 1].push(parseQuantified());
    }
    return { type: 'alt', start, end: pos, branches, pipes };
  }

  function parseQuantified(): Node {
    const atom = parseAtom();
    const q = readQuant();
    if (!q) return atom;
    if (atom.type === 'anchor' || (atom.type === 'escape' && (atom.kind === 'boundary' || atom.kind === 'nonboundary'))) {
      fail(`Nothing to repeat — "${src.slice(atom.start, atom.end)}" is a position, not a character`, atom.end);
    }
    if (atom.type === 'group' && atom.kind.includes('look') && unicode) fail('Lookarounds can\'t be repeated with the u flag', atom.end);
    let node: Node = { type: 'quant', start: atom.start, end: pos, target: atom, ...q };
    // A second quantifier straight after is an error in JS ("a**").
    if (readQuant(true)) fail('Nothing to repeat — two quantifiers in a row', pos);
    return node;
  }

  function readQuant(peekOnly = false): { min: number; max: number; lazy: boolean; possessive: boolean } | null {
    const c = src[pos];
    let min: number, max: number, len = 1;
    if (c === '*') { min = 0; max = Infinity; }
    else if (c === '+') { min = 1; max = Infinity; }
    else if (c === '?') { min = 0; max = 1; }
    else if (c === '{') {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(src.slice(pos));
      if (!m) return null; // literal "{" in non-unicode mode
      min = +m[1]; max = m[2] ? (m[3] === '' ? Infinity : +m[3]) : min; len = m[0].length;
      if (max < min) fail(`Numbers out of order in {${m[1]},${m[3]}}`, pos);
    } else return null;
    if (peekOnly) return { min, max, lazy: false, possessive: false };
    pos += len;
    let lazy = false, possessive = false;
    if (src[pos] === '?') { lazy = true; pos++; }
    else if (src[pos] === '+') { possessive = true; fail('Possessive quantifiers (like a++) are Java/PCRE only — JavaScript doesn\'t support them', pos); }
    return { min, max, lazy, possessive };
  }

  function parseAtom(): Node {
    const start = pos;
    const c = src[pos];
    if (c === '(') return parseGroup();
    if (c === '[') return parseClass();
    if (c === '.') { pos++; return { type: 'dot', start, end: pos }; }
    if (c === '^' || c === '$') { pos++; return { type: 'anchor', value: c, start, end: pos }; }
    if (c === '\\') return parseEscape(false) as Node;
    if (c === '*' || c === '+' || c === '?') fail(`Nothing to repeat — "${c}" needs something before it`);
    if (c === '{' && /^\{\d+(,\d*)?\}/.test(src.slice(pos))) fail('Nothing to repeat — the {n} quantifier needs something before it');
    if (unicode && (c === '{' || c === '}' || c === ']')) fail(`"${c}" must be escaped with the u flag`);
    pos += c.length;
    const cp = src.codePointAt(start)!;
    if (cp > 0xffff) pos = start + 2;
    return { type: 'char', value: src.slice(start, pos), start, end: pos };
  }

  function parseGroup(): Node {
    const start = pos;
    pos++;
    let kind: GroupKind = 'capture';
    let name: string | undefined;
    let mods: string | undefined;
    if (src[pos] === '?') {
      const rest = src.slice(pos, pos + 3);
      if (rest.startsWith('?:')) { kind = 'noncap'; pos += 2; }
      else if (rest.startsWith('?=')) { kind = 'lookahead'; pos += 2; }
      else if (rest.startsWith('?!')) { kind = 'neglookahead'; pos += 2; }
      else if (rest === '?<=') { kind = 'lookbehind'; pos += 3; }
      else if (rest === '?<!') { kind = 'neglookbehind'; pos += 3; }
      else if (rest.startsWith('?<')) {
        const m = /^\?<([\p{ID_Start}_$][\p{ID_Continue}$]*)>/u.exec(src.slice(pos));
        if (!m) fail('Invalid group name — names start with a letter, _ or $ and use letters, digits, _ or $', pos + 2);
        name = m![1]; kind = 'named'; pos += m![0].length;
        if (groups.some(g => g.name === name)) fail(`Group name "${name}" is used twice`, pos - m![0].length);
      } else if (rest.startsWith('?P<')) fail('(?P<name>…) is Python syntax — JavaScript uses (?<name>…)', pos);
      else if (rest.startsWith('?>')) fail('Atomic groups (?>…) are Java/PCRE only — JavaScript doesn\'t support them', pos);
      else {
        const m = /^\?([ims]*)(-[ims]*)?:/.exec(src.slice(pos));
        if (m) { kind = 'modifiers'; mods = m[1] + (m[2] ?? ''); pos += m[0].length; }
        else if (/^\?[ims-]+\)/.test(src.slice(pos))) fail('Inline flags like (?i) are Java/PCRE syntax — in JavaScript use the flag buttons, or (?i:…) for part of the pattern', pos);
        else fail('Unknown group type after "(?"', pos);
      }
    }
    let index: number | undefined;
    if (kind === 'capture' || kind === 'named') {
      index = ++groupCount;
      groups.push({ index, name, start, end: -1 });
    }
    const openEnd = pos;
    const body = parseAlt();
    if (src[pos] !== ')') fail('Missing ")" — this group is never closed', start);
    pos++;
    if (index) groups.find(g => g.index === index)!.end = pos;
    return { type: 'group', kind, name, index, body, openEnd, mods, start, end: pos };
  }

  function parseClass(): Node {
    const start = pos;
    pos++;
    let negated = false;
    if (src[pos] === '^') { negated = true; pos++; }
    const items: ClassItem[] = [];
    while (pos < src.length && src[pos] !== ']') {
      const a = classAtom();
      if (src[pos] === '-' && src[pos + 1] !== ']' && pos + 1 < src.length && a.kind !== 'esc') {
        const dash = pos;
        pos++;
        const b = classAtom();
        if (b.kind === 'esc') { items.push(a, { kind: 'char', value: '-', start: dash, end: dash + 1 }, b); continue; }
        const from = a.kind === 'char' ? a.value : '', to = b.kind === 'char' ? b.value : '';
        if (from.codePointAt(0)! > to.codePointAt(0)!) fail(`Range out of order: ${from}-${to}`, a.start);
        items.push({ kind: 'range', from, to, start: a.start, end: b.end });
      } else items.push(a);
    }
    if (src[pos] !== ']') fail('Missing "]" — this character set is never closed', start);
    pos++;
    return { type: 'class', negated, items, start, end: pos };
  }

  function classAtom(): ClassItem {
    const start = pos;
    if (src[pos] === '\\') {
      const e = parseEscape(true);
      if (e.type === 'escape' && e.kind === 'char') return { kind: 'char', value: e.value, start, end: pos };
      if (e.type === 'escape' && e.kind === 'nonboundary') fail('\\B can\'t be used inside [ ]', start);
      return { kind: 'esc', esc: (e as { kind: EscKind }).kind, value: (e as { value: string }).value, start, end: pos };
    }
    const cp = src.codePointAt(pos)!;
    pos += cp > 0xffff ? 2 : 1;
    return { kind: 'char', value: src.slice(start, pos), start, end: pos };
  }

  function parseEscape(inClass: boolean): Node {
    const start = pos;
    pos++;
    const c = src[pos];
    if (c === undefined) fail('The pattern ends with a lone "\\"', start);
    pos++;
    const mk = (kind: EscKind, value: string): Node => ({ type: 'escape', kind, value, start, end: pos });
    switch (c) {
      case 'd': return mk('digit', '\\d');
      case 'D': return mk('nondigit', '\\D');
      case 'w': return mk('word', '\\w');
      case 'W': return mk('nonword', '\\W');
      case 's': return mk('space', '\\s');
      case 'S': return mk('nonspace', '\\S');
      case 'b': return inClass ? mk('char', '\b') : mk('boundary', '\\b');
      case 'B': return mk('nonboundary', '\\B');
      case 'n': return mk('char', '\n');
      case 'r': return mk('char', '\r');
      case 't': return mk('char', '\t');
      case 'f': return mk('char', '\f');
      case 'v': return mk('char', '\v');
      case '0': return mk('char', '\0');
      case 'c': { const l = src[pos]; if (l && /[A-Za-z]/.test(l)) { pos++; return mk('control', String.fromCharCode(l.charCodeAt(0) % 32)); } return mk('char', '\\c'); }
      case 'x': { const h = /^[0-9a-fA-F]{2}/.exec(src.slice(pos)); if (h) { pos += 2; return mk('char', String.fromCharCode(parseInt(h[0], 16))); } return mk('char', 'x'); }
      case 'u': {
        const br = /^\{([0-9a-fA-F]+)\}/.exec(src.slice(pos));
        if (br && unicode) { if (parseInt(br[1], 16) > 0x10ffff) fail('There is no character with that number; the highest is \\u{10FFFF}', start); pos += br[0].length; return mk('char', String.fromCodePoint(parseInt(br[1], 16))); }
        const h = /^[0-9a-fA-F]{4}/.exec(src.slice(pos));
        if (h) { pos += 4; return mk('char', String.fromCharCode(parseInt(h[0], 16))); }
        return mk('char', 'u');
      }
      case 'p': case 'P': {
        const m = /^\{([^}]*)\}/.exec(src.slice(pos));
        if (unicode && m) { pos += m[0].length; return mk(c === 'p' ? 'prop' : 'nonprop', m[1]); }
        return mk('char', c);
      }
      case 'k': {
        const m = /^<([\p{ID_Start}_$][\p{ID_Continue}$]*)>/u.exec(src.slice(pos));
        if (m) { pos += m[0].length; return mk('namedref', m[1]); }
        return mk('char', 'k');
      }
      default:
        if (/[1-9]/.test(c) && !inClass) {
          const m = /^\d*/.exec(src.slice(pos))!;
          pos += m[0].length;
          return mk('backref', c + m[0]);
        }
        if (unicode && /[A-Za-z]/.test(c)) fail(`"\\${c}" isn't a valid escape with the u flag`, start);
        return mk('char', c);
    }
  }

  try {
    const ast = parseAlt();
    if (pos < src.length) fail('Unmatched ")" — there is no "(" for it', pos);
    // Back-references must point at a group that exists.
    const check = (n: Node) => walk(n, x => {
      if (x.type === 'escape' && x.kind === 'namedref' && !groups.some(g => g.name === x.value) && (unicode || groups.some(g => g.name))) fail(`\\k<${x.value}> refers to a group name that doesn't exist`, x.start);
    });
    check(ast);
    return { ast, groups };
  } catch (e) {
    if (e instanceof ParseError) return { ast: { type: 'alt', start: 0, end: src.length, branches: [[]], pipes: [] }, groups, error: e };
    throw e;
  }
}

export function walk(n: Node, fn: (n: Node, parents: Node[]) => void, parents: Node[] = []) {
  fn(n, parents);
  const p = [...parents, n];
  if (n.type === 'alt') n.branches.forEach(b => b.forEach(c => walk(c, fn, p)));
  else if (n.type === 'group') walk(n.body, fn, p);
  else if (n.type === 'quant') walk(n.target, fn, p);
}

// ── Colour tokens for the pattern editor ─────────────────────────────────────

export type TokKind = 'group' | 'class' | 'esc' | 'quant' | 'anchor' | 'alt' | 'dot' | 'text' | 'look' | 'ref';
export interface Tok { start: number; end: number; kind: TokKind; depth?: number }

export function tokens(ast: Node): Tok[] {
  const out: Tok[] = [];
  const rec = (n: Node, depth: number) => {
    switch (n.type) {
      case 'alt': {
        for (const p of n.pipes) out.push({ start: p, end: p + 1, kind: 'alt' });
        n.branches.forEach(b => b.forEach(c => rec(c, depth)));
        break;
      }
      case 'group': {
        const k: TokKind = n.kind.includes('look') ? 'look' : 'group';
        out.push({ start: n.start, end: n.openEnd, kind: k, depth });
        rec(n.body, depth + 1);
        out.push({ start: n.end - 1, end: n.end, kind: k, depth });
        break;
      }
      case 'quant': rec(n.target, depth); out.push({ start: n.target.end, end: n.end, kind: 'quant' }); break;
      case 'class': out.push({ start: n.start, end: n.end, kind: 'class' }); break;
      case 'escape': out.push({ start: n.start, end: n.end, kind: n.kind === 'backref' || n.kind === 'namedref' ? 'ref' : n.kind === 'char' ? 'text' : n.kind === 'boundary' || n.kind === 'nonboundary' ? 'anchor' : 'esc' }); break;
      case 'anchor': out.push({ start: n.start, end: n.end, kind: 'anchor' }); break;
      case 'dot': out.push({ start: n.start, end: n.end, kind: 'dot' }); break;
      case 'char': out.push({ start: n.start, end: n.end, kind: 'text' }); break;
    }
  };
  rec(ast, 0);
  return out.sort((a, b) => a.start - b.start);
}

// ── Plain-English explanation ────────────────────────────────────────────────

export interface Line { text: string; code?: string; depth: number; start: number; end: number; tone?: 'group' | 'look' | 'alt' }

const ESC_TEXT: Record<EscKind, string> = {
  digit: 'a digit (0–9)', nondigit: 'any character except a digit', word: 'a letter, digit or underscore', nonword: 'any character except a letter, digit or underscore',
  space: 'a whitespace character (space, tab, line break…)', nonspace: 'any character except whitespace', boundary: 'a word boundary',
  nonboundary: 'not a word boundary', prop: 'a character with Unicode property', nonprop: 'a character without Unicode property',
  backref: 'the same text that group', namedref: 'the same text that group', char: '', control: 'a control character',
};

const PROP: Record<string, string> = { L: 'letter', Letter: 'letter', Lu: 'uppercase letter', Ll: 'lowercase letter', N: 'number', Nd: 'decimal digit', P: 'punctuation', S: 'symbol', Z: 'separator', Emoji: 'emoji', 'Script=Devanagari': 'Devanagari (Hindi) character', 'sc=Devanagari': 'Devanagari (Hindi) character', 'Script=Latin': 'Latin-script character' };

const CHAR_NAME: Record<string, string> = { '\n': 'a line break (\\n)', '\r': 'a carriage return (\\r)', '\t': 'a tab', ' ': 'a space', '\f': 'a form feed', '\v': 'a vertical tab', '\0': 'a NUL character' };

function charText(v: string): string { return CHAR_NAME[v] ?? `"${v}"`; }

function escText(kind: EscKind, value: string): string {
  if (kind === 'char') return charText(value);
  if (kind === 'prop' || kind === 'nonprop') return `${kind === 'prop' ? 'a' : 'any character except a'} ${PROP[value] ?? `\\p{${value}}`}`;
  if (kind === 'backref') return `the same text that group #${value} matched`;
  if (kind === 'namedref') return `the same text that group "${value}" matched`;
  return ESC_TEXT[kind];
}

function classText(n: Extract<Node, { type: 'class' }>): string {
  const parts = n.items.map(it => it.kind === 'range' ? `${rangeName(it.from, it.to)}` : it.kind === 'char' ? (CHAR_NAME[it.value] ? CHAR_NAME[it.value].replace(/^an? /, '') : `"${it.value}"`) : escText(it.esc, it.value).replace(/^an? /, ''));
  if (!parts.length) return n.negated ? 'any character at all' : 'nothing (an empty set never matches)';
  return n.negated ? `any character except ${list(parts)}` : parts.length === 1 ? `one of: ${parts[0]}` : `one of: ${list(parts)}`;
}

function rangeName(a: string, b: string): string {
  if (a === 'a' && b === 'z') return 'a–z';
  if (a === 'A' && b === 'Z') return 'A–Z';
  if (a === '0' && b === '9') return '0–9';
  return `${a}–${b}`;
}

const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`);

function quantText(min: number, max: number, lazy: boolean): string {
  let s: string;
  if (min === 0 && max === Infinity) s = 'zero or more times';
  else if (min === 1 && max === Infinity) s = 'one or more times';
  else if (min === 0 && max === 1) s = 'optionally';
  else if (min === max) s = `exactly ${min} time${min === 1 ? '' : 's'}`;
  else if (max === Infinity) s = `${min} or more times`;
  else s = `${min} to ${max} times`;
  return s + (lazy ? ' (as few as possible)' : '');
}

function simple(n: Node, flags: string): string | null {
  switch (n.type) {
    case 'char': return charText(n.value);
    case 'escape': return escText(n.kind, n.value);
    case 'dot': return flags.includes('s') ? 'any character' : 'any character except a line break';
    case 'class': return classText(n);
    case 'anchor': return n.value === '^' ? (flags.includes('m') ? 'start of a line' : 'start of the text') : (flags.includes('m') ? 'end of a line' : 'end of the text');
    default: return null;
  }
}

const GROUP_TEXT: Record<GroupKind, string> = {
  capture: 'Capture group', named: 'Capture group', noncap: 'Group (not captured)', lookahead: 'Followed by', neglookahead: 'Not followed by',
  lookbehind: 'Preceded by', neglookbehind: 'Not preceded by', modifiers: 'Group with flags', atomic: 'Atomic group',
};

export function explain(ast: Node, src: string, flags: string): Line[] {
  const out: Line[] = [];
  const seq = (nodes: Node[], depth: number) => {
    // Merge runs of literal characters into one "Text" line.
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.type === 'char' || (n.type === 'escape' && n.kind === 'char' && !CHAR_NAME[n.value])) {
        let j = i, text = '';
        while (j < nodes.length && (nodes[j].type === 'char' || (nodes[j].type === 'escape' && (nodes[j] as { kind: string }).kind === 'char' && !CHAR_NAME[(nodes[j] as { value: string }).value]))) {
          text += (nodes[j] as { value: string }).value; j++;
        }
        if (j - i > 1) {
          out.push({ text: `The text "${text}"${flags.includes('i') ? ' (any case)' : ''}`, code: src.slice(n.start, nodes[j - 1].end), depth, start: n.start, end: nodes[j - 1].end });
          i = j - 1;
          continue;
        }
      }
      node(n, depth);
    }
  };
  const node = (n: Node, depth: number, suffix = '') => {
    const code = src.slice(n.start, n.end);
    switch (n.type) {
      case 'alt':
        if (n.branches.length === 1) { seq(n.branches[0], depth); return; }
        out.push({ text: `Either${suffix ? ' — ' + suffix : ''}`, depth, start: n.start, end: n.end, tone: 'alt' });
        n.branches.forEach((b, i) => {
          const s = b.length ? b[0].start : n.start, e = b.length ? b[b.length - 1].end : s;
          out.push({ text: b.length ? `Option ${i + 1}` : `Option ${i + 1}: nothing (empty — always matches)`, code: src.slice(s, e), depth: depth + 1, start: s, end: e, tone: 'alt' });
          seq(b, depth + 2);
        });
        return;
      case 'group': {
        let label = GROUP_TEXT[n.kind];
        if (n.index) label += ` #${n.index}${n.name ? ` "${n.name}"` : ''}`;
        if (n.kind === 'modifiers') label += ` (${n.mods})`;
        out.push({ text: label + (suffix ? `, ${suffix}` : ''), code: src.slice(n.start, n.openEnd) + '…)', depth, start: n.start, end: n.end, tone: n.kind.includes('look') ? 'look' : 'group' });
        node(n.body, depth + 1);
        return;
      }
      case 'quant': {
        const q = quantText(n.min, n.max, n.lazy);
        const s = simple(n.target, flags);
        if (s) { out.push({ text: `${cap(s)}, ${q}`, code, depth, start: n.start, end: n.end }); return; }
        node(n.target, depth, q);
        return;
      }
      default: {
        const s = simple(n, flags) ?? code;
        out.push({ text: cap(s) + (suffix ? `, ${suffix}` : ''), code, depth, start: n.start, end: n.end });
      }
    }
  };
  node(ast, 0);
  return out;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ── Lint ─────────────────────────────────────────────────────────────────────

export interface Warning { text: string; at: number; severity: 'warn' | 'info' }

const unbounded = (n: Node): boolean => {
  let found = false;
  walk(n, x => { if (x.type === 'quant' && x.max === Infinity) found = true; });
  return found;
};

/**
 * Can one repetition of this group be split into several repetitions in different ways?
 * True when it has alternatives, or when every part of it is itself optional/repeatable
 * (e.g. (a+)+, (\w+\s?)*). A required separator like (\.\w+)+ makes it safe.
 */
function ambiguous(body: Node): boolean {
  if (body.type !== 'alt') return true;
  if (body.branches.length > 1) return true;
  return body.branches[0].every(x => x.type === 'quant' || (x.type === 'group' && ambiguous(x.body)));
}

export function lint(ast: Node, src: string): Warning[] {
  const out: Warning[] = [];
  walk(ast, (n, parents) => {
    if (n.type === 'quant' && n.max > 1 && n.target.type === 'group' && unbounded(n.target.body) && ambiguous(n.target.body)) {
      if (!parents.some(p => p.type === 'quant' && p.max > 1)) {
        out.push({ severity: 'warn', at: n.start, text: `"${src.slice(n.start, n.end)}" repeats something that itself repeats — on text that almost matches, this can take forever (catastrophic backtracking).` });
      }
    }
    if (n.type === 'class') {
      for (const it of n.items) {
        if (it.kind === 'range' && it.from === 'A' && it.to === 'z') out.push({ severity: 'warn', at: it.start, text: '[A-z] also matches [ \\ ] ^ _ and ` — use [A-Za-z].' });
        if (it.kind === 'char' && it.value === '|' && n.items.length > 2) out.push({ severity: 'info', at: it.start, text: '"|" inside [ ] is a literal pipe, not "or".' });
      }
    }
    if (n.type === 'alt' && n.branches.length > 1 && n.branches.some(b => !b.length)) out.push({ severity: 'info', at: n.start, text: 'An empty option in "a|b|" always matches — did you mean to make it optional with "?"?' });
    if (n.type === 'dot' && /\w/.test(src[n.start - 1] ?? '') && /\w/.test(src[n.end] ?? '') && !parents.some(p => p.type === 'quant' && p.target === n)) {
      out.push({ severity: 'info', at: n.start, text: `"." matches any character — to match a literal dot (like in "example.com") write "\\.".` });
    }
  });
  return out;
}

// ── Java compatibility ───────────────────────────────────────────────────────

export function javaNotes(ast: Node, src: string, flags: string, groups: Parsed['groups']): string[] {
  const out: string[] = [];
  for (const g of groups) if (g.name && !/^[A-Za-z][A-Za-z0-9]*$/.test(g.name)) out.push(`Group name "${g.name}" isn't allowed in Java (letters and digits only, starting with a letter).`);
  if (/\[\^?\]/.test(src)) out.push('[] and [^] are JavaScript-only. In Java use (?!) for "never" and [\\s\\S] for "any character".');
  if (flags.includes('y')) out.push('The sticky flag (y) has no Java flag — start the pattern with \\G instead.');
  if (flags.includes('u') && /\\u\{/.test(src)) out.push('\\u{…} is written \\x{…} in Java.');
  walk(ast, n => {
    if (n.type === 'group' && (n.kind === 'lookbehind' || n.kind === 'neglookbehind') && unbounded(n.body)) {
      out.push('Java needs lookbehinds with a maximum length — "+", "*" or {n,} inside (?<=…) will fail to compile.');
    }
  });
  if (flags.includes('i') && /[^\x00-\x7f]/.test(src)) out.push('For case-insensitive matching of non-English letters, add Pattern.UNICODE_CASE in Java.');
  return [...new Set(out)];
}
