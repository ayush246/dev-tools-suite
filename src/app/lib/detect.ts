/**
 * Content detection for the Home page's smart box (pure, browser-only).
 *
 * Given whatever the user pasted, work out what it probably is and which tool
 * should open it, with a small preview so they can tell at a glance.
 */
import { Lang, detect as codeLang } from '../components/tools/code-formatter/language';
import { hex, parse as parseColor } from '../components/tools/color-tools/color';
import { analyze } from '../components/tools/url-decode-json/url-anatomy';
import { parseCsv, detectDelimiter, delimName } from '../components/tools/csv-to-json/csv-json';
import { validateCron, describeCron, getNextRuns } from '../components/tools/cron-generator/cron';
import { isOnlyObjectIds, findObjectIds, decodeObjectId } from '../components/tools/mongo-helper/objectid';
import { parseInput, frame, FORMAT_LABEL } from '../components/tools/protobuf-decoder/input';
import { decode } from '../components/tools/protobuf-decoder/wire';
import { base64Text } from './bytes';
import { relative } from './values';

export type Tone = 'ok' | 'warn' | 'bad' | '';

export interface PreviewRow { label: string; value: string; tone?: Tone; mono?: boolean }

export interface Suggestion {
  /** Tool path to open. */
  path: string;
  /** What to hand the tool (defaults to the trimmed input). */
  text?: string;
  mode?: string;
  /** Short verb phrase, e.g. "Decode". */
  verb: string;
}

export interface Detection {
  /** What we think it is, e.g. "JWT". */
  kind: string;
  /** One-line summary under the kind. */
  summary: string;
  tone: Tone;
  preview: PreviewRow[];
  /** First one is the primary action. */
  actions: Suggestion[];
}

const MAX_SCAN = 5_000_000;

export function detect(raw: string): Detection | null {
  const text = raw.trim();
  if (!text || text.length > MAX_SCAN) return null;
  const oneLine = !/\n/.test(text);

  return pgpBlock(text)
    || otpauth(text)
    || lockedMessage(text)
    || pem(text)
    || (!oneLine && (ics(text) || emailSource(text)))
    || (oneLine && (jwt(text) || timestamp(text) || isoDate(text) || uuid(text) || cron(text) || regexLiteral(text)))
    || (!oneLine && javaStackTrace(text))
    || (oneLine && color(text))
    || mongo(text)
    || awsPolicy(text)
    || json(text)
    || (oneLine && (url(text) || percent(text) || base64(text)))
    || protobuf(text)
    || (!oneLine && httpHeaders(text))
    || secrets(text)
    || code(text)
    || (!oneLine && steps(text))
    || csv(text)
    || (!oneLine && list(text))
    || prose(text)
    || null;
}

/** Things you can do with any text, shown when nothing specific was recognised. */
export function genericActions(text: string): Suggestion[] {
  const t = text.trim();
  return [
    { path: '/hash-generator', text: t, verb: 'Hash' },
    { path: '/base64-converter', text: t, mode: 'encode', verb: 'Base64-encode' },
    { path: '/url-encoder-decoder', text: t, mode: 'encode', verb: 'URL-encode' },
    { path: '/data-masker', text: t, verb: 'Mask sensitive data' },
    { path: '/secrets-finder', text: t, verb: 'Look for passwords and keys' },
    { path: '/text-comparator', text: t, verb: 'Compare with another text' },
    { path: '/notepad', text: t, verb: 'Save as note' },
  ];
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const fmtLocal = (d: Date) => d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
/** Cheap hint that text holds emails or phone numbers, to offer Data Masker. */
const looksPersonal = (s: string) => /[\w.+-]+@[\w-]+\.[\w.]+|\+\d{1,3}[\s-]?\d[\d\s-]{6,}\d|\(?\b[2-9]\d{2}\)?[\s.-]\d{3}[\s.-]\d{4}\b/.test(s.slice(0, 200_000));

const clip = (s: string, n = 80) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** Mostly printable text (allows newlines/tabs). */
function printable(s: string): boolean {
  if (!s) return false;
  let bad = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if ((c < 32 && c !== 9 && c !== 10 && c !== 13) || c === 0xfffd) bad++;
  }
  return bad / s.length < 0.02;
}

function shape(v: unknown): string {
  if (Array.isArray(v)) return `Array · ${plural(v.length, 'item')}`;
  if (v && typeof v === 'object') return `Object · ${plural(Object.keys(v).length, 'key')}`;
  return typeof v;
}

function depth(v: unknown, d = 0): number {
  if (d > 64 || !v || typeof v !== 'object') return d;
  let m = d + 1;
  const vals = Array.isArray(v) ? v.slice(0, 200) : Object.values(v).slice(0, 200);
  for (const x of vals) m = Math.max(m, depth(x, d + 1));
  return m;
}

// ── Detectors ────────────────────────────────────────────────────────────────

