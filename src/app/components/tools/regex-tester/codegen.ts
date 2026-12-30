/** Ready-to-paste code for a JS regex, in the languages this team uses (pure). */

export type Lang = 'js' | 'java' | 'mongo' | 'python';
export const LANG_LABEL: Record<Lang, string> = { js: 'JS / Angular', java: 'Java', mongo: 'MongoDB', python: 'Python' };

export interface Snippet { code: string; notes: string[] }

interface Group { index: number; name?: string }

const javaStr = (s: string) => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t') + '"';
const jsLiteral = (p: string, f: string) => `/${p.replace(/(\\.)|\//g, (m, esc) => esc ?? '\\/').replace(/\n/g, '\\n').replace(/\r/g, '\\r') || '(?:)'}/${f}`;
/** ^a|b$ is "starts with a, or ends with b", so a choice always gets its own brackets. */
const anchored = (p: string) => (!p.includes('|') && /^\^/.test(p) && /(^|[^\\])\$$/.test(p) ? p : `^(?:${p})$`);

/** JS replacement → Java replacement. */
function javaReplacement(r: string, groups: Group[], notes: string[]): string {
  return r.replace(REPL, (m, k: string | undefined, name?: string) => {
    if (m === '\\') return '\\\\';
    if (k === '&') return '$0';
    if (k === '`' || k === "'") { notes.push('$` and $\' (text before / after the match) have no Java equivalent.'); return '\\' + m; }
    if (name !== undefined && groups.some(g => g.name)) return '${' + name + '}';
    const n = groupNo(k, groups);
    return n ? '$' + n[0] + (/^\d/.test(n[1]) ? '\\' : '') + n[1] : k === '$' ? '\\$' : '\\' + m;
  });
}

/** The special parts of a JavaScript replacement text, plus a lone $ or \ that other languages would trip over. */
const REPL = /\$(\$|&|`|'|<([^>]*)>|\d{1,2})|\$|\\/g;
/** "$12" with two groups means group 1 and then a 2. Returns the group and what follows, or null when it is plain text. */
function groupNo(k: string | undefined, groups: Group[]): [number, string] | null {
  if (!k || !/^\d/.test(k)) return null;
  if (+k >= 1 && +k <= groups.length) return [+k, ''];
  return k.length === 2 && +k[0] >= 1 && +k[0] <= groups.length ? [+k[0], k[1]] : null;
}

function pyReplacement(r: string, groups: Group[], notes: string[]): string {
  return r.replace(REPL, (m, k: string | undefined, name?: string) => {
    if (m === '\\') return '\\\\';
    if (k === '$') return '$';
    if (k === '&') return '\\g<0>';
    if (k === '`' || k === "'") notes.push('$` and $\' (text before / after the match) have no Python equivalent.');
    if (name !== undefined && groups.some(g => g.name)) return `\\g<${name}>`;
    const n = groupNo(k, groups);
    return n ? `\\g<${n[0]}>${n[1]}` : m;
  });
}

