import {
  ChangeDetectionStrategy, Component, ElementRef, OnDestroy, effect, inject, input, signal, untracked, viewChild,
} from '@angular/core';
import type { Editor } from '@tiptap/core';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NotesStore } from './notes-store';
import { MlClient } from './ml/ml-client';
import { SemanticIndex } from './semantic';
import { DocFinding, autoBlocks, createEditor, docLanguages, guardKey, keepLanguages } from './editor';
import { fromModel, ruleLanguage } from './ml/lang';
import { hashValue, maskText, scan } from './guard/guard';
import { readJson, readText, writeJson, writeText } from '../../../lib/storage';
import { ClipboardService } from '../../../lib/clipboard.service';
import { saveBlob } from '../../../lib/files';
import { ToastService } from '../../../lib/toast.service';
import { fileName, webPage } from './markdown';

const ALLOW_KEY = 'app.notepad.guardAllow';
const LANG_TAG: Record<string, string> = { bash: 'shell', xml: 'html', csharp: 'c#', cpp: 'c++', objectivec: 'objc' };

type Tool = { id: string; icon: string; title: string; run: (e: Editor) => void; active?: (e: Editor) => boolean };

@Component({
  selector: 'app-note-editor',
  imports: [MatButtonModule, MatChipsModule, MatDividerModule, MatIconModule, MatMenuModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './note-editor.component.scss',
  templateUrl: './note-editor.component.html',
})
export class NoteEditorComponent implements OnDestroy {
  readonly noteId = input<string | null>(null);

  private store = inject(NotesStore);
  private ml = inject(MlClient);
  private index = inject(SemanticIndex);
  private docEl = viewChild.required<ElementRef<HTMLElement>>('doc');
  private titleEl = viewChild<ElementRef<HTMLInputElement>>('titleIn');

  readonly title = signal('');
  readonly tags = signal<string[]>([]);
  readonly suggestions = signal<string[]>([]);
  readonly active = signal<Record<string, boolean>>({});
  readonly findings = signal<DocFinding[]>([]);
  readonly pasteAlert = signal(0);

  /** Markdown shown beside the note. */
  readonly source = signal(readText('app.notepad.markdown') === 'on');
  readonly markdown = signal('');
  private readonly clip = inject(ClipboardService);
  private readonly toast = inject(ToastService);
  private sourceTimer?: ReturnType<typeof setTimeout>;

  private editor: Editor | null = null;
  private mountedId: string | null = null;
  private allow = new Set<string>(readJson(ALLOW_KEY, []));
  private langCache = new Map<string, string>();
  private detectTimer?: ReturnType<typeof setTimeout>;
  private suggestTimer?: ReturnType<typeof setTimeout>;

  readonly groups: Tool[][] = [
    [
      { id: 'bold', icon: 'format_bold', title: 'Bold (Ctrl+B)', run: e => e.chain().focus().toggleBold().run(), active: e => e.isActive('bold') },
      { id: 'italic', icon: 'format_italic', title: 'Italic (Ctrl+I)', run: e => e.chain().focus().toggleItalic().run(), active: e => e.isActive('italic') },
      { id: 'underline', icon: 'format_underlined', title: 'Underline (Ctrl+U)', run: e => e.chain().focus().toggleUnderline().run(), active: e => e.isActive('underline') },
      { id: 'strike', icon: 'format_strikethrough', title: 'Strikethrough (Ctrl+Shift+S)', run: e => e.chain().focus().toggleStrike().run(), active: e => e.isActive('strike') },
      { id: 'code', icon: 'code', title: 'Inline code (Ctrl+E)', run: e => e.chain().focus().toggleCode().run(), active: e => e.isActive('code') },
    ],
    [
      { id: 'h1', icon: 'format_h1', title: 'Heading 1 (# )', run: e => e.chain().focus().toggleHeading({ level: 1 }).run(), active: e => e.isActive('heading', { level: 1 }) },
      { id: 'h2', icon: 'format_h2', title: 'Heading 2 (## )', run: e => e.chain().focus().toggleHeading({ level: 2 }).run(), active: e => e.isActive('heading', { level: 2 }) },
    ],
    [
      { id: 'ul', icon: 'format_list_bulleted', title: 'Bullet list (- )', run: e => e.chain().focus().toggleBulletList().run(), active: e => e.isActive('bulletList') },
      { id: 'ol', icon: 'format_list_numbered', title: 'Numbered list (1. )', run: e => e.chain().focus().toggleOrderedList().run(), active: e => e.isActive('orderedList') },
      { id: 'task', icon: 'checklist', title: 'Checklist ([ ] )', run: e => e.chain().focus().toggleTaskList().run(), active: e => e.isActive('taskList') },
    ],
    [
      { id: 'cb', icon: 'code_blocks', title: 'Code block (```) — language detected automatically', run: e => e.chain().focus().toggleCodeBlock().run(), active: e => e.isActive('codeBlock') },
      { id: 'quote', icon: 'format_quote', title: 'Quote (> )', run: e => e.chain().focus().toggleBlockquote().run(), active: e => e.isActive('blockquote') },
      { id: 'hr', icon: 'horizontal_rule', title: 'Divider (---)', run: e => e.chain().focus().setHorizontalRule().run() },
    ],
    [
      { id: 'undo', icon: 'undo', title: 'Undo (Ctrl+Z)', run: e => e.chain().focus().undo().run() },
      { id: 'redo', icon: 'redo', title: 'Redo (Ctrl+Shift+Z)', run: e => e.chain().focus().redo().run() },
    ],
  ];

  constructor() {
    effect(() => {
      const id = this.noteId();
      this.docEl();
      untracked(() => this.mount(id));
    });
    // Re-suggest tags when the semantic index changes (e.g. this note just got its vector).
    effect(() => {
      this.index.version();
      untracked(() => this.scheduleSuggest(0));
    });
  }

  /**
   * Switch to a note now. The parent calls this directly as well as through the input: with event
   * coalescing, change detection after a click waits a frame, and keystrokes typed in that frame
   * must already land in the new note.
   */
  show(id: string | null) { this.mount(id); }

  private mount(id: string | null) {
    if (id === this.mountedId && (this.editor || !id)) return;
    this.flushSource();
    this.editor?.destroy();
    this.editor = null;
    this.mountedId = id;
    this.pasteAlert.set(0);
    const note = this.store.get(id);
    this.title.set(note?.title ?? '');
    const titleEl = this.titleEl()?.nativeElement;
    if (titleEl) titleEl.value = note?.title ?? '';
    this.tags.set(note?.tags ?? []);
    this.suggestions.set([]);
    if (!note) return;

    const ed = createEditor(this.docEl().nativeElement, note.doc, {
      allow: () => this.allow,
      onPaste: text => {
        const n = scan(text, this.allow).length;
        if (n) this.pasteAlert.set(n);
      },
    });
    this.editor = ed;
    ed.on('update', ({ transaction }) => {
      // Automatic changes (detected language) save without bumping "last edited".
      const byUser = transaction.getMeta('addToHistory') !== false;
      this.store.update(note.id, { doc: ed.getJSON(), text: ed.getText({ blockSeparator: '\n' }) }, byUser);
      this.scheduleDetect();
      this.scheduleSuggest();
      // While someone types Markdown, their own spacing stays as it is.
      if (this.source() && !this.fromMarkdown) this.markdown.set(ed.getMarkdown());
    });
    ed.on('transaction', () => this.refreshState());
    if (this.source()) this.markdown.set(ed.getMarkdown());
    this.refreshState();
    this.scheduleDetect(50);
    this.scheduleSuggest(300);
  }

  private refreshState() {
    const ed = this.editor;
    if (!ed) return;
    const a: Record<string, boolean> = {};
    for (const g of this.groups) for (const t of g) if (t.active) a[t.id] = t.active(ed);
    this.active.set(a);
    this.findings.set(guardKey.getState(ed.state)?.findings ?? []);
  }

  run(t: Tool) { if (this.editor) t.run(this.editor); }

  /** Focus synchronously (TipTap's focus command waits a frame — fast typists lose keystrokes). */
  focusDoc(atStart = true) {
    const ed = this.editor;
    if (!ed) return;
    ed.view.focus();
    ed.commands.setTextSelection(atStart ? 1 : ed.state.doc.content.size);
    ed.commands.scrollIntoView();
  }

  focusTitle() { this.titleEl()?.nativeElement.focus(); }

  onScrollDown(e: MouseEvent) {
    // Clicking the empty area below the text puts the caret at the end.
    if (e.target === e.currentTarget) { e.preventDefault(); this.focusDoc(false); }
  }

  setTitle(v: string) {
    this.title.set(v);
    if (this.mountedId) this.store.update(this.mountedId, { title: v });
    this.scheduleSuggest();
  }

  // ── Markdown ────────────────────────────────────────────────────────────

  private fromMarkdown = false;
  private waiting: string | null = null;
  toggleSource() {
    this.flushSource();
    this.source.update(on => !on);
    writeText('app.notepad.markdown', this.source() ? 'on' : '');
    this.markdown.set(this.source() ? this.editor?.getMarkdown() ?? '' : '');
  }
  fromSource(text: string) {
    this.markdown.set(text);
    this.waiting = text;
    clearTimeout(this.sourceTimer);
    this.sourceTimer = setTimeout(() => this.flushSource(), 200);
  }
  /** Bring the note in line with the Markdown now, before anything else happens to it. */
  private flushSource() {
    clearTimeout(this.sourceTimer);
    const text = this.waiting;
    this.waiting = null;
    if (text !== null) this.setMarkdown(text);
  }
  setMarkdown(text: string) {
    this.fromMarkdown = true;
    try { if (this.editor) { this.editor.commands.setContent(text, { contentType: 'markdown' }); keepLanguages(this.editor); } } finally { this.fromMarkdown = false; }
  }
  private heading() { return this.title().trim(); }
  private asMarkdown() { this.flushSource(); const t = this.heading(); return (t ? `# ${t}\n\n` : '') + (this.editor?.getMarkdown() ?? '').trim() + '\n'; }
  async copyMarkdown() { if (await this.clip.copy(this.asMarkdown())) this.toast.show('Copied as Markdown.'); }
  saveAs(kind: 'md' | 'html') {
    const text = this.asMarkdown(), name = fileName(this.heading());
    if (kind === 'md') saveBlob(text, name + '.md', 'text/markdown;charset=utf-8');
    else saveBlob(webPage(this.heading(), this.editor?.getHTML() ?? ''), name + '.html', 'text/html;charset=utf-8');
  }

  // ── Tags ────────────────────────────────────────────────────────────────

  addTag(raw: string) {
    const t = raw.trim().replace(/^#/, '').replace(/\s+/g, '-').toLowerCase().slice(0, 32);
    if (!t || !this.mountedId || this.tags().includes(t)) return;
    this.tags.update(list => [...list, t]);
    this.suggestions.update(s => s.filter(x => x !== t));
    this.store.update(this.mountedId, { tags: this.tags() });
  }

  removeTag(t: string) {
    if (!this.mountedId) return;
    this.tags.update(list => list.filter(x => x !== t));
    this.store.update(this.mountedId, { tags: this.tags() });
  }

  onTagKey(e: KeyboardEvent, el: HTMLInputElement) {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); this.commitTag(el); }
    else if (e.key === 'Backspace' && !el.value && this.tags().length) this.removeTag(this.tags()[this.tags().length - 1]);
  }

  commitTag(el: HTMLInputElement) {
    if (el.value.trim()) this.addTag(el.value);
    el.value = '';
  }

  private scheduleSuggest(delay = 1500) {
    clearTimeout(this.suggestTimer);
    this.suggestTimer = setTimeout(() => {
      const id = this.mountedId;
      const note = this.store.get(id);
      if (!id || !note) return;
      const have = new Set(note.tags);
      const fromCode = docLanguages(note.doc).map(l => LANG_TAG[l] ?? l).filter(t => !have.has(t));
      const fromMeaning = this.index.suggestTags(id);
      if (id !== this.mountedId) return;
      this.suggestions.set([...new Set([...fromCode, ...fromMeaning])].filter(t => !this.tags().includes(t)).slice(0, 4));
    }, delay);
  }

  // ── Code language detection ─────────────────────────────────────────────

  private scheduleDetect(delay = 700) {
    clearTimeout(this.detectTimer);
    this.detectTimer = setTimeout(() => this.detectLanguages(), delay);
  }

  private async detectLanguages() {
    const ed = this.editor;
    if (!ed) return;
    for (const block of autoBlocks(ed)) {
      const text = block.text;
      if (text.trim().length < 12) continue;
      const key = hashValue(text);
      let lang = this.langCache.get(key);
      if (lang === undefined) {
        lang = ruleLanguage(text) ?? fromModel(await this.ml.detect(text).catch(() => [])) ?? 'plaintext';
        this.langCache.set(key, lang);
      }
      if (ed !== this.editor || ed.isDestroyed) return;
      // Positions may have moved while the model ran: find the block again by its text.
      const now = autoBlocks(ed).find(b => b.text === text);
      if (now && now.language !== lang) {
        const node = ed.state.doc.nodeAt(now.pos);
        if (node) ed.view.dispatch(ed.state.tr.setNodeMarkup(now.pos, undefined, { ...node.attrs, language: lang }).setMeta('addToHistory', false));
      }
    }
  }

  // ── Paste Guard actions (called from the insights panel) ────────────────

  mask(f: DocFinding) { this.maskFindings([f]); }

  maskAll() { this.maskFindings(this.findings()); }

  private maskFindings(list: DocFinding[]) {
    const ed = this.editor;
    if (!ed || !list.length) return;
    const tr = ed.state.tr;
    for (const f of [...list].sort((a, b) => b.from - a.from)) tr.insertText(maskText(f), f.from, f.to);
    ed.view.dispatch(tr);
  }

  /** "Not a secret": remember a hash of the value (never the value) and stop flagging it. */
  allowValue(f: DocFinding) {
    this.allow.add(hashValue(f.value));
    writeJson(ALLOW_KEY, [...this.allow].slice(-500));
    this.editor?.view.dispatch(this.editor.state.tr.setMeta(guardKey, true));
  }

  select(f: DocFinding) {
    this.editor?.chain().focus().setTextSelection({ from: f.from, to: f.to }).scrollIntoView().run();
  }

  ngOnDestroy() {
    this.flushSource();
    clearTimeout(this.detectTimer);
    clearTimeout(this.suggestTimer);
    this.editor?.destroy();
  }
}
