/**
 * Minimal, forgiving e-mail (RFC 5322 / MIME) reader — pure functions, no DOM, no network.
 * Accepts a full original message (headers + body), a pasted body only, or an .eml file's text.
 */

export interface Address { name: string; address: string; domain: string; raw: string }

export interface Attachment { filename: string; contentType: string; size: number }

export interface HtmlLink { href: string; text: string }

export interface ParsedEmail {
  /** True when real headers were found (not just a pasted body). */
  hasHeaders: boolean;
  headers: Map<string, string[]>;
  from?: Address;
  replyTo?: Address;
  returnPath?: Address;
  to: string;
  subject: string;
  date: string;
  /** Readable body text (HTML turned into text, never rendered). */
  text: string;
  /** Text of the HTML version too, when it differs (scanned for wording, not shown). */
  altText: string;
  /** Links taken from HTML <a href> tags, with the words people saw. */
  htmlLinks: HtmlLink[];
  attachments: Attachment[];
  auth: AuthResults;
}

export type AuthValue = 'pass' | 'fail' | 'softfail' | 'neutral' | 'none' | 'temperror' | 'permerror' | 'policy' | '';
export interface AuthResults { spf: AuthValue; dkim: AuthValue; dmarc: AuthValue; source: string }

// ─── Headers ────────────────────────────────────────────────────────────────
const HEADER_LINE = /^[A-Za-z0-9][A-Za-z0-9-]*:[ \t]?/;
const KNOWN_HEADERS = /^(from|to|subject|date|received|return-path|reply-to|message-id|mime-version|content-type|delivered-to|authentication-results|dkim-signature|x-[a-z0-9-]+|arc-[a-z-]+|received-spf|cc|sender|thread-topic|importance):/i;

/** Split a pasted message into its header block and body. Returns empty headers when it is only a body. */
export function splitMessage(raw: string): { head: string; body: string } {
  const text = raw.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').replace(/^\s*\n/, '');
  const lines = text.split('\n');
  // Outlook "View source" / Gmail "Show original" sometimes begin with a few junk lines; allow up to 3.
  let start = 0;
  while (start < Math.min(3, lines.length) && !HEADER_LINE.test(lines[start])) start++;
  if (start >= lines.length || !HEADER_LINE.test(lines[start])) return { head: '', body: text };
  let end = start;
  let known = 0;
  for (; end < lines.length; end++) {
    const l = lines[end];
    if (l.trim() === '') break;
    if (/^[ \t]/.test(l)) continue;
    if (!HEADER_LINE.test(l)) return { head: '', body: text };
    if (KNOWN_HEADERS.test(l)) known++;
  }
  if (known < 2) return { head: '', body: text };
  return { head: lines.slice(start, end).join('\n'), body: lines.slice(end + 1).join('\n') };
}

export function parseHeaders(head: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const unfolded = head.replace(/\n[ \t]+/g, ' ');
  for (const line of unfolded.split('\n')) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const name = line.slice(0, i).trim().toLowerCase();
    const value = line.slice(i + 1).trim();
    if (!map.has(name)) map.set(name, []);
    map.get(name)!.push(value);
  }
  return map;
}

const first = (h: Map<string, string[]>, name: string) => h.get(name)?.[0] ?? '';

// ─── Encodings ──────────────────────────────────────────────────────────────
function bytesToString(bytes: Uint8Array, charset = 'utf-8'): string {
  const cs = charset.toLowerCase().replace(/^"|"$/g, '');
  try { return new TextDecoder(cs === 'us-ascii' ? 'utf-8' : cs).decode(bytes); }
  catch { return new TextDecoder('utf-8').decode(bytes); }
}

