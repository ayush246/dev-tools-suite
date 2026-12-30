/** Tidying and converting code. The formatters are big, so each is loaded the first time it's needed. */
import { Lang, detect } from './language';
import { CodeError, fromXml, tidyXml, toXml } from './xml';
import { parseJson, layoutJson, toJson } from '../../../lib/json';

export { CodeError };

export { detect };
export type { Lang };
export const LANGS: { id: Lang; label: string; ext: string }[] = [
  { id: 'json', label: 'JSON', ext: 'json' }, { id: 'yaml', label: 'YAML', ext: 'yaml' }, { id: 'xml', label: 'XML', ext: 'xml' }, { id: 'sql', label: 'SQL', ext: 'sql' },
  { id: 'html', label: 'HTML', ext: 'html' }, { id: 'css', label: 'CSS or SCSS', ext: 'css' }, { id: 'js', label: 'JavaScript or TypeScript', ext: 'js' },
];
/** These hold plain data, so one can be turned into another. */
export const DATA: Lang[] = ['json', 'yaml', 'xml'];
export const DIALECTS = [
  { id: 'sql', label: 'Standard' }, { id: 'postgresql', label: 'PostgreSQL' }, { id: 'mysql', label: 'MySQL' }, { id: 'transactsql', label: 'SQL Server' }, { id: 'plsql', label: 'Oracle' },
  { id: 'sqlite', label: 'SQLite' }, { id: 'bigquery', label: 'BigQuery' }, { id: 'snowflake', label: 'Snowflake' }, { id: 'redshift', label: 'Redshift' }, { id: 'spark', label: 'Spark' },
] as const;
export type Dialect = (typeof DIALECTS)[number]['id'];
export interface Options { indent: 2 | 4 | 'tab'; dialect: Dialect; upper: boolean }

function readJson(text: string): unknown {
  try { return parseJson(text); } catch (e) {
    const m = (e as Error).message, at = /position (\d+)/.exec(m), ln = /line (\d+)/.exec(m);
    const line = ln ? +ln[1] : at ? text.slice(0, +at[1]).split('\n').length : undefined;
    throw new CodeError(/end of|unterminated/i.test(m) ? 'The JSON stops too early. A closing bracket or quote is missing.' : 'This isn\'t valid JSON. Look for a missing comma or quote, or a comma too many.', line);
  }
}
async function readYaml(text: string): Promise<unknown> {
  const { parseAllDocuments } = await import('yaml'), docs = parseAllDocuments(text, { intAsBigInt: /\d{16}/.test(text) }); // long ids keep all their digits
  const list = Array.isArray(docs) ? docs : [];
  const bad = list.flatMap(d => d.errors)[0];
  if (bad) throw new CodeError(bad.message.split(/ at line/)[0].split('\n')[0] + '.', bad.linePos?.[0].line);
  const js = list.map(d => d.toJS() as unknown);
  return js.length === 1 ? js[0] : js;
}

const space = (o: Options) => (o.indent === 'tab' ? '\t' : ' '.repeat(o.indent));

async function pretty(text: string, parser: string, o: Options): Promise<string> {
  const { format } = await import('prettier/standalone');
  const load = async () => {
    const js = () => Promise.all([import('prettier/plugins/babel'), import('prettier/plugins/estree')]);
    switch (parser) {
      case 'scss': return [await import('prettier/plugins/postcss')];
      case 'yaml': return [await import('prettier/plugins/yaml')];
      case 'html': return [...(await js()), await import('prettier/plugins/postcss'), await import('prettier/plugins/html')];
      default: return [...(await js()), await import('prettier/plugins/typescript')];
    }
  };
  const plugins = (await load()).map(m => ('default' in m ? m.default : m)) as never[];
  try {
    return await format(text, { parser, plugins, useTabs: o.indent === 'tab', tabWidth: o.indent === 'tab' ? 4 : o.indent, printWidth: 100, htmlWhitespaceSensitivity: 'css' });
  } catch (e) {
    const x = e as Error & { loc?: { start?: { line: number } } };
    throw new CodeError(x.message.split('\n')[0].replace(/\s*\(\d+:\d+\)\s*$/, '').replace(/^\w*Error:\s*/, '').replace(/^CssSyntaxError:?\s*/, ''), x.loc?.start?.line);
  }
}

async function tidySql(text: string, o: Options): Promise<string> {
  const { format } = await import('sql-formatter');
  try {
    return format(text, { language: o.dialect, keywordCase: o.upper ? 'upper' : 'preserve', useTabs: o.indent === 'tab', tabWidth: o.indent === 'tab' ? 4 : o.indent, linesBetweenQueries: 1 });
  } catch (e) {
    const m = (e as Error).message, line = /line (\d+)/.exec(m);
    throw new CodeError('Something here isn\'t written the way this kind of SQL expects. Try choosing your database.', line ? +line[1] : undefined);
  }
}

/** Tidy `text`, or turn it into another language when `to` is a different one. */
export async function run(text: string, from: Lang, to: Lang, o: Options): Promise<string> {
  if (from === to) {
    switch (from) {
      case 'json': readJson(text); return layoutJson(text, space(o));
      case 'xml': return tidyXml(text, space(o));
      case 'sql': return tidySql(text, o);
      // Tabs aren't allowed in YAML.
      case 'yaml': await readYaml(text); return (await pretty(text, 'yaml', { ...o, indent: o.indent === 'tab' ? 2 : o.indent })).trimEnd();
      case 'css': return (await pretty(text, 'scss', o)).trimEnd();
      case 'html': return (await pretty(text, 'html', o)).trimEnd();
      case 'js': return (await pretty(text, 'typescript', o)).trimEnd();
    }
  }
  const data = from === 'json' ? readJson(text) : from === 'yaml' ? await readYaml(text) : fromXml(text);
  switch (to) {
    case 'json': return toJson(data, space(o));
    case 'yaml': return (await import('yaml')).stringify(data, { indent: o.indent === 4 ? 4 : 2, lineWidth: 0 }).trimEnd();
    case 'xml': return toXml(data, space(o));
    default: throw new CodeError('That can\'t be converted.');
  }
}

/** The smallest version, for the languages where that is safe to do by hand. */
export function compact(text: string, lang: Lang): string {
  if (lang !== 'json') return tidyXml(text, null);
  readJson(text);
  return layoutJson(text, '');
}
