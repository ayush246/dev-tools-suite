import { Injectable, computed, signal } from '@angular/core';
import { TOOL_LOADERS } from '../components/tools/tool-loaders';
import { readJson, writeJson } from './storage';
import { MOD } from './platform';

const KEY = 'app.nav';
/** From this width up the navigation stands next to the tool; below it, it slides over the tool. */
const WIDE = '(min-width: 1200px)';

/** The navigation tree on the left and the tool search (Ctrl/⌘ K). */
@Injectable({ providedIn: 'root' })
export class NavService {
  readonly shortcut = MOD === '⌘' ? '⌘K' : 'Ctrl K';

  // ── Tool search ──
  readonly panelOpen = signal(false);
  close() { this.panelOpen.set(false); }
  toggle() { this.drawer.set(false); this.panelOpen.update(v => !v); }

  // ── Navigation tree ──
  private readonly saved = readJson(KEY, {});
  private readonly docked = signal(this.saved?.docked !== false);
  private readonly drawer = signal(false);
  readonly wide = signal(matchMedia(WIDE).matches);
  readonly treeOpen = computed(() => this.wide() ? this.docked() : this.drawer());
  /** Names of the categories someone unfolded. The one with the open tool is shown unfolded as well. */
  readonly unfolded = signal<string[]>(Array.isArray(this.saved?.unfolded) ? this.saved.unfolded : []);

  constructor() {
    matchMedia(WIDE).addEventListener('change', e => { this.wide.set(e.matches); this.drawer.set(false); });
  }

  toggleTree() {
    if (this.wide()) { this.docked.update(v => !v); this.save(); } else this.drawer.update(v => !v);
  }
  closeDrawer() { this.drawer.set(false); }

  setUnfolded(name: string, open: boolean) {
    if (this.unfolded().includes(name) === open) return;
    this.unfolded.update(l => open ? [...l, name] : l.filter(x => x !== name));
    this.save();
  }
  private save() { writeJson(KEY, { docked: this.docked(), unfolded: this.unfolded() }); }

  /** Start downloading a tool someone is pointing at, so the click feels instant. Asking twice costs nothing. */
  warm(path: string) { TOOL_LOADERS[path]?.().catch(() => { /* the click will try again and say so */ }); }
}
