import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CATEGORIES, CATEGORY_COLOR, CATEGORY_ICON, TOOLS, searchTools, toolAt } from '../../lib/tools';
import { NavService } from '../../lib/nav.service';
import { ThemeService } from '../../lib/theme.service';
import { MOD } from '../../lib/platform';
import { Guide, parts } from './guide';
import { GUIDES } from './guides';
import { PICTURES } from './pictures';
import { START } from './start';

/** All the words of a guide, for the search box. */
const TEXT = new Map(GUIDES.map(g => [g.path, [g.intro, ...g.steps.flatMap(s => s.slice(0, 2)), ...g.options.flat(), ...g.faq.flat()].join(' ').toLowerCase()]));

/** The guides: /docs lists them all, /docs/<tool> explains one tool. The pane stays mounted and only swaps the guide. */
@Component({
  selector: 'app-docs',
  imports: [NgTemplateOutlet, RouterLink, MatButtonModule, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './docs.component.html',
  styleUrl: './docs.component.scss',
})
export class DocsComponent {
  readonly nav = inject(NavService);
  private readonly theme = inject(ThemeService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly parts = parts;
  protected readonly mod = MOD;
  protected readonly start = START;
  protected readonly total = TOOLS.length;
  protected readonly icon = CATEGORY_ICON;
  protected readonly color = CATEGORY_COLOR;

  private readonly path = signal('');
  readonly guide = computed<Guide | undefined>(() => GUIDES.find(g => g.path === this.path()));
  readonly tool = computed(() => toolAt(this.path()));
  readonly picture = computed(() => {
    const p = PICTURES[this.path()];
    return p && { ...p, src: `guides${this.path()}-${this.theme.theme()}.webp` };
  });
  readonly related = computed(() => this.guide()?.related.map(p => toolAt(p)!) ?? []);
  /** The guides before and after this one, in the order of the menu. */
  readonly around = computed(() => { const i = TOOLS.findIndex(t => t.path === this.path()); return { back: TOOLS[i - 1], next: TOOLS[i + 1] }; });
  readonly contents = computed(() => {
    const g = this.guide();
    return !g ? [] : [['steps', 'How to use it'], ['options', 'Options and features'], ...(g.keys ? [['keys', 'Keyboard shortcuts']] : []), ['faq', 'Questions and answers'], ['related', 'Related tools']];
  });
  /** Section being read, and the step someone points at. */
  readonly here = signal('steps');
  readonly hot = signal(-1);

  // ── All guides ──
  readonly query = signal('');
  readonly groups = computed(() => {
    const q = this.query().trim().toLowerCase();
    if (!q) return CATEGORIES.map(name => ({ name: name as string, icon: CATEGORY_ICON[name], color: CATEGORY_COLOR[name], tools: TOOLS.filter(t => t.category === name) }));
    const words = q.split(/\s+/), first = searchTools(q);
    const tools = [...first, ...TOOLS.filter(t => !first.includes(t) && words.every(w => TEXT.get(t.path)?.includes(w)))];
    return tools.length ? [{ name: tools.length === 1 ? '1 guide' : `${tools.length} guides`, icon: 'search', color: 'var(--app-accent-ink)', tools }] : [];
  });

  constructor() {
    this.open(this.router.url);
    setTimeout(() => this.scroller()?.addEventListener('scroll', this.onScroll, { passive: true }));
    this.router.events.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe(e => { if (e instanceof NavigationEnd) this.open(e.urlAfterRedirects); });
  }

  private open(url: string) {
    if (!/^\/docs(?![\w-])/.test(url)) return; // another page is open, keep this one as it is
    const [address, section] = url.split('#'), path = address.split('?')[0].slice('/docs'.length);
    const changed = path !== this.path();
    this.path.set(path);
    if (changed) { this.here.set('steps'); this.hot.set(-1); }
    if (section) setTimeout(() => this.show(section));
    else if (changed) this.scroller()?.scrollTo({ top: 0 });
  }

  private scroller() { return this.host.nativeElement.closest('.pane'); }
  show(section: string) { this.host.nativeElement.querySelector('#guide-' + section)?.scrollIntoView({ block: 'start' }); }

  /** Called by the pane's scrolling: which section is at the top? */
  readonly onScroll = () => {
    const pane = this.scroller();
    if (!pane || !this.guide()) return;
    const top = pane.getBoundingClientRect().top + 120, list = this.contents().map(c => c[0]);
    const end = pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 4;
    const at = end ? list.at(-1)! : list.filter(id => (this.host.nativeElement.querySelector('#guide-' + id)?.getBoundingClientRect().top ?? Infinity) <= top).at(-1);
    this.here.set(at ?? list[0]);
  };

}
