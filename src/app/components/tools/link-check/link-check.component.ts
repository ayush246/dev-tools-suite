import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { LINK_EXAMPLE, LinkReport, analyseLink, extractLinks } from './link-analysis';
import { LinkCardComponent } from './link-card.component';
import { OrgSettingsComponent } from './org-settings.component';
import { orgDomains } from './org-domains';
import { ClipboardService } from '../../../lib/clipboard.service';

const MAX_LINKS = 200;

@Component({
  selector: 'app-link-check',
  imports: [ToolHeaderComponent, MatButtonModule, MatIconModule, MatTooltipModule, LinkCardComponent, OrgSettingsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './link-check.component.scss',
  templateUrl: './link-check.component.html',
})
export class LinkCheckComponent {
  private readonly clipboard = inject(ClipboardService);
  readonly orgDomains = orgDomains;
  readonly EXAMPLE = LINK_EXAMPLE;
  readonly MAX = MAX_LINKS;
  readonly text = signal('');

  private readonly found = computed(() => {
    const t = this.text();
    if (!t.trim()) return [] as string[];
    const urls = extractLinks(t).map(l => l.url);
    // A single pasted token that isn't recognised as a link is still worth checking ("javascript:…", odd endings).
    if (!urls.length && !/\s/.test(t.trim())) urls.push(t.trim());
    return [...new Set(urls)];
  });
  readonly truncated = computed(() => this.found().length > MAX_LINKS);
  readonly reports = computed<LinkReport[]>(() => {
    const org = orgDomains();
    return this.found().slice(0, MAX_LINKS).map(u => analyseLink(u, org));
  });
  readonly counts = computed(() => {
    const c = { bad: 0, warn: 0, ok: 0 };
    for (const r of this.reports()) c[r.verdict]++;
    return c;
  });

  constructor() { inject(HandoffService).receive('/link-check', h => this.text.set(h.text ?? '')); }

  async paste(): Promise<void> {
    const t = await this.clipboard.paste();
    if (t) this.text.set(t);
  }
}