export function base64ToBytes(s: string): Uint8Array {
  const clean = s.replace(/[^A-Za-z0-9+/=_-]/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = clean.replace(/=+$/, '');
  const bin = atob(pad + '==='.slice((pad.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function qpToBytes(s: string): Uint8Array {
  const t = s.replace(/=\r?\n/g, '');
  const out: number[] = [];
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '=' && /^[0-9A-Fa-f]{2}$/.test(t.slice(i + 1, i + 3))) { out.push(parseInt(t.slice(i + 1, i + 3), 16)); i += 2; }
    else {
      const code = t.charCodeAt(i);
      if (code < 128) out.push(code);
      else out.push(...new TextEncoder().encode(c));
    }
  }
  return new Uint8Array(out);
}

/** Decode RFC 2047 "encoded words" like =?UTF-8?B?...?= in headers. */
export function decodeWords(s: string): string {
  return s.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=(\s+(?==\?))?/g, (_, cs: string, enc: string, data: string) => {
    try {
      const bytes = enc.toUpperCase() === 'B' ? base64ToBytes(data) : qpToBytes(data.replace(/_/g, ' '));
      return bytesToString(bytes, cs);
    } catch { return data; }
  });
}

export function parseAddress(value: string): Address | undefined {
  if (!value) return undefined;
  const raw = decodeWords(value).trim();
  const angle = /^(.*?)<([^>]*)>\s*$/.exec(raw);
  let name = '', address = '';
  if (angle) { name = angle[1].trim().replace(/^"(.*)"$/, '$1').trim(); address = angle[2].trim(); }
  else {
    const m = /([^\s<>"(),;]+@[^\s<>"(),;]+)/.exec(raw);
    address = m ? m[1] : raw;
    const paren = /\(([^)]*)\)/.exec(raw);
    if (paren) name = paren[1].trim();
  }
  address = address.replace(/^mailto:/i, '');
  const domain = address.includes('@') ? address.split('@').pop()!.toLowerCase().replace(/[>\s]/g, '') : '';
  return { name, address, domain, raw };
}

function param(header: string, key: string): string {
  const m = new RegExp(`(?:^|;)\\s*${key}\\*?=\\s*(?:"([^"]*)"|([^;\\s]*))`, 'i').exec(header);
  if (!m) return '';
  let v = m[1] ?? m[2] ?? '';
  // RFC 2231 filename*=utf-8''name%20here
  if (/^[\w-]+''/.test(v)) { try { v = decodeURIComponent(v.replace(/^[\w-]+''/, '')); } catch { /* keep */ } }
  return decodeWords(v);
}

// ─── HTML → text, without rendering ─────────────────────────────────────────
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', zwnj: '', zwj: '', shy: '' };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(code); } catch { return m; }
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function htmlToText(html: string): { text: string; links: HtmlLink[] } {
  const links: HtmlLink[] = [];
  let h = html.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, '');
  h = h.replace(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi, (_, attrs: string, inner: string) => {
    const hm = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const href = hm ? decodeEntities((hm[1] ?? hm[2] ?? hm[3] ?? '').trim()) : '';
    const text = decodeEntities(inner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (href && !/^#|^mailto:/i.test(href)) links.push({ href, text });
    return ` ${inner} `;
  });
  // Image-only links: keep the image alt text visible.
  h = h.replace(/<img\b[^>]*\balt\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi, (_, a, b) => ` ${a ?? b ?? ''} `);
  h = h.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h[1-6]|table|blockquote)\s*>/gi, '\n').replace(/<(li)\b[^>]*>/gi, '• ');
  h = h.replace(/<[^>]+>/g, '');
  const text = decodeEntities(h).replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return { text, links };
}

// ─── MIME ───────────────────────────────────────────────────────────────────
interface Part { headers: Map<string, string[]>; body: string }

