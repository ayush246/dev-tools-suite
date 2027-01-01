import { ChangeDetectionStrategy, Component, ViewEncapsulation, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { toolAt } from '../../lib/tools';

/**
 * The header at the top of every tool: icon, name, subtitle, a link to the tool's guide, and (projected) actions on the right.
 * The name and icon come from lib/tools.ts.
 *
 *   <app-tool-header tool="/base64-converter" subtitle="Encode or decode…">
 *     <button matButton>Action</button>            ← default slot: right-side actions
 *   </app-tool-header>
 *
 * For a subtitle with markup, project it instead of using [subtitle]:
 *   <p sub>Found <b>3</b> issues</p>
 *
 * Styles are global (ViewEncapsulation.None, all scoped under app-tool-header) so the projected
 * subtitle gets the same look. A tool can still style its own projected nodes with
 * `app-tool-header …` selectors in its component styles.
 */
@Component({
  selector: 'app-tool-header',
  imports: [RouterLink, MatButtonModule, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  styleUrl: './tool-header.component.scss',
  templateUrl: './tool-header.component.html',
})
export class ToolHeaderComponent {
  /** The tool's path in lib/tools.ts, such as "/json-formatter". */
  readonly tool = input.required<string>();
  /** Plain-text subtitle. Leave empty and project `<p sub>` for one with markup. */
  readonly subtitle = input('');
  protected readonly info = computed(() => toolAt(this.tool())!);
}
