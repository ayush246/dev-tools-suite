/**
 * HTTP Inspector — engine. Parses pasted HTTP headers and explains caching, security headers,
 * CORS, cookies and auth. Pure text analysis: nothing is fetched or sent.
 */
import { parseUa } from '../../../lib/ua';
import { base64Text } from '../../../lib/bytes';

export type Level = 'ok' | 'warn' | 'bad' | 'info';
export interface Finding { level: Level; title: string; detail?: string; }
export interface Section { id: string; title: string; findings: Finding[]; }

export interface Header { name: string; lower: string; value: string; }
export interface Message {
  kind: 'request' | 'response';
  /** True when the kind was guessed from the header names (no request/status line pasted). */
  guessed: boolean;
  method?: string;
  url?: string;
  status?: number;
  statusText?: string;
  headers: Header[];
}

// ── Header dictionary ────────────────────────────────────────

export type Cat = 'Caching' | 'Security' | 'CORS' | 'Cookies' | 'Auth' | 'Content' | 'Client' | 'Routing' | 'Server' | 'Other';
const H: Record<string, [Cat, string]> = {
  'cache-control': ['Caching', 'Who may store the response and for how long.'],
  'expires': ['Caching', 'Old-style expiry date; ignored when Cache-Control max-age is present.'],
  'pragma': ['Caching', 'Legacy HTTP/1.0 cache control; "no-cache" here usually means DevTools "Disable cache" is on.'],
  'etag': ['Caching', 'Version fingerprint of the response, used to ask "has it changed?" (If-None-Match → 304).'],
  'last-modified': ['Caching', 'When the resource last changed, used for If-Modified-Since → 304.'],
  'age': ['Caching', 'Seconds the response has been sitting in a shared cache (CDN/proxy).'],
  'vary': ['Caching', 'Request headers that change the response; caches keep a separate copy per value.'],
  'if-none-match': ['Caching', 'Conditional request: "send it only if the ETag changed", else 304 Not Modified.'],
  'if-modified-since': ['Caching', 'Conditional request: "send it only if changed since this date".'],
  'x-cache': ['Caching', 'CDN/proxy cache result (HIT or MISS).'],
  'cf-cache-status': ['Caching', 'Cloudflare cache result (HIT, MISS, DYNAMIC, BYPASS…).'],
  'x-cache-hits': ['Caching', 'How many times the CDN served this object from cache.'],
  'cdn-cache-control': ['Caching', 'Cache-Control aimed only at CDNs.'],
  'surrogate-control': ['Caching', 'Cache rules for CDNs/reverse proxies (Fastly, Varnish).'],

  'strict-transport-security': ['Security', 'HSTS: browsers must only use HTTPS for this site for max-age seconds.'],
  'content-security-policy': ['Security', 'CSP: where scripts, styles, images, frames etc. may load from. Main defence against XSS.'],
  'content-security-policy-report-only': ['Security', 'CSP in report-only mode: violations are reported, nothing is blocked.'],
  'x-content-type-options': ['Security', '"nosniff" stops browsers guessing content types (MIME sniffing).'],
  'x-frame-options': ['Security', 'Whether other sites may show this page in a frame (clickjacking).'],
  'referrer-policy': ['Security', 'How much of the URL is sent as Referer to other sites.'],
  'permissions-policy': ['Security', 'Which browser features (camera, geolocation, payment…) the page may use.'],
  'cross-origin-opener-policy': ['Security', 'COOP: isolates the window from cross-origin popups/openers.'],
  'cross-origin-embedder-policy': ['Security', 'COEP: only load cross-origin resources that opt in.'],
  'cross-origin-resource-policy': ['Security', 'CORP: which origins may embed this resource.'],
  'x-xss-protection': ['Security', 'Old XSS filter switch; removed from modern browsers.'],
  'x-permitted-cross-domain-policies': ['Security', 'Policy for Flash/PDF cross-domain requests.'],
  'expect-ct': ['Security', 'Certificate Transparency enforcement; obsolete.'],

  'access-control-allow-origin': ['CORS', 'Which origin may read this response from JavaScript.'],
  'access-control-allow-credentials': ['CORS', 'Whether cookies/auth may be included in cross-origin requests.'],
  'access-control-allow-methods': ['CORS', 'Methods allowed for cross-origin requests (preflight answer).'],
  'access-control-allow-headers': ['CORS', 'Request headers allowed for cross-origin requests (preflight answer).'],
  'access-control-expose-headers': ['CORS', 'Response headers JavaScript may read cross-origin.'],
  'access-control-max-age': ['CORS', 'How long the browser may cache the preflight answer (seconds).'],
  'access-control-request-method': ['CORS', 'Preflight: the method the real request will use.'],
  'access-control-request-headers': ['CORS', 'Preflight: the headers the real request will send.'],
  'origin': ['CORS', 'The site making the request (scheme + host + port).'],
  'timing-allow-origin': ['CORS', 'Origins allowed to see detailed Resource Timing.'],

  'set-cookie': ['Cookies', 'Stores a cookie in the browser.'],
  'cookie': ['Cookies', 'Cookies the browser is sending.'],

  'authorization': ['Auth', 'Credentials for this request (Bearer token, Basic user:password…).'],
  'proxy-authorization': ['Auth', 'Credentials for a proxy.'],
  'www-authenticate': ['Auth', 'How to authenticate (sent with 401).'],
  'x-api-key': ['Auth', 'API key (custom header).'],
  'x-csrf-token': ['Auth', 'Anti-CSRF token.'],
  'x-xsrf-token': ['Auth', 'Anti-CSRF token (Angular/axios convention).'],

  'content-type': ['Content', 'Media type of the body, e.g. application/json; charset=utf-8.'],
  'content-length': ['Content', 'Body size in bytes.'],
  'content-encoding': ['Content', 'Compression applied to the body (gzip, br, zstd).'],
  'content-disposition': ['Content', 'Show inline or download as a file (and its name).'],
  'content-language': ['Content', 'Language of the content.'],
  'transfer-encoding': ['Content', 'How the body is framed; "chunked" = streamed without a known length.'],
  'accept': ['Content', 'Response types the client accepts.'],
  'accept-encoding': ['Content', 'Compression the client understands.'],
  'accept-language': ['Content', 'Preferred languages, by weight q.'],
  'accept-ranges': ['Content', 'Server supports partial downloads (Range requests).'],
  'content-range': ['Content', 'Which part of the file this partial response contains.'],
  'range': ['Content', 'Request only part of the file.'],

  'user-agent': ['Client', 'Browser / app / library making the request.'],
  'referer': ['Client', 'Page that linked to or loaded this resource (spelling is historical).'],
  'sec-fetch-site': ['Client', 'Relationship to the requesting site: same-origin, same-site, cross-site or none.'],
  'sec-fetch-mode': ['Client', 'Request mode: navigate, cors, no-cors, same-origin, websocket.'],
  'sec-fetch-dest': ['Client', 'What the response will be used as: document, script, image, empty (fetch/XHR)…'],
  'sec-fetch-user': ['Client', '"?1" = navigation triggered by the user (click, typed URL).'],
  'sec-ch-ua': ['Client', 'Client hint: browser brands and major versions.'],
  'sec-ch-ua-mobile': ['Client', 'Client hint: "?1" on mobile.'],
  'sec-ch-ua-platform': ['Client', 'Client hint: operating system.'],
  'upgrade-insecure-requests': ['Client', 'Browser prefers HTTPS versions of URLs.'],
  'dnt': ['Client', 'Do Not Track preference (deprecated).'],
  'priority': ['Client', 'Request priority hint (u = urgency, i = incremental).'],
  'x-requested-with': ['Client', 'Usually "XMLHttpRequest" — marks AJAX requests (jQuery convention).'],

  'host': ['Routing', 'Domain (and port) the request is for.'],
  'location': ['Routing', 'Where to go next (redirects, or the new resource after 201).'],
  'x-forwarded-for': ['Routing', 'Original client IP, added by proxies/load balancers.'],
  'x-forwarded-proto': ['Routing', 'Original protocol (http/https) before the proxy.'],
  'x-forwarded-host': ['Routing', 'Original Host before the proxy.'],
  'forwarded': ['Routing', 'Standard form of the X-Forwarded-* headers.'],
  'via': ['Routing', 'Proxies the message passed through.'],
  'alt-svc': ['Routing', 'Other protocols/ports available, e.g. HTTP/3 (h3).'],
  'connection': ['Routing', 'Connection options (keep-alive, close, upgrade).'],
  'keep-alive': ['Routing', 'Keep-alive timeout and max requests.'],
  'upgrade': ['Routing', 'Switch protocol, e.g. to websocket.'],
  'retry-after': ['Routing', 'Wait this long (seconds or date) before retrying (429/503).'],

  'server': ['Server', 'Server software.'],
  'x-powered-by': ['Server', 'Framework/runtime behind the server.'],
  'date': ['Server', 'When the response was generated.'],
  'x-request-id': ['Server', 'Correlation ID — quote it when reporting a bug so logs can be found.'],
  'x-correlation-id': ['Server', 'Correlation ID — quote it when reporting a bug so logs can be found.'],
  'x-amzn-requestid': ['Server', 'AWS request ID — use it to find the call in CloudWatch logs.'],
  'x-amz-cf-id': ['Server', 'CloudFront request ID.'],
  'x-amz-cf-pop': ['Server', 'CloudFront edge location that served the response.'],
  'cf-ray': ['Server', 'Cloudflare request ID (ends with the data-centre code).'],
  'server-timing': ['Server', 'Server-side timing metrics, shown in DevTools Timing tab.'],
  'x-ratelimit-limit': ['Server', 'Rate limit: requests allowed per window.'],
  'x-ratelimit-remaining': ['Server', 'Rate limit: requests left in this window.'],
  'x-ratelimit-reset': ['Server', 'Rate limit: when the window resets.'],
  'ratelimit': ['Server', 'Rate limit status (standard header).'],
  'nel': ['Server', 'Network Error Logging policy.'],
  'report-to': ['Server', 'Where browsers send reports (CSP, NEL…).'],
  'reporting-endpoints': ['Server', 'Named endpoints for browser reports.'],
};

