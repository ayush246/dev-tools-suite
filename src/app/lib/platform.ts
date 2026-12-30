/** Small things about the browser and the page. */

/** The key used for shortcuts. */
export const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';

/** Lets the page repaint and answer clicks in the middle of long work. */
export const pause = (ms = 0) => new Promise<void>(done => setTimeout(done, ms));

const MAX_DEPTH = 500;
/** JSON nested this deep can't be walked without running out of memory for calls. Nothing real comes close. */
export function nestedTooDeep(json: string, max = MAX_DEPTH): boolean {
  let depth = 0, quoted = false;
  for (let i = 0; i < json.length; i++) {
    const c = json.charCodeAt(i);
    if (quoted) { if (c === 92) i++; else if (c === 34) quoted = false; }
    else if (c === 34) quoted = true;
    else if (c === 91 || c === 123) { if (++depth > max) return true; }
    else if (c === 93 || c === 125) depth--;
  }
  return false;
}
export const TOO_DEEP = `This is nested more than ${MAX_DEPTH} levels deep, which is too deep to show.`;
