/**
 * Bug Report Builder — environment capture and output formats (Markdown, Jira wiki markup).
 */
import { parseUa } from '../../../lib/ua';
import { pad2 } from '../../../lib/values';

export interface Report {
  title: string;
  summary: string;
  steps: string[];
  expected: string;
  actual: string;
  severity: string;
  frequency: string;
  envName: string;
  url: string;
  build: string;
  testData: string;
  logs: string;
  notes: string;
  includeEnv: boolean;
  /** User agent of the device under test, when it is not this browser. */
  otherUa: string;
}

export const EMPTY: Report = {
  title: '', summary: '', steps: [''], expected: '', actual: '', severity: '', frequency: '', envName: '', url: '', build: '',
  testData: '', logs: '', notes: '', includeEnv: true, otherUa: '',
};

export const SEVERITIES: { id: string; hint: string }[] = [
  { id: 'Blocker', hint: 'Stops testing or a release; no workaround' },
  { id: 'Critical', hint: 'Core flow broken (sign-up, payment, login), data loss or security' },
  { id: 'Major', hint: 'Important feature broken; a workaround exists' },
  { id: 'Minor', hint: 'Small functional issue, limited impact' },
  { id: 'Trivial', hint: 'Cosmetic: typo, alignment, colour' },
];
export const FREQUENCIES = ['Always', 'Often', 'Sometimes', 'Once'];
export const ENVIRONMENTS = ['Production', 'UAT', 'Staging', 'QA', 'Dev', 'Local'];

export interface EnvRow { label: string; value: string; }

/** Details of this browser and device. Uses UA client hints where available for exact OS/browser versions. */
export async function collectEnv(): Promise<EnvRow[]> {
  const ua = navigator.userAgent;
  const p = parseUa(ua);
  let browser = p.browser, os = p.os;
  const uad = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(h: string[]): Promise<Record<string, unknown>> } }).userAgentData;
  if (uad) {
    try {
      const hi = await uad.getHighEntropyValues(['platform', 'platformVersion', 'fullVersionList', 'architecture', 'model']);
      const brands = (hi['fullVersionList'] as { brand: string; version: string }[] | undefined) ?? [];
      const b = brands.find(x => !/not.?a.?brand|chromium/i.test(x.brand)) ?? brands.find(x => /chromium/i.test(x.brand));
      if (b) browser = `${b.brand} ${b.version}`;
      const plat = String(hi['platform'] ?? ''), ver = String(hi['platformVersion'] ?? '');
      if (plat === 'Windows' && ver) os = `Windows ${parseInt(ver, 10) >= 13 ? '11' : '10'} (${ver})`;
      else if (plat && ver) os = `${plat === 'macOS' ? 'macOS' : plat} ${ver}`;
      if (hi['architecture']) os += ` ${hi['architecture']}`;
    } catch { /* fall back to the UA string */ }
  }
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const conn = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection;
  return [
    { label: 'Browser', value: browser },
    { label: 'OS', value: os },
    { label: 'Device', value: p.device + (navigator.maxTouchPoints > 0 ? ', touch' : '') },
    { label: 'Viewport', value: `${window.innerWidth}×${window.innerHeight}` },
    { label: 'Screen', value: `${screen.width}×${screen.height} @${window.devicePixelRatio}x` },
    { label: 'Language', value: navigator.languages?.join(', ') || navigator.language },
    { label: 'Time zone', value: `${tz} (UTC${utcOffset()})` },
    { label: 'Theme', value: matchMedia('(prefers-color-scheme: dark)').matches ? 'Dark' : 'Light' },
    ...(conn?.effectiveType ? [{ label: 'Network', value: conn.effectiveType }] : []),
    { label: 'Reported at', value: new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'long' }) },
    { label: 'User agent', value: ua },
  ];
}

/** Environment rows for a pasted user agent (device under test is a phone, another browser…). */
export function envFromUa(ua: string): EnvRow[] {
  const p = parseUa(ua);
  return [
    { label: 'Browser', value: p.browser },
    { label: 'OS', value: p.os },
    { label: 'Device', value: p.device },
    { label: 'User agent', value: ua.trim() },
    { label: 'Reported at', value: new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'long' }) },
  ];
}

function utcOffset(): string {
  const m = -new Date().getTimezoneOffset();
  return `${m >= 0 ? '+' : '-'}${pad2(Math.floor(Math.abs(m) / 60))}:${pad2(Math.abs(m) % 60)}`;
}

