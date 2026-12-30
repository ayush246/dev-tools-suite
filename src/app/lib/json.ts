/** JSON without losing digits. JavaScript numbers hold about 16; longer whole numbers (many database ids) become bigint. */

const LONG = /\d{16}/;

export function parseJson(text: string): unknown {
  if (!LONG.test(text)) return JSON.parse(text);
  // `context.source` is the number as written. Browsers without it give the plain, rounded number.
  return JSON.parse(text, (_key, v, context?: { source?: string }) =>
    typeof v === 'number' && !Number.isSafeInteger(v) && /^-?\d+$/.test(context?.source ?? '') ? BigInt(context!.source!) : v);
}

const raw = (JSON as unknown as { rawJSON?: (s: string) => unknown }).rawJSON;

/** JSON.stringify for values from `parseJson`. */
export function toJson(v: unknown, indent?: number | string): string {
  // Only values that hold a bigint need the slower way; plain stringify refuses those.
  try { return JSON.stringify(v, null, indent); } catch (e) { if (!(e instanceof TypeError) || !/bigint/i.test(e.message)) throw e; }
  return JSON.stringify(v, (_key, x) => (typeof x === 'bigint' ? (raw ? raw(String(x)) : Number(x)) : x), indent);
}

/** Valid JSON with new spacing and nothing else changed: 1.0 stays 1.0, long numbers and escapes stay as written. '' puts it on one line. */
export function layoutJson(text: string, indent: string): string {
  const out: string[] = [], breaks: string[] = [], n = text.length;
  const line = (depth: number) => (indent ? (breaks[depth] ??= '\n' + indent.repeat(depth)) : '');
  const space = (c: number) => c === 32 || c === 10 || c === 13 || c === 9;
  let depth = 0;
  for (let i = 0; i < n;) {
    const c = text.charCodeAt(i);
    if (space(c)) { i++; continue; }
    if (c === 34) {
      let j = i + 1;
      for (let q = text.charCodeAt(j); q !== 34 && j < n; q = text.charCodeAt(j)) j += q === 92 ? 2 : 1;
      out.push(text.slice(i, j + 1));
      i = j + 1;
    } else if (c === 123 || c === 91) {
      let j = i + 1;
      while (space(text.charCodeAt(j))) j++;
      if (text.charCodeAt(j) === c + 2) { out.push(c === 123 ? '{}' : '[]'); i = j + 1; }
      else { out.push(text[i], line(++depth)); i = j; }
    } else if (c === 125 || c === 93) { out.push(line(--depth), text[i++]); }
    else if (c === 44) { out.push(',', line(depth)); i++; }
    else if (c === 58) { out.push(indent ? ': ' : ':'); i++; }
    else {
      let j = i + 1;
      for (let q = text.charCodeAt(j); j < n && !space(q) && q !== 44 && q !== 93 && q !== 125; q = text.charCodeAt(j)) j++;
      out.push(text.slice(i, j));
      i = j;
    }
  }
  return out.join('');
}
