/**
 * Secret detection rules for the Secrets Finder (a gitleaks-style subset). Pure functions —
 * no Angular, no DOM, no network — so they run under Node for tests. Keys are never checked online.
 */

export type Severity = 'critical' | 'high' | 'medium' | 'low';

export interface Rule {
  id: string;
  label: string;
  severity: Severity;
  re: RegExp;
  /** Capture group holding the secret (default: whole match). */
  group?: number;
  /** Extra checks; return false to drop, a string to attach a note. */
  check?: (value: string, m: RegExpMatchArray, text: string) => boolean | string;
  /** Skip the generic placeholder check (for formats with a fixed prefix). */
  keepPlaceholders?: boolean;
  /** What to do, in plain words — where to revoke or rotate it. */
  fix: string;
  /** Characters to keep visible at the start when masking (the non-secret prefix). */
  prefix?: number;
}

export interface Finding {
  rule: Rule;
  file: string;
  start: number;
  end: number;
  line: number;
  col: number;
  value: string;
  masked: string;
  note?: string;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/** Shannon entropy in bits per character. Random keys score ~4–6, words ~2–3. */
export function entropy(s: string): number {
  if (!s) return 0;
  const f = new Map<string, number>();
  for (const ch of s) f.set(ch, (f.get(ch) ?? 0) + 1);
  let e = 0;
  for (const n of f.values()) { const p = n / s.length; e -= p * Math.log2(p); }
  return e;
}

const KNOWN_EXAMPLES = new Set([
  'AKIAIOSFODNN7EXAMPLE', 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', 'je7MtGbClwBF/2Zp9Utk/h3yCo8nvbEXAMPLEKEY',
]);

/** Obvious stand-ins that are not real secrets: xxx, changeme, <password>, ${VAR}, process.env.X … */
export function isPlaceholder(v: string): boolean {
  const s = v.trim().replace(/^["'`]|["'`]$/g, '');
  const l = s.toLowerCase();
  if (KNOWN_EXAMPLES.has(s)) return true;
  if (s.length < 4) return true;
  if (/^(.)\1+$/.test(s) || /^[x*•#._-]+$/i.test(s)) return true;
  if (/^(<[^>]*>|\$\{[^}]*\}|\{\{[^}]*\}\}|%\([^)]*\)s|\$[A-Z_][A-Z0-9_]*|%[A-Z_]+%|\[[^\]]*\])$/i.test(s)) return true;
  if (/(process\.env|os\.environ|getenv|env\(|import\.meta\.env|config\.|settings\.|secrets\.|vault:|ssm:|\$\{\{)/i.test(s)) return true;
  if (/(xxx|changeme|change_me|change-me|your[_-]?(api|secret|key|token|password|pass)|placeholder|redacted|example|dummy|sample|<.*>|insert|replace[_-]?me|todo|fixme|secret_here|key_here|token_here)/i.test(l)) return true;
  if (/^(password|passwd|secret|token|apikey|api_key|null|none|undefined|true|false|empty|test|testing|demo|admin|pass|1234|12345|123456|12345678|abc123|qwerty|letmein|default)$/i.test(l)) return true;
  return false;
}

/** Looks like code that reads a value, not a value: getPassword(), req.body.token, this.secret … */
function looksLikeCode(v: string): boolean {
  return /^[\w$.]+\(.*\)?$/.test(v) && /[(.]/.test(v) || /^(this|self|req|request|res|ctx|props|state|args|params|options|opts|data|body|input|cfg|conf|env)\b[.[]/.test(v)
    || /^[a-z_$][\w$]*(\.[a-z_$][\w$]*)+$/i.test(v) || /^[A-Z][A-Z0-9_]+$/.test(v) && !/\d/.test(v);
}

function b64json(s: string): any {
  try {
    const t = s.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
    return JSON.parse(decodeURIComponent(escape(bin)));
  } catch { return null; }
}

function b64text(s: string): string {
  try { return atob(s); } catch { return ''; }
}

/** JWT details: algorithm and expiry. */
export function jwtNote(token: string, now = Date.now()): string | false {
  const [h, p] = token.split('.');
  const head = b64json(h), body = b64json(p);
  if (!head || !body || typeof head !== 'object') return false;
  const parts: string[] = [];
  if (head.alg) parts.push(head.alg === 'none' ? 'not signed (alg "none")' : `signed with ${head.alg}`);
  if (typeof body.exp === 'number') {
    const d = new Date(body.exp * 1000);
    const when = d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    parts.push(body.exp * 1000 < now ? `expired ${when}` : `valid until ${when}`);
  } else parts.push('never expires');
  if (body.sub) parts.push(`for "${String(body.sub).slice(0, 40)}"`);
  return parts.join(', ');
}

const ROTATE = 'If it was ever shared or committed, hiding it is not enough — ';
const DB_SCHEMES = /^(mongodb(\+srv)?|postgres(ql)?|mysql|mariadb|redis|rediss|amqps?|mssql|sqlserver|oracle|couchdb|cassandra|neo4j|clickhouse)$/i;
const SECRET_NAME = String.raw`[\w.-]*(?:password|passwd|pwd|pass|secret|token|api[_-]?key|apikey|access[_-]?key|client[_-]?secret|private[_-]?key|auth[_-]?key|signing[_-]?key|encryption[_-]?key|credentials?)[\w.-]*`;
/** Names that contain a secret word but hold settings, not secrets. */
const NOT_SECRET_NAME = /(length|len|type|field|label|placeholder|hint|policy|min|max|regex|pattern|url|uri|endpoint|path|file|name|_?id|expir\w*|ttl|timeout|count|enabled|required|header|prefix|format|reset|forgot|confirm|strength|visible|show|hide|input|icon|class|style|rules?|validation|error|message|msg|title|text|description|key_?name|usage|location)$/i;

// ── Rules ───────────────────────────────────────────────────────────────────

// Order = priority when matches overlap (earlier wins).
export const RULES: Rule[] = [
  {
    id: 'gcp-service-account', label: 'Google Cloud service account key', severity: 'critical', keepPlaceholders: true,
    re: /"private_key"\s*:\s*"(-----BEGIN [A-Z ]*PRIVATE KEY-----[^"]*?-----END [A-Z ]*PRIVATE KEY-----(?:\\n)?)"/g, group: 1,
    fix: ROTATE + 'delete this key in Google Cloud console → Service accounts → Keys and create a new one.',
  },
  {
    id: 'private-key', label: 'Private key', severity: 'critical', keepPlaceholders: true,
    re: /-----BEGIN ((?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?)-----[\s\S]*?(?:-----END \1-----|$)/g,
    check: (v, m) => /ENCRYPTED|Proc-Type: 4,ENCRYPTED/.test(v) ? 'encrypted with a passphrase — still replace it' : m[1].startsWith('PGP') ? 'PGP private key' : true,
    fix: ROTATE + 'make a new key pair. TLS: get a new certificate and revoke the old one. SSH: remove the old public key from servers and Git hosts.',
  },
  {
    id: 'aws-access-key', label: 'AWS access key ID', severity: 'critical', keepPlaceholders: true,
    re: /\b((?:AKIA|ASIA|ABIA|ACCA)[A-Z2-7]{16})\b/g, group: 1, prefix: 4,
    check: v => !KNOWN_EXAMPLES.has(v) && (v.startsWith('ASIA') ? 'temporary session key' : true),
    fix: ROTATE + 'delete it in AWS console → IAM → Access keys, then check CloudTrail for use you don\'t recognise.',
  },
  {
    id: 'aws-secret-key', prefix: 0, label: 'AWS secret access key', severity: 'critical',
    re: /(?:aws|amazon)[\w.-]{0,20}(?:secret|private)[\w.-]{0,20}["']?\s*[:=]+>?\s*["']?([A-Za-z0-9/+]{40})(?![A-Za-z0-9/+=])/gi, group: 1,
    check: v => entropy(v) > 3.5,
    fix: ROTATE + 'delete the access key it belongs to in the AWS console → IAM → Access keys and create a new one.',
  },
  {
    id: 'azure-storage', prefix: 0, label: 'Azure storage account key', severity: 'critical',
    re: /AccountKey=([A-Za-z0-9+/]{80,90}={0,2})/g, group: 1,
    fix: ROTATE + 'rotate the key in Azure portal → Storage account → Security + networking → Access keys. Prefer managed identities.',
  },
  {
    id: 'azure-sas', label: 'Azure shared access signature (SAS)', severity: 'high',
    re: /[?&]sig=([A-Za-z0-9%+/=]{30,})/g, group: 1,
    check: (v, m, t) => /[?&]s[vpr]=/.test(t.slice(Math.max(0, m.index! - 300), m.index! + 300)),
    fix: ROTATE + 'the link works until it expires. Rotate the storage key that signed it (Azure portal → Access keys).',
  },
  {
    id: 'gcp-api-key', label: 'Google API key', severity: 'high', keepPlaceholders: true,
    re: /\b(AIza[0-9A-Za-z_-]{35})(?![\w-])/g, group: 1, prefix: 4,
    fix: ROTATE + 'regenerate or delete it in Google Cloud console → APIs & Services → Credentials, and restrict the new key to your app and APIs.',
  },
  {
    id: 'google-oauth-secret', label: 'Google OAuth client secret', severity: 'critical', keepPlaceholders: true,
    re: /\b(GOCSPX-[0-9A-Za-z_-]{28})(?![\w-])/g, group: 1, prefix: 7,
    fix: ROTATE + 'reset the secret in Google Cloud console → APIs & Services → Credentials → OAuth client.',
  },
  {
    id: 'github-token', label: 'GitHub token', severity: 'critical', keepPlaceholders: true,
    re: /\b((?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60,90})\b/g, group: 1, prefix: 4,
    fix: ROTATE + 'revoke it in GitHub → Settings → Developer settings → Personal access tokens (or the app/OAuth settings for gho_/ghs_ tokens).',
  },
  {
    id: 'gitlab-token', label: 'GitLab token', severity: 'critical', keepPlaceholders: true,
    re: /\b(glpat-[A-Za-z0-9_-]{20,})(?![\w-])/g, group: 1, prefix: 6,
    fix: ROTATE + 'revoke it in GitLab → Preferences → Access tokens.',
  },
  {
    id: 'slack-token', label: 'Slack token', severity: 'critical', keepPlaceholders: true,
    re: /\b(xox[baprse]-[0-9A-Za-z-]{10,})(?![\w-])/g, group: 1, prefix: 5,
    fix: ROTATE + 'revoke it at api.slack.com → Your apps → OAuth & Permissions (or ask a Slack admin).',
  },
  {
    id: 'slack-webhook', label: 'Slack webhook', severity: 'high', keepPlaceholders: true,
    re: /https:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9+/_-]{20,}/g, prefix: 33,
    fix: ROTATE + 'anyone with this link can post to your channel. Remove the webhook in Slack → Apps → Incoming WebHooks and create a new one.',
  },
  {
    id: 'discord-webhook', label: 'Discord webhook', severity: 'high', keepPlaceholders: true,
    re: /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]{50,}/g, prefix: 33,
    fix: ROTATE + 'delete the webhook in Discord → Server settings → Integrations → Webhooks.',
  },
  {
    id: 'telegram-bot', label: 'Telegram bot token', severity: 'high', keepPlaceholders: true,
    re: /\b(\d{8,10}:AA[0-9A-Za-z_-]{33})(?![\w-])/g, group: 1,
    fix: ROTATE + 'revoke it with @BotFather → /revoke.',
  },
  {
    id: 'stripe-live', label: 'Stripe live secret key', severity: 'critical', keepPlaceholders: true,
    re: /\b((?:sk|rk)_live_[0-9A-Za-z]{20,99})\b/g, group: 1, prefix: 8,
    fix: ROTATE + 'roll the key in Stripe Dashboard → Developers → API keys.',
  },
  {
    id: 'stripe-test', label: 'Stripe test key', severity: 'low', keepPlaceholders: true,
    re: /\b((?:sk|rk)_test_[0-9A-Za-z]{20,99})\b/g, group: 1, prefix: 8,
    fix: 'Test keys can\'t move real money, but roll it in Stripe Dashboard → Developers → API keys if it is public, and keep keys out of code.',
  },
  {
    id: 'razorpay-key', label: 'Razorpay key ID', severity: 'medium', keepPlaceholders: true,
    re: /\b(rzp_(?:live|test)_[A-Za-z0-9]{14})\b/g, group: 1, prefix: 9,
    check: v => v.startsWith('rzp_test') ? 'test mode' : 'live mode — look for its secret nearby',
    fix: 'The key ID alone is fine on a checkout page, but its secret must never be in code. If the secret leaked, regenerate the key in Razorpay Dashboard → API keys.',
  },
  {
    id: 'razorpay-secret', prefix: 0, label: 'Razorpay key secret', severity: 'critical',
    re: /razorpay[\w.-]{0,20}(?:secret|key_secret)["']?\s*[:=]+>?\s*["']([A-Za-z0-9]{20,32})["']/gi, group: 1,
    fix: ROTATE + 'regenerate the key in Razorpay Dashboard → Account & Settings → API keys.',
  },
  {
    id: 'twilio-key', label: 'Twilio API key', severity: 'high', keepPlaceholders: true,
    re: /\b(SK[0-9a-f]{32})\b/g, group: 1, prefix: 2,
    fix: ROTATE + 'delete it in Twilio Console → Account → API keys & tokens.',
  },
  {
    id: 'twilio-token', prefix: 0, label: 'Twilio auth token', severity: 'critical',
    re: /twilio[\w.-]{0,20}(?:auth|token)[\w.-]{0,10}["']?\s*[:=]+>?\s*["']?([0-9a-f]{32})\b/gi, group: 1,
    fix: ROTATE + 'rotate the auth token in Twilio Console → Account → API keys & tokens.',
  },
  {
    id: 'sendgrid', label: 'SendGrid API key', severity: 'critical', keepPlaceholders: true,
    re: /\b(SG\.[\w-]{22}\.[\w-]{43})(?![\w-])/g, group: 1, prefix: 3,
    fix: ROTATE + 'delete it in SendGrid → Settings → API Keys.',
  },
  {
    id: 'mailgun', label: 'Mailgun API key', severity: 'high', keepPlaceholders: true,
    re: /\b(key-[0-9a-f]{32})\b/g, group: 1, prefix: 4,
    fix: ROTATE + 'rotate it in Mailgun → Settings → API security.',
  },
  {
    id: 'npm-token', label: 'npm access token', severity: 'critical', keepPlaceholders: true,
    re: /\b(npm_[A-Za-z0-9]{36})\b|_authToken=([A-Za-z0-9_-]{20,})/g, prefix: 4,
    fix: ROTATE + 'revoke it on npmjs.com → Access Tokens (or `npm token revoke`).',
  },
  {
    id: 'pypi-token', label: 'PyPI token', severity: 'critical', keepPlaceholders: true,
    re: /\b(pypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,})/g, group: 1, prefix: 5,
    fix: ROTATE + 'remove it on pypi.org → Account settings → API tokens.',
  },
  {
    id: 'anthropic-key', label: 'Anthropic API key', severity: 'critical', keepPlaceholders: true,
    re: /\b(sk-ant-[A-Za-z0-9_-]{20,})(?![\w-])/g, group: 1, prefix: 7,
    fix: ROTATE + 'delete it in the Anthropic Console → API keys.',
  },
  {
    id: 'openai-key', label: 'OpenAI API key', severity: 'critical', keepPlaceholders: true,
    re: /\b(sk-(?:proj-|svcacct-|admin-)[A-Za-z0-9_-]{40,}|sk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}|sk-[A-Za-z0-9]{48})(?![\w-])/g, group: 1, prefix: 3,
    fix: ROTATE + 'delete it in the OpenAI platform → API keys.',
  },
  {
    id: 'jwt', label: 'JSON Web Token (JWT)', severity: 'high', keepPlaceholders: true,
    re: /\b(eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*)/g, group: 1, prefix: 3,
    check: v => jwtNote(v),
    fix: 'Anyone with this token can act as that user until it expires. Revoke the session; if it never expires, change the signing key.',
  },
  {
    id: 'db-url-password', prefix: 0, label: 'Database password in a connection string', severity: 'critical',
    re: /\b([a-z][a-z0-9+.-]{1,20}):\/\/([^\s:/@'"`<>]+):([^\s@/'"`<>]+)@[^\s/'"`<>]+/gi, group: 3,
    check: (v, m) => DB_SCHEMES.test(m[1]) || 'url',
    fix: ROTATE + 'change this database password and load it from an environment variable instead.',
  },
  {
    id: 'jdbc-password', prefix: 0, label: 'Password in a JDBC / ADO.NET connection string', severity: 'critical',
    re: /(?:jdbc:[^\s'"]*?[;?&]|(?:Server|Data Source|Host)=[^\n]*?;\s*)(?:password|pwd)=([^;&\s'"]+)/gi, group: 1,
    fix: ROTATE + 'change this database user\'s password and move it out of the connection string.',
  },
  {
    id: 'docker-auth', prefix: 0, label: 'Docker registry login', severity: 'high',
    re: /"auth"\s*:\s*"([A-Za-z0-9+/=]{12,})"/g, group: 1,
    check: (v, m, t) => /"auths"/.test(t) && b64text(v).includes(':') ? `login for "${b64text(v).split(':')[0].slice(0, 30)}"` : false,
    fix: ROTATE + 'change the registry password or revoke the access token (Docker Hub → Account settings → Security), then run docker logout.',
  },
  {
    id: 'basic-auth', prefix: 0, label: 'Basic auth credentials', severity: 'high',
    re: /Authorization["']?\s*[:=]\s*["']?Basic\s+([A-Za-z0-9+/]{8,}={0,2})/gi, group: 1,
    check: v => b64text(v).includes(':') && `user "${b64text(v).split(':')[0].slice(0, 30)}"`,
    fix: ROTATE + 'change this user\'s password. Basic auth headers are just the username and password, lightly encoded.',
  },
  {
    id: 'bearer', label: 'Bearer token', severity: 'high',
    re: /\bBearer\s+([A-Za-z0-9._~+/-]{20,}=*)/g, group: 1,
    check: v => entropy(v) > 3.5,
    fix: 'Anyone with this token can call the API as you until it expires. Revoke it in the service that issued it.',
  },
  {
    id: 'password-assignment', prefix: 0, label: 'Password in code or config', severity: 'high',
    re: new RegExp(String.raw`(?<![\w.-])(${SECRET_NAME})["']?\s*(?:=|:|:=|=>|\bis\b)\s*(?:"([^"\n]{4,200})"|'([^'\n]{4,200})'|\x60([^\x60\n]{4,200})\x60|([^\s"'\x60,;)}\]]{6,200}))`, 'gi'),
    check: (v, m) => {
      const name = m[1];
      if (NOT_SECRET_NAME.test(name.replace(/["']/g, ''))) return false;
      const quoted = m[5] === undefined;
      if (/^https?:\/\/[^@]*$/i.test(v) || looksLikeCode(v) || /^\d{1,6}$/.test(v)) return false;
      if (/\s/.test(v) && !quoted) return false;
      const isPassword = /pass|pwd/i.test(name);
      if (isPassword) return quoted || entropy(v) >= 2.5;
      // keys / tokens / secrets: must look random
      return v.length >= 12 && entropy(v) >= 3.2 && !/\s/.test(v) ? 'looks random' : false;
    },
    fix: ROTATE + 'change it, then load it from an environment variable or a secrets manager.',
  },
];

// ── Scanning ────────────────────────────────────────────────────────────────

const COMPILED = RULES.map(r => ({ r, re: new RegExp(r.re.source, r.re.flags.includes('d') ? r.re.flags : r.re.flags + 'd') }));

/** Line starts, for turning offsets into line:column. */
export function lineIndex(text: string): number[] {
  const idx = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) idx.push(i + 1);
  return idx;
}

export function lineOf(idx: number[], pos: number): number {
  let lo = 0, hi = idx.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (idx[mid] <= pos) lo = mid; else hi = mid - 1; }
  return lo;
}

/** `prefix` = characters to keep at the start; 0 hides everything (passwords). */
export function maskSecret(v: string, prefix?: number): string {
  if (v.startsWith('-----BEGIN')) return v.split(/\r?\n|\\n/)[0] + ' …';
  if (prefix === 0) return '•'.repeat(Math.min(12, Math.max(6, v.length)));
  const keep = Math.min(prefix ?? Math.min(4, Math.floor(v.length / 6)), v.length);
  const tail = v.length >= 24 ? v.slice(-4) : '';
  return v.slice(0, keep) + '•'.repeat(Math.max(4, Math.min(12, v.length - keep - tail.length))) + tail;
}

export function scanSecrets(text: string, file = ''): Finding[] {
  const out: Finding[] = [];
  const idx = lineIndex(text);
  for (const { r, re } of COMPILED) {
    for (const m of text.matchAll(re)) {
      let span = m.indices![r.group ?? 0];
      if (r.id === 'npm-token') span = m.indices![1] ?? m.indices![2];
      if (r.id === 'password-assignment') span = m.indices![2] ?? m.indices![3] ?? m.indices![4] ?? m.indices![5];
      if (!span) continue;
      const [start, end] = span;
      const value = text.slice(start, end);
      if (out.some(f => start < f.end && end > f.start)) continue;
      if (!r.keepPlaceholders && isPlaceholder(value)) continue;
      if (r.keepPlaceholders && (KNOWN_EXAMPLES.has(value) || /(example|xxxxxxxx|0000000000|1234567890abcdef)/i.test(value) && r.id !== 'private-key')) continue;
      const c = r.check ? r.check(value, m, text) : true;
      if (c === false) continue;
      const line = lineOf(idx, start);
      let rule = r;
      if (r.id === 'db-url-password' && c === 'url') rule = URL_PASSWORD;
      out.push({ rule, file, start, end, line: line + 1, col: start - idx[line] + 1, value, masked: maskSecret(value, r.prefix), ...(typeof c === 'string' && c !== 'url' ? { note: c } : {}) });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

const URL_PASSWORD: Rule = {
  id: 'url-password', prefix: 0, label: 'Password inside a link', severity: 'high', re: /$^/,
  fix: ROTATE + 'change this password. Anyone who sees the link (browser history, logs, chat) can read it.',
};

/** The text with every secret replaced. Private keys become one marker. */
export function redact(text: string, findings: Finding[]): string {
  let out = '', at = 0;
  for (const f of [...findings].sort((a, b) => a.start - b.start)) {
    if (f.start < at) continue;
    out += text.slice(at, f.start) + (f.value.startsWith('-----BEGIN') ? '[REDACTED PRIVATE KEY]' : `[REDACTED ${f.rule.id}]`);
    at = f.end;
  }
  return out + text.slice(at);
}

// ── Files that shouldn't be shared at all ───────────────────────────────────

export interface RiskyFile { label: string; severity: Severity; fix: string }

export function riskyFile(path: string): RiskyFile | null {
  const name = path.split('/').pop()!.toLowerCase();
  if (/^\.env(\.(local|prod|production|dev|development|staging|test))?$/.test(name)) return { label: 'Environment file (.env)', severity: 'high', fix: 'Keep .env files out of Git and shared zips: add .env to .gitignore and commit a .env.example with dummy values.' };
  if (/^id_(rsa|dsa|ecdsa|ed25519)$/.test(name)) return { label: 'SSH private key file', severity: 'critical', fix: 'Never share SSH private keys. Make a new key pair and remove the old public key everywhere.' };
  if (/\.(p12|pfx|jks|keystore|ppk|kdbx)$/.test(name)) return { label: 'Key store file', severity: 'high', fix: 'Key stores hold private keys. Remove the file from the project and replace the keys if it was shared.' };
  if (/\.(pem|key)$/.test(name)) return { label: 'Key or certificate file', severity: 'medium', fix: 'If this holds a private key, take it out of the project and replace the key.' };
  if (/^(credentials(\.json)?|\.git-credentials|\.htpasswd|\.netrc|\.pgpass|terraform\.tfstate(\.backup)?|secrets\.(json|ya?ml))$/.test(name)) return { label: 'Credentials file', severity: 'high', fix: 'This kind of file stores logins in plain text. Take it out of the project and change the passwords in it.' };
  if (name === '.npmrc' || name === '.pypirc' || name === '.dockercfg') return { label: 'Package registry config', severity: 'medium', fix: 'These often contain publish tokens. Check the findings below and keep the file out of Git.' };
  return null;
}

export const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