export function snippet(lang: Lang, pattern: string, flags: string, groups: Group[], replace: string | null): Snippet {
  const notes: string[] = [];
  const g = flags.includes('g');
  const first = groups[0];
  const groupRef = (lang: Lang, gr: Group) => {
    if (lang === 'java') return gr.name ? `m.group("${gr.name}")` : `m.group(${gr.index})`;
    if (lang === 'python') return gr.name ? `m.group("${gr.name}")` : `m.group(${gr.index})`;
    return gr.name ? `m.groups.${gr.name}` : `m[${gr.index}]`;
  };

  if (lang === 'js') {
    const lit = jsLiteral(pattern, flags);
    const lines = [`const re = ${lit};`, ''];
    if (g) {
      lines.push('// Every match', 'for (const m of text.matchAll(re)) {', `  console.log(m[0], m.index${first ? `, ${groupRef('js', first)}` : ''});`, '}');
    } else {
      lines.push('// First match', 'const m = text.match(re);', `if (m) console.log(m[0], m.index${first ? `, ${groupRef('js', first)}` : ''});`);
    }
    lines.push('', '// Does the whole value match? (e.g. form input)', `const ok = ${jsLiteral(anchored(pattern), flags.replace(/[gy]/g, ''))}.test(value);`);
    lines.push('', '// Angular reactive forms', `control = new FormControl('', Validators.pattern(${jsLiteral(anchored(pattern), flags.replace(/[gy]/g, ''))}));`);
    if (replace !== null) lines.push('', '// Replace', `const result = text.replace(re, ${JSON.stringify(replace)});`);
    if (g) notes.push('With the g flag, re.test() and re.exec() remember lastIndex between calls — reuse a fresh RegExp or use match/matchAll.');
    return { code: lines.join('\n'), notes };
  }

  if (lang === 'java') {
    const f: string[] = [];
    if (flags.includes('i')) f.push('Pattern.CASE_INSENSITIVE');
    if (flags.includes('m')) f.push('Pattern.MULTILINE');
    if (flags.includes('s')) f.push('Pattern.DOTALL');
    if (flags.includes('u') && flags.includes('i')) f.push('Pattern.UNICODE_CASE');
    const lines = ['import java.util.regex.Matcher;', 'import java.util.regex.Pattern;', '',
      '// Compile once and reuse (Pattern is thread-safe; Matcher is not)',
      `private static final Pattern PATTERN = Pattern.compile(${javaStr(pattern)}${f.length ? ', ' + f.join(' | ') : ''});`, '',
      'Matcher m = PATTERN.matcher(text);',
      `${g ? 'while' : 'if'} (m.find()) {`,
      `    String match = m.group();${first ? `\n    String ${first.name ?? 'group1'} = ${groupRef('java', first)};` : ''}`,
      '}', '',
      '// Does the whole value match? (matches() needs the entire string to match)',
      'boolean ok = PATTERN.matcher(value).matches();', '',
      '// Bean Validation on a DTO field',
      `@jakarta.validation.constraints.Pattern(regexp = ${javaStr(pattern)}${f.includes('Pattern.CASE_INSENSITIVE') ? ', flags = jakarta.validation.constraints.Pattern.Flag.CASE_INSENSITIVE' : ''})`];
    if (replace !== null) lines.push('', '// Replace', `String result = PATTERN.matcher(text).${g ? 'replaceAll' : 'replaceFirst'}(${javaStr(javaReplacement(replace, groups, notes))});`);
    if (flags.includes('y')) notes.push('Sticky (y) has no Java flag — start the pattern with \\G.');
    notes.push('find() looks anywhere in the text (like JavaScript); matches() must match all of it — like wrapping the pattern in ^…$.');
    return { code: lines.join('\n'), notes };
  }

  if (lang === 'mongo') {
    const opts = flags.replace(/[^ims]/g, '');
    const lines = [
      '// mongosh',
      `db.collection.find({ field: { $regex: ${jsLiteral(pattern, opts)} } })`, '',
      '// As a string (aggregation, JSON, drivers)',
      `{ "field": { "$regex": ${JSON.stringify(pattern)}${opts ? `, "$options": "${opts}"` : ''} } }`, '',
      '// Java driver',
      `Filters.regex("field", ${javaStr(pattern)}${opts ? `, "${opts}"` : ''})`, '',
      '// Spring Data MongoDB',
      `Criteria.where("field").regex(${javaStr(pattern)}${opts ? `, "${opts}"` : ''})`,
    ];
    if (/[guy]/.test(flags)) notes.push('MongoDB ignores g, u and y — it only knows the i, m, s and x options.');
    if (/^\^[\w-]/.test(pattern) && !flags.includes('i')) notes.push('Starts with ^ and plain text, so MongoDB can use an index on this field.');
    else notes.push('Only a case-sensitive pattern starting with ^text can use an index — anything else scans every document.');
    notes.push('MongoDB uses PCRE, which is close to JavaScript but not identical (e.g. \\d may match non-ASCII digits).');
    return { code: lines.join('\n'), notes };
  }

  // Python
  const f: string[] = [];
  if (flags.includes('i')) f.push('re.IGNORECASE');
  if (flags.includes('m')) f.push('re.MULTILINE');
  if (flags.includes('s')) f.push('re.DOTALL');
  const py = pattern.replace(/\(\?<([A-Za-z_][\w]*)>/g, '(?P<$1>').replace(/\\k<([A-Za-z_][\w]*)>/g, '(?P=$1)');
  const raw = /\\$/.test(py.replace(/\\\\/g, '')) || /[\n\r]/.test(py) ? JSON.stringify(py) : `r"${py.replace(/(\\.)|"/g, (_m, esc) => esc ?? '\\"')}"`;
  const lines = ['import re', '', `pattern = re.compile(${raw}${f.length ? ', ' + f.join(' | ') : ''})`, ''];
  if (g) lines.push('for m in pattern.finditer(text):', `    print(m.group(0), m.start()${first ? ', ' + groupRef('python', first) : ''})`);
  else lines.push('m = pattern.search(text)', `if m:\n    print(m.group(0), m.start()${first ? ', ' + groupRef('python', first) : ''})`);
  lines.push('', '# Whole value', 'ok = pattern.fullmatch(value) is not None');
  if (replace !== null) lines.push('', `result = pattern.sub(${JSON.stringify(pyReplacement(replace, groups, notes))}, text${g ? '' : ', count=1'})`);
  if (py !== pattern) notes.push('Named groups were converted to Python\'s (?P<name>…) form.');
  return { code: lines.join('\n'), notes };
}