function jwt(text: string): Detection | null {
  const token = text.replace(/^bearer\s+/i, '');
  if (!/^eyJ[\w-]+\.eyJ[\w-]*\.[\w-]*$/.test(token)) return null;
  const [h, p] = token.split('.');
  let header: Record<string, unknown>, payload: Record<string, unknown>;
  try {
    header = JSON.parse(base64Text(h) ?? '');
    payload = JSON.parse(base64Text(p) ?? '');
  } catch { return null; }

  const preview: PreviewRow[] = [];
  let tone: Tone = '';
  let summary = `${String(header['alg'] ?? 'unknown')} · ${plural(Object.keys(payload).length, 'claim')}`;
  const day = (v: unknown) => typeof v === 'number' && Math.abs(v) < 8.64e12;
  if (day(payload['exp'])) {
    const exp = new Date(+(payload['exp'] as number) * 1000);
    const expired = exp.getTime() < Date.now();
    tone = expired ? 'bad' : 'ok';
    summary += expired ? ` · expired ${relative(exp)}` : ` · expires ${relative(exp)}`;
    preview.push({ label: 'Expires', value: `${fmtLocal(exp)} (${relative(exp)})`, tone });
  } else {
    preview.push({ label: 'Expires', value: payload['exp'] == null ? 'No exp claim' : 'Not a real date', tone: 'warn' });
  }
  if (day(payload['iat'])) {
    const iat = new Date(+(payload['iat'] as number) * 1000);
    preview.push({ label: 'Issued', value: `${fmtLocal(iat)} (${relative(iat)})` });
  }
  if (typeof payload['iss'] === 'string') preview.push({ label: 'Issuer', value: clip(payload['iss']), mono: true });
  preview.push({ label: 'Claims', value: clip(Object.keys(payload).join(', ')), mono: true });

  return { kind: 'JWT', summary, tone, preview, actions: [{ path: '/jwt-decoder', text: token, verb: 'Decode' }] };
}

function timestamp(text: string): Detection | null {
  const m = /^(-?\d{9,16})(\.\d+)?$/.exec(text);
  if (!m) return null;
  const digits = m[1].replace('-', '').length;
  const unit = digits <= 11 ? 's' : digits <= 14 ? 'ms' : 'µs';
  const n = Number(text);
  const ms = unit === 's' ? n * 1000 : unit === 'ms' ? n : n / 1000;
  const d = new Date(ms);
  if (isNaN(d.getTime())) return null;
  // Dates far from now are more likely IDs/phone numbers than timestamps.
  const years = Math.abs(ms - Date.now()) / 31_536_000_000;
  if (years > 60) return null;
  const unitName = unit === 's' ? 'seconds' : unit === 'ms' ? 'milliseconds' : 'microseconds';
  return {
    kind: 'Unix timestamp',
    summary: `${unitName} · ${relative(d)}`,
    tone: '',
    preview: [
      { label: 'Local', value: fmtLocal(d) },
      { label: 'UTC', value: d.toISOString(), mono: true },
      { label: 'Relative', value: relative(d) },
    ],
    actions: [{ path: '/epoch-converter', verb: 'Convert' }],
  };
}

function isoDate(text: string): Detection | null {
  if (!/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i.test(text)) return null;
  const d = new Date(text.replace(' ', 'T'));
  if (isNaN(d.getTime())) return null;
  return {
    kind: 'Date',
    summary: relative(d),
    tone: '',
    preview: [
      { label: 'Unix (s)', value: String(Math.floor(d.getTime() / 1000)), mono: true },
      { label: 'Unix (ms)', value: String(d.getTime()), mono: true },
      { label: 'Local', value: fmtLocal(d) },
    ],
    actions: [{ path: '/epoch-converter', verb: 'Convert' }],
  };
}

function uuid(text: string): Detection | null {
  const m = /^\{?([0-9a-f]{8}-[0-9a-f]{4}-([0-9a-f])[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12})\}?$/i.exec(text);
  if (!m) return null;
  const v = m[2];
  const nil = /^[0-]+$/.test(m[1]);
  return {
    kind: 'UUID',
    summary: nil ? 'Nil UUID' : `Version ${v}${v === '4' ? ' (random)' : v === '7' ? ' (time-ordered)' : v === '1' ? ' (time + MAC)' : ''}`,
    tone: '',
    preview: [{ label: 'Lowercase', value: m[1].toLowerCase(), mono: true }],
    actions: [{ path: '/uuid-generator', verb: 'Generate more' }, { path: '/hash-generator', text, verb: 'Hash' }],
  };
}

function cron(text: string): Detection | null {
  const parts = text.split(/\s+/);
  if (parts.length !== 5 || !parts.every(p => /^[\d*/,-]+$/.test(p)) || !parts.some(p => p.includes('*'))) return null;
  if (!validateCron(text)) return null;
  const next = getNextRuns(text, 2);
  const preview: PreviewRow[] = [{ label: 'Means', value: describeCron(text) }];
  next.forEach((d, i) => preview.push({ label: i ? 'Then' : 'Next run', value: `${fmtLocal(d)} (${relative(d)})` }));
  return { kind: 'Cron expression', summary: describeCron(text), tone: '', preview, actions: [{ path: '/cron-generator', verb: 'Edit' }] };
}

