import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { DETECTOR, DetectorId } from './detectors';
import { FieldRule } from './mask';
import { MaskState, STRATEGIES, STRATEGY_LABEL } from './mask-state';

/** "Fields" (per-field rules) and "Mapping" (original → masked) views of the output pane. */
@Component({
  selector: 'app-mask-report',
  imports: [MatButtonModule, MatFormFieldModule, MatIconModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './mask-report.component.scss',
  templateUrl: './mask-report.component.html',
})
export class MaskReportComponent {
  readonly state = inject(MaskState);
  readonly view = input<'fields' | 'mapping'>('fields');
  readonly revealed = signal(false);
  readonly STRATEGIES = STRATEGIES;

  readonly fields = computed(() => this.state.result()?.fields ?? []);
  readonly mapping = computed(() => this.state.result()?.mapping ?? []);

  constructor() {
    // New input → hide the real values again.
    effect(() => { this.state.input(); untracked(() => this.revealed.set(false)); });
  }

  label(d: DetectorId) { return DETECTOR[d].label; }
  inText(ds: DetectorId[]) { return ds.map(d => DETECTOR[d].label.toLowerCase()).join(', '); }
  rule(path: string): FieldRule { return this.state.rules()[path] ?? 'auto'; }
  autoLabel(d: DetectorId | null) { return d ? STRATEGY_LABEL[this.state.settings().strategy[d]] : 'mask what\'s found'; }
}
