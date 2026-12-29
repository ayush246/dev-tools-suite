import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CdkDrag, CdkDragDrop, CdkDropList, CdkDropListGroup } from '@angular/cdk/drag-drop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TasksStore } from './tasks.store';
import { TaskRowComponent } from './task-row.component';
import { STATUSES, Status, Task } from './tasks';

const LANE_COLOR: Record<Status, string> = { todo: 'var(--mat-sys-outline)', doing: 'var(--app-blue-ink)', waiting: 'var(--app-data-purple)', done: 'var(--app-green-ink)' };
const DONE_SHOWN = 20;

@Component({
  selector: 'app-task-board',
  imports: [CdkDropListGroup, CdkDropList, CdkDrag, MatButtonModule, MatIconModule, TaskRowComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './task-board.component.scss',
  templateUrl: './task-board.component.html',
})
export class TaskBoardComponent {
  readonly store = inject(TasksStore);
  readonly STATUSES = STATUSES;
  readonly LANE_COLOR = LANE_COLOR;
  readonly DONE_SHOWN = DONE_SHOWN;
  readonly HINT: Record<Status, string> = { todo: 'Not started yet', doing: "What you're working on", waiting: 'Needs someone else first', done: 'Finished, newest first' };
  readonly allDone = signal(false);

  /** The board uses the sidebar list's tasks plus the finished ones, so "Today" shows today's work in every column. */
  readonly lanes = computed(() => {
    const out: Record<Status, Task[]> = { todo: [], doing: [], waiting: [], done: [] };
    const l = this.store.list();
    const src = this.store.q().trim() || l === 'all' || l === 'done' ? this.store.tasks() : [...this.store.inList(), ...this.store.tasks().filter(t => t.status === 'done')];
    const seen = new Set<number>();
    for (const t of src) if (!seen.has(t.id)) { seen.add(t.id); out[this.store.completing().has(t.id) ? 'done' : t.status].push(t); }
    for (const s of ['todo', 'doing', 'waiting'] as Status[]) out[s].sort((a, b) => a.order - b.order);
    out.done.sort((a, b) => (b.doneAt ?? b.updated) - (a.doneAt ?? a.updated));
    return out;
  });
  shown(s: Status) { const l = this.lanes()[s]; return s === 'done' && !this.allDone() ? l.slice(0, DONE_SHOWN) : l; }

  dropped(e: CdkDragDrop<Status>) {
    const t = e.item.data as Task;
    const target = e.container.data;
    if (target === 'done') { if (t.status !== 'done') this.store.setStatus(t, 'done'); return; }
    const lane = this.lanes()[target].filter(x => x.id !== t.id);
    const i = Math.min(e.currentIndex, lane.length);
    const before = lane[i - 1]?.order, after = lane[i]?.order;
    const order = before === undefined && after === undefined ? 0 : before === undefined ? after! - 1 : after === undefined ? before + 1 : (before + after) / 2;
    if (target === t.status && e.previousIndex === e.currentIndex) return;
    this.store.setStatus(t, target, order);
  }
}
