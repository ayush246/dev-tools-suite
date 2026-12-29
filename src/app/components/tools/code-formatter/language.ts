/** Telling languages apart. Kept on its own because the Home page uses it too. */
export type Lang = 'json' | 'xml' | 'yaml' | 'sql' | 'html' | 'css' | 'js';

const YAML_KEY = /^\s*(- )*["']?[\w./-]+( [\w./-]+){0,2}["']?\s*:(\s|$)/;

/** Best guess at the language; null when there's nothing to go on. */
export function detect(text: string): Lang | null {
  // The start of a long text says enough, and keeps this quick.
  const t = text.trimStart().slice(0, 4000).trimEnd();
  if (!t) return null;
  if (/^[[{]/.test(t)) { try { JSON.parse(text); return 'json'; } catch { if (/^[[{]\s*(["\]}[{\d-]|true|false|null)/.test(t)) return 'json'; } }
  if (/^<\?xml/i.test(t)) return 'xml';
  if (/^<(!doctype html|html|head|body|div|span|p|ul|ol|table|section|main|header|footer|nav|form|a|h[1-6]|button|script|style|img|input|!--)\b/i.test(t)) return 'html';
  if (/^<[a-z_!][^<>]*>/i.test(t)) return 'xml';
  if (/^(--.*\n\s*|\/\*[\s\S]*?\*\/\s*)*(select\s[\s\S]*|insert\s+into|update\s+\S+\s+set|delete\s+from|create\s+(or\s+replace\s+)?(table|view|index|database|function|procedure|temp|unique)|alter\s+table|drop\s+table|with\s+\w+\s+as\s*\(|merge\s+into|grant\s+\w+[\s\S]*\son\s)/i.test(t) && (!/^select\s/i.test(t) || /\sfrom\s|^select\s+[\d'*@]/i.test(t))) return 'sql';
  if (/^(import|export|const|let|var|function|class|async|interface|type|if|for|return|\/\/|\(\s*(async\s*)?\()/.test(t) && /[=(]/.test(t) && /=>|[;{}]\s*$/m.test(t)) return 'js';
  if (/^@(media|supports|import|font-face|keyframes|layer|container|use|mixin|charset)\b[^{;]*[{;]/.test(t)) return 'css';
  if (/\{/.test(t) && /^(@[\w-]+|\/\*[\s\S]*?\*\/|[.#:*[\]\w\s>+~,="'()-]+)\s*[^{};]*\{[^{}]*:[^{}]*[;}]/.test(t)) return 'css';
  const lines = t.split(/\r?\n/).filter(l => l.trim());
  if (lines.some(l => YAML_KEY.test(l)) && lines.filter(l => YAML_KEY.test(l) || /^\s*(#|- |---|[\]}])/.test(l)).length >= lines.length * 0.8) return 'yaml';
  return null;
}
