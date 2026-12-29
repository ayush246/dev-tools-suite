/** Tidying XML, and turning it into plain data and back. */

/** A problem in the person's text, with the line it's on when known (from 1). */
export class CodeError extends Error { constructor(message: string, readonly line?: number) { super(message); } }

function check(text: string): Document {
  const doc = new DOMParser().parseFromString(text.trim(), 'application/xml'), bad = doc.getElementsByTagName('parsererror')[0];
  if (bad) {
    const m = bad.textContent ?? '', line = /line\s*(?:number)?\s*(\d+)/i.exec(m), what = /mismatch: (\S+) line \d+ and (\S+)/.exec(m);
    throw new CodeError(what ? `<${what[1]}> is closed by </${what[2]}>. Every tag must be closed in order.` : 'This isn\'t valid XML. Look for a tag that isn\'t closed, or a bare & or <.', line ? +line[1] : undefined);
  }
  return doc;
}

/** Tags, comments and so on as they were written, so nothing inside them changes. */
const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE(?:[^[>]|\[[\s\S]*?\])*>|<\/?[^\s>/]+(?:"[^"]*"|'[^']*'|[^"'>])*>|[^<]+/gi;

/** `pad`: one level of indent, or null to leave out all space between tags. */
export function tidyXml(text: string, pad: string | null): string {
  check(text);
  const tokens = (text.trim().match(TOKEN) ?? []).map(s => ({ s, open: /^<[^!?/]/.test(s) && !/\/>$/.test(s), close: s.startsWith('</'), text: !s.startsWith('<') || s.startsWith('<![CDATA[') }));
  // An element with its own text keeps its content exactly as it is; space there can matter.
  const mixed = new Set<number>(), stack: number[] = [-1];
  tokens.forEach((t, i) => { if (t.text && t.s.trim()) mixed.add(stack.at(-1)!); if (t.open) stack.push(i); else if (t.close) stack.pop(); });
  const lines: string[] = [];
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.text && !t.s.trim()) continue;
    if (t.close) { depth--; lines.push((pad ?? '').repeat(depth) + t.s); continue; }
    let s = t.s;
    if (!t.text && !s.startsWith('<!') && !s.startsWith('<?')) s = s.replace(/"[^"]*"|'[^']*'|\s+/g, m => (/^\s/.test(m) ? ' ' : m)).replace(/ (?=\/?>$)/, '');
    if (t.open) {
      const next = tokens[i + 1], after = tokens[i + 2];
      if (mixed.has(i)) {
        for (let d = 1; d > 0 && ++i < tokens.length;) { const x = tokens[i]; if (x.open) d++; else if (x.close) d--; s += x.s; }
      } else if (next?.close) { s += next.s; i++; } else if (next?.text && after?.close) { s += after.s; i += 2; }
      else { lines.push((pad ?? '').repeat(depth) + s); depth++; continue; }
    }
    lines.push((pad ?? '').repeat(depth) + s);
  }
  return lines.join(pad === null ? '' : '\n');
}

/** Attributes get an "@" in front, and text beside them is "#text". Repeated tags become a list. */
export function fromXml(text: string): unknown {
  const read = (el: Element): unknown => {
    const out: [string, unknown][] = [...el.attributes].map(a => ['@' + a.name, a.value]);
    for (const c of el.children) out.push([c.tagName, read(c)]);
    const own = [...el.childNodes].filter(n => n.nodeType === 3 || n.nodeType === 4).map(n => n.nodeValue ?? '').join('').trim();
    if (!out.length) return own;
    if (own) out.push(['#text', own]);
    const map = new Map<string, unknown[]>();
    for (const [k, v] of out) map.set(k, [...(map.get(k) ?? []), v]);
    return Object.fromEntries([...map].map(([k, v]) => [k, v.length > 1 ? v : v[0]]));
  };
  const root = check(text).documentElement;
  return { [root.tagName]: read(root) };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, '');
const tag = (s: string) => { const t = s.trim().replace(/[^\p{L}\p{N}_.:-]+/gu, '_'); return /^[\p{L}_]/u.test(t) ? t : '_' + t; };

export function toXml(data: unknown, pad: string): string {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>'];
  const write = (name: string, v: unknown, depth: number) => {
    const sp = pad.repeat(depth);
    if (Array.isArray(v)) { if (!v.length) lines.push(`${sp}<${name}/>`); v.forEach(x => { if (Array.isArray(x)) write(name, { item: x }, depth); else write(name, x, depth); }); return; }
    if (v === null || v === undefined || v === '') { lines.push(`${sp}<${name}/>`); return; }
    if (typeof v !== 'object' || v instanceof Date) { lines.push(`${sp}<${name}>${esc(v instanceof Date ? v.toISOString() : String(v))}</${name}>`); return; }
    const all = Object.entries(v), plain = (x: unknown) => x === null || typeof x !== 'object';
    const attrs = all.filter(([k, x]) => k.startsWith('@') && k.length > 1 && plain(x)), kids = all.filter(([k, x]) => k !== '#text' && !(k.startsWith('@') && k.length > 1 && plain(x)));
    const own = (v as Record<string, unknown>)['#text'];
    const head = name + attrs.map(([k, x]) => ` ${tag(k.slice(1))}="${esc(String(x ?? '')).replace(/"/g, '&quot;')}"`).join('');
    if (!kids.length) { lines.push(own === undefined || own === '' ? `${sp}<${head}/>` : `${sp}<${head}>${esc(String(own))}</${name}>`); return; }
    lines.push(`${sp}<${head}>${own === undefined ? '' : esc(String(own))}`);
    for (const [k, x] of kids) write(tag(k), x, depth + 1);
    lines.push(`${sp}</${name}>`);
  };
  const keys = data && typeof data === 'object' && !Array.isArray(data) ? Object.keys(data) : [];
  // A single top name becomes the outer tag; anything else is wrapped, because XML allows only one.
  const only = keys.length === 1 && !/^[@#]/.test(keys[0]) ? (data as Record<string, unknown>)[keys[0]] : undefined;
  if (only !== undefined && !Array.isArray(only)) write(tag(keys[0]), only, 0);
  else write('root', Array.isArray(data) ? { item: data } : data, 0);
  return lines.join('\n');
}
