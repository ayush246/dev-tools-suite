import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { Finding, SEV_ORDER, Severity, counts } from './policy';

/** Score, severity counts (click to filter) and the list of findings with fixes. */
@Component({
  selector: 'app-iam-findings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './findings.component.scss',
  templateUrl: './findings.component.html',
})
export class IamFindingsComponent {
  readonly findings = input.required<Finding[]>();
  readonly score = input(100);
  readonly title = input('');
  readonly jump = input(true);
  readonly goto = output<number>();
  readonly filter = signal<Severity | null>(null);
  readonly SEVS = SEV_ORDER;

  readonly count = computed(() => counts(this.findings()));
  readonly shown = computed(() => { const f = this.filter(); return f ? this.findings().filter(x => x.sev === f) : this.findings(); });
  readonly verdict = computed(() => {
    const c = this.count();
    if (c.high) return `${c.high} high-risk ${c.high === 1 ? 'issue needs' : 'issues need'} fixing before this goes live.`;
    if (c.medium) return 'No critical problems, but it is broader than it needs to be.';
    if (c.low) return 'Looks reasonable — a few small improvements below.';
    return 'Looks tight. Nothing risky found.';
  });
}
