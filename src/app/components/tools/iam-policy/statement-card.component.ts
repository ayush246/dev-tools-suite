import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { LEVEL_LABEL } from './actions';
import { Finding, Statement, principalText } from './policy';
import { injectCopy } from '../../../lib/clipboard.service';

/** One policy statement: the plain-English sentence, its findings, and the parsed parts on demand. */
@Component({
  selector: 'app-iam-statement',
  imports: [MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './statement-card.component.scss',
  templateUrl: './statement-card.component.html',
})
export class IamStatementComponent {
  readonly stmt = input.required<Statement>();
  readonly findings = input<Finding[]>([]);
  readonly flash = input(false);
  readonly open = signal(false);
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  readonly LEVEL = LEVEL_LABEL;
  readonly principal = principalText;

  readonly json = computed(() => JSON.stringify(this.stmt().raw, null, 2));
  readonly issues = computed(() => this.findings().filter(x => x.sev !== 'info'));
  readonly worst = computed(() => {
    const f = this.issues();
    return f.length ? f[0].sev : null;
  });

  async copy() {
    await this.clip.copy(this.json());
  }
}
