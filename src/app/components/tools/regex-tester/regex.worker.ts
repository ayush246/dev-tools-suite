/// <reference lib="webworker" />
/**
 * Runs a regex off the main thread, so a pattern that backtracks forever can be killed
 * (the client terminates this worker after a timeout) instead of freezing the page.
 */
import { MatchOut, RunRequest, RunResult } from './regex-protocol';

addEventListener('message', ({ data }: MessageEvent<RunRequest>) => {
  const t0 = performance.now();
  const res: RunResult = { id: data.id, matches: [], truncated: false, ms: 0 };
  try {
    const base = data.flags.replace(/[gd]/g, '');
    const re = new RegExp(data.pattern, base + 'gd');
    const global = data.flags.includes('g');
    let m: RegExpExecArray | null;
    while ((m = re.exec(data.text)) !== null) {
      if (res.matches.length >= data.maxMatches) { res.truncated = true; break; }
      const ind = m.indices!;
      const g: MatchOut['g'] = [];
      for (let k = 1; k < m.length; k++) g.push(ind[k] ? [ind[k]![0], ind[k]![1]] : null);
      res.matches.push({ i: m.index, len: m[0].length, g });
      if (!global) break;
      if (m[0].length === 0) re.lastIndex += re.unicode && (data.text.codePointAt(re.lastIndex) ?? 0) > 0xffff ? 2 : 1;
    }
    if (data.replace !== undefined) {
      const r = new RegExp(data.pattern, base + (global ? 'g' : ''));
      let count = 0;
      data.text.replace(r, m => { count++; return m; });
      res.replaced = data.text.replace(r, data.replace);
      res.replacedCount = count;
    }
    if (data.cases) {
      const r = new RegExp(data.whole ? `(?<![^])(?:${data.pattern})(?![^])` : data.pattern, base);
      res.cases = data.cases.map(c => { r.lastIndex = 0; return r.test(c); });
    }
  } catch (e) {
    res.error = (e as Error).message;
  }
  res.ms = performance.now() - t0;
  postMessage(res);
});
