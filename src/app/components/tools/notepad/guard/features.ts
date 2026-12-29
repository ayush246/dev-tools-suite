/**
 * Paste Guard — numeric features of a single token, fed to the brain.js-trained network
 * (secret-net.generated.ts). Shared with scripts/paste-guard/train.mjs, which imports this file
 * directly with Node's type stripping — keep it erasable TypeScript only (no enums, no
 * parameter properties, no imports).
 *
 * The network answers one question: "does this string look machine-random (a key, token,
 * password) or human-made (an identifier, word, path, version)?". Known key formats and
 * `password=` style assignments are caught by rules in guard.ts before the network is asked.
 */

export const FEATURE_COUNT = 14;

/** The ~120 most common English letter pairs. Human-made identifiers are full of these. */
const BIGRAMS = new Set((
  'th he in er an re on at en nd ti es or te of ed is it al ar st to nt ng se ha as ou io le ve co me de hi ri ro ' +
  'ic ne ea ra ce li ch ll be ma si om ur ca el ta la ns di fo ho pe ec pr no ct us ac ot il tr ly nc et ut ss so ' +
  'rs un lo wa ge ie wh ee wi em ad ol rt po we na ul ni ts mo ow pa im mi ai sh ir su id os iv ia am fi ci vi pl ' +
  'ig tu ev ld ry mp fe bl ab gh ty op wo sa ay ex ke fr oo av ag if ap gr od bo sp rd do uc bu ei ov by rm ep tt ' +
  'oc fa ef cu rn sc gi da yo cr cl du ga qu ue ff ba ey ls va um pp ua up lu go ht ru ug ds lt pi rc rr eg au ck ' +
  'ew mu br bi pt ak pu ui rg ib tl ny ki rk ys ob mm fu ph og ms ye ud mb ip ub oi rl gu dr hr cc tw ft wn nu af ' +
  'hu nn eo vo rv nf xp gn sm fl iz ok nl my gl aw ju oa eq sy sl ps jo yp lf yt yi'
).split(' '));

function charClass(ch: string): number {
  if (ch >= 'a' && ch <= 'z') return 0;
  if (ch >= 'A' && ch <= 'Z') return 1;
  if (ch >= '0' && ch <= '9') return 2;
  return 3;
}

export function shannon(s: string): number {
  const counts = new Map<string, number>();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const c of counts.values()) {
    const p = c / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

export function tokenFeatures(s: string): number[] {
  const n = s.length || 1;
  let upper = 0, lower = 0, digit = 0, symbol = 0, vowels = 0, transitions = 0;
  let letterRun = 0, longestLetterRun = 0, digitGroups = 0;
  let prev = -1;
  const seen = new Set<number>();
  for (const ch of s) {
    const c = charClass(ch);
    seen.add(c);
    if (c === 0) lower++;
    else if (c === 1) upper++;
    else if (c === 2) digit++;
    else symbol++;
    if (c <= 1 && 'aeiouAEIOU'.includes(ch)) vowels++;
    if (c <= 1) { letterRun++; longestLetterRun = Math.max(longestLetterRun, letterRun); } else letterRun = 0;
    if (c === 2 && prev !== 2) digitGroups++;
    if (prev !== -1 && prev !== c && !(prev <= 1 && c <= 1 && prev === 1 && c === 0)) transitions++;
    prev = c;
  }
  const letters = upper + lower;
  const low = s.toLowerCase();
  let pairs = 0, common = 0;
  for (let i = 0; i < low.length - 1; i++) {
    const a = low[i], b = low[i + 1];
    if (a >= 'a' && a <= 'z' && b >= 'a' && b <= 'z') {
      pairs++;
      if (BIGRAMS.has(a + b)) common++;
    }
  }
  const segments = s.split(/[_\-.\/:]/).filter(Boolean);
  const wordy = segments.filter(seg => /^[A-Za-z]{3,}$/.test(seg) && /[aeiouy]/i.test(seg)).length;

  return [
    Math.min(n, 80) / 80,
    Math.min(shannon(s), 6) / 6,
    upper / n,
    lower / n,
    digit / n,
    symbol / n,
    seen.size / 4,
    /^[0-9a-f]+$/i.test(s) ? 1 : 0,
    letters ? vowels / letters : 0,
    n > 1 ? transitions / (n - 1) : 0,
    pairs ? common / pairs : 0,
    longestLetterRun / n,
    Math.min(1, digitGroups / Math.max(1, n / 4)),
    segments.length ? wordy / segments.length : 0,
  ];
}
