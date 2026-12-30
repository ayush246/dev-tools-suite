import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { LiquidDirective } from '../../lib/liquid.directive';
import { NavService } from '../../lib/nav.service';
import { LogoComponent } from '../logo/logo.component';
import { PrivacyBadgeComponent } from '../privacy-badge/privacy-badge.component';
import { ThemeButtonComponent } from '../theme-button/theme-button.component';

/** The bar across the top of every page: navigation switch, name, tool search, privacy note, light/dark switch. */
@Component({
  selector: 'app-bar',
  imports: [LiquidDirective, RouterLink, MatButtonModule, MatIconModule, MatTooltipModule, LogoComponent, PrivacyBadgeComponent, ThemeButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app-bar.component.html',
  styleUrl: './app-bar.component.scss',
})
export class AppBarComponent {
  readonly nav = inject(NavService);
}
