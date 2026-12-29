import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, effect, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { ListId, TasksStore } from './tasks.store';
import { TaskRowComponent, PRIO_COLOR } from './task-row.component';
import { TaskDetailComponent } from './task-detail.component';
import { TaskBoardComponent } from './task-board.component';
import { DueButtonComponent } from './due-button.component';
import { PRIORITIES, Priority, Store, parseQuick, sanitize, tasksCsv } from './tasks';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob } from '../../../lib/files';

interface SmartList { id: ListId; label: string; icon: string; color: string }
const LISTS: SmartList[] = [
  { id: 'today', label: 'Today', icon: 'wb_sunny', color: 'var(--app-warn-ink)' },
  { id: 'upcoming', label: 'Upcoming', icon: 'event_upcoming', color: 'var(--app-blue-ink)' },
  { id: 'all', label: 'All tasks', icon: 'inbox', color: 'var(--app-accent-ink)' },
  { id: 'waiting', label: 'Waiting on others', icon: 'hourglass_top', color: 'var(--app-data-purple)' },
  { id: 'nodate', label: 'No due date', icon: 'event_busy', color: 'var(--mat-sys-on-surface-variant)' },
  { id: 'done', label: 'Completed', icon: 'check_circle', color: 'var(--app-green-ink)' },
];

@Component({
  selector: 'app-tasks',
  imports: [ToolHeaderComponent, MatButtonModule, MatButtonToggleModule, MatIconModule, MatMenuModule, MatTooltipModule,
    TaskRowComponent, TaskDetailComponent, TaskBoardComponent, DueButtonComponent],
  providers: [TasksStore],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './tasks.component.scss',
  templateUrl: './tasks.component.html',
})
export class TasksComponent {
  readonly store = inject(TasksStore);
  readonly LISTS = LISTS;
  readonly PRIORITIES = PRIORITIES;
  readonly PRIO_COLOR = PRIO_COLOR;
  readonly EXAMPLES = [
    { text: 'Send sales report friday !high #reports', hint: 'due Friday, high priority' },
    { text: 'Call the electrician tomorrow', hint: 'due tomorrow' },
    { text: 'Get repair quote @Sam', hint: 'waiting on Sam' },
  ];
  private host = inject(ElementRef<HTMLElement>);
  private qaEl = viewChild<ElementRef<HTMLInputElement>>('qa');
  private findEl = viewChild<ElementRef<HTMLInputElement>>('find');
  readonly c = this.store.counts;

  // Add box: what's typed, plus anything picked with the buttons (buttons win).
  readonly quick = signal('');
  readonly pickDue = signal<string | null>(null);
  readonly pickPrio = signal<Priority | null>(null);
  readonly pickTags = signal<string[] | null>(null);
  readonly pickWait = signal<string | null>(null);
  readonly picked = computed(() => this.pickDue() !== null || this.pickPrio() !== null || this.pickTags() !== null || this.pickWait() !== null);
  readonly parsed = computed(() => parseQuick(this.quick(), this.store.today()));
  /** The task that Enter would add. In "Today" it's due today and in a tag list it gets that tag, unless you choose otherwise. */
  readonly eff = computed(() => {
    const p = this.parsed(), l = this.store.list();
    const listTag = l.startsWith('tag:') ? [l.slice(4)] : [];
    return {
      title: p.title,
      due: this.pickDue() ?? p.due ?? (l === 'today' && !this.store.q() ? this.store.today() : undefined),
      priority: this.pickPrio() ?? p.priority,
      tags: this.pickTags() ?? [...new Set([...listTag, ...p.tags])],
      waitingOn: this.pickWait() ?? p.waitingOn,
    };
  });
  readonly placeholder = computed(() => {
    const l = this.store.list();
    return l === 'today' ? 'Add a task for today…' : l === 'waiting' ? 'Add something you\'re waiting on, e.g. "Get repair quote @Sam"' : l.startsWith('tag:') ? `Add a task to #${l.slice(4)}…` : 'Add a task, e.g. "Call the electrician tomorrow"';
  });

