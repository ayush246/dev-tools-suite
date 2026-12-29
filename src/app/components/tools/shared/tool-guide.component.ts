import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/** The card beside a tool's drop box: a small picture of the result, the steps, and what you get. */
@Component({
  selector: 'app-tool-guide',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './tool-guide.component.scss',
  templateUrl: './tool-guide.component.html',
})
export class ToolGuideComponent {
  readonly steps = input.required<string[]>();
  /** Icon name and text. */
  readonly gets = input.required<string[][]>();
}
