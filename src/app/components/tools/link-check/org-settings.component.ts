import { ChangeDetectionStrategy, Component, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { OrgDomainsComponent } from './org-domains.component';
import { orgDomains } from './org-domains';

/** Header "Settings" button (tune icon) holding the "Your organisation's domains" setting. */
@Component({
  selector: 'app-org-settings',
  imports: [MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule, OrgDomainsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './org-settings.component.scss',
  templateUrl: './org-settings.component.html',
})
export class OrgSettingsComponent {
  readonly domains = orgDomains;
  private readonly trigger = viewChild.required(MatMenuTrigger);
  open(): void { this.trigger().openMenu(); }
  /** Let typing reach the input (the menu would otherwise use letters to jump between items). Escape still closes. */
  keydown(e: KeyboardEvent): void { if (e.key !== 'Escape') e.stopPropagation(); }
}
