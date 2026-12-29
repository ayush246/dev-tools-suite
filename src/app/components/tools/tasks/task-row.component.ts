import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TasksStore } from './tasks.store';
import { DueButtonComponent } from './due-button.component';
import { PRIORITIES, Task } from './tasks';

export const PRIO_COLOR: Record<string, string> = {
  urgent: 'var(--mat-sys-error)', high: 'var(--app-warn-ink)', normal: 'var(--mat-sys-outline)', low: 'var(--app-blue-ink)',
};

@Component({
  selector: 'app-task-row',
  imports: [MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule, DueButtonComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './task-row.component.scss',
  templateUrl: './task-row.component.html',
})
export class TaskRowComponent {
  readonly store = inject(TasksStore);
  readonly task = input.required<Task>();
  readonly card = input(false);
  readonly PRIORITIES = PRIORITIES;
  readonly PRIO_COLOR = PRIO_COLOR;
  readonly color = computed(() => PRIO_COLOR[this.task().priority]);
  readonly checkDone = computed(() => this.task().checklist.filter(c => c.done).length);
  readonly notes = computed(() => this.task().log.some(l => l.note));
  readonly lateText = computed(() => {
    const d = Math.round((Date.parse(this.store.today()) - Date.parse(this.task().due)) / 86_400_000);
    return d === 1 ? 'Yesterday' : `${d} days late`;
  });
}