export function describe(lower: string): { cat: Cat; desc: string } {
  const d = H[lower];
  if (d) return { cat: d[0], desc: d[1] };
  if (lower.startsWith('x-ratelimit') || lower.startsWith('ratelimit')) return { cat: 'Server', desc: 'Rate-limit information.' };
  if (lower.startsWith('sec-ch-')) return { cat: 'Client', desc: 'Client hint about the device or browser.' };
  if (lower.startsWith('x-amz')) return { cat: 'Server', desc: 'AWS-specific header.' };
  return { cat: 'Other', desc: lower.startsWith('x-') ? 'Custom (non-standard) header.' : '' };
}

const STATUS: Record<number, string> = {
  100: 'Continue', 101: 'Switching Protocols (e.g. to WebSocket)', 103: 'Early Hints',
  200: 'OK', 201: 'Created — see Location for the new resource', 202: 'Accepted — processing continues in the background',
  204: 'No Content — success with an empty body', 206: 'Partial Content (Range request)',
  301: 'Moved Permanently — browsers and search engines remember it', 302: 'Found — temporary redirect',
  303: 'See Other — fetch the Location with GET', 304: 'Not Modified — use your cached copy',
  307: 'Temporary Redirect — repeat with the same method and body', 308: 'Permanent Redirect — same method and body',
  400: 'Bad Request — the server could not understand the request', 401: 'Unauthorized — missing or invalid credentials',
  403: 'Forbidden — authenticated (or not) but not allowed', 404: 'Not Found', 405: 'Method Not Allowed — see the Allow header',
  406: 'Not Acceptable — no format matching Accept', 408: 'Request Timeout', 409: 'Conflict — e.g. a version or duplicate clash',
  410: 'Gone — removed for good', 412: 'Precondition Failed (If-Match etc.)', 413: 'Payload Too Large',
  415: 'Unsupported Media Type — check Content-Type', 422: 'Unprocessable Content — validation failed',
  425: 'Too Early', 428: 'Precondition Required', 429: 'Too Many Requests — rate limited, see Retry-After',
  431: 'Request Header Fields Too Large — often too many/large cookies', 451: 'Unavailable For Legal Reasons',
  500: 'Internal Server Error — a bug or crash on the server', 501: 'Not Implemented',
  502: 'Bad Gateway — a proxy/load balancer got a bad answer from the app', 503: 'Service Unavailable — overloaded or in maintenance',
  504: 'Gateway Timeout — the app took too long to answer the proxy',
};
export const statusText = (s: number) => STATUS[s] ?? (s < 200 ? 'Informational' : s < 300 ? 'Success' : s < 400 ? 'Redirect' : s < 500 ? 'Client error' : 'Server error');

