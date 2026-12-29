/**
 * Elastic Beanstalk log parsing. Pure functions (no Angular, no DOM) so they run under Node for tests.
 * Beanstalk machines log in UTC; times are kept as epoch milliseconds and only formatted on screen.
 */

import { DOTNET, jsonLevel, jsonOf, jsonTime, structured, structuredLevel, toLevel } from './structured';

export type Kind = 'app' | 'access' | 'nginx' | 'engine' | 'other';
export type Level = 'error' | 'warn' | 'info' | 'debug';

export const KIND_LABEL: Record<Kind, string> = {
  app: 'Your app', access: 'Request', nginx: 'Web server', engine: 'Deployment', other: 'System',
};

export interface LogFile { path: string; text: string; /** Which upload it came from (one per server). */ source: string }

export interface Request {
  method: string; url: string; status: number; health: boolean;
}

export interface Entry {
  id: number;
  file: LogFile;
  kind: Kind;
  /** 1-based line in the file. */
  line: number;
  time: number | null;
  level: Level;
  /** Message without the timestamp prefix. Multi-line for stack traces. */
  msg: string;
  /** Exactly what the file says. */
  raw: string;
  req?: Request;
}

// ── Which log is this? ──────────────────────────────────────────────────────

const ACCESS = /^(\S+) \S+ (?:\S+|-) \[(\d\d)\/([A-Z][a-z]{2})\/(\d{4}):(\d\d):(\d\d):(\d\d) ([+-]\d{4})\] "((?:[^"\\]|\\.)*)" (\d{3}) (\d+|-)(?: "((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)")?/;
const SLASH = /^(\d{4})\/(\d\d)\/(\d\d) (\d\d):(\d\d):(\d\d)(\.\d+)? \[(\w+)\] ?(.*)$/;
const SYSLOG = /^([A-Z][a-z]{2}) +(\d{1,2}) (\d\d):(\d\d):(\d\d) (\S+) ([\w.@/-]+)(?:\[\d+\])?: ?(.*)$/;
const ISO = /^\[?(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d):(\d\d)(?:[.,](\d{1,9}))?\s?(Z|[+-]\d\d:?\d\d)?\]?/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function kindOf(path: string, text: string): Kind {
  const p = path.toLowerCase();
  if (/eb-engine/.test(p)) return 'engine';
  if (/access[._]log|access\.log/.test(p)) return 'access';
  if (/(nginx|httpd).*error[._]log/.test(p)) return 'nginx';
  if (/web\.std(out|err)|stdouterr|catalina|puma|web-\d|application\.log/.test(p)) return 'app';
  if (/(^|\/)var\/log\//.test(p)) return 'other';
  // Renamed or pasted: decide from the first lines that look like something.
  for (const l of text.slice(0, 20_000).split(/\r?\n/, 60)) {
    if (ACCESS.test(l)) return 'access';
    if (SLASH.test(l)) return /\] \d+#\d+: /.test(l) ? 'nginx' : 'engine';
  }
  return 'app';
}

/** "Last 100 lines" puts every log in one file, each under a ----- /var/log/… ----- heading. */
export function splitTail(text: string): { path: string; text: string }[] | null {
  const re = /^-{10,}[ \t]*\r?\n[ \t]*(\/[^\r\n]+?)[ \t]*\r?\n-{10,}[ \t]*(?:\r?\n|$)/gm;
  const heads = [...text.matchAll(re)];
  if (!heads.length) return null;
  return heads
    .map((h, i) => ({ path: h[1].replace(/^\//, ''), text: text.slice(h.index + h[0].length, heads[i + 1]?.index ?? text.length) }))
    .filter(f => f.text.trim());
}

/**
 * web.stdout.log has no year. The newest dated line in the nginx and deployment logs tells us when
 * the logs were taken. App messages are not used: an order date can be in the future.
 */
export function newestDate(files: { text: string }[], fallback: number): number {
  let best = 0;
  for (const f of files) {
    for (const m of f.text.matchAll(/^(\d{4})\/(\d\d)\/(\d\d) \d\d:\d\d:\d\d/gm)) best = Math.max(best, Date.UTC(+m[1], +m[2] - 1, +m[3], 23, 59, 59));
    for (const m of f.text.matchAll(/^\S+ \S+ \S+ \[(\d\d)\/([A-Z][a-z]{2})\/(\d{4}):/gm)) {
      const mo = MONTHS.indexOf(m[2]);
      if (mo >= 0) best = Math.max(best, Date.UTC(+m[3], mo, +m[1], 23, 59, 59));
    }
  }
  return best || fallback;
}

// ── Lines → entries ─────────────────────────────────────────────────────────

const LEVEL_WORD = /(?:^|[\s[("|])(FATAL|CRITICAL|SEVERE|ERROR|ERR!|WARNING|WARN|INFO|DEBUG|TRACE|(?:fatal|error|warn|warning|info|debug)(?=[\]:]))(?=$|[\s\]:)"|])/;

/** The level an app line declares, or what its wording makes clear. */
export function appLevel(msg: string): Level {
  const own = structuredLevel(msg);
  if (own) return own;
  const w = msg.slice(0, 160).match(LEVEL_WORD);
  if (w) return toLevel(w[1]);
  if (ERROR_LINE.test(msg)) return 'error';
  if (/^Traceback \(most recent call last\)|UnhandledPromiseRejection|^panic: |Out of memory|OOM|heap out of memory|^Killed$|^npm ERR!/.test(msg)) return 'error';
  return 'info';
}

const ERROR_LINE = /^(?:Uncaught |Exception in thread "[^"]*" )?(?:[\w$]+\.)*(?:[A-Z]\w*)?(?:Error|Exception)\b(?: \[\w+\])?(?::|$)/;
/** Node starts a crash with the place in the code: "/var/app/current/server.js:14". */
const NODE_PLACE = /^(?:node:|file:\/\/|\/)\S+:\d+$/;

/** Does this line carry on from the one before (stack frames, wrapped JSON, "Caused by")? */
function continues(msg: string, prev: string, prevLevel: Level): boolean {
  if (!msg.trim()) return true;
  if (/^\s/.test(msg) || /^(Caused by:|Suppressed:|\.\.\. \d+ more|[})\]]+[,;]?\s*$)/.test(msg)) return true;
  if (ERROR_LINE.test(msg) && NODE_PLACE.test(prev.split('\n', 1)[0])) return true;
  if (prevLevel === 'error' && /^Node\.js v\d/.test(msg)) return true;
  // Node: "Cannot find module" lists who asked for it.
  if (prevLevel === 'error' && /^(?:Require stack:|- \/)/.test(msg)) return true;
  // Python: the error itself comes last, after indented lines.
  if (prev.startsWith('Traceback (') && /\n\s+[^\n]*$/.test(prev)) return /^[\w.]+(?:\s*:|$)/.test(msg);
  // Java and .NET: "ERROR … failed" is followed by the exception on its own line.
  if (prevLevel === 'error' && !prev.includes('\n') && /^(?:[A-Za-z_]\w*\.)+[\w$]*(?:Exception|Error)\b/.test(msg)) return true;
  return false;
}

const frac = (s?: string) => (s ? Math.floor(+('0.' + s) * 1000) : 0);

function isoTime(m: RegExpMatchArray): number {
  let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], frac(m[7]));
  if (m[8] && m[8] !== 'Z') t -= offset(m[8]);
  return t;
}
function offset(z: string): number {
  const d = z.replace(':', '');
  return (d[0] === '-' ? -1 : 1) * (+d.slice(1, 3) * 60 + +d.slice(3, 5)) * 60_000;
}

const HEALTH = /ELB-HealthChecker|GoogleHC|kube-probe/i;

export function parseFile(file: LogFile, now: number, firstId = 0): Entry[] {
  const kind = kindOf(file.path, file.text);
  const out: Entry[] = [];
  const refYear = new Date(now).getUTCFullYear();
  let cur: Entry | null = null;
  /** The current entry's line starts with its own timestamp. */
  let dated = false;
  /** Lines waiting to be added to `cur` (joined once, so huge traces stay fast). */
  let msgs: string[] = [], raws: string[] = [];
  const flush = () => {
    if (cur && msgs.length > 1) {
      while (msgs.length > 1 && !msgs[msgs.length - 1].trim()) { msgs.pop(); raws.pop(); }
      cur.msg = msgs.join('\n');
      cur.raw = raws.join('\n');
      // JSON spread over several lines only makes sense once it is complete.
      const o = kind === 'app' ? jsonOf(cur.msg) : null;
      if (o) { cur.level = jsonLevel(o); if (!dated) cur.time = jsonTime(o) ?? cur.time; }
    }
    cur = null;
  };
  const push = (line: number, raw: string, time: number | null, level: Level, msg: string, req?: Request) => {
    flush();
    cur = { id: firstId + out.length, file, kind, line, time, level, msg, raw, ...(req ? { req } : {}) };
    msgs = [msg]; raws = [raw];
    out.push(cur);
  };

  const lines = file.text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw && !cur) continue;

    if (kind === 'access') {
      const m = raw.match(ACCESS);
      if (m) {
        const status = +m[10];
        const [method, ...u] = m[9].split(' ');
        const url = u.length > 1 && /^HTTP\//.test(u[u.length - 1]) ? u.slice(0, -1).join(' ') : u.join(' ');
        const t = Date.UTC(+m[4], MONTHS.indexOf(m[3]), +m[2], +m[5], +m[6], +m[7]) - offset(m[8]);
        push(i + 1, raw, t, status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info', `${status} ${m[9]}`,
          { method: url ? method : '?', url: url || m[9], status, health: HEALTH.test(m[13] ?? '') });
      } else if (raw.trim()) push(i + 1, raw, null, 'info', raw);
      continue;
    }

    let m = raw.match(SLASH);
    if (m && kind !== 'app') {
      push(i + 1, raw, Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], frac(m[7]?.slice(1))), toLevel(m[8]), m[9]);
      continue;
    }

    let time: number | null = null;
    let msg = raw;
    m = raw.match(SYSLOG);
    if (m && MONTHS.includes(m[1])) {
      const mo = MONTHS.indexOf(m[1]);
      time = Date.UTC(refYear, mo, +m[2], +m[3], +m[4], +m[5]);
      // A December line in logs taken in January belongs to last year.
      if (time > now + 86_400_000) time = Date.UTC(refYear - 1, mo, +m[2], +m[3], +m[4], +m[5]);
      msg = m[8];
    } else if ((m = raw.match(ISO))) time = isoTime(m);
    else if ((m = raw.match(SLASH))) time = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);

    const c = cur as Entry | null;
    // Without a timestamp of its own, a line in a dated log belongs to the line above.
    const undated = time === null && c !== null && c.time !== null && kind !== 'app';
    if (c && msgs.length < 2000 && (undated || continues(msg, msgs.length > 1 ? msgs[0] + '\n' + msgs[msgs.length - 1] : msgs[0], c.level))) {
      msgs.push(msg); raws.push(raw);
      if (c.level === 'info' && kind === 'app' && !DOTNET.test(c.msg) && (/^\s+at .+[:(]/.test(msg) || ERROR_LINE.test(msg))) c.level = 'error';
      continue;
    }
    if (!msg.trim()) continue;
    const own = time !== null;
    if (!own) { const o = jsonOf(msg); if (o) time = jsonTime(o); }
    push(i + 1, raw, time ?? c?.time ?? null, appLevel(msg), msg);
    dated = own;
  }
  flush();
  return out;
}