  readonly progress = computed(() => ({ done: this.c().doneToday, total: this.c().doneToday + this.c().today }));
  readonly subtitle = computed(() => {
    if (this.store.q().trim()) { const n = this.store.inList().length; return `${n} task${n === 1 ? '' : 's'} found`; }
    const l = this.store.list();
    const date = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    const n = this.store.inList().length;
    switch (l) {
      case 'today': return this.c().overdue ? `${date} · ${this.c().overdue} overdue from earlier` : date;
      case 'upcoming': return 'Everything with a due date after today';
      case 'waiting': return 'Things someone else needs to do first, grouped by person';
      case 'nodate': return 'Tasks without a due date';
      case 'done': return `${n} finished task${n === 1 ? '' : 's'} · tick a task again to reopen it`;
      case 'all': return `${n} task${n === 1 ? '' : 's'} to do`;
      default: return `${n} open task${n === 1 ? '' : 's'} with this tag`;
    }
  });
  readonly emptyState = computed(() => {
    if (!this.store.tasks().length) return { icon: 'task_alt', color: 'var(--app-accent-ink)', title: 'Welcome to My Tasks', text: 'Type a task in the box above and press Enter, or try one of these:' };
    if (this.store.q().trim()) return { icon: 'search_off', color: 'var(--mat-sys-on-surface-variant)', title: 'Nothing found', text: 'Try a different word. Search looks at titles, details, steps, notes and tags.' };
    const l = this.store.list();
    if (l === 'today') return { icon: 'wb_sunny', color: 'var(--app-warn-ink)', title: 'Nothing due today', text: this.c().upcoming ? 'Have a look at Upcoming to get ahead, or add something for today above.' : 'Add something for today above.' };
    if (l === 'upcoming') return { icon: 'event_upcoming', color: 'var(--app-blue-ink)', title: 'Nothing scheduled', text: 'Give tasks a due date and they show up here.' };
    if (l === 'waiting') return { icon: 'hourglass_top', color: 'var(--app-data-purple)', title: 'No one to chase', text: 'When a task needs someone else first, choose "Waiting on someone" so you remember to follow up.' };
    if (l === 'done') return { icon: 'check_circle', color: 'var(--app-green-ink)', title: 'Nothing completed yet', text: 'Tick the circle next to a task when it is done.' };
    return { icon: 'done_all', color: 'var(--app-green-ink)', title: 'All clear', text: 'No open tasks here.' };
  });

  constructor() {
    inject(HandoffService).receive('/tasks', h => { if (h.text) this.quick.set(h.text.split('\n')[0].slice(0, 500)); });
    // New list, fresh add-box choices.
    effect(() => { this.store.list(); this.resetPicks(); });
  }

  countOf(id: ListId): number {
    const c = this.c();
    return ({ today: c.today, upcoming: c.upcoming, all: c.all, waiting: c.waiting, nodate: c.nodate, done: 0 } as Record<string, number>)[id] ?? 0;
  }
  pickList(id: string) { this.store.q.set(''); this.store.list.set(id as ListId); }
  resetPicks() { this.pickDue.set(null); this.pickPrio.set(null); this.pickTags.set(null); this.pickWait.set(null); }
  toggleTag(name: string) {
    const g = name.toLowerCase().replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 30);
    if (!g) return;
    const cur = this.eff().tags;
    this.pickTags.set(cur.includes(g) ? cur.filter(x => x !== g) : [...cur, g]);
  }

  addQuick() {
    const e = this.eff();
    if (!e.title.trim()) { this.qaEl()?.nativeElement.focus(); return; }
    this.store.add({ title: e.title, due: e.due, priority: e.priority, tags: e.tags, waitingOn: e.waitingOn });
    this.quick.set('');
    this.resetPicks();
    const where = this.whereItWent(e.due, e.waitingOn);
    this.store.flash(where ? `Added to ${where}` : 'Task added');
  }
  /** Tell people when the new task lands in a list they're not looking at. */
  private whereItWent(due?: string, waiting?: string) {
    const l = this.store.list(), t = this.store.today();
    if (l === 'all' || l.startsWith('tag:')) return '';
    if (l === 'today' && due && due <= t) return '';
    if (l === 'waiting' && waiting) return '';
    if (l === 'upcoming' && due && due > t) return '';
    if (l === 'nodate' && !due) return '';
    return waiting ? 'Waiting on others' : !due ? 'No due date' : due <= t ? 'Today' : 'Upcoming';
  }

  // ── Backup ───────────────────────────────────────────────────────────────

  private download(text: string, name: string, type: string) {
    saveBlob(text, name, type);
  }
  exportJson() { this.download(JSON.stringify(this.store.data(), null, 2), `my-tasks-backup-${this.store.today()}.json`, 'application/json'); }
  exportCsv() { this.download('\ufeff' + tasksCsv(this.store.tasks()), `my-tasks-${this.store.today()}.csv`, 'text/csv'); }
  importJson() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      let s: Store | null = null;
      try { s = f.size < 20_000_000 ? sanitize(JSON.parse(await f.text())) : null; } catch { s = null; }
      if (!s) { this.store.flash('That file is not a My Tasks backup'); return; }
      const cur = this.store.tasks().length;
      if (cur && !confirm(`Replace your ${cur} current task${cur === 1 ? '' : 's'} with the ${s.tasks.length} in this backup?`)) return;
      this.store.replaceAll(s);
    };
    inp.click();
  }

  // ── Keyboard ─────────────────────────────────────────────────────────────

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (!(this.host.nativeElement as HTMLElement).offsetParent) return;
    const el = e.target as HTMLElement;
    const typing = el.closest('input, textarea, select, [contenteditable="true"], .cdk-overlay-container');
    if (e.key === 'Escape' && this.store.openId() && !el.closest('.cdk-overlay-container')) { this.store.openId.set(0); return; }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'n' || e.key === 'N') { e.preventDefault(); this.qaEl()?.nativeElement.focus(); }
    else if (e.key === '/') { e.preventDefault(); this.findEl()?.nativeElement.focus(); }
  }
}