// ── Parsing ──────────────────────────────────────────────────

const REQ_LINE = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE|CONNECT)\s+(\S+)(?:\s+HTTP\/[\d.]+)?$/i;
const STATUS_LINE = /^HTTP\/[\d.]+\s+(\d{3})(?:\s+(.*))?$/i;
const HEADER = /^(:?[A-Za-z0-9!#$%&'*+.^_`|~-]+):\s?(.*)$/;
const REQ_ONLY = new Set(['host', 'user-agent', 'accept', 'accept-language', 'accept-encoding', 'cookie', 'origin', 'referer', 'authorization', 'if-none-match', 'if-modified-since', 'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest', 'upgrade-insecure-requests', 'access-control-request-method', 'range']);
const RES_ONLY = new Set(['set-cookie', 'server', 'etag', 'last-modified', 'age', 'vary', 'strict-transport-security', 'content-security-policy', 'x-frame-options', 'access-control-allow-origin', 'x-powered-by', 'location', 'www-authenticate', 'expires', 'x-cache', 'cf-cache-status', 'accept-ranges', 'retry-after', 'alt-svc']);

/** Normalise the many ways people copy headers into plain "Name: value" lines. */
function normalise(text: string): string[] {
  let lines = text.replace(/\r/g, '').split('\n');
  // cURL: -H 'Name: value' / --header "Name: value"
  if (lines.some(l => /(^|\s)(-H|--header)\s+['"]/.test(l))) {
    const out: string[] = [];
    for (const m of text.matchAll(/(?:-H|--header)\s+(['"])((?:\\.|(?!\1).)*)\1/g)) out.push(m[2].replace(/\\(.)/g, '$1'));
    const u = text.match(/curl\s+(?:[\s\S]*?\s)?['"]?(https?:\/\/[^\s'"]+)/);
    const x = text.match(/(?:-X|--request)\s+['"]?([A-Z]+)/);
    const cookie = text.match(/\s(?:-b|--cookie)\s+(['"])((?:\\.|(?!\1).)*)\1/);
    if (cookie) out.push(`Cookie: ${cookie[2]}`);
    // Sending data without naming a method makes it a POST.
    if (u) out.unshift(`${x?.[1] ?? (/\s(?:-d|--data(?:-\w+)?|-F|--form|--json)\s/.test(text) ? 'POST' : 'GET')} ${u[1]}`);
    return out;
  }
  // Chrome DevTools table copy: name and value on alternate lines.
  const nonEmpty = lines.filter(l => l.trim());
  const withColon = nonEmpty.filter(l => HEADER.test(l.trim()) || STATUS_LINE.test(l.trim()) || REQ_LINE.test(l.trim())).length;
  if (nonEmpty.length >= 4 && nonEmpty.length % 2 === 0 && withColon / nonEmpty.length < 0.3
    && nonEmpty.filter((_, i) => i % 2 === 0).every(l => /^:?[A-Za-z0-9-]+$/.test(l.trim()))) {
    lines = [];
    for (let i = 0; i < nonEmpty.length; i += 2) lines.push(`${nonEmpty[i].trim()}: ${nonEmpty[i + 1].trim()}`);
  }
  return lines;
}

export function parse(text: string): { messages: Message[]; skipped: number } {
  const lines = normalise(text);
  const messages: Message[] = [];
  let cur = null as Message | null;
  let skipped = 0;
  let afterBlank = false;
  const start = (m: Omit<Message, 'headers'>) => { cur = { ...m, headers: [] }; messages.push(cur); };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { afterBlank = !!cur?.headers.length; continue; }
    let m: RegExpMatchArray | null;
    if ((m = line.match(STATUS_LINE))) { start({ kind: 'response', guessed: false, status: +m[1], statusText: m[2] }); afterBlank = false; continue; }
    if ((m = line.match(REQ_LINE))) { start({ kind: 'request', guessed: false, method: m[1].toUpperCase(), url: m[2] }); afterBlank = false; continue; }
    if (/^\s/.test(raw) && cur && (cur as Message).headers.length && !afterBlank) {
      const c = cur as Message; c.headers[c.headers.length - 1].value += ' ' + line; continue; // folded line
    }
    if ((m = line.match(HEADER))) {
      let name = m[1], value = m[2].trim();
      // A blank line after headers then more headers = a second message pasted without a start line.
      if (!cur || afterBlank) start({ kind: 'request', guessed: true });
      afterBlank = false;
      const c = cur as unknown as Message;
      if (name.startsWith(':')) {
        // HTTP/2 pseudo-headers
        const p = name.slice(1).toLowerCase();
        if (p === 'status') { c.kind = 'response'; c.status = +value; c.guessed = false; continue; }
        if (p === 'method') { c.kind = 'request'; c.method = value.toUpperCase(); c.guessed = false; continue; }
        if (p === 'path') { c.url = value + (c.url ?? ''); continue; }
        if (p === 'authority') { name = 'host'; }
        else continue;
      }
      c.headers.push({ name, lower: name.toLowerCase(), value });
    } else {
      skipped++; // body text or noise
    }
  }
  for (const msg of messages) {
    if (!msg.guessed) continue;
    const names = msg.headers.map(h => h.lower);
    const req = names.filter(n => REQ_ONLY.has(n)).length, res = names.filter(n => RES_ONLY.has(n)).length;
    msg.kind = res > req ? 'response' : 'request';
  }
  return { messages: messages.filter(m => m.headers.length || m.status || m.method), skipped };
}

// ── Helpers ──────────────────────────────────────────────────

const get = (m: Message, n: string) => m.headers.find(h => h.lower === n)?.value;
const all = (m: Message, n: string) => m.headers.filter(h => h.lower === n).map(h => h.value);

export function human(sec: number): string {
  if (!Number.isFinite(sec)) return '—';
  if (sec <= 0) return '0 seconds';
  const u: [number, string][] = [[31536000, 'year'], [2592000, 'month'], [86400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']];
  for (const [s, n] of u) if (sec >= s) { const v = Math.round((sec / s) * 10) / 10; return `${v} ${n}${v === 1 ? '' : 's'}`; }
  return `${sec} seconds`;
}

export const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

function directives(v: string, sep = ','): Map<string, string> {
  const map = new Map<string, string>();
  for (const part of v.split(sep)) {
    const [k, ...rest] = part.trim().split('=');
    if (k) map.set(k.toLowerCase(), rest.join('=').replace(/^"|"$/g, ''));
  }
  return map;
}

// ── Sensitive values ─────────────────────────────────────────

const SENSITIVE = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|api-key|apikey|x-auth-token|x-access-token|x-csrf-token|x-xsrf-token|x-amz-security-token)$|token|secret|password|signature|session|api[-_]?key/i;
export const isSensitive = (lower: string) => SENSITIVE.test(lower);

function maskToken(v: string): string {
  if (v.length <= 8) return '•'.repeat(Math.max(4, v.length));
  return `${v.slice(0, 4)}…${'•'.repeat(4)} (${v.length} chars)`;
}

/** Tokens and keys carried in a web address. */
const maskUrl = (u: string) => u.replace(/([?&#][\w.[\]-]*(?:token|key|secret|passw(?:or)?d|code|sig|signature|session|jwt|auth)[\w.[\]-]*=)[^&#\s]+/gi, '$1••••');

/** Hide secrets but keep the shape: scheme names, cookie names and attributes stay readable. */
export function mask(h: Header): string {
  if (!isSensitive(h.lower)) return maskUrl(h.value);
  if (h.lower === 'cookie') return h.value.split(';').map(p => { const [k] = p.split('='); return `${k.trim()}=••••`; }).join('; ');
  if (h.lower === 'set-cookie') {
    const [pair, ...attrs] = h.value.split(';');
    return [`${pair.split('=')[0].trim()}=••••`, ...attrs.map(a => a.trim())].join('; ');
  }
  const m = h.value.match(/^(\w+)\s+(.+)$/);
  if (m && /^(bearer|basic|digest|token|apikey|hmac|aws4-hmac-sha256)$/i.test(m[1])) return `${m[1]} ${maskToken(m[2])}`;
  return maskToken(h.value);
}

export function redactedText(messages: Message[]): string {
  return messages.map(m => [
    m.kind === 'response' && m.status ? `HTTP/1.1 ${m.status}${m.statusText ? ' ' + m.statusText : ''}` : m.method ? `${m.method} ${maskUrl(m.url ?? '/')} HTTP/1.1` : '',
    ...m.headers.map(h => `${h.name}: ${mask(h)}`),
  ].filter(Boolean).join('\n')).join('\n\n');
}

// ── JWT peek (for Authorization: Bearer) ─────────────────────

export function peekJwt(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const json = (s: string) => JSON.parse(base64Text(s) ?? '');
    const header = json(parts[0]), payload = json(parts[1]);
    return header && payload && typeof header === 'object' && typeof payload === 'object' ? { header, payload } : null;
  } catch { return null; }
}

// ── Cookies ──────────────────────────────────────────────────

export interface CookieInfo {
  name: string; value: string; attrs: Map<string, string>;
  expiry: string; flags: string[]; findings: Finding[];
}

export function parseSetCookie(v: string, now = Date.now()): CookieInfo {
  const [pair, ...rest] = v.split(';');
  const eq = pair.indexOf('=');
  const name = (eq < 0 ? pair : pair.slice(0, eq)).trim(), value = eq < 0 ? '' : pair.slice(eq + 1).trim();
  const attrs = new Map<string, string>();
  for (const a of rest) { const i = a.indexOf('='); const k = (i < 0 ? a : a.slice(0, i)).trim().toLowerCase(); if (k) attrs.set(k, i < 0 ? '' : a.slice(i + 1).trim()); }
  const f: Finding[] = [];
  const secure = attrs.has('secure'), httpOnly = attrs.has('httponly'), same = attrs.get('samesite')?.toLowerCase();
  let expiry = 'Session (deleted when the browser closes)';
  if (attrs.has('max-age')) {
    const s = Number(attrs.get('max-age'));
    expiry = s <= 0 ? 'Deletes the cookie now' : `Expires in ${human(s)}`;
  } else if (attrs.has('expires')) {
    const t = Date.parse(attrs.get('expires')!);
    expiry = Number.isNaN(t) ? `Unreadable date "${attrs.get('expires')}"` : t <= now ? 'Already expired: deletes the cookie' : `Expires in ${human((t - now) / 1000)}`;
  }
  if (same === 'none' && !secure) f.push({ level: 'bad', title: 'SameSite=None without Secure', detail: 'Browsers reject this cookie. Add Secure.' });
  if (!same) f.push({ level: 'info', title: 'No SameSite attribute', detail: 'Chrome and Edge treat it as Lax: not sent on cross-site POSTs, iframes or fetches.' });
  if (!secure) f.push({ level: 'warn', title: 'Not Secure', detail: 'Can be sent over plain HTTP.' });
  if (!httpOnly && /sess|sid|token|auth|jwt|login/i.test(name)) f.push({ level: 'warn', title: 'Looks like a session cookie but is not HttpOnly', detail: 'JavaScript (and any XSS) can read it.' });
  if (name.startsWith('__Host-') && (!secure || attrs.get('path') !== '/' || attrs.has('domain'))) f.push({ level: 'bad', title: '__Host- prefix rules broken', detail: 'Needs Secure, Path=/ and no Domain, or the browser rejects it.' });
  if (name.startsWith('__Secure-') && !secure) f.push({ level: 'bad', title: '__Secure- prefix without Secure', detail: 'The browser rejects it.' });
  if (v.length > 4096) f.push({ level: 'bad', title: `Too big (${bytes(v.length)})`, detail: 'Browsers drop cookies over 4 KB.' });
  const flags = [secure && 'Secure', httpOnly && 'HttpOnly', same && `SameSite=${attrs.get('samesite')}`, attrs.get('domain') && `Domain=${attrs.get('domain')}`, attrs.get('path') && `Path=${attrs.get('path')}`, attrs.has('partitioned') && 'Partitioned'].filter(Boolean) as string[];
  return { name, value, attrs, expiry, flags, findings: f };
}

// ── Analysis ─────────────────────────────────────────────────

export function analyse(m: Message, checkOrigin = ''): Section[] {
  const sections: Section[] = [];
  const add = (id: string, title: string, findings: Finding[]) => { if (findings.length) sections.push({ id, title, findings }); };
  const isRes = m.kind === 'response';
  const ct = (get(m, 'content-type') ?? '').toLowerCase();
  const isHtml = ct.includes('text/html') || (!ct && isRes && m.status !== 204 && m.status !== 304);

  // Overview
  const ov: Finding[] = [];
  if (isRes && m.status) {
    ov.push({ level: m.status >= 500 ? 'bad' : m.status >= 400 ? 'warn' : 'ok', title: `${m.status} ${statusText(m.status)}` });
    const loc = get(m, 'location');
    if (loc && m.status >= 300 && m.status < 400) ov.push({ level: 'info', title: `Redirects to ${loc}` });
    const ra = get(m, 'retry-after');
    if (ra) ov.push({ level: 'info', title: `Retry after ${/^\d+$/.test(ra) ? human(+ra) : ra}` });
  }
  if (m.method) ov.push({ level: 'info', title: `${m.method} ${m.url ?? ''}`.trim(), detail: m.method === 'OPTIONS' && get(m, 'access-control-request-method') ? 'This is a CORS preflight.' : undefined });
  if (ct) ov.push({ level: 'info', title: `Body: ${ct}`, detail: [get(m, 'content-encoding') && `compressed with ${get(m, 'content-encoding')}`, get(m, 'content-length') && bytes(+get(m, 'content-length')!)].filter(Boolean).join(' · ') || undefined });
  const ids = ['x-request-id', 'x-correlation-id', 'x-amzn-requestid', 'cf-ray', 'x-amz-cf-id'].map(n => get(m, n) && `${n}: ${get(m, n)}`).filter(Boolean);
  if (ids.length) ov.push({ level: 'info', title: 'Request ID for log searches', detail: ids.join(' · ') });
  if (isRes && ct.startsWith('text/') && !ct.includes('charset')) ov.push({ level: 'info', title: 'No charset in Content-Type', detail: 'Add "; charset=utf-8" to avoid garbled characters.' });
  add('overview', 'Overview', ov);

  // Caching
  const c: Finding[] = [];
  if (isRes) {
    const cc = get(m, 'cache-control');
    const d = directives(cc ?? '');
    if (cc) {
      if (d.has('no-store')) c.push({ level: 'info', title: 'Never stored', detail: 'no-store: no browser or CDN keeps a copy. Right for personal or sensitive data.' });
      else {
        if (d.has('no-cache')) c.push({ level: 'info', title: 'Stored, but re-checked every time', detail: 'no-cache: the cache must ask the server (304 if unchanged) before using its copy.' });
        if (d.has('max-age')) c.push({ level: 'info', title: `Browser keeps it fresh for ${human(+d.get('max-age')!)}`, detail: `max-age=${d.get('max-age')}` });
        if (d.has('s-maxage')) c.push({ level: 'info', title: `CDNs/proxies keep it for ${human(+d.get('s-maxage')!)}`, detail: `s-maxage=${d.get('s-maxage')}` });
        if (d.has('private')) c.push({ level: 'info', title: 'Only the user\'s browser may store it', detail: 'private: CDNs and shared proxies must not.' });
        if (d.has('public')) c.push({ level: 'info', title: 'Any cache may store it', detail: 'public: even CDNs, and even if the request had Authorization.' });
        if (d.has('immutable')) c.push({ level: 'ok', title: 'Immutable', detail: 'Never re-checked while fresh. Ideal for files with a hash in their name.' });
        if (d.has('stale-while-revalidate')) c.push({ level: 'info', title: `May serve a stale copy for ${human(+d.get('stale-while-revalidate')!)} while refreshing in the background` });
        if (d.has('must-revalidate')) c.push({ level: 'info', title: 'Must re-check once stale', detail: 'must-revalidate: never served stale, even if the server is down.' });
      }
    } else if (get(m, 'expires')) {
      const exp = Date.parse(get(m, 'expires')!), dt = Date.parse(get(m, 'date') ?? '') || Date.now();
      c.push({ level: 'info', title: Number.isNaN(exp) || exp <= dt ? 'Expires is in the past: treated as already stale' : `Fresh for ${human((exp - dt) / 1000)} (from Expires)`, detail: 'Prefer Cache-Control: max-age.' });
    } else {
      c.push({ level: 'warn', title: 'No Cache-Control', detail: get(m, 'last-modified')
        ? 'Browsers will guess (usually ~10% of the time since Last-Modified). Set Cache-Control explicitly.'
        : 'Caching behaviour is up to each browser/CDN. Set Cache-Control explicitly.' });
    }
    if (get(m, 'etag') || get(m, 'last-modified')) c.push({ level: 'ok', title: 'Can answer 304 Not Modified', detail: [get(m, 'etag') && `ETag ${get(m, 'etag')!.startsWith('W/') ? '(weak)' : ''}`, get(m, 'last-modified') && 'Last-Modified'].filter(Boolean).join(' + ') });
    const age = get(m, 'age');
    if (age) c.push({ level: 'info', title: `Served from a shared cache: ${human(+age)} old` });
    const hit = get(m, 'x-cache') ?? get(m, 'cf-cache-status');
    if (hit) c.push({ level: /hit/i.test(hit) ? 'ok' : 'info', title: `CDN: ${hit}` });
    const vary = get(m, 'vary');
    if (vary === '*') c.push({ level: 'warn', title: 'Vary: * — effectively uncacheable' });
    else if (vary && /cookie|user-agent/i.test(vary)) c.push({ level: 'warn', title: `Vary: ${vary}`, detail: 'Varying on Cookie or User-Agent creates a separate cache copy per user/browser, so CDNs rarely get hits.' });
    if (all(m, 'set-cookie').length && (d.has('public') || d.has('s-maxage')) && !d.has('no-store') && !d.has('private')) {
      c.push({ level: 'bad', title: 'Sets cookies and is publicly cacheable', detail: 'A CDN could store this response, cookie included, and serve it to other users. Use private or no-store.' });
    }
  } else {
    if (get(m, 'if-none-match') || get(m, 'if-modified-since')) c.push({ level: 'info', title: 'Conditional request', detail: 'The browser has a cached copy and asks whether it changed. Expect 304 if not.' });
    if (/no-cache/i.test(get(m, 'cache-control') ?? '') || /no-cache/i.test(get(m, 'pragma') ?? '')) c.push({ level: 'info', title: 'Cache bypassed', detail: 'Usually DevTools "Disable cache" or a hard reload (Ctrl+Shift+R).' });
  }
  add('caching', 'Caching', c);

  // Security headers (response)
  if (isRes) {
    const s: Finding[] = [];
    const hsts = get(m, 'strict-transport-security');
    if (hsts) {
      const age = (+(directives(hsts, ';').get('max-age') ?? 0) || 0);
      s.push(age >= 15552000
        ? { level: 'ok', title: `HSTS for ${human(age)}`, detail: [/includesubdomains/i.test(hsts) && 'includes subdomains', /preload/i.test(hsts) && 'preload'].filter(Boolean).join(', ') || undefined }
        : { level: 'warn', title: `HSTS max-age only ${human(age)}`, detail: 'Use at least 6 months (15552000); a year is typical.' });
    } else s.push({ level: 'warn', title: 'No Strict-Transport-Security', detail: 'Browsers may still try plain HTTP first. Ignore if this is not served over HTTPS.' });

    const csp = get(m, 'content-security-policy');
    if (csp) s.push(...cspFindings(csp));
    else if (get(m, 'content-security-policy-report-only')) s.push({ level: 'warn', title: 'CSP is report-only', detail: 'Violations are reported but nothing is blocked.' });
    else if (isHtml) s.push({ level: 'warn', title: 'No Content-Security-Policy', detail: 'CSP is the main browser defence against injected scripts (XSS).' });

    const nosniff = /nosniff/i.test(get(m, 'x-content-type-options') ?? '');
    s.push(nosniff ? { level: 'ok', title: 'X-Content-Type-Options: nosniff' } : { level: 'warn', title: 'No X-Content-Type-Options: nosniff', detail: 'Browsers may guess the content type, e.g. run an uploaded file as script.' });

    const xfo = (get(m, 'x-frame-options') ?? '').toUpperCase();
    const fa = csp && /frame-ancestors/i.test(csp);
    if (fa || xfo === 'DENY' || xfo === 'SAMEORIGIN') s.push({ level: 'ok', title: 'Protected against clickjacking', detail: fa ? 'CSP frame-ancestors' : `X-Frame-Options: ${xfo}` });
    else if (xfo.startsWith('ALLOW-FROM')) s.push({ level: 'warn', title: 'X-Frame-Options ALLOW-FROM is ignored by modern browsers', detail: 'Use CSP frame-ancestors instead.' });
    else if (isHtml) s.push({ level: 'warn', title: 'Can be framed by any site', detail: 'Add CSP frame-ancestors \'self\' (or X-Frame-Options: DENY) unless embedding is intended.' });

    const rp = get(m, 'referrer-policy');
    if (!rp) s.push({ level: 'info', title: 'No Referrer-Policy', detail: 'Browsers default to strict-origin-when-cross-origin, which is fine for most sites.' });
    else if (/unsafe-url|no-referrer-when-downgrade/i.test(rp)) s.push({ level: 'warn', title: `Referrer-Policy: ${rp}`, detail: 'Full URLs (with query strings, which may hold IDs or tokens) are sent to other sites.' });
    else s.push({ level: 'ok', title: `Referrer-Policy: ${rp}` });

    if (isHtml && !get(m, 'permissions-policy')) s.push({ level: 'info', title: 'No Permissions-Policy', detail: 'Optional: switch off features the page never uses (camera, geolocation…).' });
    const xxss = get(m, 'x-xss-protection');
    if (xxss && !/^0/.test(xxss)) s.push({ level: 'info', title: 'X-XSS-Protection is obsolete', detail: 'Modern browsers ignore it; set it to 0 or drop it and rely on CSP.' });

    const leaks = [['server', get(m, 'server')], ['x-powered-by', get(m, 'x-powered-by')], ['x-aspnet-version', get(m, 'x-aspnet-version')], ['x-aspnetmvc-version', get(m, 'x-aspnetmvc-version')]]
      .filter(([n, v]) => v && (n !== 'server' || /\d/.test(v)));
    for (const [n, v] of leaks) s.push({ level: 'warn', title: `${n}: ${v}`, detail: 'Reveals software and version, which helps attackers pick known exploits. Hide it at the server or proxy.' });
    add('security', 'Security headers', s);
  }

  // CORS
  const co: Finding[] = [];
  const reqOrigin = checkOrigin.trim() || get(m, 'origin') || '';
  if (isRes) {
    const acao = get(m, 'access-control-allow-origin');
    const cred = /^true$/i.test(get(m, 'access-control-allow-credentials') ?? '');
    if (acao) {
      if (acao.includes(',') || acao.split(/\s+/).length > 1) co.push({ level: 'bad', title: 'Access-Control-Allow-Origin has several values', detail: 'Only one origin (or *) is allowed. Browsers block the response.' });
      else if (acao === '*' && cred) co.push({ level: 'bad', title: '* with Allow-Credentials: true', detail: 'Browsers refuse this combination. Echo the specific origin instead.' });
      else if (acao === 'null') co.push({ level: 'warn', title: 'Allows origin "null"', detail: 'Sandboxed iframes and local files send null. Rarely intended.' });
      else co.push({ level: 'info', title: acao === '*' ? 'Any site may read this response (without cookies)' : `Only ${acao} may read this response${cred ? ', with cookies' : ''}` });
      if (acao !== '*' && !/origin/i.test(get(m, 'vary') ?? '')) co.push({ level: 'warn', title: 'Specific origin without Vary: Origin', detail: 'A cache may serve one site\'s CORS answer to another site. Add Vary: Origin.' });
      if (reqOrigin) {
        const ok = acao === '*' || acao === reqOrigin;
        co.push({ level: ok ? 'ok' : 'bad', title: ok ? `${reqOrigin} is allowed` : `${reqOrigin} is NOT allowed`, detail: ok ? (acao === '*' ? 'But only for requests without cookies/credentials.' : undefined) : `The response allows ${acao}. Origins must match exactly: scheme, host and port.` });
      }
      const meth = get(m, 'access-control-allow-methods');
      if (meth) co.push({ level: 'info', title: `Methods: ${meth}` });
      const hdrs = get(m, 'access-control-allow-headers');
      if (hdrs) co.push({ level: 'info', title: `Request headers allowed: ${hdrs}`, detail: hdrs.trim() === '*' && cred ? '* means the literal header name "*" when credentials are allowed.' : undefined });
      const ma = get(m, 'access-control-max-age');
      if (ma) co.push({ level: 'info', title: `Preflight cached for ${human(+ma)}`, detail: +ma > 7200 ? 'Chrome caps this at 2 hours.' : undefined });
      const exp = get(m, 'access-control-expose-headers');
      if (exp) co.push({ level: 'info', title: `JavaScript may also read: ${exp}` });
    } else if (reqOrigin) {
      co.push({ level: 'bad', title: 'No Access-Control-Allow-Origin', detail: `A cross-origin fetch from ${reqOrigin} can't read this response ("blocked by CORS policy"). Same-origin requests are fine.` });
    }
  } else {
    const origin = get(m, 'origin');
    if (origin) co.push({ level: 'info', title: `Sent from ${origin}`, detail: 'The server must reply with a matching Access-Control-Allow-Origin for JavaScript to read the response.' });
    const arm = get(m, 'access-control-request-method');
    if (arm) co.push({ level: 'info', title: `Preflight for a ${arm} request`, detail: get(m, 'access-control-request-headers') ? `with headers: ${get(m, 'access-control-request-headers')}` : undefined });
    const ctReq = ct.split(';')[0];
    if (origin && m.method && !['GET', 'HEAD', 'POST'].includes(m.method)) co.push({ level: 'info', title: `${m.method} cross-origin needs a preflight (OPTIONS) first` });
    else if (origin && ctReq && !['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'].includes(ctReq)) co.push({ level: 'info', title: `Content-Type ${ctReq} triggers a preflight`, detail: 'The browser first sends OPTIONS; it must succeed with the right Allow-* headers.' });
  }
  add('cors', 'CORS', co);

  // Auth
  const au: Finding[] = [];
  const auth = get(m, 'authorization');
  if (auth) {
    const [scheme, cred] = [auth.split(/\s+/)[0], auth.split(/\s+/).slice(1).join(' ')];
    if (/^bearer$/i.test(scheme)) {
      const jwt = peekJwt(cred);
      if (jwt) {
        const p = jwt['payload'] as Record<string, unknown>, h = jwt['header'] as Record<string, unknown>;
        const exp = typeof p['exp'] === 'number' ? p['exp'] * 1000 : null;
        au.push({ level: exp && exp < Date.now() ? 'bad' : 'info', title: `Bearer JWT (${h['alg']})${exp ? (exp < Date.now() ? ' — EXPIRED' : '') : ''}`,
          detail: [p['sub'] && `sub ${p['sub']}`, p['iss'] && `iss ${p['iss']}`, exp && `${exp < Date.now() ? 'expired' : 'expires'} ${new Date(exp).toLocaleString()}`].filter(Boolean).join(' · ') });
        if (String(h['alg']).toLowerCase() === 'none') au.push({ level: 'bad', title: 'Token uses alg "none"', detail: 'Unsigned. A server must never accept it.' });
      } else au.push({ level: 'info', title: 'Bearer token (opaque, not a JWT)' });
    } else if (/^basic$/i.test(scheme)) {
      const user = base64Text(cred ?? '')?.split(':')[0] ?? '?';
      au.push({ level: 'warn', title: `Basic auth as "${user}"`, detail: 'The password is only Base64-encoded, not encrypted. Only acceptable over HTTPS.' });
    } else au.push({ level: 'info', title: `${scheme} authorization` });
  }
  const www = get(m, 'www-authenticate');
  if (www) au.push({ level: 'info', title: `Server asks for: ${www.split(/[\s,]/)[0]}`, detail: /error=/i.test(www) ? www : undefined });
  for (const h of m.headers) if (/^x-(api-key|auth-token|access-token)$|^api-?key$/.test(h.lower)) au.push({ level: 'info', title: `${h.name} sent`, detail: 'Treat it as a secret: redact before sharing.' });
  add('auth', 'Auth', au);

  // Client
  if (!isRes) {
    const cl: Finding[] = [];
    const ua = get(m, 'user-agent');
    if (ua) { const u = parseUa(ua); cl.push({ level: 'info', title: u.summary, detail: `Engine ${u.engine}` }); }
    const site = get(m, 'sec-fetch-site'), mode = get(m, 'sec-fetch-mode'), dest = get(m, 'sec-fetch-dest');
    if (site || mode || dest) {
      const what = dest === 'document' ? 'Page load' : dest === 'empty' ? 'fetch/XHR call' : dest ? `${dest} load` : 'Request';
      cl.push({ level: 'info', title: `${what}, ${site === 'none' ? 'typed or bookmarked by the user' : site ? site.replace('-', ' ') : ''}`.replace(/, $/, ''), detail: `mode ${mode ?? '—'}${get(m, 'sec-fetch-user') === '?1' ? ', user-initiated' : ''}` });
    }
    const lang = get(m, 'accept-language');
    if (lang) cl.push({ level: 'info', title: `Languages: ${lang.split(',').map(x => x.split(';')[0].trim()).join(', ')}` });
    const ref = get(m, 'referer');
    if (ref) cl.push({ level: 'info', title: `Came from ${ref}` });
    add('client', 'Client', cl);
  }

  // Cookie sizes on requests
  if (!isRes) {
    const ck = get(m, 'cookie');
    if (ck) {
      const n = ck.split(';').filter(x => x.trim()).length;
      sections.push({ id: 'cookies', title: 'Cookies', findings: [{ level: ck.length > 8000 ? 'bad' : ck.length > 4000 ? 'warn' : 'info', title: `${n} cookie${n === 1 ? '' : 's'}, ${bytes(ck.length)}`, detail: ck.length > 4000 ? 'Large cookie headers slow every request and can hit server limits (431).' : undefined }] });
    }
  }
  return sections;
}

function cspFindings(csp: string): Finding[] {
  const f: Finding[] = [];
  const dirs = new Map<string, string[]>();
  for (const part of csp.split(';')) { const [k, ...v] = part.trim().split(/\s+/); if (k) dirs.set(k.toLowerCase(), v); }
  const script = dirs.get('script-src') ?? dirs.get('default-src');
  if (!script) f.push({ level: 'warn', title: 'CSP has no script-src or default-src', detail: 'Scripts are not restricted.' });
  else {
    const hasNonce = script.some(s => /^'(nonce|sha\d{3})-/.test(s));
    if (script.includes("'unsafe-inline'")) f.push(hasNonce
      ? { level: 'info', title: "'unsafe-inline' with nonces/hashes", detail: 'Modern browsers ignore unsafe-inline when a nonce or hash is present; it is only a fallback.' }
      : { level: 'warn', title: "CSP allows 'unsafe-inline' scripts", detail: 'Inline scripts run, which removes most XSS protection. Use nonces or hashes.' });
    if (script.includes("'unsafe-eval'")) f.push({ level: 'warn', title: "CSP allows 'unsafe-eval'", detail: 'eval() and new Function() are allowed.' });
    const wild = script.filter(s => s === '*' || s === 'https:' || s === 'http:' || s === 'data:');
    if (wild.length) f.push({ level: 'warn', title: `Scripts may load from ${wild.join(' ')}`, detail: 'Too broad: any site (or data: URL) can supply scripts.' });
    if (!f.length) f.push({ level: 'ok', title: 'CSP restricts scripts', detail: `script sources: ${script.join(' ')}` });
  }
  if (!dirs.has('object-src') && !(dirs.get('default-src') ?? []).includes("'none'")) f.push({ level: 'info', title: "No object-src 'none'", detail: 'Recommended, to block plugins.' });
  if (dirs.has('report-uri') || dirs.has('report-to')) f.push({ level: 'ok', title: 'CSP violations are reported' });
  return f;
}

export const SAMPLE = `GET /api/v2/orders?store=NORTH-01 HTTP/1.1
Host: api.example.com
Origin: https://shop.example.org
Accept: application/json
Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTEyMyIsImlzcyI6ImF1dGguZXhhbXBsZS5jb20iLCJleHAiOjE3MDAwMDAwMDB9.c2lnbmF0dXJl
Cookie: sid=abc123def456; theme=dark
User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36
Sec-Fetch-Site: cross-site
Sec-Fetch-Mode: cors
Sec-Fetch-Dest: empty

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: public, max-age=300
Access-Control-Allow-Origin: https://shop.example.com
Access-Control-Allow-Credentials: true
Set-Cookie: sid=xyz789; Path=/; SameSite=None
Server: nginx/1.18.0
X-Powered-By: Express
X-Request-Id: 7f3c2a9e-51b4-4c0e-9d2f-0a1b2c3d4e5f
Strict-Transport-Security: max-age=86400`;
