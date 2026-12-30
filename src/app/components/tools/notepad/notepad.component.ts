import {
  ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, effect, inject, signal, untracked, viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { relative } from '../../../lib/values';
import { MlClient } from './ml/ml-client';
import { Note, NotesStore, blankNote, newId } from './notes-store';
import { SearchHit, SemanticIndex } from './semantic';
import { NoteEditorComponent } from './note-editor.component';
import { NoteInsightsComponent } from './note-insights.component';
import { docFromText, docLanguages } from './editor';
import { langLabel } from './ml/lang';
import { welcomeNote } from './welcome';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob } from '../../../lib/files';

interface Row { note: Note; byMeaning: boolean }

@Component({
  selector: 'app-notepad',
  imports: [ToolHeaderComponent, NoteEditorComponent, NoteInsightsComponent, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule, MatMenuModule, MatTooltipModule],
  providers: [MlClient, NotesStore, SemanticIndex],
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { '(keydown)': 'onKey($event)', '(window:pagehide)': 'store.flush()', '(document:visibilitychange)': 'store.flush()' },
  styleUrl: './notepad.component.scss',
  templateUrl: './notepad.component.html',
})
export class NotepadComponent implements OnDestroy {
  readonly store = inject(NotesStore);
  readonly index = inject(SemanticIndex);
  private ml = inject(MlClient);

  readonly selected = signal<string | null>(null);
  readonly query = signal('');
  readonly hits = signal<SearchHit[] | null>(null);
  readonly deleted = signal<Note | null>(null);
  readonly editorRef = viewChild<NoteEditorComponent>('ed');
  private searchIn = viewChild<ElementRef<HTMLInputElement>>('searchIn');

  readonly useStatus = computed(() => this.ml.status().use);
  readonly current = computed(() => this.store.notes().find(n => n.id === this.selected()));
  readonly words = computed(() => (this.current()?.text.match(/\S+/g) ?? []).length);

  readonly sorted = computed(() => [...this.store.notes()].sort((a, b) => (+b.pinned - +a.pinned) || b.updated - a.updated));
  readonly rows = computed<Row[]>(() => {
    const hits = this.hits();
    if (this.query().trim() && hits) {
      const live = new Map(this.store.notes().map(n => [n.id, n]));
      return hits.filter(h => live.has(h.note.id)).map(h => ({ note: live.get(h.note.id)!, byMeaning: h.byMeaning }));
    }
    return this.sorted().map(note => ({ note, byMeaning: false }));
  });

  readonly related = computed(() => {
    const id = this.selected();
    this.store.notes();
    return id ? this.index.related(id) : [];
  });

  private syncTimer?: ReturnType<typeof setTimeout>;
  private searchTimer?: ReturnType<typeof setTimeout>;
  private undoTimer?: ReturnType<typeof setTimeout>;
  private searchSeq = 0;

  constructor() {
    this.store.load(welcomeNote).then(() => {
      if (!this.selected()) this.selected.set(this.sorted()[0]?.id ?? null);
    });

    // Keep the semantic index up to date, a little after edits settle.
    effect(() => {
      this.store.notes();
      if (!this.store.loaded()) return;
      clearTimeout(this.syncTimer);
      this.syncTimer = setTimeout(() => this.index.sync(), 1500);
    });

    // Search: keywords at once, meaning as soon as the query vector is ready.
    effect(() => {
      const q = this.query().trim();
      this.index.version();
      this.store.notes().length;
      clearTimeout(this.searchTimer);
      if (!q) { this.hits.set(null); return; }
      const seq = ++this.searchSeq;
      const notes = untracked(() => this.store.notes());
      // Keyword matches right away; meaning matches join when the query's vector is ready.
      this.index.search(q, notes, false).then(hits => { if (seq === this.searchSeq) this.hits.set(hits); });
      this.searchTimer = setTimeout(async () => {
        const hits = await this.index.search(q, notes);
        if (seq === this.searchSeq) this.hits.set(hits);
      }, 250);
    });

    inject(HandoffService).receive('/notepad', h => {
      if (!h.text) return;
      const run = () => this.create(h.text);
      this.store.loaded() ? run() : this.store.load(welcomeNote).then(run);
    });
  }

  create(text?: string) {
    const note = blankNote(text ? { doc: docFromText(text), text } : {});
    this.store.add(note);
    this.query.set('');
    this.select(note.id);
    // Move focus off the "New note" button right away (a Space typed there would click it again),
    // then once more after the editor has mounted the new note.
    if (!text) this.editorRef()?.focusTitle();
    setTimeout(() => text ? this.editorRef()?.focusDoc(false) : this.editorRef()?.focusTitle());
  }

