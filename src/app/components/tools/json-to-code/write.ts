/** Writes the shape of some JSON as types in a programming language. */
import { Field, Model, Scalar, Shape, camel, infer, pascal, snake } from './infer';

export type Lang = 'typescript' | 'java' | 'csharp' | 'python' | 'go' | 'kotlin' | 'schema';
export interface LangInfo { id: Lang; label: string; ext: string; styles: { id: string; label: string }[] }
export const LANGS: LangInfo[] = [
  { id: 'typescript', label: 'TypeScript', ext: 'ts', styles: [{ id: 'interface', label: 'Interfaces' }, { id: 'type', label: 'Types' }] },
  { id: 'java', label: 'Java', ext: 'java', styles: [{ id: 'record', label: 'Records' }, { id: 'class', label: 'Classes (Lombok)' }] },
  { id: 'csharp', label: 'C#', ext: 'cs', styles: [{ id: 'record', label: 'Records' }, { id: 'class', label: 'Classes' }] },
  { id: 'python', label: 'Python', ext: 'py', styles: [{ id: 'dataclass', label: 'Dataclasses' }, { id: 'pydantic', label: 'Pydantic' }] },
  { id: 'go', label: 'Go', ext: 'go', styles: [] },
  { id: 'kotlin', label: 'Kotlin', ext: 'kt', styles: [] },
  { id: 'schema', label: 'JSON Schema', ext: 'schema.json', styles: [] },
];
export interface Options { lang: Lang; style: string; root: string; dates: boolean }

const set = (s: string) => new Set(s.split(' '));
/** Words that can't be the name of a field, and class names that are already taken. */
const WORDS: Record<Lang, ReadonlySet<string>> = {
  typescript: set(''),
  java: set('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null record var yield'),
  csharp: set(''),
  python: set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'),
  go: set(''),
  kotlin: set('as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while'),
  schema: set(''),
};
const NAMES: ReadonlySet<string> = set('Object String Integer Long Double Boolean List Map Date Record Array Number Symbol Error Any Optional Class Enum Type Set Void Function Promise Union Field BaseModel LocalDate OffsetDateTime DateOnly DateTimeOffset');

const q = (s: string) => JSON.stringify(s);
const isIdent = (s: string) => /^[A-Za-z_$][\w$]*$/.test(s);

/** Field names that are allowed and differ from each other. */
function naming(fields: Field[], make: (key: string) => string, banned: ReadonlySet<string>): [Field, string][] {
  const used = new Set<string>();
  return fields.map(f => {
    let n = make(f.key);
    if (banned.has(n)) n += '_';
    for (let i = 2, base = n; used.has(n); i++) n = `${base}${i}`;
    used.add(n);
    return [f, n];
  });
}

/** How a language writes a shape. `mixed` is what it uses when a value can be of several kinds. */
function typer(scalars: Record<Scalar, string>, list: (t: string) => string, mixed: string) {
  const t = (s: Shape): string => (s.kind === 'object' ? s.name : s.kind === 'array' ? list(t(s.of)) : s.kind === 'union' ? mixed : scalars[s.kind]);
  return t;
}

function typescript(m: Model, o: Options): string {
  const scalar: Record<Scalar, string> = { string: 'string', int: 'number', long: 'number', float: 'number', bool: 'boolean', datetime: 'string', date: 'string', any: 'unknown' };
  const t = (s: Shape): string => {
    if (s.kind === 'object') return s.name;
    if (s.kind === 'array') { const i = t(s.of); return / \| /.test(i) ? `(${i})[]` : `${i}[]`; }
    // Inside a union, "any" stands for null in a list.
    if (s.kind === 'union') return [...new Set(s.of.map(x => (x.kind === 'any' ? 'null' : t(x))))].join(' | ');
    return scalar[s.kind];
  };
  const type = (f: Field) => (f.shape.kind === 'any' && f.nullable ? 'null' : t(f.shape) + (f.nullable ? ' | null' : ''));
  const out = m.objects.map(x => {
    const body = x.fields.map(f => `  ${isIdent(f.key) ? f.key : q(f.key)}${f.optional ? '?' : ''}: ${type(f)};`).join('\n');
    return o.style === 'type' ? `export type ${x.name} = {\n${body}\n};` : `export interface ${x.name} {\n${body}\n}`;
  });
  if (m.root.kind !== 'object') out.unshift(`export type ${listName(m, o)} = ${t(m.root)};`);
  return out.join('\n\n') + '\n';
}
/** A list at the top needs a name that its items don't have already. */
function listName(m: Model, o: Options) { const n = pascal(o.root || 'Root'); return m.objects.some(x => x.name === n) ? n + 'List' : n; }

