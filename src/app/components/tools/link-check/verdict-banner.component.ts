import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/** Big coloured verdict line: red "Dangerous", amber "Be careful", green "Looks safe" (same words and icons in every security tool). */
@Component({
  selector: 'app-verdict-banner',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './verdict-banner.component.scss',
  host: { '[class]': 'level()', role: 'status' },
  templateUrl: './verdict-banner.component.html',
})
export class VerdictBannerComponent {
  readonly level = input.required<'bad' | 'warn' | 'ok'>();
  readonly heading = input.required<string>();
  readonly text = input('');
}
