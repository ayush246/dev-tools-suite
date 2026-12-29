import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Level } from './link-analysis';

export interface ShownReason { level: Level; title: string; detail: string; evidence?: string[] }

/** One icon per level, the same in every security tool. */
export const LEVEL_ICON: Record<Level, string> = { bad: 'cancel', warn: 'warning', ok: 'check_circle', info: 'info' };

/** Ranked list of findings (most serious first): the first `limit` are shown, then "Show N more reasons". */
@Component({
  selector: 'app-reason-list',
  imports: [MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './reason-list.component.scss',
  templateUrl: './reason-list.component.html',
})
export class ReasonListComponent {
  readonly reasons = input.required<ShownReason[]>();
  /** How many to show before "Show N more reasons". */
  readonly limit = input(Infinity);
  readonly all = signal(false);
  readonly ICON = LEVEL_ICON;
  readonly shown = computed(() => this.all() ? this.reasons() : this.reasons().slice(0, this.limit()));
  readonly hidden = computed(() => this.all() ? 0 : Math.max(0, this.reasons().length - this.limit()));
}
