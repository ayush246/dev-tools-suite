import { NgTemplateOutlet } from '@angular/common';
import { Component, Input, ChangeDetectionStrategy, ChangeDetectorRef, SimpleChanges, Injectable, effect, signal, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { injectCopy } from '../../../lib/clipboard.service';
import { toJson } from '../../../lib/json';

/** Broadcast to every node: open/close all. `seq` changes on each click so repeats re-apply. */
export interface ExpandCommand { open: boolean; seq: number; }

/** Result of a Viewer search: matching node paths, and the containers to open so every match is visible. */
export interface SearchState {
  q: string;
  /** Paths whose key or value contains the query. */
  hits: Set<string>;
  /** Ancestor paths of every hit. */
  open: Set<string>;
  /** Hits in document order (for next / previous). */
  order: string[];
}

/** Shared by one JSON Viewer and all of its nodes: the selected row and the focused search hit. */
@Injectable()
export class JsonViewContext {
  readonly selected = signal<{ path: string; value: unknown } | null>(null);
  readonly activeHit = signal<string | null>(null);
  select(path: string, value: unknown) { this.selected.set({ path, value }); }
}

/** Rows drawn at once for a long list. Drawing thousands freezes the page. */
const STEP = 200;

const IDENT = /^[A-Za-z_$][\w$]*$/;
/** JSONPath-style path of a child: `$.user.name`, `$.items[3]`, `$["odd key"]`. */
export function childPath(parent: string, key: string | number, parentIsArray: boolean): string {
  if (parentIsArray) return `${parent}[${key}]`;
  const k = String(key);
  return IDENT.test(k) ? `${parent}.${k}` : `${parent}[${JSON.stringify(k)}]`;
}

const sizeCache = new WeakMap<object, number>();
/** Lines `value` takes up in JSON.stringify(value, null, 2) output. */
export function jsonLineCount(value: unknown): number {
  if (value === null || typeof value !== 'object') return 1;
  const hit = sizeCache.get(value);
  if (hit !== undefined) return hit;
  const children = Object.values(value);
  const n = children.length === 0 ? 1 : 2 + children.reduce((sum: number, c) => sum + jsonLineCount(c), 0);
  sizeCache.set(value, n);
  return n;
}

interface Seg { t: string; hit: boolean; }

/** Split `text` around case-insensitive occurrences of `q`. */
function highlight(text: string, q: string): Seg[] {
  const out: Seg[] = [];
  const lower = text.toLowerCase();
  let i = 0;
  while (q) {
    const j = lower.indexOf(q, i);
    if (j < 0) break;
    if (j > i) out.push({ t: text.slice(i, j), hit: false });
    out.push({ t: text.slice(j, j + q.length), hit: true });
    i = j + q.length;
  }
  if (i < text.length) out.push({ t: text.slice(i), hit: false });
  return out;
}

@Component({
    selector: 'app-json-node',
    imports: [MatIconModule, NgTemplateOutlet, JsonNodeComponent],
    styleUrl: './json-node.component.scss',
    changeDetection: ChangeDetectionStrategy.Eager,
    templateUrl: './json-node.component.html'
})
export class JsonNodeComponent {
  @Input() value: unknown = null;
  @Input() propertyKey?: string | number;
  @Input() parentIsArray = false;
  /** JSONPath of this node, `$` for the root. */
  @Input() path = '$';
  @Input() isLast = true;
  @Input() depth = 0;
  @Input() expand: ExpandCommand | null = null;
  @Input() search: SearchState | null = null;
  /** 1-based line of this node in the 2-space formatted JSON. */
  @Input() line = 1;

  readonly ctx = inject(JsonViewContext);

  collapsed = false;
  hovered = false;
  private readonly clip = injectCopy();
  readonly nodeCopied = this.clip.what;
  keySegs: Seg[] = [];
  valSegs: Seg[] = [];

  entries: { key: string; value: unknown; index: number; isLast: boolean; line: number; path: string }[] = [];
  size = 1;
  /** How many of the entries are on the page. */
  limit = STEP;

  constructor() {
    const cdr = inject(ChangeDetectorRef);
    // Next / previous can land on a row that isn't drawn yet.
    effect(() => { if (this.reveal(this.ctx.activeHit())) cdr.markForCheck(); });
  }

  private reveal(hit: string | null): boolean {
    if (!hit || this.entries.length <= this.limit || !hit.startsWith(this.path)) return false;
    const i = this.entries.findIndex((e, n) => n >= this.limit && hit.startsWith(e.path) && /^($|[.[])/.test(hit.slice(e.path.length)));
    if (i >= 0) this.limit = Math.ceil((i + 1) / STEP) * STEP;
    return i >= 0;
  }

  /** Each click shows twice as many. */
  more() { this.limit *= 2; }

  ngOnChanges(changes: SimpleChanges) {
    if (changes['value'] || changes['line'] || changes['path']) this.computeEntries();
    // Expand/Collapse all only re-applies when the command itself changes, so a search
    // (or any other input change) never undoes what the user opened by hand.
    if (changes['expand'] && this.expand) this.collapsed = !this.expand.open;
    else if (changes['value'] || changes['depth']) this.collapsed = this.expand ? !this.expand.open : this.depth > 3;
    if (changes['search'] && this.search?.open.has(this.path)) this.collapsed = false;
    if (changes['search'] || changes['value'] || changes['propertyKey']) this.computeSegs();
  }

  get isPrimitive() { return this.value === null || typeof this.value !== 'object'; }
  get isArr() { return Array.isArray(this.value); }

  private computeEntries() {
    this.limit = STEP;
    this.size = jsonLineCount(this.value);
    if (this.value === null || typeof this.value !== 'object') { this.entries = []; return; }
    const arr = Array.isArray(this.value);
    let next = this.line + 1;
    this.entries = Object.entries(this.value as object).map(([k, v], i, all) => {
      const e = { key: k, value: v, index: Number(k), isLast: i === all.length - 1, line: next, path: childPath(this.path, arr ? i : k, arr) };
      next += jsonLineCount(v);
      return e;
    });
  }

  private computeSegs() {
    const q = this.search && this.search.hits.has(this.path) ? this.search.q : '';
    this.keySegs = this.propertyKey === undefined ? [] : highlight(String(this.propertyKey), q);
    this.valSegs = this.isPrimitive ? highlight(this.primitiveDisplay, q) : [];
  }

  toggle() {
    this.collapsed = !this.collapsed;
    this.ctx.select(this.path, this.value);
  }

  get comma() { return this.isLast ? '' : ','; }
  get primitiveDisplay() {
    if (this.value === null) return 'null';
    if (typeof this.value === 'string') return `"${this.value}"`;
    return String(this.value);
  }
  get valueClass() {
    if (this.value === null) return 'v-null';
    if (typeof this.value === 'boolean') return 'v-bool';
    if (typeof this.value === 'number' || typeof this.value === 'bigint') return 'v-num';
    return 'v-str';
  }

  async copyNode(e: MouseEvent) {
    e.stopPropagation();
    await this.clip.copy(toJson(this.value, 2));
  }

  // Detect millisecond Unix timestamps (13-digit integers, dates 2000–2100)
  get isMsTimestamp(): boolean {
    if (typeof this.value !== 'number' || !Number.isInteger(this.value) || this.value <= 0) return false;
    const d = new Date(this.value as number);
    if (isNaN(d.getTime())) return false;
    const y = d.getUTCFullYear();
    return y >= 2000 && y <= 2100;
  }

  get tsUtc(): string { return this.isMsTimestamp ? new Date(this.value as number).toUTCString() : ''; }
  get tsLocal(): string {
    return this.isMsTimestamp ? new Date(this.value as number).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' }) : '';
  }
}
