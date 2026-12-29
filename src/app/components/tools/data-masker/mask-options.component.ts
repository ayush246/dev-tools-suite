import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DETECTORS, DetectorId, Strategy } from './detectors';
import { Format } from './mask';
import { MaskState, STRATEGIES } from './mask-state';

/** Options popover: which kinds of data to look for, how to replace each, seed, format. */
@Component({
  selector: 'app-mask-options',
  imports: [MatButtonModule, MatCheckboxModule, MatDividerModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, MatTooltipModule],
  host: { class: 'dense' },
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './mask-options.component.scss',
  templateUrl: './mask-options.component.html',
})
export class MaskOptionsComponent {
  readonly state = inject(MaskState);
  readonly s = this.state.settings;
  readonly DETECTORS = DETECTORS;
  readonly STRATEGIES = STRATEGIES;
  readonly FORMATS: Array<{ id: Format | 'auto'; label: string }> = [
    { id: 'auto', label: 'Detect automatically' }, { id: 'json', label: 'JSON' }, { id: 'ndjson', label: 'JSON Lines' },
    { id: 'csv', label: 'CSV / TSV' }, { id: 'text', label: 'Plain text / logs' },
  ];

  found(id: DetectorId) { return this.state.result()?.found[id] ?? 0; }
  setCustom(v: string) { this.s.update(s => ({ ...s, custom: v.split(/[,\s]+/).map(x => x.trim()).filter(Boolean) })); }
  setSeed(v: string) { this.s.update(s => ({ ...s, seed: v })); }
  random() { return Math.random().toString(36).slice(2, 10); }
  strategy(id: DetectorId): Strategy { return this.s().strategy[id]; }
}
