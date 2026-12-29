import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ThemeService } from '../../lib/theme.service';

/** Switches between the light and dark look. */
@Component({
  selector: 'app-theme-button',
  imports: [MatButtonModule, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './theme-button.component.html',
})
export class ThemeButtonComponent {
  readonly t = inject(ThemeService);
}