  select(id: string | null) {
    this.selected.set(id);
    this.editorRef()?.show(id);
  }

  togglePin(n: Note) { this.store.update(n.id, { pinned: !n.pinned }, false); }

  remove(n: Note) {
    const list = this.rows();
    const i = list.findIndex(r => r.note.id === n.id);
    this.store.remove(n.id);
    if (this.selected() === n.id) this.select((list[i + 1] ?? list[i - 1])?.note.id ?? null);
    this.deleted.set(n);
    clearTimeout(this.undoTimer);
    this.undoTimer = setTimeout(() => this.deleted.set(null), 8000);
  }

  undoDelete() {
    const n = this.deleted();
    if (!n) return;
    this.store.restore(n);
    this.select(n.id);
    this.deleted.set(null);
  }

  setMemoryOnly(on: boolean) {
    const id = this.selected();
    if (id) this.store.update(id, { memoryOnly: on }, false);
  }

  titleOf(n: Note) { return n.title.trim() || n.text.split('\n').find(l => l.trim())?.slice(0, 80) || 'Untitled'; }

  snippet(n: Note) {
    const lines = n.text.split('\n').map(l => l.trim()).filter(Boolean);
    return (n.title.trim() ? lines : lines.slice(1)).join(' · ').slice(0, 140) || (n.tags.length ? n.tags.map(t => '#' + t).join(' ') : ' ');
  }

  langs(n: Note) { return docLanguages(n.doc).slice(0, 2).map(langLabel); }

  when(t: number) { return Date.now() - t < 60_000 ? 'just now' : relative(t); }

  onSearchKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { this.query.set(''); }
    else if (e.key === 'Enter' && this.rows()[0]) { this.select(this.rows()[0].note.id); this.editorRef()?.focusDoc(false); }
  }

  onKey(e: KeyboardEvent) {
    const mod = e.ctrlKey || e.metaKey;
    if (e.altKey && e.shiftKey && e.code === 'KeyN') { e.preventDefault(); this.create(); }
    else if (mod && e.shiftKey && e.code === 'KeyF') { e.preventDefault(); this.searchIn()?.nativeElement.focus(); }
  }

  // ── Backup ───────────────────────────────────────────────────────────────

  exportBackup() {
    this.store.flush();
    const notes = this.store.notes().filter(n => !n.memoryOnly);
    const blob = new Blob([JSON.stringify({ app: 'notepad', version: 1, exported: new Date().toISOString(), notes }, null, 2)], { type: 'application/json' });
    saveBlob(blob, `notepad-backup-${new Date().toISOString().slice(0, 10)}.json`);
  }

  /** A file becomes a new note; a heading on its first line becomes the title. */
  async openMarkdown(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 2_000_000) { alert('That file is too big for a note. Files up to 2 MB work.'); return; }
    const text = (await file.text()).replace(/^\uFEFF/, ''), top = /^\s*# +(.+?)\s*#*\s*(?:\r?\n|$)/.exec(text);
    this.create();
    const id = this.selected();
    if (id) this.store.update(id, { title: top ? top[1] : file.name.replace(/\.[^.]+$/, '') });
    this.editorRef()?.show(null); this.editorRef()?.show(id);
    this.editorRef()?.setMarkdown(top ? text.slice(top[0].length) : text);
  }

  async importBackup(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!/(^|-)notepad$/.test(data?.app) || !Array.isArray(data.notes)) throw new Error('Not a Notepad backup file');
      let added = 0;
      for (const raw of data.notes as Partial<Note>[]) {
        if (typeof raw?.text !== 'string') continue;
        const existing = this.store.get(raw.id ?? null);
        if (existing && existing.updated >= (raw.updated ?? 0)) continue;
        const note = blankNote({
          ...raw, id: existing?.id ?? raw.id ?? newId(), memoryOnly: false,
          tags: Array.isArray(raw.tags) ? raw.tags.filter(t => typeof t === 'string') : [],
        });
        if (existing) this.store.update(note.id, note, false); else this.store.add(note);
        added++;
      }
      alert(`Imported ${added} note${added === 1 ? '' : 's'}.`);
    } catch (e) {
      alert(`Couldn't import: ${e instanceof Error ? e.message : e}`);
    }
  }

  ngOnDestroy() {
    this.store.flush();
    clearTimeout(this.syncTimer);
    clearTimeout(this.searchTimer);
    clearTimeout(this.undoTimer);
  }
}