function walk(part: Part, out: { texts: string[]; htmls: string[]; attachments: Attachment[] }, depth = 0): void {
  const ct = first(part.headers, 'content-type') || 'text/plain';
  const type = ct.split(';')[0].trim().toLowerCase();
  const disp = first(part.headers, 'content-disposition');
  const cte = first(part.headers, 'content-transfer-encoding').toLowerCase();
  if (type.startsWith('multipart/') && depth < 8) {
    const boundary = param(ct, 'boundary');
    if (!boundary) return;
    const chunks = part.body.split(new RegExp(`^--${boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?[ \\t]*$`, 'm'));
    for (const chunk of chunks.slice(1)) {
      const c = chunk.replace(/^\n/, '');
      if (!c.trim()) continue;
      const blank = c.search(/\n\n|^\n/);
      const head = blank < 0 ? c : c.slice(0, blank);
      const body = blank < 0 ? '' : c.slice(blank).replace(/^\n\n?/, '');
      walk({ headers: parseHeaders(head), body }, out, depth + 1);
    }
    return;
  }
  if (type === 'message/rfc822' && depth < 8) {
    const { head, body } = splitMessage(part.body);
    if (head) walk({ headers: parseHeaders(head), body }, out, depth + 1);
    return;
  }
  const filename = param(disp, 'filename') || param(ct, 'name');
  const decode = (): Uint8Array => cte === 'base64' ? base64ToBytes(part.body) : cte === 'quoted-printable' ? qpToBytes(part.body) : new TextEncoder().encode(part.body);
  if (filename || /^attachment/i.test(disp) || !(type.startsWith('text/') || type === '')) {
    const size = cte === 'base64' ? Math.floor(part.body.replace(/\s/g, '').length * 3 / 4) : part.body.length;
    out.attachments.push({ filename: filename || '(no name)', contentType: type, size });
    return;
  }
  const text = bytesToString(decode(), param(ct, 'charset') || 'utf-8');
  if (type === 'text/html') out.htmls.push(text); else out.texts.push(text);
}

function parseAuth(h: Map<string, string[]>): AuthResults {
  const res: AuthResults = { spf: '', dkim: '', dmarc: '', source: '' };
  // The top-most Authentication-Results is the one added by your own mail server; lower ones could be forged.
  const ar = h.get('authentication-results')?.[0] ?? h.get('arc-authentication-results')?.[0] ?? '';
  if (ar) {
    res.source = ar;
    for (const k of ['spf', 'dkim', 'dmarc'] as const) {
      const m = new RegExp(`\\b${k}\\s*=\\s*([a-z]+)`, 'i').exec(ar);
      if (m) res[k] = m[1].toLowerCase() as AuthValue;
    }
  }
  if (!res.spf) {
    const rs = first(h, 'received-spf');
    const m = /^\s*([a-z]+)/i.exec(rs);
    if (m) res.spf = m[1].toLowerCase() as AuthValue;
  }
  return res;
}

export function parseEmail(raw: string): ParsedEmail {
  const { head, body } = splitMessage(raw);
  const headers = parseHeaders(head);
  const hasHeaders = !!head;
  const out = { texts: [] as string[], htmls: [] as string[], attachments: [] as Attachment[] };
  if (hasHeaders) walk({ headers, body }, out);
  else if (/<(html|body|div|p|a|table|br)\b/i.test(body)) out.htmls.push(body);
  else out.texts.push(body);

  let text = out.texts.join('\n\n').trim();
  let altText = '';
  const htmlLinks: HtmlLink[] = [];
  if (out.htmls.length) {
    const conv = out.htmls.map(htmlToText);
    for (const c of conv) htmlLinks.push(...c.links);
    // Show the HTML version's text: it is what people actually see in their mail app (the plain part can differ).
    const htmlText = conv.map(c => c.text).join('\n\n');
    if (htmlText.trim()) { altText = text; text = htmlText; }
  }
  return {
    hasHeaders, headers,
    from: parseAddress(first(headers, 'from')),
    replyTo: parseAddress(first(headers, 'reply-to')),
    returnPath: parseAddress(first(headers, 'return-path')),
    to: decodeWords(first(headers, 'to')),
    subject: decodeWords(first(headers, 'subject')),
    date: first(headers, 'date'),
    text, altText, htmlLinks, attachments: out.attachments, auth: parseAuth(headers),
  };
}
