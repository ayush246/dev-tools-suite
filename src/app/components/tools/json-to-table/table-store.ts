import { Injectable, computed, signal } from '@angular/core';
import {
  Col, Filter, Path, Row, Seg, blankLike, buildView, cellPath, cellText, cellValue, compareValues, findTables,
  getAt, initialPath, isObj, parseEdit, pathString, setAt,
} from './table';
import { setOwn } from '../../../lib/safe-keys';
import { readText, writeText } from '../../../lib/storage';
import { toJson } from '../../../lib/json';

interface Op { label: string; undo: () => void; redo: () => void }

const FLATTEN_KEY = 'app.jsonTable.flatten';
const MAX_HISTORY = 200;

/**
 * State for one JSON document shown as tables. Provided by JsonToTableComponent and shared with
 * the grid and column menu. The document is mutated in place; `version` is bumped after every
 * change so computed views re-derive.
 */
@Injectable()
export class TableStore {
  /** The whole document — edits go straight into it. */
  root: unknown = undefined;
  readonly loaded = signal(false);
  readonly version = signal(0);

  readonly path = signal<Path>([]);
  readonly flatten = signal(readText(FLATTEN_KEY) !== 'false');
  readonly query = signal('');
  readonly filters = signal<Filter[]>([]);
  readonly sort = signal<{ colId: string; dir: 1 | -1 } | null>(null);
  readonly hidden = signal<ReadonlySet<string>>(new Set());

  /** Paths (as strings) of cells changed since the document was loaded. */
  readonly edited = signal<ReadonlySet<string>>(new Set());
  private undoStack: Op[] = [];
  private redoStack: Op[] = [];
  readonly canUndo = signal(false);
  readonly canRedo = signal(false);
  readonly lastOp = signal('');

  readonly view = computed(() => {
    this.version();
    return buildView(this.root, this.path(), this.flatten());
  });

  readonly cols = computed(() => {
    const hidden = this.hidden();
    return this.view().cols.filter(c => !hidden.has(c.id));
  });

  readonly rows = computed<Row[]>(() => {
    const view = this.view();
    const cols = this.cols();
    const q = this.query().trim().toLowerCase();
    const filters = this.filters();
    const sort = this.sort();
    let rows = view.rows;
    if (filters.length) {
      const byId = new Map(view.cols.map(c => [c.id, c]));
      rows = rows.filter(r => filters.every(f => {
        const col = byId.get(f.colId);
        if (!col) return true;
        const v = cellValue(this.root, r, col);
        return f.test(cellText(v), v);
      }));
    }
    if (q) rows = rows.filter(r => cols.some(c => cellText(cellValue(this.root, r, c)).toLowerCase().includes(q)));
    if (sort) {
      const col = view.cols.find(c => c.id === sort.colId);
      if (col) {
        rows = rows
          .map((r, i) => ({ r, i, v: cellValue(this.root, r, col) }))
          .sort((a, b) => compareValues(a.v, b.v) * sort.dir || a.i - b.i)
          .map(x => x.r);
      }
    }
    return rows;
  });

  readonly tables = computed(() => {
    this.version();
    return this.loaded() ? findTables(this.root) : [];
  });

  readonly total = computed(() => this.view().rows.length);

  // ── Loading & navigation ────────────────────────────────────────────────

  load(value: unknown) {
    this.root = value;
    this.undoStack = [];
    this.redoStack = [];
    this.edited.set(new Set());
    this.syncHistory('');
    this.loaded.set(true);
    this.go(initialPath(value));
    this.bump();
  }

  clear() {
    this.root = undefined;
    this.loaded.set(false);
    this.undoStack = [];
    this.redoStack = [];
    this.edited.set(new Set());
    this.syncHistory('');
    this.go([]);
    this.bump();
  }

  /** Open a path as the current table; per-table state (search, filters, sort, hidden columns) resets. */
  go(path: Path) {
    this.path.set(path);
    this.query.set('');
    this.filters.set([]);
    this.sort.set(null);
    this.hidden.set(new Set());
  }

  setFlatten(on: boolean) {
    this.flatten.set(on);
    writeText(FLATTEN_KEY, String(on));
    this.hidden.set(new Set());
  }

  toggleSort(colId: string) {
    const s = this.sort();
    this.sort.set(!s || s.colId !== colId ? { colId, dir: 1 } : s.dir === 1 ? { colId, dir: -1 } : null);
  }

  addFilter(f: Filter) { this.filters.update(list => [...list.filter(x => !(x.colId === f.colId && x.label === f.label)), f]); }
  removeFilter(f: Filter) { this.filters.update(list => list.filter(x => x !== f)); }
  hide(colId: string) { this.hidden.update(s => new Set(s).add(colId)); }
  show(colId: string) { this.hidden.update(s => { const n = new Set(s); n.delete(colId); return n; }); }

  // ── Changes (all undoable) ──────────────────────────────────────────────

  private bump() { this.version.update(v => v + 1); }

  private syncHistory(label: string) {
    this.canUndo.set(this.undoStack.length > 0);
    this.canRedo.set(this.redoStack.length > 0);
    this.lastOp.set(label);
  }

  private run(op: Op) {
    op.redo();
    this.undoStack.push(op);
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack = [];
    this.syncHistory(op.label);
    this.bump();
  }

  undo() {
    const op = this.undoStack.pop();
    if (!op) return;
    op.undo();
    this.redoStack.push(op);
    this.syncHistory(`Undid: ${op.label}`);
    this.bump();
  }

  redo() {
    const op = this.redoStack.pop();
    if (!op) return;
    op.redo();
    this.undoStack.push(op);
    this.syncHistory(op.label);
    this.bump();
  }

  private mark(paths: Path[]) {
    this.edited.update(s => { const n = new Set(s); paths.forEach(p => n.add(pathString(p))); return n; });
  }

