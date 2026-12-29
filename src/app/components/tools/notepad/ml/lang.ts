/**
 * Code language detection for Notepad code blocks.
 *
 * Two stages: cheap rules for formats that have an unmistakable shape (JSON, shell commands,
 * markup, SQL statements) and that guesslang is weak on for short snippets; then the guesslang
 * model (via the ML worker) for everything else. Results are mapped onto the highlight.js
 * grammars registered in the editor.
 */

export interface Lang { id: string; label: string }

/** Languages offered in a code block's picker — all registered with lowlight in editor.ts. */
export const LANGS: Lang[] = [
  { id: 'plaintext', label: 'Plain text' },
  { id: 'bash', label: 'Shell' },
  { id: 'c', label: 'C' },
  { id: 'cpp', label: 'C++' },
  { id: 'csharp', label: 'C#' },
  { id: 'css', label: 'CSS' },
  { id: 'diff', label: 'Diff' },
  { id: 'dockerfile', label: 'Dockerfile' },
  { id: 'go', label: 'Go' },
  { id: 'graphql', label: 'GraphQL' },
  { id: 'xml', label: 'HTML / XML' },
  { id: 'ini', label: 'INI / TOML' },
  { id: 'java', label: 'Java' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'json', label: 'JSON' },
  { id: 'kotlin', label: 'Kotlin' },
  { id: 'lua', label: 'Lua' },
  { id: 'makefile', label: 'Makefile' },
  { id: 'markdown', label: 'Markdown' },
  { id: 'objectivec', label: 'Objective-C' },
  { id: 'perl', label: 'Perl' },
  { id: 'php', label: 'PHP' },
  { id: 'powershell', label: 'PowerShell' },
  { id: 'python', label: 'Python' },
  { id: 'r', label: 'R' },
  { id: 'ruby', label: 'Ruby' },
  { id: 'rust', label: 'Rust' },
  { id: 'scss', label: 'SCSS' },
  { id: 'sql', label: 'SQL' },
  { id: 'swift', label: 'Swift' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'yaml', label: 'YAML' },
];

const LABEL = new Map(LANGS.map(l => [l.id, l.label]));
export const langLabel = (id: string | null | undefined) => (id && LABEL.get(id)) || 'Plain text';

/** guesslang class → highlight.js grammar (classes without a registered grammar are skipped). */
const FROM_GUESSLANG: Record<string, string> = {
  c: 'c', cs: 'csharp', cpp: 'cpp', css: 'css', dockerfile: 'dockerfile', go: 'go', html: 'xml', ini: 'ini',
  java: 'java', groovy: 'java', js: 'javascript', json: 'json', kt: 'kotlin', lua: 'lua', makefile: 'makefile',
  md: 'markdown', mm: 'objectivec', php: 'php', pm: 'perl', ps1: 'powershell', py: 'python', r: 'r', rb: 'ruby',
  rs: 'rust', sh: 'bash', sql: 'sql', swift: 'swift', toml: 'ini', ts: 'typescript', xml: 'xml', yaml: 'yaml',
};

const SHELL_CMD = /^\s*(?:\$\s+|sudo\s+)?(?:curl|wget|npm|npx|yarn|pnpm|git|docker|docker-compose|kubectl|helm|ssh|scp|rsync|cd|ls|cat|grep|tail|head|less|find|xargs|export|aws|gcloud|az|ng|node|python3?|pip3?|brew|apt(?:-get)?|yum|systemctl|journalctl|chmod|chown|mkdir|rm|mv|cp|echo|psql|mysql|redis-cli|mongo(?:sh)?|terraform|make|java|mvn|gradle|openssl|jq|ps|kill|top|df|du|tar|unzip|ping|nslookup|dig|telnet|nc)\b/;
const SQL_STMT = /^\s*(?:select\b[\s\S]+\bfrom\b|insert\s+into\b|update\s+\S+\s+set\b|delete\s+from\b|create\s+(?:or\s+replace\s+)?(?:table|index|view|function|procedure|unique)\b|alter\s+table\b|drop\s+(?:table|index|view)\b|with\s+\w+\s+as\s*\()/i;

/** A language from unmistakable shapes alone, or null to ask the model. */
export function ruleLanguage(code: string): string | null {
  const t = code.trim();
  if (!t) return null;
  if (/^[\[{]/.test(t)) {
    try { JSON.parse(t); return 'json'; } catch { /* not JSON */ }
  }
  if (/^(?:diff --git|--- a\/|\+\+\+ b\/|@@ -\d)/m.test(t) && /^[+-]/m.test(t)) return 'diff';
  if (/^<(?:!doctype|html|head|body|div|span|template|section|ul|table|form|p|a|button|script|style)\b/i.test(t)) return 'xml';
  if (/^<\?xml|^<[A-Za-z][\w:.-]*[\s>]/.test(t) && /<\/[A-Za-z][\w:.-]*>\s*$/.test(t)) return 'xml';
  if (/^FROM\s+\S+/m.test(t) && /^(?:RUN|COPY|CMD|ENTRYPOINT|WORKDIR|ENV|EXPOSE)\b/m.test(t)) return 'dockerfile';
  if (SQL_STMT.test(t)) return 'sql';
  const first = t.split('\n').find(l => l.trim() && !l.trim().startsWith('#')) ?? '';
  if (/^#!.*\b(?:ba|z)?sh\b/.test(t) || SHELL_CMD.test(first)) return 'bash';
  return null;
}

/** Pick a registered grammar from guesslang scores; null when the model isn't sure. */
export function fromModel(results: Array<{ id: string; confidence: number }>): string | null {
  const mapped = results.filter(r => FROM_GUESSLANG[r.id]);
  const top = mapped[0];
  if (!top || top.confidence < 0.1) return null;
  return FROM_GUESSLANG[top.id];
}

/**
 * Does pasted plain text look like code (→ code block) rather than prose (→ paragraphs)?
 * Errs towards prose: a wrong code block is more annoying than a missing one.
 */
export function looksLikeCode(text: string): boolean {
  const t = text.replace(/\r\n/g, '\n').trim();
  if (t.length < 12) return false;
  if (ruleLanguage(t)) return true;
  const lines = t.split('\n').filter(l => l.trim());
  if (lines.length < 2) return false;
  let codey = 0;
  for (const l of lines) {
    const s = l.trim();
    if (
      /[;{}]$/.test(s) || /^[})\]]/.test(s) || /^\s{2,}\S/.test(l) || /^\t/.test(l) ||
      /^(?:import|export|const|let|var|function|def|class|public|private|return|if|for|while|#include|package|using|fn|func)\b/.test(s) ||
      /=>|->|::|==|!=|\+\+|&&|\|\|/.test(s) || /^\w[\w.-]*:\s/.test(s) || /^[-#]\s?\w/.test(s) && /[:=]/.test(s)
    ) codey++;
  }
  const sentences = lines.filter(l => /^[A-Z][a-z]+(?:\s+[a-z']+){3,}[.?!]?$/.test(l.trim())).length;
  return codey / lines.length >= 0.5 && sentences / lines.length < 0.3;
}
