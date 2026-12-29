import { Injectable, computed, signal } from '@angular/core';
import { TOOLS, ToolInfo } from './tools';
import { readJson, readText, writeJson } from './storage';

const KEY = 'app.home';
const MAX_RECENT = 12;

export type HomeTab = 'all' | 'recent' | 'favorites';
interface Prefs { tab: HomeTab; favorites: string[]; recent: { path: string; at: number }[] }

const byPath = new Map(TOOLS.map(t => [t.path, t]));

/** Only what we understand; tools that no longer exist are skipped. */
function read(): Prefs {
  const p: Prefs = { tab: 'all', favorites: [], recent: [] };
  try {
    const s = readJson(KEY, {});
    if (s.tab === 'recent' || s.tab === 'favorites') p.tab = s.tab;
    if (Array.isArray(s.favorites)) p.favorites = [...new Set<string>(s.favorites)].filter(x => byPath.has(x));
    if (Array.isArray(s.recent)) p.recent = s.recent.filter((r: { path: string; at: number } | null) => r && byPath.has(r.path) && Number.isFinite(r.at)).slice(0, MAX_RECENT);
  } catch { /* start fresh */ }
  return p;
}

/** Favorite and recently opened tools. Only tool names and times, kept in this browser. */
@Injectable({ providedIn: 'root' })
export class ToolPrefsService {
  private readonly prefs = signal(read());
  readonly tab = computed(() => this.prefs().tab);
  readonly favorites = computed<ToolInfo[]>(() => this.prefs().favorites.map(p => byPath.get(p)!));
  readonly recent = computed(() => this.prefs().recent.map(r => ({ tool: byPath.get(r.path)!, at: r.at })));

  constructor() {
    // Another browser tab changed something.
    window.addEventListener('storage', e => { if (e.key === KEY || e.key === null) this.prefs.update(p => ({ ...read(), tab: p.tab })); });
  }

  isFavorite(path: string) { return this.prefs().favorites.includes(path); }
  setTab(tab: HomeTab) { this.save(p => ({ ...p, tab })); }
  toggleFavorite(path: string) {
    this.save(p => ({ ...p, favorites: p.favorites.includes(path) ? p.favorites.filter(x => x !== path) : [...p.favorites, path] }));
  }
  setFavorites(paths: string[]) { this.save(p => ({ ...p, favorites: paths })); }
  opened(path: string) {
    if (byPath.has(path)) this.save(p => ({ ...p, recent: [{ path, at: Date.now() }, ...p.recent.filter(r => r.path !== path)].slice(0, MAX_RECENT) }));
  }
  clearRecent() { this.save(p => ({ ...p, recent: [] })); }

  /** Starts from what is stored now, so two open tabs don't undo each other. */
  private save(f: (p: Prefs) => Prefs) {
    const cur = this.prefs();
    const next = f(hasSaved() ? { ...read(), tab: cur.tab } : cur);
    this.prefs.set(next);
    writeJson(KEY, next);
  }
}
function hasSaved() { return readText(KEY) !== ''; }
