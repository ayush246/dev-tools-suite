import { Injectable, signal } from '@angular/core';
import type { JSONContent } from '@tiptap/core';
import { migrateNotes } from '../../../lib/migrate-storage';
import { readText, writeText } from '../../../lib/storage';

export interface Note {
  id: string;
  title: string;
  /** TipTap document. */
  doc: JSONContent | null;
  /** Plain text of `doc` — for the list snippet, keyword search and embeddings. */
  text: string;
  tags: string[];
  pinned: boolean;
  /** Kept in this tab's memory only, never written to IndexedDB. */
  memoryOnly: boolean;
  created: number;
  updated: number;
}

export interface StoredVector { id: string; hash: string; vec: Float32Array }

const DB = 'notepad';
const NOTES = 'notes';
const VECTORS = 'vectors';
const WELCOMED = 'app.notepad.welcomed';

const req = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const newId = () => crypto.randomUUID();

export function blankNote(partial: Partial<Note> = {}): Note {
  const now = Date.now();
  return { id: newId(), title: '', doc: null, text: '', tags: [], pinned: false, memoryOnly: false, created: now, updated: now, ...partial };
}

/**
 * Notes live in this browser's IndexedDB (database "notepad"); nothing is sent anywhere.
 * Memory-only notes stay in the signal and are dropped on reload. Writes are debounced per note.
 */
@Injectable()
export class NotesStore {
  readonly notes = signal<Note[]>([]);
  readonly loaded = signal(false);
  /** Set when IndexedDB can't be opened (e.g. some private windows) — everything is memory-only then. */
  readonly storageError = signal<string | null>(null);

  private db: Promise<IDBDatabase | null>;
  private timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor() {
    this.db = new Promise<IDBDatabase | null>(resolve => {
      try {
        const open = indexedDB.open(DB, 1);
        open.onupgradeneeded = () => {
          open.result.createObjectStore(NOTES, { keyPath: 'id' });
          open.result.createObjectStore(VECTORS, { keyPath: 'id' });
        };
        open.onsuccess = () => void migrateNotes(open.result, [NOTES, VECTORS]).then(() => resolve(open.result));
        open.onerror = () => { this.storageError.set(open.error?.message ?? 'IndexedDB unavailable'); resolve(null); };
        open.onblocked = () => { this.storageError.set('Notes storage is blocked by another tab'); resolve(null); };
      } catch (e) {
        this.storageError.set(e instanceof Error ? e.message : 'IndexedDB unavailable');
        resolve(null);
      }
    });
  }

  async load(welcome: () => Note): Promise<void> {
    const db = await this.db;
    let notes: Note[] = db ? await req(db.transaction(NOTES).objectStore(NOTES).getAll() as IDBRequest<Note[]>) : [];
    if (!notes.length && !readText(WELCOMED)) {
      const w = welcome();
      notes = [w];
      writeText(WELCOMED, '1');
      this.write(w);
    }
    this.notes.set(notes);
    this.loaded.set(true);
  }

  get(id: string | null): Note | undefined {
    return id ? this.notes().find(n => n.id === id) : undefined;
  }

  add(note: Note) {
    this.notes.update(list => [note, ...list]);
    this.write(note);
  }

  update(id: string, patch: Partial<Note>, touch = true) {
    let next: Note | undefined;
    this.notes.update(list => list.map(n => n.id === id ? (next = { ...n, ...patch, updated: touch ? Date.now() : n.updated }) : n));
    if (!next) return;
    // A save still waiting holds the note as it was, and must not write it after it became memory-only.
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    if ('memoryOnly' in patch) {
      // Switching storage mode takes effect immediately, not after the debounce.
      if (next.memoryOnly) this.deleteStored(id); else this.write(next);
      return;
    }
    const note = next;
    this.timers.set(id, setTimeout(() => { this.timers.delete(id); this.write(note); }, 400));
  }

  remove(id: string): Note | undefined {
    const note = this.get(id);
    clearTimeout(this.timers.get(id));
    this.notes.update(list => list.filter(n => n.id !== id));
    this.deleteStored(id);
    return note;
  }

  /** Put a removed note back (undo). */
  restore(note: Note) {
    this.notes.update(list => [note, ...list.filter(n => n.id !== note.id)]);
    this.write(note);
  }

  /** Write any pending debounced saves now (tab hidden / closing). */
  flush() {
    for (const [id, t] of this.timers) {
      clearTimeout(t);
      const n = this.get(id);
      if (n) this.write(n);
    }
    this.timers.clear();
  }

  private async write(note: Note) {
    if (note.memoryOnly) return;
    const db = await this.db;
    if (!db) return;
    db.transaction(NOTES, 'readwrite').objectStore(NOTES).put(note);
  }

  private async deleteStored(id: string) {
    const db = await this.db;
    if (!db) return;
    const tx = db.transaction([NOTES, VECTORS], 'readwrite');
    tx.objectStore(NOTES).delete(id);
    tx.objectStore(VECTORS).delete(id);
  }

  // ── Embedding cache ──────────────────────────────────────────────────────

  async loadVectors(): Promise<StoredVector[]> {
    const db = await this.db;
    return db ? req(db.transaction(VECTORS).objectStore(VECTORS).getAll() as IDBRequest<StoredVector[]>) : [];
  }

  async putVector(v: StoredVector) {
    const note = this.get(v.id);
    if (!note || note.memoryOnly) return;
    const db = await this.db;
    db?.transaction(VECTORS, 'readwrite').objectStore(VECTORS).put(v);
  }
}

/** Plain text of a TipTap document, one line per text block (same shape as editor.getText). */
export function docToText(doc: JSONContent | null): string {
  const lines: string[] = [];
  const walk = (n: JSONContent): string => n.text ?? (n.content ?? []).map(walk).join('');
  const blocks = (n: JSONContent) => {
    if (['paragraph', 'heading', 'codeBlock'].includes(n.type ?? '')) lines.push(walk(n));
    else n.content?.forEach(blocks);
  };
  if (doc) blocks(doc);
  return lines.join('\n');
}