const BOX: Record<Scalar, string> = { string: 'String', int: 'Integer', long: 'Long', float: 'Double', bool: 'Boolean', datetime: 'OffsetDateTime', date: 'LocalDate', any: 'Object' };
function java(m: Model, o: Options): string {
  const t = typer(BOX, x => `List<${x}>`, 'Object'), plain: Partial<Record<string, string>> = { int: 'int', long: 'long', float: 'double', bool: 'boolean' };
  const body = m.objects.map(x => {
    const rows = naming(x.fields, camel, WORDS.java).map(([f, n]) => ({ note: n === f.key ? '' : `@JsonProperty(${q(f.key)}) `, decl: `${(!f.optional && !f.nullable && plain[f.shape.kind]) || t(f.shape)} ${n}` }));
    return o.style === 'class'
      ? `@Data\nclass ${x.name} {\n${rows.map(r => `    ${r.note}private ${r.decl};`).join('\n')}\n}`
      : `record ${x.name}(\n${rows.map(r => `    ${r.note}${r.decl}`).join(',\n')}\n) {}`;
  }).join('\n\n');
  const uses = [/@JsonProperty/.test(body) && 'com.fasterxml.jackson.annotation.JsonProperty', /\bLocalDate\b/.test(body) && 'java.time.LocalDate', /\bOffsetDateTime\b/.test(body) && 'java.time.OffsetDateTime', /\bList</.test(body) && 'java.util.List', o.style === 'class' && body && 'lombok.Data'].filter(Boolean);
  return [uses.map(u => `import ${u};`).join('\n'), topNote(m, t, '//'), body].filter(Boolean).join('\n\n') + '\n';
}

function csharp(m: Model, o: Options): string {
  const t = typer({ string: 'string', int: 'int', long: 'long', float: 'double', bool: 'bool', datetime: 'DateTimeOffset', date: 'DateOnly', any: 'object' }, x => `List<${x}>`, 'object');
  const body = m.objects.map(x => {
    const rows = naming(x.fields, pascal, new Set([x.name])).map(([f, n]) => {
      const maybe = f.optional || f.nullable || f.shape.kind === 'any';
      return `    [JsonPropertyName(${q(f.key)})]\n    public ${maybe ? '' : 'required '}${t(f.shape)}${maybe ? '?' : ''} ${n} { get; ${o.style === 'record' ? 'init' : 'set'}; }`;
    });
    return `public ${o.style === 'record' ? 'record' : 'class'} ${x.name}\n{\n${rows.join('\n\n')}\n}`;
  }).join('\n\n');
  const uses = [/DateOnly|DateTimeOffset/.test(body) && 'System', /List</.test(body) && 'System.Collections.Generic', /JsonPropertyName/.test(body) && 'System.Text.Json.Serialization'].filter(Boolean);
  return [uses.map(u => `using ${u};`).join('\n'), topNote(m, t, '//'), body].filter(Boolean).join('\n\n') + '\n';
}

