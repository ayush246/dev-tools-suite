/**
 * Small, safe wrappers around localStorage. Storage can be blocked (private windows, strict
 * settings), full, or hold damaged data; none of that should ever stop a tool from working.
 */

/** Parsed value, or `fallback` when it is missing, damaged or storage is blocked. */
// Untyped on purpose: callers check what they read, since older versions may have saved something else.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function readJson(key: string, fallback: unknown): any {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; } catch { return fallback; }
}

/** False when it could not be saved. */
export function writeJson(key: string, value: unknown): boolean { return writeText(key, JSON.stringify(value)); }

export function readText(key: string, fallback = ''): string {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

export function writeText(key: string, value: string): boolean {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}

export function removeKey(key: string): void {
  try { localStorage.removeItem(key); } catch { /* blocked: nothing was stored */ }
}
