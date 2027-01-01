import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, linkedSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { CATEGORIES, CATEGORY_ICON, TOOLS, toolAt } from '../../lib/tools';
import { NavService } from '../../lib/nav.service';
import { ToolPrefsService } from '../../lib/tool-prefs.service';

const FAVORITES = 'Favorites';

/** The navigation tree on the left: Home, favorites, then every category with its tools. */
@Component({
  selector: 'app-side-nav',
  imports: [RouterLink, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './side-nav.component.html',
  styleUrl: './side-nav.component.scss',
})
export class SideNavComponent {
  readonly nav = inject(NavService);
  private readonly prefs = inject(ToolPrefsService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Path of the open page: '/', '/json-formatter', '/docs' or '/docs/json-formatter'. */
  readonly path = input.required<string>();
  /** Among the guides, the tree leads to guides instead of tools. */
  readonly base = computed(() => /^\/docs(\/|$)/.test(this.path()) ? '/docs' : '');
  /** Path of the tool that is open or being read about. */
  readonly tool = computed(() => this.path().slice(this.base().length));

  private readonly categories = CATEGORIES.map(name => ({ name: name as string, icon: CATEGORY_ICON[name], tools: TOOLS.filter(t => t.category === name) }));
  readonly groups = computed(() => {
    const tools = this.prefs.favorites();
    return tools.length ? [{ name: FAVORITES, icon: 'star', tools }, ...this.categories] : this.categories;
  });
  /** Category of the open tool: unfolded by itself until someone folds it, and folded again on leaving. */
  readonly here = computed(() => toolAt(this.tool())?.category as string | undefined);
  private readonly auto = linkedSignal<string, string | undefined>({ source: this.path, computation: () => this.here() });

  constructor() {
    // Bring the open tool into view.
    effect(() => {
      this.path();
      setTimeout(() => this.host.nativeElement.querySelector('.tree .on')?.scrollIntoView({ block: 'nearest' }));
    });
  }

  warm(path: string) { if (!this.base()) this.nav.warm(path); }
  isOpen(name: string) { return name === this.auto() || this.nav.unfolded().includes(name); }
  toggle(name: string) {
    const open = !this.isOpen(name);
    if (name === this.here()) this.auto.set(open ? name : undefined);
    if (!open || name !== this.here()) this.nav.setUnfolded(name, open);
  }
}
