import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { Level, Report, inspect } from './inspect';
import { injectCopy } from '../../../lib/clipboard.service';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { formatBytes } from '../../../lib/files';
import { pause } from '../../../lib/platform';
import { toHex } from '../../../lib/bytes';

interface Item {
  id: number;
  name: string;
  size: number;
  status: 'reading' | 'done' | 'error';
  report?: Report;
  sha?: string;
  error?: string;
  example?: string;
}

const MAX_BYTES = 512 * 1024 * 1024;
let nextId = 1;

export const VERDICT: Record<Level, { label: string; icon: string; cls: string }> = {
  danger: { label: 'Dangerous', icon: 'dangerous', cls: 'danger' },
  warn: { label: 'Be careful', icon: 'warning', cls: 'warn' },
  info: { label: 'Looks safe', icon: 'check_circle', cls: 'ok' },
  ok: { label: 'Looks safe', icon: 'check_circle', cls: 'ok' },
};
const LEVEL_ICON: Record<Level, string> = { danger: 'cancel', warn: 'warning', info: 'info', ok: 'check_circle' };

/** Attachment Safety Check: what a file really is and what could be dangerous about it. Bytes only — nothing is opened or run. */
@Component({
  selector: 'app-file-check',
  imports: [DropZoneComponent, ToolHeaderComponent, MatButtonModule, MatIconModule, MatProgressSpinnerModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:paste)': 'onPaste($event)' },
  templateUrl: './file-check.component.html',
  styleUrl: './file-check.component.scss',
})
export class FileCheckComponent {
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly VERDICT = VERDICT;
  readonly LEVEL_ICON = LEVEL_ICON;
  readonly fmt = formatBytes;

  readonly items = signal<Item[]>([]);
  readonly selId = signal<number | null>(null);
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  /** "Show N more reasons" and "For IT" — closed again whenever another file is picked. */
  readonly moreOpen = signal(false);
  readonly itOpen = signal(false);
  readonly sel = computed(() => this.items().find(i => i.id === this.selId()) ?? this.items()[0] ?? null);
  readonly counts = computed(() => {
    const c = { danger: 0, warn: 0, ok: 0 };
    for (const i of this.items()) if (i.report) c[i.report.verdict === 'danger' ? 'danger' : i.report.verdict === 'warn' ? 'warn' : 'ok']++;
    return c;
  });

  constructor() {
    inject(HandoffService).receive('/file-check', h => {
      const files = h.files ?? (h.file ? [h.file] : []);
      if (files.length) this.addFiles(files);
    });
  }

  select(id: number | null) { this.selId.set(id); this.moreOpen.set(false); this.itOpen.set(false); }
  techNotes(r: Report) { return [...new Set(r.findings.map(f => f.tech).filter((t): t is string => !!t))]; }

  verdictOf(i: Item) { return i.report ? VERDICT[i.report.verdict] : null; }
  /** Shows hidden direction characters so the name can't fool the list itself. */
  safeName(n: string) { return n.replace(/[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g, '⟨!⟩'); }

  async addFiles(list: FileList | File[] | null) {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    const added = files.map(f => ({ id: nextId++, name: f.name || 'pasted file', size: f.size, status: 'reading' as const }));
    this.items.update(v => [...added, ...v]);
    this.select(added[0].id);
    for (let k = 0; k < files.length; k++) {
      await pause(); // let the list paint between files
      await this.check(added[k].id, files[k]);
    }
  }

  private async check(id: number, file: File) {
    try {
      if (file.size > MAX_BYTES) throw new Error('Too big to check here (over 512 MB).');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const report = inspect(file.name, bytes);
      const sha = toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
      this.patch(id, { status: 'done', report, sha });
    } catch (e) {
      this.patch(id, { status: 'error', error: e instanceof Error ? e.message : 'Could not read this file.' });
    }
  }

  private patch(id: number, p: Partial<Item>) { this.items.update(v => v.map(i => i.id === id ? { ...i, ...p } : i)); }

  async example() {
    const { exampleFiles } = await import('./examples');
    const ex = exampleFiles();
    await this.addFiles(ex.map(e => new File([e.bytes as BlobPart], e.name)));
    // Label them so nobody mistakes them for real attachments.
    const about = new Map(ex.map(e => [e.name, e.about]));
    this.items.update(v => v.map(i => about.has(i.name) && !i.example ? { ...i, example: about.get(i.name) } : i));
    this.select(this.items()[0]?.id ?? null);
  }

  remove(id: number, ev?: Event) {
    ev?.stopPropagation();
    this.items.update(v => v.filter(i => i.id !== id));
    if (this.selId() === id) this.select(this.items()[0]?.id ?? null);
  }
  clear() { this.items.set([]); this.select(null); }

  async copySha(sha: string) {
    await this.clip.copy(sha);
  }

  onPaste(e: ClipboardEvent) {
    if (!this.host.nativeElement.offsetParent) return;
    const t = e.target as HTMLElement;
    if (t?.closest?.('input, textarea, [contenteditable]')) return;
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length) { e.preventDefault(); this.addFiles(files); }
  }
}