  isEdited(path: Path) { return this.edited().has(pathString(path)); }

  /** Set a cell from typed text (typed by `parseEdit`). Returns false if nothing changed. */
  editCell(row: Row, col: Col, text: string): boolean {
    if (col.isKey) return this.renameKey(row, text);
    const path = cellPath(row, col);
    const prev = getAt(this.root, path);
    const next = parseEdit(text, prev, col.type);
    if (toJson(next) === toJson(prev)) return false;
    this.setValue(path, next, `Edit ${pathString(path)}`);
    return true;
  }

  setValue(path: Path, value: unknown, label: string) {
    if (!path.length) return;
    const prev = getAt(this.root, path);
    this.run({
      label,
      redo: () => { setAt(this.root, path, value); this.mark([path]); },
      undo: () => setAt(this.root, path, prev),
    });
  }

  /** Record views: rename a key, keeping its position. */
  private renameKey(row: Row, name: string): boolean {
    const parent = getAt(this.root, this.path());
    const from = String(row.id), to = name.trim();
    if (!isObj(parent) || !to || to === from || Object.hasOwn(parent, to)) return false;
    const rename = (a: string, b: string) => {
      const entries = Object.entries(parent).map(([k, v]) => [k === a ? b : k, v] as const);
      for (const k of Object.keys(parent)) delete parent[k];
      for (const [k, v] of entries) setOwn(parent, k, v);
    };
    this.run({ label: `Rename key “${from}” → “${to}”`, redo: () => rename(from, to), undo: () => rename(to, from) });
    this.mark([[...this.path(), to]]);
    return true;
  }

  /** Remove rows: array items (by index) or record keys. */
  deleteRows(rows: Row[]) {
    const data = getAt(this.root, this.path());
    if (!rows.length) return;
    if (Array.isArray(data)) {
      const idx = rows.map(r => r.id as number).sort((a, b) => a - b);
      const removed = idx.map(i => data[i]);
      this.run({
        label: `Delete ${idx.length} ${idx.length === 1 ? 'row' : 'rows'}`,
        redo: () => { for (let k = idx.length - 1; k >= 0; k--) data.splice(idx[k], 1); },
        undo: () => { idx.forEach((i, k) => data.splice(i, 0, removed[k])); },
      });
    } else if (isObj(data)) {
      const keys = rows.map(r => String(r.id));
      const before = { ...data };
      this.run({
        label: `Delete ${keys.length} ${keys.length === 1 ? 'key' : 'keys'}`,
        redo: () => keys.forEach(k => delete data[k]),
        undo: () => { for (const k of Object.keys(data)) delete data[k]; Object.assign(data, before); },
      });
    }
  }

  /** Append a row shaped like the others. Returns the new row's id (index / key). */
  addRow(): Seg | null {
    const data = getAt(this.root, this.path());
    if (Array.isArray(data)) {
      const item = blankLike(data.find(isObj) ?? data[data.length - 1]);
      this.run({ label: 'Add row', redo: () => { data.push(item); }, undo: () => { data.pop(); } });
      return data.length - 1;
    }
    if (isObj(data)) {
      let k = 'newKey', n = 1;
      while (Object.hasOwn(data, k)) k = `newKey${++n}`;
      this.run({ label: `Add key “${k}”`, redo: () => { setOwn(data, k, null); }, undo: () => { delete data[k]; } });
      return k;
    }
    return null;
  }

  /** Rename a column = rename that key in every row that has it (top-level or flattened path). */
  renameColumn(col: Col, name: string) {
    const to = name.trim();
    const data = getAt(this.root, this.path());
    if (!to || col.isKey || !col.rel.length || !Array.isArray(data)) return;
    const parentRel = col.rel.slice(0, -1), from = String(col.rel[col.rel.length - 1]);
    if (to === from) return;
    const swap = (a: string, b: string) => {
      for (const item of data) {
        const parent = getAt(item, parentRel);
        if (!isObj(parent) || !Object.hasOwn(parent, a) || Object.hasOwn(parent, b)) continue;
        const entries = Object.entries(parent).map(([k, v]) => [k === a ? b : k, v] as const);
        for (const k of Object.keys(parent)) delete parent[k];
        for (const [k, v] of entries) setOwn(parent, k, v);
      }
    };
    this.run({ label: `Rename column “${col.label}” → “${to}”`, redo: () => swap(from, to), undo: () => swap(to, from) });
  }

  /** Delete a column = remove that key from every row. */
  deleteColumn(col: Col) {
    const data = getAt(this.root, this.path());
    if (col.isKey || !col.rel.length || !Array.isArray(data)) return;
    const parentRel = col.rel.slice(0, -1), key = String(col.rel[col.rel.length - 1]);
    const saved: Array<{ parent: Record<string, unknown>; entries: Array<[string, unknown]> }> = [];
    this.run({
      label: `Delete column “${col.label}”`,
      redo: () => {
        saved.length = 0;
        for (const item of data) {
          const parent = getAt(item, parentRel);
          if (isObj(parent) && key in parent) { saved.push({ parent, entries: Object.entries(parent) }); delete parent[key]; }
        }
      },
      undo: () => {
        for (const { parent, entries } of saved) {
          for (const k of Object.keys(parent)) delete parent[k];
          for (const [k, v] of entries) setOwn(parent, k, v);
        }
      },
    });
  }

  /** Replace the whole document (from the JSON source editor) — undoable. */
  replaceRoot(value: unknown) {
    const prev = this.root;
    const path = this.path();
    this.run({
      label: 'Edit JSON source',
      redo: () => { this.root = value; },
      undo: () => { this.root = prev; },
    });
    if (getAt(value, path) === undefined) this.go(initialPath(value));
  }
}