function regexLiteral(text: string): Detection | null {
  const m = /^\/(.+)\/([dgimsuyv]*)$/.exec(text);
  if (!m) return null;
  let error = '';
  try { new RegExp(m[1], m[2]); } catch (e) { error = (e as Error).message; }
  return {
    kind: 'Regular expression',
    summary: error ? 'Invalid pattern' : `Valid${m[2] ? ` · flags ${m[2]}` : ''}`,
    tone: error ? 'bad' : 'ok',
    preview: [{ label: error ? 'Error' : 'Pattern', value: clip(error || m[1]), mono: !error, tone: error ? 'bad' : '' }],
    actions: [{ path: '/regex-tester', verb: 'Test' }],
  };
}

function javaStackTrace(text: string): Detection | null {
  const header = /^\s*(?:Caused by:\s*|Exception in thread "[^"]*"\s+)?(?:[a-zA-Z_$][\w$]*\.)+[A-Z][\w$]*(?:Exception|Error|Throwable)\b.*$/m;
  const frames = text.match(/^\s*at\s+[\w$./<>-]+\([^()]*\)/gm)?.length ?? 0;
  const top = text.match(header);
  if (!top || frames < 2) return null;
  const causes = [...text.matchAll(/^\s*Caused by:\s*([\w$.]+)(?::\s*(.*))?$/gm)];
  const root = causes.length ? causes[causes.length - 1] : null;
  const preview: PreviewRow[] = [{ label: 'Thrown', value: clip(top[0].trim().replace(/^Exception in thread "[^"]*"\s+/, '')), mono: true }];
  if (root) preview.push({ label: 'Root cause', value: clip(root[1].split('.').pop() + (root[2] ? ': ' + root[2] : '')), mono: true, tone: 'bad' });
  preview.push({ label: 'Frames', value: String(frames) });
  return {
    kind: 'Java stack trace',
    summary: `${causes.length + 1} exception${causes.length ? 's' : ''} in the chain · ${frames} frames`,
    tone: 'bad', preview,
    actions: [{ path: '/stack-trace', verb: 'Read stack trace' }],
  };
}

function mongo(text: string): Detection | null {
  if (text.length < 200_000 && isOnlyObjectIds(text)) {
    const ids = findObjectIds(text);
    const first = decodeObjectId(ids[0]);
    return {
      kind: ids.length > 1 ? `${ids.length} MongoDB ObjectIds` : 'MongoDB ObjectId',
      summary: `Created ${new Date(first.ms).toISOString().replace('T', ' ').slice(0, 19)} UTC · ${relative(new Date(first.ms))}`,
      tone: '', preview: [{ label: 'ObjectId', value: first.hex, mono: true }],
      actions: [{ path: '/mongo-helper', mode: 'oid', verb: 'Decode' }],
    };
  }
  if (/^\s*db\.[\w$]+(\.getCollection\([^)]*\))?\.(aggregate|find|findOne|countDocuments|count|distinct|updateOne|updateMany|deleteOne|deleteMany)\s*\(/.test(text)) {
    return {
      kind: 'MongoDB query', summary: 'Explain each stage and spot slow patterns', tone: '', preview: [],
      actions: [{ path: '/mongo-helper', mode: 'pipeline', verb: 'Explain query' }],
    };
  }
  if (/^\s*(select\s[\s\S]+\sfrom\s|update\s+[\w.`"\[\]]+\s+set\s|delete\s+from\s)/i.test(text)) {
    return {
      kind: 'SQL query', summary: 'Lay it out neatly, or translate it to a MongoDB query', tone: '', preview: [{ label: 'Query', value: clip(text.replace(/\s+/g, ' ')), mono: true }],
      actions: [{ path: '/code-formatter', verb: 'Tidy it' }, { path: '/mongo-helper', mode: 'sql', verb: 'Translate to MongoDB' }],
    };
  }
  const shell = /\b(ObjectId|ISODate|NumberLong|NumberInt|NumberDecimal|Decimal128|Int32|BinData|Timestamp|UUID)\(\s*['"]?/.test(text);
  const ejson = /"\$(oid|date|numberLong|numberDecimal)"\s*:/.test(text);
  if (!shell && !ejson) return null;
  return {
    kind: shell ? 'MongoDB shell output' : 'MongoDB Extended JSON',
    summary: shell ? 'ObjectId(…), ISODate(…) etc. — not valid JSON yet' : 'Convert $oid / $date wrappers to plain JSON',
    tone: shell ? 'warn' : '', preview: [],
    actions: [
      { path: '/mongo-helper', mode: 'shell', verb: 'Convert to JSON' },
      ...(ejson ? [{ path: '/json-formatter', verb: 'Format' }] : []),
    ],
  };
}

/** #4c66f5, rgb(76, 102, 245) and the like. Bare numbers are left alone. */
function color(text: string): Detection | null {
  const c = /^(#|rgb|hs[lbv]|cmyk|oklch)/i.test(text) && text.length < 60 ? parseColor(text) : null;
  if (!c) return null;
  return { kind: 'Color', summary: `${hex(c)} · rgb(${c.join(', ')})`, tone: '', preview: [], actions: [{ path: '/color-tools', verb: 'See codes and palettes' }] };
}

const CODE: Partial<Record<Lang, string>> = { xml: 'XML', html: 'HTML', css: 'CSS', js: 'JavaScript', yaml: 'YAML', sql: 'SQL' };
function code(text: string): Detection | null {
  const lang = codeLang(text.slice(0, 20_000)), name = lang && CODE[lang];
  // Plain "Name: value" lines are often just notes; nested ones are YAML.
  if (!name || (lang === 'yaml' && !/^\s+(- |[\w-]+:)/m.test(text))) return null;
  return { kind: name, summary: plural(text.split('\n').length, 'line'), tone: '', preview: [], actions: [{ path: '/code-formatter', verb: lang === 'yaml' || lang === 'xml' ? 'Tidy or convert' : 'Tidy it' }, { path: '/text-comparator', verb: 'Compare with another text' }] };
}

function awsPolicy(text: string): Detection | null {
  if (!/^[[{]/.test(text)) return null;
  const policy = /"Statement"\s*:/.test(text) && /"Effect"\s*:\s*"(Allow|Deny)"/.test(text);
  const sg = /"(SecurityGroups|IpPermissions|SecurityGroupRules)"\s*:/.test(text);
  if (!policy && !sg) return null;
  const preview: PreviewRow[] = [];
  if (policy) {
    const n = text.match(/"Effect"\s*:/g)?.length ?? 0;
    preview.push({ label: 'Statements', value: String(n) });
    if (/"Principal"\s*:\s*("\*"|\{\s*"AWS"\s*:\s*"\*")/.test(text)) preview.push({ label: 'Principal', value: 'Anyone (*)', tone: 'bad' });
    if (/"Action"\s*:\s*("\*"|\[\s*"\*")/.test(text)) preview.push({ label: 'Action', value: 'Every action (*)', tone: 'bad' });
  } else {
    if (/0\.0\.0\.0\/0|::\/0/.test(text)) preview.push({ label: 'Open to', value: 'The internet (0.0.0.0/0)', tone: 'warn' });
  }
  return {
    kind: policy ? 'AWS IAM policy' : 'AWS security group rules',
    summary: policy ? 'Explain each statement and flag risky permissions' : 'Review inbound and outbound rules',
    tone: '', preview,
    actions: [{ path: '/iam-policy', verb: policy ? 'Explain policy' : 'Review rules' }, { path: '/json-formatter', verb: 'Format' }],
  };
}

function json(text: string): Detection | null {
  if (!/^[[{]/.test(text)) return null;
  let v: unknown;
  try { v = JSON.parse(text); } catch (e) {
    // Looks like JSON but isn't — the formatter shows exactly where.
    if (!/[}\]]\s*$/.test(text)) return null;
    return {
      kind: 'JSON (invalid)',
      summary: clip((e as Error).message, 90),
      tone: 'bad',
      preview: [],
      actions: [{ path: '/json-formatter', verb: 'Fix' }],
    };
  }
  const tabular = Array.isArray(v) && v.length > 0 && v.slice(0, 50).every(r => r && typeof r === 'object' && !Array.isArray(r));
  const preview: PreviewRow[] = [{ label: 'Shape', value: shape(v) }, { label: 'Depth', value: String(depth(v)) }];
  if (tabular) {
    const keys = new Set<string>();
    (v as Record<string, unknown>[]).slice(0, 200).forEach(r => Object.keys(r).forEach(k => keys.add(k)));
    preview.push({ label: 'Columns', value: clip([...keys].join(', ')), mono: true });
  } else if (v && typeof v === 'object' && !Array.isArray(v)) {
    preview.push({ label: 'Keys', value: clip(Object.keys(v).join(', ')), mono: true });
  }
  const actions: Suggestion[] = [{ path: '/json-formatter', verb: 'Format' }];
  if (tabular) actions.push({ path: '/json-to-table', verb: 'View as table' }, { path: '/csv-to-json', verb: 'Convert to CSV' });
  actions.push({ path: '/diff-checker', verb: 'Compare' });
  if (v && typeof v === 'object') actions.push({ path: '/json-to-code', verb: 'Turn into code' });
  if (looksPersonal(text)) actions.push({ path: '/data-masker', verb: 'Mask personal data' });
  if (secretKinds(text).length) actions.push({ path: '/secrets-finder', verb: 'Hide passwords and keys' });
  return { kind: 'JSON', summary: `${shape(v)} · valid`, tone: 'ok', preview, actions };
}

function url(text: string): Detection | null {
  // "www.site.com" and "bit.ly/abc" are links too; "draw.io" alone may be a search.
  const bare = /^(?:www\.[\w-]+(?:\.[\w-]+)+|[a-z\d-]+(?:\.[a-z\d-]+)*\.[a-z]{2,}\/)\S*$/i.test(text);
  if (!bare && !/^https?:\/\/\S+$/i.test(text) && !/^\/?\?[^\s=]+=\S*$/.test(text)) return null;
  const a = analyze(text);
  const preview: PreviewRow[] = [];
  let host = '';
  try { const u = new URL(bare ? `https://${text}` : text, 'https://placeholder.invalid'); host = u.host === 'placeholder.invalid' ? '' : u.host; } catch { /* ignore */ }
  if (host) preview.push({ label: 'Host', value: host, mono: true });
  const params = a.parts.filter(p => p.kind === 'param');
  if (params.length) preview.push({ label: 'Query', value: clip(params.map(p => p.key).join(', ')), mono: true });
  const actions: Suggestion[] = [{ path: '/url-json', verb: a.jsonParts.length ? 'Extract JSON' : 'Inspect' }];
  if (/%[0-9a-f]{2}/i.test(text)) actions.push({ path: '/url-encoder-decoder', mode: 'decode', verb: 'Decode' });
  if (host) {
    // Most people paste a link to find out whether it is safe. One carrying JSON is a developer's.
    const check: Suggestion = { path: '/link-check', verb: a.jsonParts.length ? 'Check if it is safe' : 'Check' };
    if (a.jsonParts.length) actions.push(check); else actions.unshift(check);
    actions.push({ path: '/qr-generator', verb: 'Make a QR code' });
  }
  const where = a.jsonParts.map(p => (p.kind === 'param' ? `?${p.key}` : p.kind === 'hash' ? '#fragment' : 'path')).join(', ');
  return {
    kind: 'URL',
    summary: a.jsonParts.length
      ? `JSON inside ${where}`
      : `${host || 'relative'}${params.length ? ` · ${plural(params.length, 'query param')}` : ''}`,
    tone: a.jsonParts.length ? 'ok' : '',
    preview,
    actions,
  };
}

function percent(text: string): Detection | null {
  if (!/%[0-9a-f]{2}/i.test(text)) return null;
  let decoded: string;
  try { decoded = decodeURIComponent(text.replace(/\+/g, ' ')); } catch { return null; }
  if (decoded === text) return null;
  const a = analyze(text);
  const actions: Suggestion[] = [{ path: '/url-encoder-decoder', mode: 'decode', verb: 'Decode' }];
  if (a.jsonParts.length) actions.unshift({ path: '/url-json', verb: 'Extract JSON' });
  return {
    kind: 'URL-encoded text',
    summary: a.jsonParts.length ? 'Contains JSON' : 'Percent-encoded',
    tone: '',
    preview: [{ label: 'Decoded', value: clip(decoded, 120), mono: true }],
    actions,
  };
}

function base64(text: string): Detection | null {
  const s = text.replace(/\s+/g, '');
  if (s.length < 12 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(s)) return null;
  // Plain words / numbers / hex are not base64 worth suggesting.
  if (/^[a-z]+$/i.test(s) || /^[0-9a-f]+$/i.test(s)) return null;
  const decoded = base64Text(s);
  if (decoded == null || !printable(decoded)) return null;
  const isJson = /^\s*[[{]/.test(decoded) && (() => { try { JSON.parse(decoded); return true; } catch { return false; } })();
  return {
    kind: 'Base64',
    summary: isJson ? 'Decodes to JSON' : `Decodes to ${plural(decoded.length, 'character')} of text`,
    tone: '',
    preview: [{ label: 'Decoded', value: clip(decoded.replace(/\s+/g, ' '), 120), mono: true }],
    actions: [
      { path: '/base64-converter', mode: 'decode', text: s, verb: 'Decode' },
      ...(isJson ? [{ path: '/json-formatter', text: decoded, verb: 'Format JSON' }] : []),
    ],
  };
}

/** Hex / Base64 / byte array that reads cleanly as a Protobuf message (or a gRPC / length-delimited stream). */
function protobuf(text: string): Detection | null {
  if (text.length > 1_000_000 || text.length < 8) return null;
  // Bare hashes (MD5/SHA-1/SHA-256/SHA-512 hex) are not payloads.
  if (/^([0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64}|[0-9a-f]{128})$/i.test(text)) return null;
  // Rows of comma-separated numbers are CSV, not a byte array (arrays come in brackets).
  if (/,/.test(text) && /\n/.test(text) && !/^[[{(]/.test(text)) return null;
  let p;
  try { p = parseInput(text, 'auto'); } catch { return null; }
  if (p.format === 'text' || p.bytes.length < 4) return null;
  const fr = frame(p.bytes, 'auto');
  const d = decode(p.bytes, fr.frames, { as: {}, labels: {} }, null, null);
  if (d.stop) return null;
  const framed = fr.framing !== 'single';
  const fields = framed ? d.roots.flatMap(r => r.children ?? []) : d.roots;
  if (framed ? d.roots.some(r => r.error) : fields.length < 2) return null;
  if (!fields.some(f => f.field <= 20) || fields.some(f => f.field > 1000)) return null;
  return {
    kind: 'Protobuf',
    summary: `${FORMAT_LABEL[p.format]} · ${framed ? plural(d.roots.length, 'message') : plural(fields.length, 'field')} · ${plural(p.bytes.length, 'byte')}`,
    tone: 'ok',
    preview: fields.slice(0, 3).map(f => ({ label: `Field ${f.field}`, value: clip(f.value, 100), mono: true })),
    actions: [{ path: '/protobuf-decoder', verb: 'Decode' }],
  };
}

/** Raw HTTP headers (DevTools copy, raw message or cURL with -H). */
function httpHeaders(text: string): Detection | null {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 200);
  const header = /^:?[A-Za-z][A-Za-z0-9-]*:\s?\S/;
  const start = lines.find(l => /^HTTP\/[\d.]+\s+\d{3}/i.test(l) || /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\S+/i.test(l));
  const n = lines.filter(l => header.test(l)).length;
  const curlH = /\bcurl\b/.test(text) && /(-H|--header)\s+['"]/.test(text);
  const known = /^(content-type|cache-control|set-cookie|cookie|user-agent|host|accept|server|access-control-allow-origin|authorization|date):/im.test(text);
  if (!curlH && !(known && n >= 3 && n / lines.length >= 0.6)) return null;
  return {
    kind: curlH ? 'cURL command' : 'HTTP headers',
    summary: start ? clip(start, 60) : `${plural(n, 'header')}`,
    tone: '',
    preview: [{ label: 'First lines', value: clip(lines.slice(0, 3).join(' · '), 120), mono: true }],
    actions: [{ path: '/http-inspector', verb: 'Inspect headers' }],
  };
}

function csv(text: string): Detection | null {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return null;
  const d = detectDelimiter(text);
  const recs = parseCsv(text.slice(0, 64 * 1024), d, 30).records;
  if (recs.length < 2) return null;
  const cols = recs[0].fields.length;
  if (cols < 2) return null;
  const consistent = recs.filter(r => r.fields.length === cols).length / recs.length;
  if (consistent < 0.8) return null;
  const rows = lines.length - 1;
  return {
    kind: d === '\t' ? 'TSV / spreadsheet rows' : 'CSV',
    summary: `${plural(rows, 'row')} × ${plural(cols, 'column')} · ${delimName(d).toLowerCase()}-separated`,
    tone: '',
    preview: [{ label: 'Header', value: clip(recs[0].fields.join(', ')), mono: true }],
    actions: [{ path: '/csv-to-json', verb: 'Convert to JSON' }, { path: '/list-tools', verb: 'Clean or compare lists' }, ...(looksPersonal(text) ? [{ path: '/data-masker', verb: 'Mask personal data' }] : [])],
  };
}

/** A message locked with Encrypt a File or Message. */
function pgpBlock(text: string): Detection | null {
  const what = /-----BEGIN PGP (MESSAGE|SIGNED MESSAGE|PUBLIC KEY BLOCK|PRIVATE KEY BLOCK)-----/.exec(text)?.[1];
  if (!what) return null;
  const [kind, summary, verb] = ({ 'MESSAGE': ['PGP message', 'You need your private key to open it', 'Open'], 'SIGNED MESSAGE': ['Signed text', 'Check who signed it, and that it was not changed', 'Check the signature'], 'PUBLIC KEY BLOCK': ['PGP public key', 'For writing to its owner', 'Write a locked message'], 'PRIVATE KEY BLOCK': ['PGP private key', 'For opening and signing messages', 'Use it'] } as Record<string, string[]>)[what];
  const secret = what === 'PRIVATE KEY BLOCK';
  return { kind, summary, tone: secret ? 'warn' : '', preview: secret ? [{ label: 'Careful', value: 'A private key is a secret. Never send it to anyone.', tone: 'bad' }] : [], actions: [{ path: '/pgp', verb }] };
}

function otpauth(text: string): Detection | null {
  if (!/^otpauth:\/\/\S+$/i.test(text)) return null;
  return { kind: 'Setup link for login codes', summary: 'From an authenticator app or an account\'s security page', tone: 'warn', preview: [{ label: 'Careful', value: 'Anyone with this link can make your codes.', tone: 'bad' }], actions: [{ path: '/totp', verb: 'Show the code' }] };
}

function lockedMessage(text: string): Detection | null {
  if (!/-----BEGIN (?:[A-Z]+ )?ENCRYPTED MESSAGE-----/.test(text)) return null;
  return { kind: 'Locked message', summary: 'You need the password from the sender', tone: '', preview: [], actions: [{ path: '/encrypt', mode: 'unlock', verb: 'Unlock' }] };
}

function pem(text: string): Detection | null {
  const labels = [...text.matchAll(/-----BEGIN ([A-Z0-9 ]+)-----/g)].map(m => m[1]);
  if (!labels.length) return null;
  const n = (re: RegExp) => labels.filter(l => re.test(l)).length;
  const certs = n(/CERTIFICATE$/), csr = n(/CERTIFICATE REQUEST$/), keys = n(/PRIVATE KEY$/), p7 = n(/^PKCS ?#?7/);
  if (!certs && !csr && !keys && !p7) return null;
  const what = [certs && plural(certs, 'certificate'), csr && plural(csr, 'signing request'), p7 && 'certificate bundle', keys && plural(keys, 'private key')].filter(Boolean).join(' · ');
  return {
    kind: certs || p7 ? (certs > 1 ? 'Certificate chain' : 'Certificate') : csr ? 'Certificate signing request' : 'Private key', summary: what, tone: keys ? 'warn' : '',
    preview: keys ? [{ label: 'Careful', value: 'A private key is a secret. Never send it to anyone.', tone: 'bad' }] : [],
    actions: [{ path: '/cert-reader', verb: 'Read' }, ...(keys ? [{ path: '/secrets-finder', verb: 'Hide the key' }] : [])],
  };
}

function ics(text: string): Detection | null {
  if (!/^BEGIN:VCALENDAR/i.test(text)) return null;
  const n = text.match(/^BEGIN:VEVENT/gim)?.length ?? 0;
  const title = /^SUMMARY[^:\n]*:(.+)$/im.exec(text)?.[1].trim();
  return { kind: 'Calendar invite', summary: plural(n, 'event'), tone: '', preview: title ? [{ label: 'First event', value: clip(title) }] : [], actions: [{ path: '/calendar', verb: 'Add' }] };
}

/** An email copied with its headers, or forwarded ("From: … Subject: …"). */
function emailSource(text: string): Detection | null {
  const head = text.slice(0, 60_000);
  const has = (h: string) => new RegExp(`^[>*\\s]*${h}\\*?:\\s*\\S`, 'im').test(head);
  if (/^HTTP\/[\d.]+\s/i.test(head) || !has('From') || !has('Subject') || !['To', 'Date', 'Sent', 'Received', 'Return-Path', 'Message-ID'].some(has)) return null;
  const field = (h: string) => new RegExp(`^[>*\\s]*${h}\\*?:\\s*(.+)$`, 'im').exec(head)?.[1].trim() ?? '';
  return {
    kind: 'Email', summary: 'Find out if it looks genuine', tone: '',
    preview: [{ label: 'From', value: clip(field('From')) }, { label: 'Subject', value: clip(field('Subject')) }],
    actions: [{ path: '/email-check', verb: 'Check' }, { path: '/link-check', verb: 'Check its links' }, { path: '/notepad', verb: 'Save as note' }],
  };
}

/** Cheap, high-confidence signs only; Secrets Finder does the thorough check. Values are never shown here. */
const SECRET_SIGNS: [string, RegExp][] = [
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/], ['GitHub token', /\b(?:gh[pousr]_\w{36,}|github_pat_\w{40,})/], ['Slack token', /\bxox[abprs]-[\w-]{10,}/],
  ['Google API key', /\bAIza[\w-]{35}\b/], ['Payment API key', /\b(?:sk|rk)_live_\w{16,}|\brzp_live_\w{10,}/], ['Database password', /\b[a-z][a-z+]+:\/\/[^\s:/@]+:[^\s@/]+@[\w.-]+/i],
  ['Password or key', /^[ \t]*(?:export\s+)?[\w.-]*(?:password|passwd|secret|api_?key|access_?key|auth_?token)[\w.-]*[ \t]*[=:][ \t]*["']?(?![<${*x])[^\s"'<>]{8,}/im],
];
function secretKinds(text: string): string[] { const t = text.slice(0, 300_000); return SECRET_SIGNS.filter(([, re]) => re.test(t)).map(([n]) => n); }
function secrets(text: string): Detection | null {
  const kinds = secretKinds(text);
  if (!kinds.length) return null;
  return {
    kind: 'Text with a password or key', summary: 'Hide it before you share this', tone: 'bad', preview: [{ label: 'Found', value: kinds.join(', '), tone: 'bad' }],
    actions: [{ path: '/secrets-finder', verb: 'Hide it' }, { path: '/data-masker', verb: 'Mask personal data' }],
  };
}

const rowsOf = (text: string) => text.split(/\r?\n/).filter(l => l.trim());
const wordsOf = (text: string) => text.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu)?.length ?? 0;

/** Steps with a question and its Yes / No answers: a flowchart written as a list. */
function steps(text: string): Detection | null {
  const rows = rowsOf(text);
  if (rows.length < 3 || rows.length > 300 || !rows.some((l, i) => /\?\s*$/.test(l) && /^\s*(?:[-*•]\s*)?(?:yes|no)\b\s*[:,–-]/i.test(rows[i + 1] ?? ''))) return null;
  return { kind: 'Process steps', summary: plural(rows.length, 'line'), tone: '', preview: [], actions: [{ path: '/flowchart', verb: 'Draw it' }, { path: '/notepad', verb: 'Save as note' }] };
}

/** Three or more short lines: names, emails, booking numbers… */
function list(text: string): Detection | null {
  const rows = rowsOf(text);
  if (rows.length < 3 || rows.some(l => l.length > 80) || rows.filter(l => wordsOf(l) > 6 || /[.!?,;:{}]\s*$/.test(l) || /[{}<>=;]/.test(l)).length > rows.length * 0.15) return null;
  const unique = new Set(rows.map(l => l.trim().toLowerCase())).size, repeats = rows.length - unique;
  return {
    kind: 'List', summary: plural(rows.length, 'line') + (repeats ? ` · ${plural(repeats, 'repeat')}` : ''), tone: '', preview: [],
    actions: [{ path: '/list-tools', verb: 'Clean or compare' }, { path: '/text-comparator', verb: 'Compare with another text' }, ...(looksPersonal(text) ? [{ path: '/data-masker', verb: 'Mask personal data' }] : [])],
  };
}

/** Ordinary writing: an email, reply, notice… */
function prose(text: string): Detection | null {
  const t = text.slice(0, 20_000), n = wordsOf(text);
  if (n < 8 || (!/\n/.test(text) && text.length <= 60)) return null;
  const plain = t.match(/[\p{L}\p{M}\p{N}\s.,'’"“”!?₹$%()&@/:;–—-]/gu)?.length ?? 0, letters = t.match(/[\p{L}\p{M}\s]/gu)?.length ?? 0;
  if (plain / t.length < 0.96 || letters / t.length < 0.75) return null;
  const latin = (t.match(/\p{Script=Latin}/gu)?.length ?? 0) > letters / 3, links = /https?:\/\/|\bwww\./i.test(t);
  return {
    kind: 'Text', summary: `${plural(n, 'word')} · ${plural(text.length, 'character')}`, tone: '', preview: [],
    actions: [
      ...(latin ? [{ path: '/grammar', verb: 'Check it' }] : []),
      { path: '/word-counter', verb: latin ? 'Count words' : 'Count it' }, { path: '/text-comparator', verb: 'Compare with another text' },
      ...(links ? [{ path: '/email-check', verb: 'Check if it is a scam' }] : []),
      ...(looksPersonal(text) ? [{ path: '/data-masker', verb: 'Mask personal data' }] : []),
      { path: '/notepad', verb: 'Save as note' },
    ],
  };
}

// ── Files ────────────────────────────────────────────────────────────────────

export interface FileChoice { kind: string; actions: Suggestion[] }

/** Tools that can take a file, best first. Judged by name and type; nothing is read. */
export function toolsForFile(name: string, type: string): FileChoice {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';
  const is = (list: string) => list.split(' ').includes(ext);
  const one = (kind: string, path: string, verb: string, mode?: string): FileChoice => ({ kind, actions: [{ path, verb, mode }] });
  const EDIT = { path: '/image-editor', verb: 'Edit' }, SMALL = { path: '/image-compressor', verb: 'Make smaller or convert' }, OCR = { path: '/ocr', verb: 'Copy the text in it' };
  const HIDDEN = { path: '/metadata-cleaner', verb: 'Remove hidden info' }, SAFE = { path: '/file-check', verb: 'Check if it is safe' }, PII = { path: '/pii-finder', verb: 'Find personal data' }, LOCK = { path: '/encrypt', mode: 'lock', verb: 'Lock with a password' };
  if (type === 'application/pdf' || ext === 'pdf') return { kind: 'PDF', actions: [{ path: '/pdf-editor', verb: 'Open' }, OCR, PII, HIDDEN, SAFE, LOCK] };
  // Most browsers can't show HEIC (iPhone photos), so convert first.
  if (/image\/hei[cf]/.test(type) || is('heic heif')) return { kind: 'iPhone photo', actions: [{ ...SMALL, verb: 'Convert' }, OCR, HIDDEN] };
  if (type === 'image/svg+xml' || ext === 'svg') return one('Picture', '/image-editor', 'Edit');
  if (type.startsWith('video/') || is('mp4 mov webm mkv m4v')) return one('Video', '/video-editor', 'Cut or convert');
  if (type.startsWith('audio/') || is('mp3 wav m4a ogg opus flac aac')) return one('Sound', '/audio-editor', 'Cut, join or convert');
  if (is('sql xml xsd yaml yml html htm css scss js mjs')) return one('Code', '/code-formatter', 'Tidy');
  if (type.startsWith('image/')) return { kind: 'Picture', actions: [EDIT, SMALL, OCR, { path: '/color-tools', verb: 'Get its colors' }, { path: '/qr-check', verb: 'Read a QR code' }, { path: '/collage', verb: 'Put photos together' }, HIDDEN] };
  if (is('xlsx xlsm xls ods')) return { kind: 'Spreadsheet', actions: [{ path: '/excel-viewer', verb: 'Open' }, { path: '/list-tools', verb: 'Clean or compare lists' }, { path: '/barcode-generator', verb: 'Make barcode labels' }, PII, ...(is('xlsx xlsm') ? [HIDDEN] : []), SAFE, LOCK] };
  if (is('xlsb fods numbers')) return one('Spreadsheet', '/excel-viewer', 'Open');
  if (is('docx docm pptx pptm')) return { kind: is('docx docm') ? 'Word document' : 'PowerPoint', actions: [HIDDEN, ...(is('docx') ? [PII] : []), SAFE, LOCK].map((a, i) => (i ? a : { ...a, verb: 'Clean' })) };
  if (is('eml msg') || type === 'message/rfc822') return one('Email', '/email-check', 'Check');
  if (is('pem crt cer der csr key p7b p7c pfx p12')) return one('Certificate', '/cert-reader', 'Read');
  if (is('asc pgp gpg')) return one('PGP file', '/pgp', 'Open');
  if (is('ics')) return one('Calendar file', '/calendar', 'Add');
  if (is('flowchart')) return one('Flowchart', '/flowchart', 'Open');
  if (is('locked')) return one('Locked file', '/encrypt', 'Unlock', 'unlock');
  if (is('pb protobuf binpb grpc')) return one('Protobuf', '/protobuf-decoder', 'Decode');
  return { kind: 'File', actions: [{ ...SAFE, verb: 'Check' }, LOCK, { path: '/hash-generator', verb: 'Get its checksum' }] };
}
