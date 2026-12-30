/** Breaking text into lines that fit, for anything that draws its own text (PDFs, posters, charts, flowcharts). */

/** How many characters of `s` fit, at least 1. Measures short pieces only, so a very long word costs next to nothing. */
export function fitCount(s: string, fits: (part: string) => boolean): number {
  let lo = 1, hi = 16;
  while (hi < s.length && fits(s.slice(0, hi))) { lo = hi; hi *= 2; }
  if (hi >= s.length) { if (s.length <= 1 || fits(s)) return s.length; hi = s.length; }
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (fits(s.slice(0, mid))) lo = mid; else hi = mid; }
  // Don't cut an emoji in half.
  const last = s.charCodeAt(lo - 1);
  return last >= 0xd800 && last < 0xdc00 ? (lo > 1 ? lo - 1 : 2) : lo;
}

/** One paragraph as lines. A word too long for a line is cut. */
export function wrapWords(words: string[], fits: (line: string) => boolean): string[] {
  const out: string[] = [];
  let line = '';
  for (let word of words) {
    if (line && word.length < 2000 && fits(line + ' ' + word)) { line += ' ' + word; continue; }
    if (line) out.push(line);
    for (let n = fitCount(word, fits); n < word.length; n = fitCount(word, fits)) { out.push(word.slice(0, n)); word = word.slice(n); }
    line = word;
  }
  out.push(line);
  return out;
}

/** One line, ending in … when it had to be cut. */
export function ellipsis(s: string, fits: (line: string) => boolean): string {
  if (s.length < 2000 && fits(s)) return s;
  return s.slice(0, fitCount(s, t => fits(t.trimEnd() + '…'))).trimEnd() + '…';
}