export interface AttachmentRef { name: string; kind: 'image' | 'video' | 'other'; }

const steps = (r: Report) => r.steps.map(s => s.trim()).filter(Boolean);
const headline = (r: Report) => [
  r.envName && `Environment: ${r.envName}`, r.build && `Build: ${r.build}`, r.severity && `Severity: ${r.severity}`, r.frequency && `Reproducible: ${r.frequency}`,
].filter(Boolean) as string[];

/** Marks around a block of code, longer than any the text itself holds. */
const fence = (s: string) => '`'.repeat(Math.max(3, ...(s.match(/`+/g) ?? []).map(x => x.length + 1)));

export function toMarkdown(r: Report, env: EnvRow[], files: AttachmentRef[]): string {
  const out: string[] = [];
  if (r.title.trim()) out.push(`## ${r.title.trim()}`, '');
  if (r.summary.trim()) out.push(r.summary.trim(), '');
  const head = headline(r);
  if (head.length) out.push(head.map(h => `**${h.split(': ')[0]}:** ${h.split(': ').slice(1).join(': ')}`).join(' · '), '');
  if (r.url.trim()) out.push(`**URL:** ${r.url.trim()}`, '');
  const st = steps(r);
  if (st.length) out.push('### Steps to reproduce', ...st.map((s, i) => `${i + 1}. ${s}`), '');
  if (r.expected.trim()) out.push('### Expected result', r.expected.trim(), '');
  if (r.actual.trim()) out.push('### Actual result', r.actual.trim(), '');
  if (r.testData.trim()) out.push('### Test data', r.testData.trim(), '');
  if (r.logs.trim()) out.push('### Logs / console', fence(r.logs), r.logs.trim(), fence(r.logs), '');
  if (r.includeEnv && env.length) {
    out.push('### Environment', '| | |', '|---|---|', ...env.map(e => `| ${e.label} | ${e.label === 'User agent' ? '`' + e.value + '`' : e.value.replace(/\|/g, '\\|')} |`), '');
  }
  if (files.length) out.push('### Attachments', ...files.map(f => `- ${f.name}`), '');
  if (r.notes.trim()) out.push('### Notes', r.notes.trim(), '');
  return out.join('\n').trim() + '\n';
}

/** Jira wiki markup (Jira Server/Data Center, and Cloud's "Text" editor mode). */
export function toJira(r: Report, env: EnvRow[], files: AttachmentRef[]): string {
  const out: string[] = [];
  if (r.summary.trim()) out.push(r.summary.trim(), '');
  const head = headline(r);
  if (head.length) out.push(head.map(h => `*${h.split(': ')[0]}:* ${h.split(': ').slice(1).join(': ')}`).join(' | '), '');
  if (r.url.trim()) out.push(`*URL:* ${r.url.trim()}`, '');
  const st = steps(r);
  if (st.length) out.push('h3. Steps to reproduce', ...st.map(s => `# ${s}`), '');
  if (r.expected.trim()) out.push('h3. Expected result', r.expected.trim(), '');
  if (r.actual.trim()) out.push('h3. Actual result', r.actual.trim(), '');
  if (r.testData.trim()) out.push('h3. Test data', r.testData.trim(), '');
  if (r.logs.trim()) out.push('h3. Logs / console', '{noformat}', r.logs.trim(), '{noformat}', '');
  if (r.includeEnv && env.length) out.push('h3. Environment', ...env.map(e => `||${e.label}|${e.label === 'User agent' ? '{{' + e.value + '}}' : e.value.replace(/\|/g, '\\|')}|`), '');
  if (files.length) {
    out.push('h3. Attachments');
    for (const f of files) out.push(f.kind === 'image' ? `!${f.name}|thumbnail!` : `[^${f.name}]`);
    out.push('');
  }
  if (r.notes.trim()) out.push('h3. Notes', r.notes.trim(), '');
  return out.join('\n').trim() + '\n';
}

/** Things worth fixing before filing. */
export function checks(r: Report): string[] {
  const c: string[] = [];
  if (!r.title.trim()) c.push('Add a title');
  else if (r.title.trim().length < 12) c.push('Make the title more specific (what, where)');
  if (!steps(r).length) c.push('Add steps to reproduce');
  if (!r.actual.trim()) c.push('Describe the actual result');
  if (!r.expected.trim()) c.push('Describe the expected result');
  if (!r.severity) c.push('Pick a severity');
  if (!r.envName) c.push('Pick the environment');
  return c;
}
