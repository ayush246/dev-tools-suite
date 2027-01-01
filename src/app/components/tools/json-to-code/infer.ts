/** Works out the shape of some JSON, so it can be written as types in a programming language. */

export type Scalar = 'string' | 'int' | 'long' | 'float' | 'bool' | 'datetime' | 'date' | 'any';
export type Shape =
  | { kind: Scalar }
  | { kind: 'array'; of: Shape }
  | { kind: 'object'; name: string; fields: Field[] }
  | { kind: 'union'; of: Shape[] };
/** `optional`: missing in some of the examples. `nullable`: sometimes null. */
export interface Field { key: string; shape: Shape; optional: boolean; nullable: boolean }
export type Obj = Extract<Shape, { kind: 'object' }>;

const DATETIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/, DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** Words of a key: "order_id", "orderId" and "Order ID" are all order + id. */
export const words = (s: string): string[] => s.replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2').replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const cap = (w: string) => w[0].toUpperCase() + w.slice(1).toLowerCase();
const start = (s: string, or: string) => (!s ? or : /^\d/.test(s) ? '_' + s : s);
export const pascal = (s: string) => start(words(s).map(cap).join(''), 'Item');
export const camel = (s: string) => { const p = words(s).map(cap).join(''); return start(p && p[0].toLowerCase() + p.slice(1), 'value'); };
export const snake = (s: string) => start(words(s).map(w => w.toLowerCase()).join('_'), 'value');

/** One thing out of a list: orders → order, categories → category. */
export function singular(w: string): string {
  if (/(ss|us|is|news|series|data)$/i.test(w) || w.length < 3) return w;
  if (/ies$/i.test(w) && w.length > 4) return w.slice(0, -3) + 'y';
  if (/(ch|sh|x|ss|z)es$/i.test(w)) return w.slice(0, -2);
  return /s$/i.test(w) ? w.slice(0, -1) : w;
}

interface Seen { strings: Set<'string' | 'datetime' | 'date'>; int: boolean; long: boolean; float: boolean; bool: boolean; nul: boolean; items: unknown[] | null; objects: Record<string, unknown>[] }

function look(values: unknown[], dates: boolean): Seen {
  const s: Seen = { strings: new Set(), int: false, long: false, float: false, bool: false, nul: false, items: null, objects: [] };
  for (const v of values) {
    if (v === null) s.nul = true;
    else if (typeof v === 'string') s.strings.add(dates && DATETIME.test(v) ? 'datetime' : dates && DATE.test(v) ? 'date' : 'string');
    else if (typeof v === 'bigint') s.long = true;
    else if (typeof v === 'number') { if (!Number.isInteger(v)) s.float = true; else if (Math.abs(v) > 2147483647) s.long = true; else s.int = true; }
    else if (typeof v === 'boolean') s.bool = true;
    else if (Array.isArray(v)) { s.items ??= []; for (const x of v) s.items.push(x); }
    else s.objects.push(v as Record<string, unknown>);
  }
  return s;
}

/** All `values` were found in the same place, so they become one shape. */
function merge(values: unknown[], name: string, dates: boolean): { shape: Shape; nullable: boolean } {
  const s = look(values, dates), out: Shape[] = [];
  if (s.objects.length) {
    const keys = new Map<string, unknown[]>();
    for (const o of s.objects) for (const k of Object.keys(o)) { const l = keys.get(k); if (l) l.push(o[k]); else keys.set(k, [o[k]]); }
    out.push({ kind: 'object', name, fields: [...keys].map(([key, found]) => ({ key, optional: found.length < s.objects.length, ...merge(found, pascal(key), dates) })) });
  }
  if (s.items) {
    const last = words(name), one = last.length ? [...last.slice(0, -1), singular(last[last.length - 1])].map(cap).join('') : 'Item', of = merge(s.items, one, dates);
    out.push({ kind: 'array', of: of.nullable && of.shape.kind !== 'any' ? { kind: 'union', of: [of.shape, { kind: 'any' }] } : of.shape });
  }
  if (s.strings.size) out.push({ kind: s.strings.size === 1 ? [...s.strings][0] : 'string' });
  if (s.float) out.push({ kind: 'float' }); else if (s.long) out.push({ kind: 'long' }); else if (s.int) out.push({ kind: 'int' });
  if (s.bool) out.push({ kind: 'bool' });
  return { shape: !out.length ? { kind: 'any' } : out.length === 1 ? out[0] : { kind: 'union', of: out }, nullable: s.nul };
}

const key = (s: Shape): string => s.kind === 'object' ? `{${s.fields.map(f => `${JSON.stringify(f.key)}${f.optional ? '?' : ''}${f.nullable ? '~' : ''}:${key(f.shape)}`).sort().join()}}` : s.kind === 'array' ? `[${key(s.of)}]` : s.kind === 'union' ? `(${s.of.map(key).join('|')})` : s.kind;

export interface Model { root: Shape; /** Every object, the outer ones first, each name once. */ objects: Obj[] }

/** `reserved`: names the language already uses, such as List. */
export function infer(json: unknown, rootName: string, dates: boolean, reserved: ReadonlySet<string> = new Set()): Model {
  const name = pascal(rootName || 'Root'), root = merge([json], name, dates).shape, objects: Obj[] = [], byKey = new Map<string, Obj>(), taken = new Set<string>();
  const visit = (s: Shape, parent: string): void => {
    if (s.kind === 'array') visit(s.of, parent);
    else if (s.kind === 'union') s.of.forEach(x => visit(x, parent));
    else if (s.kind === 'object') {
      // The same object in two places is written once.
      const same = byKey.get(key(s));
      if (same && s.fields.length) { s.name = same.name; return; }
      let n = reserved.has(s.name) ? s.name + 'Item' : s.name;
      if (taken.has(n.toLowerCase())) n = parent + n;
      for (let i = 2, base = n; taken.has(n.toLowerCase()); i++) n = base + i;
      taken.add(n.toLowerCase()); s.name = n; byKey.set(key(s), s); objects.push(s);
      for (const f of s.fields) visit(f.shape, n);
    }
  };
  visit(root, '');
  return { root, objects };
}
