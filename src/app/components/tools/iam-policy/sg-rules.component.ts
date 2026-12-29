import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Rule, portText } from './sg';

/** Security-group rules as a readable table, with what each rule means. */
@Component({
  selector: 'app-iam-sg-rules',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './sg-rules.component.scss',
  templateUrl: './sg-rules.component.html',
})
export class IamSgRulesComponent {
  readonly rules = input.required<Rule[]>();
  readonly multi = input(false);
  readonly port = portText;
}