// ── Grouping repeated problems ──────────────────────────────────────────────

/** The line that says what went wrong: the exception, not the source line Node prints above it. */
export function headline(e: Entry): string {
  const st = structured(e);
  if (st?.message) return st.message.split('\n', 1)[0];
  const ls = e.msg.split('\n');
  if (ls[0].startsWith('Traceback (')) return ls[ls.length - 1].trim();
  if (NODE_PLACE.test(ls[0])) return (ls.find(l => ERROR_LINE.test(l)) ?? ls[0]).trim();
  return ls[0].replace(ISO, '').trim() || ls[0].trim();
}

/** Same problem, different ids and numbers → same signature. */
export function signature(s: string): string {
  return s.slice(0, 400)
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '#')
    .replace(/[\w.+-]+@[\w.-]+/g, '#')
    .replace(/\b(?=[a-f]*\d)[0-9a-f]{8,}\b/gi, '#')
    .replace(/\d+/g, '#');
}

/** /order/83123?x=1 → /order/:id */
export function route(url: string): string {
  return url.split(/[?#]/)[0].split('/').map(p => (/^\d+$|^[0-9a-f]{8}-[0-9a-f-]{27}$|^(?=.*\d)[0-9a-f]{12,}$/i.test(p) ? ':id' : p)).join('/');
}

export interface Problem {
  key: string;
  kind: Kind;
  level: Level;
  title: string;
  /** What it means and what to do, when we know. */
  advice: Advice | null;
  entries: Entry[];
  first: number | null;
  last: number | null;
}

export interface Advice { title?: string; meaning: string; fix: string }
type Rule = [RegExp, Advice];

const NGINX: Rule[] = [
  [/\(111: (?:Connection refused|Unknown error)\)/, { title: 'Your app was not running', meaning: 'The web server passed on a request, but nothing answered. Visitors saw "502 Bad Gateway".',
    fix: 'Look for an app error just before this. If there is none, check that the app listens on the PORT setting (8080 by default).' }],
  [/\(110: (?:Connection|Operation) timed out\)|upstream timed out/, { title: 'Your app took too long to answer', meaning: 'The web server stopped waiting. Visitors saw "504 Gateway Timeout".',
    fix: 'Look for a slow database query or a slow call to another service at this time.' }],
  [/upstream prematurely closed connection|\(104: Connection reset by peer\)/, { title: 'Your app stopped in the middle of a request', meaning: 'It crashed or restarted before it finished answering. Visitors saw "502 Bad Gateway".',
    fix: 'Look at what your app wrote at the same second.' }],
  [/client intended to send too large body/, { title: 'An upload was too big', meaning: 'The web server refused the file before your app saw it (error 413).',
    fix: 'If uploads this big should work, raise client_max_body_size in .platform/nginx/conf.d/.' }],
  [/upstream sent too big header/, { title: 'Your app sent too much header data', meaning: 'This is usually caused by very large cookies. Visitors saw "502 Bad Gateway".', fix: 'Make the cookies smaller, or raise proxy_buffer_size.' }],
  [/no live upstreams/, { title: 'Your app was marked as down', meaning: 'Earlier requests failed, so the web server stopped trying for a moment.', fix: 'Look for the crash just before this.' }],
  [/worker_connections are not enough/, { title: 'Too many visitors at once', meaning: 'The web server ran out of connections.', fix: 'Raise worker_connections, or add servers.' }],
  [/\(28: No space left on device\)/, { title: 'The disk is full', meaning: 'The server has no room left to write files.', fix: 'Delete old files or logs, or give the server a bigger disk.' }],
  [/\(13: Permission denied\)/, { title: 'The web server may not read a file', meaning: 'The file exists, but its permissions block the web server.', fix: 'Check the permissions of the file named in the message.' }],
  [/\(2: No such file or directory\)/, { title: 'A file was not found', meaning: 'Often a bot, or an old link to something that no longer exists.', fix: 'Usually nothing. Check it only if the file should be there.' }],
  [/buffered to a temporary file/, { title: 'A large request was saved to disk for a moment', meaning: 'This is normal for big uploads and downloads.', fix: 'Nothing to do.' }],
];

const ENGINE: Rule[] = [
  [/npm ci[\s\S]*(?:in sync|lock file)|can only install packages when your package\.json and/i, { meaning: 'package-lock.json does not match package.json.', fix: 'Run npm install on your computer, then deploy both files.' }],
  [/ENOSPC|No space left on device/i, { meaning: 'The disk is full.', fix: 'Delete old files or use a bigger disk, then deploy again.' }],
  [/Killed|out of memory|ENOMEM|exit status 137/i, { meaning: 'The server ran out of memory while deploying.', fix: 'Build the app before deploying, or use a larger instance.' }],
  [/npm (?:install|ci|ERR)|install customer specified npm|Use NPM to install/i, { meaning: 'Installing the npm packages failed.', fix: 'Open the logs around it: the next lines usually name the package.' }],
  [/Procfile/i, { meaning: 'There is a problem with the Procfile.', fix: 'Check that it is at the top level of the zip and that its command exists.' }],
  [/\.platform|platform hook|prebuild|predeploy|postdeploy/i, { meaning: 'One of your scripts in .platform/hooks failed.', fix: 'Check that the script is executable, then look at the lines around this one.' }],
  [/nginx/i, { meaning: 'The web server settings could not be loaded.', fix: 'Check the files in .platform/nginx.' }],
];

const APP: Rule[] = [
  [/Cannot find module|MODULE_NOT_FOUND|ClassNotFound|ModuleNotFoundError/, { meaning: 'The app needs a file or package that is not on the server.', fix: 'Check that it is included in the zip you deploy, or listed in your dependencies. Then deploy again.' }],
  [/EADDRINUSE/, { meaning: 'The app tried to use a port that is already taken.', fix: 'Check that only one copy of the app is started.' }],
  [/SyntaxError/, { meaning: 'The app contains code this server cannot read.', fix: 'Check the file named in the error, and that the server runs the same language version as your computer.' }],
  [/heap out of memory|OutOfMemoryError|Out of memory|^Killed/i, { meaning: 'The app ran out of memory.', fix: 'Look for a memory leak, or use a larger instance.' }],
  [/ECONNREFUSED|Connection refused/, { meaning: 'Another service, such as a database, refused the connection.', fix: 'Check that the service is running and that its security group allows this server.' }],
  [/ETIMEDOUT|ESOCKETTIMEDOUT|SocketTimeout|connect timed out/i, { meaning: 'Another service, such as a database, did not answer in time.', fix: 'Check that the service is running and that its security group allows this server.' }],
  [/ENOTFOUND|EAI_AGAIN|UnknownHost/, { meaning: 'The app could not find a server by its name.', fix: 'Check the address in the environment settings.' }],
];
/** Errors that stop an app from running at all, so they explain an outage. */
const FATAL = /Cannot find module|MODULE_NOT_FOUND|ModuleNotFoundError|ClassNotFound|EADDRINUSE|SyntaxError|out of memory|OutOfMemoryError|^Killed|^panic: |Unhandled ?(?:Promise)?Rejection|^Uncaught/im;

export const STATUS: Record<number, Advice> = {
  400: { meaning: 'The request was not understood.', fix: 'Often a bot. If it is your own page, check what it sends.' },
  401: { meaning: 'The visitor was not signed in.', fix: 'Normal unless signed-in people report it.' },
  403: { meaning: 'The visitor is not allowed to open this.', fix: 'Normal unless someone who should have access reports it.' },
  404: { meaning: 'This page does not exist.', fix: 'Often a bot or an old link. Check it if the page should be there.' },
  413: { meaning: 'The upload was too big.', fix: 'Raise client_max_body_size if uploads this big should work.' },
  429: { meaning: 'The visitor sent too many requests.', fix: 'Normal if you limit requests on purpose.' },
  499: { meaning: 'The visitor left before the answer came.', fix: 'If there are many, the page is probably slow.' },
  500: { meaning: 'Your app hit an error while making this page.', fix: 'Look at what your app wrote at the same second.' },
  502: { meaning: 'Your app was not running, or stopped while answering.', fix: 'Look for an app error just before this.' },
  503: { meaning: 'The server was not ready to take requests.', fix: 'Look for a restart or deployment at this time.' },
  504: { meaning: 'Your app took too long to answer.', fix: 'Look for a slow database query or a slow call to another service.' },
};

/** What an entry means in plain words, when we know. */
export function advice(e: Entry): Advice | null {
  if (e.req) return STATUS[e.req.status] ?? null;
  if (e.level === 'info' || e.level === 'debug') return null;
  const list = e.kind === 'nginx' ? NGINX : e.kind === 'engine' ? ENGINE : e.kind === 'app' ? APP : [];
  return list.find(([re]) => re.test(e.msg))?.[1] ?? null;
}

/** One readable line for the list of all logs. The original is always one click away. */
export function readable(e: Entry): string {
  if (e.req) {
    const s = e.req.status;
    return `${e.req.method} ${e.req.url} → ${s} ${s >= 500 ? 'failed' : s >= 400 ? 'refused' : s >= 300 ? 'sent elsewhere' : 'OK'}`;
  }
  if (e.kind === 'nginx') {
    const t = advice(e)?.title;
    if (t) { const r = e.msg.match(/request: "(\S+ \S+)/); return t + (r ? `: ${r[1]}` : ''); }
  }
  return e.kind === 'app' ? headline(e) : e.msg.split('\n', 1)[0];
}

export function problems(entries: Entry[]): Problem[] {
  const map = new Map<string, Problem>();
  for (const e of entries) {
    if (e.level !== 'error' && !(e.kind === 'nginx' && e.level === 'warn') || e.req?.health && e.level !== 'error') continue;
    const a = advice(e);
    let title: string, key: string;
    if (e.req) key = title = `${e.req.method} ${route(e.req.url)} failed (${e.req.status})`;
    else {
      const h = headline(e);
      title = a?.title ?? h;
      key = a?.title ?? (structured(e)?.template || signature(h));
    }
    key = e.kind + '|' + key;
    const p = map.get(key);
    if (!p) { map.set(key, { key, kind: e.kind, level: e.level, title, advice: a, entries: [e], first: e.time, last: e.time }); continue; }
    p.entries.push(e);
    if (e.level === 'error') p.level = 'error';
    if (e.time !== null) {
      if (p.first === null || e.time < p.first) p.first = e.time;
      if (p.last === null || e.time > p.last) p.last = e.time;
    }
  }
  return [...map.values()].sort((a, b) => +(b.level === 'error') - +(a.level === 'error') || b.entries.length - a.entries.length);
}

// ── Requests ────────────────────────────────────────────────────────────────

export interface UrlRow { key: string; method: string; path: string; status: number; count: number }
export interface Bucket { start: number; ok: number; bad: number; fail: number }
export interface RequestStats { total: number; s2: number; s3: number; s4: number; s5: number; failing: UrlRow[]; busiest: UrlRow[]; buckets: Bucket[]; step: number }

const STEPS = [1, 5, 15, 30, 60, 180, 360, 720, 1440, 10080].map(m => m * 60_000);

export function requestStats(entries: Entry[]): RequestStats {
  const s: RequestStats = { total: 0, s2: 0, s3: 0, s4: 0, s5: 0, failing: [], busiest: [], buckets: [], step: 60_000 };
  const fail = new Map<string, UrlRow>(), busy = new Map<string, UrlRow>();
  let lo = Infinity, hi = -Infinity;
  const add = (map: Map<string, UrlRow>, key: string, method: string, path: string, status: number) => {
    const r = map.get(key);
    if (r) r.count++; else map.set(key, { key, method, path, status, count: 1 });
  };
  const reqs = entries.filter(e => e.req);
  for (const e of reqs) {
    const r = e.req!, path = route(r.url);
    s.total++;
    if (r.status >= 500) s.s5++; else if (r.status >= 400) s.s4++; else if (r.status >= 300) s.s3++; else s.s2++;
    if (r.status >= 400) add(fail, `${r.status} ${r.method} ${path}`, r.method, path, r.status);
    add(busy, `${r.method} ${path}`, r.method, path, 0);
    if (e.time !== null) { lo = Math.min(lo, e.time); hi = Math.max(hi, e.time); }
  }
  s.failing = [...fail.values()].sort((a, b) => +(b.status >= 500) - +(a.status >= 500) || b.count - a.count).slice(0, 20);
  s.busiest = [...busy.values()].sort((a, b) => b.count - a.count).slice(0, 10);
  if (hi >= lo) {
    s.step = STEPS.find(x => (hi - lo) / x <= 60) ?? Math.ceil((hi - lo) / 60 / 86_400_000) * 86_400_000;
    const from = Math.floor(lo / s.step) * s.step;
    for (let t = from; t <= hi; t += s.step) s.buckets.push({ start: t, ok: 0, bad: 0, fail: 0 });
    for (const e of reqs) {
      if (e.time === null) continue;
      const b = s.buckets[Math.floor((e.time - from) / s.step)];
      if (e.req!.status >= 500) b.fail++; else if (e.req!.status >= 400) b.bad++; else b.ok++;
    }
  }
  return s;
}

// ── Deployments ─────────────────────────────────────────────────────────────

export interface Deployment {
  source: string;
  command: string;
  label: string;
  start: number | null;
  end: number | null;
  steps: { name: string; time: number | null; failed: boolean }[];
  status: 'ok' | 'failed' | 'unknown';
  error: Entry | null;
  advice: Advice | null;
  /** Its last line, to jump to. */
  last: Entry;
}

const COMMANDS: Record<string, string> = {
  'app-deploy': 'New version deployed', 'env-launch': 'Server started for the first time', 'config-deploy': 'Settings changed',
  'restart-app-server': 'App server restarted', 'self-startup': 'Server started',
};

/** eb-engine.log entries of one or more servers → one card per run. Log requests are left out. */
export function deployments(entries: Entry[]): Deployment[] {
  const out: Deployment[] = [];
  const open = new Map<string, Deployment>();
  const blank = (e: Entry): Deployment => ({ source: e.file.source, command: '', label: '', start: e.time, end: e.time, steps: [], status: 'unknown', error: null, advice: null, last: e });
  const close = (key: string) => {
    const d = open.get(key);
    open.delete(key);
    if (!d || /log/i.test(d.command) || (!d.steps.length && !d.error)) return;
    d.label = COMMANDS[d.command] ?? (d.command || 'Deployment (start not in this log)');
    if (d.error) d.status = 'failed';
    out.push(d);
  };
  for (const e of entries) {
    if (e.kind !== 'engine') continue;
    const key = e.file.source;
    if (/^Starting EBPlatform|^Engine received EB command/.test(e.msg) && (open.get(key)?.steps.length || open.get(key)?.error || open.get(key)?.command)) close(key);
    let d = open.get(key);
    if (!d) open.set(key, (d = blank(e)));
    d.end = e.time ?? d.end;
    d.last = e;
    const cmd = e.msg.match(/^Engine command: \(([^)]+)\)/) ?? e.msg.match(/^Executing command: (\S+)/);
    if (cmd) d.command = cmd[1];
    const step = e.msg.match(/^Executing instruction: (.+)/);
    if (step) d.steps.push({ name: step[1].trim(), time: e.time, failed: false });
    if (e.level === 'error' && !d.error) {
      d.error = e;
      d.advice = advice(e);
      if (d.steps.length) d.steps[d.steps.length - 1].failed = true;
    }
    if (/^CommandService Response:/.test(e.msg)) d.status = /"status"\s*:\s*"SUCCESS"/.test(e.msg) ? 'ok' : /"status"\s*:\s*"FAILURE"/.test(e.msg) ? 'failed' : d.status;
    const fin = e.msg.match(/^Platform Engine finished execution on command: (\S+)/);
    if (fin) { d.command ||= fin[1]; if (d.status === 'unknown' && !d.error) d.status = 'ok'; close(key); }
  }
  for (const k of [...open.keys()]) close(k);
  return out.sort((a, b) => (b.start ?? 0) - (a.start ?? 0));
}

/** Beanstalk's own step names → what the step does. */
const STEP_NAMES: [RegExp, string][] = [
  [/^StageApplication/i, 'Unpack the new version'], [/^FlipApplication/i, 'Switch to the new version'],
  [/npm/i, 'Install npm packages'], [/pip|python/i, 'Install Python packages'], [/composer/i, 'Install PHP packages'], [/bundle|gem/i, 'Install Ruby packages'],
  [/PreBuildHooks/i, 'Run your prebuild scripts'], [/PreDeployHooks/i, 'Run your predeploy scripts'], [/PostDeployHooks/i, 'Run your postdeploy scripts'],
  [/Procfile/i, 'Read the Procfile'], [/(?:configure|start|restart).*(?:nginx|proxy)|(?:nginx|proxy).*(?:configure|start)/i, 'Set up the web server'],
  [/X-?Ray/i, 'Start X-Ray (AWS tracing)'], [/health/i, 'Set up health reports'], [/cloudwatch/i, 'Set up CloudWatch logs'],
];
export const stepName = (s: string) => STEP_NAMES.find(([re]) => re.test(s))?.[1] ?? s;

// ── Outages: many errors, one story ─────────────────────────────────────────

export interface Moment { time: number; text: string; detail?: string; tone: 'bad' | 'good' | 'plain'; entry: Entry }
export interface Outage {
  key: string;
  source: string;
  kind: 'down' | 'partly' | 'slow';
  start: number;
  /** First request that worked again, or null when the logs end first. */
  recovered: number | null;
  end: number;
  /** Failed requests by visitors, without the load balancer's checks. */
  failed: number;
  pages: string[];
  cause: Problem | null;
  /** The cause is an error that stops an app from starting, not just one seen at the same time. */
  sure: boolean;
  moments: Moment[];
  /** Everything this outage explains, so it is not listed again. */
  covers: Set<Entry>;
}

const GAP = 3 * 60_000;
const UNREACHABLE = /\(111: |\(104: |\(110: |upstream timed out|upstream prematurely closed|no live upstreams/;

/** `entries` must be in time order and include health checks: on a quiet site they show the outage first. */
export function outages(entries: Entry[]): Outage[] {
  const out: Outage[] = [];
  const runs = deployments(entries);
  const bySource = new Map<string, Entry[]>();
  for (const e of entries) {
    if (e.time === null) continue;
    const list = bySource.get(e.file.source);
    if (list) list.push(e); else bySource.set(e.file.source, [e]);
  }
  for (const [source, es] of bySource) {
    const clusters: Entry[][] = [];
    for (const e of es) {
      if (!(e.req ? e.req.status >= 502 && e.req.status <= 504 : e.kind === 'nginx' && UNREACHABLE.test(e.msg))) continue;
      const c = clusters[clusters.length - 1];
      if (c && e.time! - c[c.length - 1].time! <= GAP) c.push(e); else clusters.push([e]);
    }
    const worked = es.filter(e => e.req && e.req.status < 500);
    const appErrors = es.filter(e => e.kind === 'app' && e.level === 'error');
    for (const c of clusters) {
      // One or two failures are listed as ordinary problems.
      if (c.length < 3) continue;
      const start = c[0].time!, end = c[c.length - 1].time!;
      const reqs = c.filter(e => e.req), people = reqs.filter(e => !e.req!.health);
      const ok = worked.filter(e => e.time! >= start && e.time! <= end).length;
      const slow = c.filter(e => e.req ? e.req.status === 504 : /\(110: |timed out/.test(e.msg)).length > c.length / 2;
      const kind = slow ? 'slow' : ok > reqs.length * 0.1 || !reqs.length ? 'partly' : 'down';
      const back = worked.find(e => e.time! > end) ?? null;

      const near = problems(appErrors.filter(e => e.time! >= start - 2 * 60_000 && e.time! <= end));
      const fatal = near.find(p => FATAL.test(p.entries[0].msg));
      const cause = fatal ?? near.sort((a, b) => a.first! - b.first!)[0] ?? null;
      const covers = new Set(c);
      if (fatal) for (const e of fatal.entries) covers.add(e);

      const mine = runs.filter(d => d.source === source && d.end !== null);
      const before = mine.find(d => d.end! <= start + 60_000 && d.end! >= start - 10 * 60_000);
      const during = back && mine.find(d => d !== before && d.end! > start && d.end! <= back.time! && d.end! >= end - 2 * 60_000);
      const moments: Moment[] = [];
      const deployed = (d: Deployment) => moments.push({ time: d.end!, text: d.status === 'failed' ? `${d.label.replace(/ deployed$/, '')}: deployment failed` : d.label, tone: d.status === 'failed' ? 'bad' : 'plain', entry: d.last });
      if (before) deployed(before);
      if (cause) moments.push({ time: cause.first!, text: 'Your app reported an error', detail: cause.title, tone: 'bad', entry: cause.entries[0] });
      moments.push({ time: start, text: kind === 'slow' ? 'Requests start timing out' : 'Requests start failing', tone: 'bad', entry: people[0]?.time === start ? people[0] : c[0] });
      if (during) deployed(during);
      if (back) moments.push({ time: back.time!, text: 'First request that worked again', tone: 'good', entry: back });
      moments.sort((a, b) => a.time - b.time);

      const pages = new Map<string, number>();
      for (const e of people) { const k = `${e.req!.method} ${route(e.req!.url)}`; pages.set(k, (pages.get(k) ?? 0) + 1); }
      out.push({
        key: `${source}|${start}`, source, kind, start, end, recovered: back?.time ?? null, failed: people.length,
        pages: [...pages].sort((a, b) => b[1] - a[1]).map(([k]) => k), cause, sure: !!fatal, moments, covers,
      });
    }
  }
  return out.sort((a, b) => b.start - a.start);
}
