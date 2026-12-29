/**
 * Paste Guard — finds credentials in note text so they can be masked before they sit in storage.
 *
 * 1. Known formats (AWS, GitHub, Slack, Stripe, Google, JWT, private keys…) — regex, high confidence.
 * 2. Context: `password = …`, `api_key: …`, `Authorization: Bearer …`, `scheme://user:pass@host`.
 * 3. Everything else that is long and token-shaped goes to a small network trained with brain.js
 *    (secret-net.generated.ts) that tells machine-random strings from identifiers, hashes, paths.
 *
 * Pure and synchronous: runs inside the editor's ProseMirror plugin on every change.
 */
import { tokenFeatures } from './features';
import { secretNet } from './secret-net.generated';

export type Severity = 'high' | 'medium';

export interface Finding {
  /** Offsets into the scanned string. */
  start: number;
  end: number;
  value: string;
  label: string;
  severity: Severity;
  /** Characters of `value` that are a public, non-secret prefix and may stay when masking. */
  keep: number;
}

interface Rule {
  label: string;
  re: RegExp;
  severity: Severity;
  /** Capture group holding the secret (default: whole match). */
  group?: number;
  keep?: number;
  test?: (value: string) => boolean;
}

const RULES: Rule[] = [
  { label: 'Private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, severity: 'high' },
  { label: 'AWS access key', re: /\b(?:AKIA|ASIA|AGPA|AIDA|AROA)[0-9A-Z]{16}\b/g, severity: 'high', keep: 4 },
  { label: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/g, severity: 'high', keep: 4 },
  { label: 'GitHub token', re: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g, severity: 'high', keep: 11 },
  { label: 'GitLab token', re: /\bglpat-[A-Za-z0-9_-]{20,}\b/g, severity: 'high', keep: 6 },
  { label: 'Slack token', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g, severity: 'high', keep: 5 },
  { label: 'Slack webhook', re: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/g, severity: 'high', keep: 32 },
  { label: 'Stripe live key', re: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/g, severity: 'high', keep: 8 },
  { label: 'Stripe test key', re: /\b(?:sk|rk)_test_[A-Za-z0-9]{16,}\b/g, severity: 'medium', keep: 8 },
  { label: 'Anthropic API key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g, severity: 'high', keep: 7 },
  { label: 'OpenAI API key', re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/g, severity: 'high', keep: 3 },
  { label: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g, severity: 'high', keep: 4 },
  { label: 'Google OAuth token', re: /\bya29\.[0-9A-Za-z_-]{20,}/g, severity: 'high', keep: 5 },
  { label: 'npm token', re: /\bnpm_[A-Za-z0-9]{36}\b/g, severity: 'high', keep: 4 },
  { label: 'SendGrid key', re: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g, severity: 'high', keep: 3 },
  { label: 'Twilio key', re: /\bSK[0-9a-fA-F]{32}\b/g, severity: 'medium', keep: 2 },
  { label: 'JWT', re: /\beyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{10,}/g, severity: 'high', keep: 3 },
  { label: 'Azure storage key', re: /AccountKey=([A-Za-z0-9+/=]{40,})/g, severity: 'high', group: 1 },
  { label: 'SAS signature', re: /[?&]sig=([A-Za-z0-9%+/=]{20,})/g, severity: 'high', group: 1 },
  { label: 'Password in URL', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:([^\s@/]{3,})@/gi, severity: 'high', group: 1 },
  { label: 'Auth header', re: /\b(?:Bearer|Basic|Token)\s+([A-Za-z0-9\-._~+/]{16,}=*)/g, severity: 'high', group: 1 },
  {
    label: 'Password / secret value',
    re: /([A-Za-z0-9_.-]*(?:password|passwd|pwd|passphrase|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret|auth[_-]?key|credentials?)[A-Za-z0-9_.-]*)["']?\s*(?::|=|=>)\s*["']?([^\s"',;{}<>]{4,})/gi,
    severity: 'high', group: 2,
    test: v => !PLACEHOLDER.test(v),
  },
];

/** Values that are obviously not real secrets. */
const PLACEHOLDER = /^(?:x{3,}|\*+|•+|\.{3,}|…|\$\{.*\}|\{\{.*\}\}|%[A-Z_]+%|\$[A-Z_]+|process\.env\..*|env\..*|null|none|nil|true|false|undefined|redacted|masked|\[masked\]|.*\[masked\]|<.*>|your[_-].*|changeme|example|placeholder|required|optional|string|number|boolean|todo|tbd)$/i;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CANDIDATE = /(?<![A-Za-z0-9+/=_.~-])[A-Za-z0-9+/_.~-]{16,}={0,2}(?![A-Za-z0-9+/=_.~-])/g;
/** Network score above which an unlabelled token is reported. */
export const NET_THRESHOLD = 0.9;

/** Small, stable, non-cryptographic hash (cyrb53) — the allow-list stores these, never values. */
export function hashValue(s: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Score a bare token with the brain.js network (0–1). Exposed for the side panel's detail line. */
export function randomness(token: string): number {
  return secretNet(tokenFeatures(token));
}

export function scan(text: string, allow: ReadonlySet<string> = new Set()): Finding[] {
  if (text.length < 8) return [];
  const found: Finding[] = [];
  const taken: Array<[number, number]> = [];
  const overlaps = (s: number, e: number) => taken.some(([a, b]) => s < b && e > a);
  const add = (start: number, value: string, label: string, severity: Severity, keep = 0) => {
    const end = start + value.length;
    if (overlaps(start, end) || allow.has(hashValue(value))) return;
    if (value.endsWith('[masked]')) return;
    taken.push([start, end]);
    found.push({ start, end, value, label, severity, keep: Math.min(keep, value.length - 4) });
  };

  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    for (const m of text.matchAll(rule.re)) {
      const value = rule.group ? m[rule.group] : m[0];
      if (!value || (rule.test && !rule.test(value))) continue;
      const start = (m.index ?? 0) + (rule.group ? m[0].indexOf(value, rule.group === 2 ? m[1].length : 0) : 0);
      add(start, value, rule.label, rule.severity, rule.keep ?? 0);
    }
  }

  for (const m of text.matchAll(CANDIDATE)) {
    let value = m[0];
    const start = m.index ?? 0;
    value = value.replace(/[.~-]+$/, '');
    if (value.length < 16 || UUID.test(value) || /^[0-9a-f]+$/i.test(value) || /^\d+$/.test(value)) continue;
    if (/^[A-Za-z]+$/.test(value) && value.length < 40) continue;
    if (overlaps(start, start + value.length)) continue;
    if (randomness(value) >= NET_THRESHOLD) add(start, value, 'Looks like a key or token', 'medium');
  }

  return found.sort((a, b) => a.start - b.start);
}

/** The text that replaces a finding when it's masked. Keeps only a public prefix, if any. */
export function maskText(f: Pick<Finding, 'value' | 'keep' | 'label'>): string {
  if (f.label === 'Private key') return '[private key removed]';
  return f.value.slice(0, Math.max(0, f.keep)) + '…[masked]';
}
