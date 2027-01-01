import { Component, OnInit, OnDestroy, Type, ChangeDetectionStrategy, ChangeDetectorRef, ElementRef, HostListener, NgZone, ViewChild, inject, effect } from '@angular/core';
import { Router, NavigationEnd } from '@angular/router';
import { filter } from 'rxjs/operators';
import { Subscription } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { CATEGORIES, TOOLS, ToolInfo, searchTools, toolAt } from '../../lib/tools';
import { TOOL_LOADERS } from '../tools/tool-loaders';
import { AppBarComponent } from '../app-bar/app-bar.component';
import { SideNavComponent } from '../side-nav/side-nav.component';
import { NavService } from '../../lib/nav.service';
import { PageTitleService } from '../../lib/page-title.service';
import { ToolPrefsService } from '../../lib/tool-prefs.service';

import { HomeComponent } from '../home/home.component';
import { KeepAlivePaneDirective } from './keep-alive-pane.directive';
import { readJson } from '../../lib/storage';
import { ToastHostComponent } from '../toast-host/toast-host.component';

/** The guides: one pane for all of them, downloaded when someone opens the first. */
const DOCS = '/docs';
const loadDocs = () => import('../docs/docs.component').then(m => m.DocsComponent);

/** Tools are mounted on first visit and then kept alive (state preserved). */
interface MountedPane { path: string; component: Type<unknown> }

interface PanelSection { title: string; items: Array<{ tool: ToolInfo; idx: number }> }

@Component({
    selector: 'app-layout',
    imports: [KeepAlivePaneDirective, ToastHostComponent, AppBarComponent, SideNavComponent, MatButtonModule, MatIconModule, MatTooltipModule],
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './layout.component.scss',
    templateUrl: './layout.component.html'
})
export class LayoutComponent implements OnInit, OnDestroy {
  private router = inject(Router);
  readonly nav = inject(NavService);
  private title = inject(PageTitleService);
  private prefs = inject(ToolPrefsService);
  private host = inject(ElementRef<HTMLElement>);
  private cdr = inject(ChangeDetectorRef);
  private zone = inject(NgZone);
  @ViewChild('searchBox') searchBox?: ElementRef<HTMLInputElement>;

  /** The open pane: '/', a tool's path, or '/docs' for every guide. */
  currentPath = '/';
  /** The open page. Same as currentPath, but with the tool's path after '/docs' in a guide. */
  page = '/';
  query = '';
  activeIdx = 0;
  sections: PanelSection[] = [];
  private flat: ToolInfo[] = [];
  private sub!: Subscription;


  /** Panes mounted so far (first visit mounts, then they stay alive). */
  mounted: MountedPane[] = [];
  /** Path whose chunk is currently downloading, for the loading hint. */
  loadingPath: string | null = null;
  /** Path whose chunk could not be downloaded. */
  failedPath: string | null = null;
  private pending = new Set<string>();

  ngOnInit() {
    this.setPath(this.router.url);
    this.sub = this.router.events
      .pipe(filter(e => e instanceof NavigationEnd))
      .subscribe(e => this.setPath((e as NavigationEnd).urlAfterRedirects));
    this.prefetchWhenIdle();
    this.resumeBackgroundTimers();
  }

  /**
   * Focus & Time keeps timers in localStorage. If one was running when the page was closed or
   * reloaded, mount that tool now (hidden) so its countdown, alerts and tab title carry on
   * without the user having to open it first.
   */
  private resumeBackgroundTimers() {
    try {
      const s = readJson('app.focus.state', null);
      if (s && (s.focus?.status === 'running' || s.cd?.status === 'running' || s.track || s.sw?.status === 'running')) {
        this.ensureMounted('/stopwatch');
      }
    } catch { /* nothing to resume */ }
  }

  ngOnDestroy() {
    this.sub?.unsubscribe();
    if (this.idleHandle != null) (window.cancelIdleCallback ?? clearTimeout)(this.idleHandle);
  }

