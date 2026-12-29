import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TasksStore } from './tasks.store';
import { DueButtonComponent } from './due-button.component';
import { PRIO_COLOR } from './task-row.component';
import { PRIORITIES, STATUSES, Task, shift } from './tasks';

@Component({
  selector: 'app-task-detail',
  imports: [MatButtonModule, MatCheckboxModule, MatIconModule, MatTooltipModule, DueButtonComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './task-detail.component.scss',
  templateUrl: './task-detail.component.html',
})
export class TaskDetailComponent {
  readonly store = inject(TasksStore);
  readonly STATUSES = STATUSES;
  readonly PRIORITIES = PRIORITIES;
  readonly PRIO_COLOR = PRIO_COLOR;
  readonly showHistory = signal(false);
  readonly tomorrow = computed(() => shift(this.store.today(), 1));

  constructor() { effect(() => { this.store.openId(); this.showHistory.set(false); }); }

  rename(t: Task, v: string) { const s = v.replace(/\s+/g, ' ').trim(); if (s && s !== t.title) this.store.edit(t, { title: s.slice(0, 500) }); }
  without(list: string[], x: string) { return list.filter(y => y !== x); }
  checkDone(t: Task) { return t.checklist.filter(c => c.done).length; }
  addNote(t: Task, el: HTMLTextAreaElement) { this.store.addNote(t, el.value); el.value = ''; }
  created(t: Task) { return new Date(t.created).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); }
  stamp(ms: number) { return new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  /** Your notes newest first; automatic history (status changes etc.) only when asked for. */
  notesFirst(t: Task) { const rev = [...t.log].reverse(); return this.showHistory() ? rev : rev.filter(l => l.note); }
  hiddenHistory(t: Task) { return t.log.filter(l => !l.note).length; }
}