function python(m: Model, o: Options): string {
  const scalar: Record<Scalar, string> = { string: 'str', int: 'int', long: 'int', float: 'float', bool: 'bool', datetime: 'datetime', date: 'date', any: 'Any' };
  const t = (s: Shape): string => (s.kind === 'object' ? s.name : s.kind === 'array' ? `list[${t(s.of)}]` : s.kind === 'union' ? [...new Set(s.of.map(x => (x.kind === 'any' ? 'None' : t(x))))].join(' | ') : scalar[s.kind]);
  const pyd = o.style === 'pydantic';
  // Python reads from top to bottom, so the inner classes come first.
  const body = [...m.objects].reverse().map(x => {
    const rows = naming(x.fields, pyd ? snake : k => (isIdent(k) && !k.includes('$') ? k : snake(k)), WORDS.python).map(([f, n]) => {
      const maybe = f.optional || f.nullable, type = f.shape.kind === 'any' ? 'Any' : t(f.shape) + (maybe ? ' | None' : ''), alias = pyd && n !== f.key;
      return { maybe, line: `    ${n}: ${type}${alias ? ` = Field(${maybe ? 'default=None, ' : ''}alias=${q(f.key)})` : maybe ? ' = None' : ''}${!pyd && n !== f.key ? `  # ${q(f.key)} in the JSON` : ''}` };
    });
    // A dataclass wants the fields without a default first.
    const lines = (pyd ? rows : [...rows.filter(r => !r.maybe), ...rows.filter(r => r.maybe)]).map(r => r.line);
    return `${pyd ? `class ${x.name}(BaseModel):` : `@dataclass\nclass ${x.name}:`}\n${lines.join('\n') || '    pass'}`;
  }).join('\n\n\n');
  const days = [/\bdate\b(?! in)/.test(body.replace(/^ {4}\w+:/gm, '')) && 'date', /\bdatetime\b/.test(body.replace(/^ {4}\w+:/gm, '')) && 'datetime'].filter(Boolean);
  const head = ['from __future__ import annotations', '', !pyd && body && 'from dataclasses import dataclass', days.length && `from datetime import ${days.join(', ')}`, /\bAny\b/.test(body) && 'from typing import Any', pyd && body && `\nfrom pydantic import BaseModel${/Field\(/.test(body) ? ', Field' : ''}`].filter(x => x !== false && x !== 0);
  return [head.join('\n'), topNote(m, t, '#'), body].filter(Boolean).join('\n\n\n') + '\n';
}

const GO_UP = set('id url uri api http https json xml html ip uuid sql ssl tls ui utc');
const goName = (k: string) => { const n = snake(k).split('_').filter(Boolean).map(w => (GO_UP.has(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(''); return /^\d/.test(n) || !n ? 'N' + n : n; };
function go(m: Model): string {
  const t = typer({ string: 'string', int: 'int', long: 'int64', float: 'float64', bool: 'bool', datetime: 'time.Time', date: 'string', any: 'any' }, x => `[]${x}`, 'any');
  const body = m.objects.map(x => {
    const rows = naming(x.fields, goName, new Set()).map(([f, n]) => {
      const type = t(f.shape), star = (f.optional || f.nullable) && !/^(\[\]|any$)/.test(type);
      return [n, (star ? '*' : '') + type, '`json:"' + f.key + (f.optional ? ',omitempty' : '') + '"`'];
    });
    // Lined up the way gofmt does.
    const w = [0, 1].map(i => Math.max(0, ...rows.map(r => r[i].length)));
    return `type ${x.name} struct {\n${rows.map(r => `\t${r[0].padEnd(w[0])} ${r[1].padEnd(w[1])} ${r[2]}`).join('\n')}\n}`;
  });
  if (m.root.kind !== 'object') body.unshift(`// The JSON is a ${t(m.root)}.`);
  return ['package main', /time\.Time/.test(body.join()) ? 'import "time"' : '', ...body].filter(Boolean).join('\n\n') + '\n';
}

function kotlin(m: Model): string {
  const t = typer({ string: 'String', int: 'Int', long: 'Long', float: 'Double', bool: 'Boolean', datetime: 'String', date: 'String', any: 'JsonElement' }, x => `List<${x}>`, 'JsonElement');
  const body = m.objects.map(x => {
    const rows = naming(x.fields, camel, WORDS.kotlin).map(([f, n]) => { const maybe = f.optional || f.nullable || f.shape.kind === 'any'; return `    ${n === f.key ? '' : `@SerialName(${q(f.key).replace(/\$/g, '\\$')}) `}val ${n}: ${t(f.shape)}${maybe ? '? = null' : ''}`; });
    return rows.length ? `@Serializable\ndata class ${x.name}(\n${rows.join(',\n')}\n)` : `@Serializable\nclass ${x.name}`;
  }).join('\n\n');
  const uses = [/@SerialName/.test(body) && 'kotlinx.serialization.SerialName', body && 'kotlinx.serialization.Serializable', /JsonElement/.test(body) && 'kotlinx.serialization.json.JsonElement'].filter(Boolean);
  return [uses.map(u => `import ${u}`).join('\n'), topNote(m, t, '//'), body].filter(Boolean).join('\n\n') + '\n';
}

const topNote = (m: Model, t: (s: Shape) => string, mark: string) => (m.root.kind === 'object' ? '' : `${mark} The JSON is a ${t(m.root)}.`);

function schema(m: Model, o: Options): string {
  const scalar: Record<Scalar, object> = { string: { type: 'string' }, int: { type: 'integer' }, long: { type: 'integer' }, float: { type: 'number' }, bool: { type: 'boolean' }, datetime: { type: 'string', format: 'date-time' }, date: { type: 'string', format: 'date' }, any: {} };
  const t = (s: Shape): object => (s.kind === 'object' ? { $ref: `#/$defs/${s.name}` } : s.kind === 'array' ? { type: 'array', items: t(s.of) } : s.kind === 'union' ? { anyOf: s.of.map(x => (x.kind === 'any' ? { type: 'null' } : t(x))) } : scalar[s.kind]);
  const field = (f: Field) => { const x = t(f.shape) as { type?: string; anyOf?: object[] }; return !f.nullable ? x : f.shape.kind === 'any' ? { type: 'null' } : x.anyOf ? { anyOf: [...x.anyOf, { type: 'null' }] } : typeof x.type === 'string' ? { ...x, type: [x.type, 'null'] } : { anyOf: [x, { type: 'null' }] }; };
  const defs = Object.fromEntries(m.objects.map(x => {
    const need = x.fields.filter(f => !f.optional).map(f => f.key);
    return [x.name, { type: 'object', properties: Object.fromEntries(x.fields.map(f => [f.key, field(f)])), ...(need.length ? { required: need } : {}) }];
  }));
  return JSON.stringify({ $schema: 'https://json-schema.org/draft/2020-12/schema', title: pascal(o.root || 'Root'), ...t(m.root), ...(m.objects.length ? { $defs: defs } : {}) }, null, 2) + '\n';
}

export function write(json: unknown, o: Options): string {
  const m = infer(json, o.root, o.dates, NAMES);
  switch (o.lang) {
    case 'typescript': return typescript(m, o);
    case 'java': return java(m, o);
    case 'csharp': return csharp(m, o);
    case 'python': return python(m, o);
    case 'go': return go(m);
    case 'kotlin': return kotlin(m);
    case 'schema': return schema(m, o);
  }
}

export const EXAMPLE = JSON.stringify({
  orderId: 'ORD-24017', createdAt: '2026-12-22T09:14:00Z', deliverOn: '2026-12-27', total: 60.5, paid: true, note: null,
  customer: { name: 'Alex Sample', email: 'alex@example.com', tags: ['gold', 'newsletter'] },
  items: [{ sku: 'TEA-0101', quantity: 1, price: 48.5 }, { sku: 'CUP-0207', quantity: 2, price: 6, 'gift-wrap': true }],
}, null, 2);