  private setPath(url: string) {
    const path = '/' + url.replace(/^\//, '').split(/[?#]/)[0];
    const guide = /^\/docs(\/|$)/.test(path), tool = toolAt(guide ? path.slice(DOCS.length) : path);
    this.currentPath = guide ? DOCS : tool ? path : '/';
    this.page = guide ? DOCS + (tool?.path ?? '') : this.currentPath;
    this.ensureMounted(this.currentPath);
    this.prefs.opened(this.currentPath);
    this.title.setPage(guide ? (tool ? `${tool.label} guide` : 'Guides') : tool?.label);
  }

  private ensureMounted(path: string) {
    if (this.pending.has(path) || this.mounted.some(p => p.path === path)) return;
    if (path === '/') { this.mounted = [...this.mounted, { path, component: HomeComponent }]; return; } // eager, no flash
    this.pending.add(path);
    this.loadingPath = path;
    this.failedPath = null;
    (path === DOCS ? loadDocs() : TOOL_LOADERS[path]()).then(component => {
      this.mounted = [...this.mounted, { path, component }];
    }).catch(err => {
      console.error(`Failed to load ${path}`, err);
      this.failedPath = path;
    }).finally(() => {
      this.pending.delete(path);
      if (this.loadingPath === path) this.loadingPath = null;
      this.cdr.markForCheck();
    });
  }

  private idleHandle: number | null = null;

  /**
   * Download the tools this person keeps coming back to while nothing else is happening, so they
   * open at once. Anything else starts downloading when it is pointed at (see NavService.warm).
   */
  private prefetchWhenIdle() {
    if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    const queue = [...new Set([...this.prefs.favorites(), ...this.prefs.recent().map(r => r.tool)].map(t => t.path))].slice(0, 8);
    const idle: (cb: () => void) => number = window.requestIdleCallback
      ? cb => window.requestIdleCallback(cb, { timeout: 3000 })
      : cb => window.setTimeout(cb, 1500);
    const next = () => {
      const path = queue.shift();
      if (!path) { this.idleHandle = null; return; }
      TOOL_LOADERS[path]().catch(() => { /* real visit will retry and report */ }).finally(() => { this.idleHandle = idle(next); });
    };
    this.zone.runOutsideAngular(() => { this.idleHandle = idle(next); });
  }

  /** Browsers may remember a failed download, so only a full reload tries it again. */
  reload() { window.location.reload(); }

  go(path: string) {
    this.closePanel();
    this.router.navigateByUrl(path);
  }

  // ── Tool search ──
  constructor() {
    // The panel is opened from the app bar (or Ctrl/⌘ K) via NavService.
    effect(() => { if (this.nav.panelOpen()) this.onOpen(); });
  }

  /** Start downloading the highlighted tool. */
  point(idx: number) {
    if (this.activeIdx === idx) return;
    this.activeIdx = idx;
    this.nav.warm(this.flat[idx].path);
  }
  togglePanel() { this.nav.toggle(); }
  closePanel() { this.nav.close(); }

  private onOpen() {
    this.query = '';
    this.buildSections();
    // Start on the open tool so Enter keeps you where you are and arrows move from there.
    const here = this.flat.findIndex(t => t.path === this.currentPath);
    this.activeIdx = here >= 0 ? here : 0;
    setTimeout(() => { this.searchBox?.nativeElement.focus(); this.scrollActive(); });
  }

  setQuery(q: string) {
    this.query = q;
    this.buildSections();
    this.activeIdx = 0;
  }

  private buildSections() {
    let idx = 0;
    const mk = (title: string, tools: ToolInfo[]): PanelSection => ({ title, items: tools.map(tool => ({ tool, idx: idx++ })) });
    const secs: PanelSection[] = [];
    if (this.query.trim()) {
      const hits = searchTools(this.query);
      if (hits.length) secs.push(mk(hits.length === 1 ? '1 match' : `${hits.length} matches`, hits));
    } else {
      for (const c of CATEGORIES) secs.push(mk(c, TOOLS.filter(t => t.category === c)));
    }
    this.sections = secs;
    this.flat = secs.flatMap(s => s.items.map(i => i.tool));
  }

  onPanelKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!this.flat.length) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      this.activeIdx = (this.activeIdx + step + this.flat.length) % this.flat.length;
      setTimeout(() => this.scrollActive());
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const t = this.flat[this.activeIdx];
      if (t) this.go(t.path);
    }
  }

  private scrollActive() {
    requestAnimationFrame(() =>
      (this.host.nativeElement as HTMLElement).querySelector(`.p-list [data-idx="${this.activeIdx}"]`)?.scrollIntoView({ block: 'nearest' }));
  }

  @HostListener('window:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      this.togglePanel();
    } else if (e.key === 'Escape' && this.nav.panelOpen()) {
      e.preventDefault();
      this.closePanel();
    } else if (e.key === 'Escape' && !this.nav.wide()) this.nav.closeDrawer();
  }
}
