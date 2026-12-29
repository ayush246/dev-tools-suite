/**
 * Breaks a URL (or encoded string) into its parts and finds every part that holds JSON —
 * plain, percent-encoded (once or twice) or base64/base64url-encoded.
 */

export type PartKind = 'whole' | 'origin' | 'path' | 'param' | 'hash';

export interface Part {
  id: number;
  kind: PartKind;
  key?: string;
  /** Decoded value as shown to the user. */
  value: string;
  json?: unknown;
  /** How the JSON was found, e.g. "base64". */
  via?: string;
}

export interface Analysis {
  decoded: string;
  isUrl: boolean;
  parts: Part[];
  /** Parts holding JSON, in the order we prefer them: query params, then path (last segment first), then fragment. */
  jsonParts: Part[];
}

const PLACEHOLDER = 'https://placeholder.invalid';
const SCHEME = /^[a-z][\w+.-]*:\/\//i;
const B64 = /^[A-Za-z0-9+/_-]{8,}={0,2}$/;

const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/** Objects and arrays only — `page=2` is a number, not "JSON found in the URL". */
function tryJson(s: string): unknown | undefined {
  const t = s.trim();
  if (t[0] !== '{' && t[0] !== '[') return undefined;
  try { return JSON.parse(t); } catch { return undefined; }
}

function tryBase64Json(s: string): unknown | undefined {
  if (!B64.test(s)) return undefined;
  try {
    let b = s.replace(/-/g, '+').replace(/_/g, '/');
    while (b.length % 4) b += '=';
    const bin = atob(b);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
    return tryJson(text);
  } catch { return undefined; }
}

/** JSON in a value: as is, decoded once more, or base64. */
function findJson(v: string): { json: unknown; via?: string } | undefined {
  let j = tryJson(v);
  if (j !== undefined) return { json: j };
  const once = safeDecode(v);
  if (once !== v && (j = tryJson(once)) !== undefined) return { json: j, via: 'double-encoded' };
  if ((j = tryBase64Json(v)) !== undefined) return { json: j, via: 'base64' };
  return undefined;
}

function urlParts(s: string): { parts: Part[]; isUrl: boolean } | null {
  let full: string;
  const hasOrigin = SCHEME.test(s);
  if (hasOrigin) full = s;
  else if (/^[/?#]/.test(s)) full = PLACEHOLDER + s;
  else if (!s.includes('/') && s.includes('=')) full = PLACEHOLDER + '/?' + s; // bare query string a=1&b=2
  else full = PLACEHOLDER + '/' + s;

  let url: URL;
  try { url = new URL(full); } catch { return null; }

  let id = 0;
  const parts: Part[] = [];
  const add = (kind: PartKind, value: string, key?: string) => {
    const found = findJson(value);
    parts.push({ id: id++, kind, key, value, json: found?.json, via: found?.via });
  };
  if (hasOrigin) parts.push({ id: id++, kind: 'origin', value: url.origin });
  for (const seg of url.pathname.split('/').filter(Boolean)) add('path', safeDecode(seg));
  for (const [k, v] of url.searchParams) add('param', v, k);
  if (url.hash.length > 1) add('hash', safeDecode(url.hash.slice(1)));
  return { parts, isUrl: hasOrigin || parts.some(p => p.kind === 'param' || p.kind === 'hash') || parts.length > 1 };
}

function preferred(parts: Part[]): Part[] {
  const j = parts.filter(p => p.json !== undefined);
  return [
    ...j.filter(p => p.kind === 'whole'),
    ...j.filter(p => p.kind === 'param'),
    ...j.filter(p => p.kind === 'path').reverse(),
    ...j.filter(p => p.kind === 'hash'),
  ];
}

export function analyze(raw: string): Analysis {
  const input = raw.trim();
  const decoded = safeDecode(input);

  // The whole thing is JSON (maybe percent-encoded or base64).
  const whole = findJson(decoded) ?? findJson(input);
  if (whole) {
    const parts: Part[] = [{ id: 0, kind: 'whole', value: decoded, json: whole.json, via: whole.via }];
    return { decoded, isUrl: false, parts, jsonParts: parts };
  }

  // Parse the URL as pasted when it already looks like one (keeps encoded & and = inside values intact),
  // otherwise parse the decoded text. Fall back to the other if the first finds no JSON.
  const first = SCHEME.test(input) || /^[/?]/.test(input) ? input : decoded;
  const second = first === input ? decoded : input;
  let res = urlParts(first);
  if (!res || !preferred(res.parts).length) {
    const alt = second !== first ? urlParts(second) : null;
    if (alt && preferred(alt.parts).length) res = alt;
  }
  if (!res) return { decoded, isUrl: false, parts: [], jsonParts: [] };
  return { decoded, isUrl: res.isUrl, parts: res.parts, jsonParts: preferred(res.parts) };
}

/** Synthetic example — no real data. */
export function sampleUrl(): string {
  const filters = { category: 'shoes', size: { min: 7, max: 9 }, colours: ['black', 'blue'], maxPrice: 120 };
  const state = btoa(JSON.stringify({ returnTo: '/my-orders', tab: 'recent' })).replace(/=+$/, '');
  return 'https://shop.example.com/api/v1/search?q=running+shoes&page=3'
    + '&filters=' + encodeURIComponent(JSON.stringify(filters))
    + '&state=' + state + '#results';
}
