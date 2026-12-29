import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { cleanDomain, orgDomains, setOrgDomains } from './org-domains';

/** Small "Your organisation's domains" setting: chips + an input. Saved in this browser. */
@Component({
  selector: 'app-org-domains',
  imports: [MatButtonModule, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './org-domains.component.scss',
  templateUrl: './org-domains.component.html',
})
export class OrgDomainsComponent {
  readonly domains = orgDomains;
  readonly error = signal('');

  add(inp: HTMLInputElement): void {
    const parts = inp.value.split(/[\s,;]+/).filter(Boolean);
    const good = parts.map(cleanDomain).filter(Boolean);
    this.error.set(parts.length && good.length < parts.length ? 'That doesn\'t look like a domain — try something like yourcompany.com' : '');
    if (good.length) setOrgDomains([...this.domains(), ...good]);
    if (!this.error()) inp.value = '';
  }
  remove(d: string): void { setOrgDomains(this.domains().filter(x => x !== d)); }
}
