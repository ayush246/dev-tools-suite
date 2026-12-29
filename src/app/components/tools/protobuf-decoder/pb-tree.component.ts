import {
  Component, ChangeDetectionStrategy, ChangeDetectorRef, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, ViewChild, AfterViewInit, OnDestroy, inject,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { As, AS_BADGE, AS_LABEL, PbNode, Stop, WIRE_NAME, nodeJson } from './wire';
import { injectCopy } from '../../../lib/clipboard.service';

const ROW_H = 30;
const OVERSCAN = 10;

interface Row { id: string; depth: number; node?: PbNode; stop?: Stop; open?: boolean }

const BADGE_TONE: Record<string, string> = {
  string: 'green', number: 'blue', sint: 'blue', hex: 'blue', message: 'purple', group: 'purple', bytes: 'amber',
  float: 'teal', double: 'teal', date: 'teal', list: 'cyan', bool: 'pink', enum: 'pink',
};

@Component({
  selector: 'app-pb-tree',
  imports: [MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './pb-tree.component.scss',
  templateUrl: './pb-tree.component.html',
})
export class PbTreeComponent implements OnChanges, AfterViewInit, OnDestroy {
  readonly AS_LABEL = AS_LABEL; readonly WIRE_NAME = WIRE_NAME; readonly ROW_H = ROW_H;

  @Input() roots: PbNode[] = [];
  @Input() stop: Stop | undefined;
  @Input() selectedKey: string | null = null;
  @Output() select = new EventEmitter<PbNode | null>();
  @Output() rename = new EventEmitter<{ path: string; name: string }>();
  @Output() readAs = new EventEmitter<{ path: string; as: As | null }>();
  @ViewChild('sc', { static: true }) sc!: ElementRef<HTMLDivElement>;
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private cdr = inject(ChangeDetectorRef);

  private collapsed = new Set<string>();
  private byKey = new Map<string, PbNode>();
  private parent = new Map<string, PbNode>();
  flat: Row[] = [];
  rows: Row[] = [];
  first = 0;
  renaming: string | null = null;
  menuNode: PbNode | null = null;
  menuAt = { x: 0, y: 0 };
  @ViewChild('asTrig') asTrig?: MatMenuTrigger;
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  private ro?: ResizeObserver;
  private lastRoots: PbNode[] | null = null;

  get selected(): PbNode | null { return this.selectedKey ? this.byKey.get(this.selectedKey) ?? null : null; }

  get crumbs(): string[] {
    const out: string[] = [];
    for (let n: PbNode | undefined | null = this.selected; n; n = this.parent.get(n.key)) out.unshift(n.frame ? n.frame.label : n.name ?? String(n.field));
    return out;
  }

  ngAfterViewInit() {
    this.ro = new ResizeObserver(() => this.build());
    this.ro.observe(this.sc.nativeElement);
  }

  ngOnDestroy() { this.ro?.disconnect(); }

  ngOnChanges(ch: SimpleChanges) {
    if (ch['roots'] && this.roots !== this.lastRoots) {
      this.lastRoots = this.roots;
      this.index();
      // Large results start with deep messages folded so the top level is readable.
      if (this.byKey.size > 1500) for (const [k, n] of this.byKey) if (n.children && k.split('/').length > 2) this.collapsed.add(k);
    }
    if (ch['selectedKey'] && this.selectedKey) this.reveal(this.selectedKey);
    this.flatten();
  }

  private index() {
    this.byKey.clear(); this.parent.clear();
    const walk = (nodes: PbNode[], p: PbNode | null) => {
      for (const n of nodes) {
        this.byKey.set(n.key, n);
        if (p) this.parent.set(n.key, p);
        if (n.children) walk(n.children, n);
      }
    };
    walk(this.roots, null);
  }

  private flatten() {
    const out: Row[] = [];
    const walk = (nodes: PbNode[], depth: number, stop?: Stop, parentKey = 'root') => {
      for (const n of nodes) {
        const open = !!n.children && !this.collapsed.has(n.key);
        out.push({ id: n.key, depth, node: n, open });
        if (open) walk(n.children!, depth + 1, n.error, n.key);
      }
      if (stop) out.push({ id: parentKey + '!stop', depth, stop });
    };
    walk(this.roots, 0, this.stop);
    this.flat = out;
    this.build();
  }

  build() {
    const el = this.sc.nativeElement;
    const visible = Math.ceil((el.clientHeight || 800) / ROW_H);
    this.first = Math.max(0, Math.floor(el.scrollTop / ROW_H) - OVERSCAN);
    this.rows = this.flat.slice(this.first, this.first + visible + OVERSCAN * 2);
  }

  /** Expand ancestors and scroll the row into view. */
  private reveal(key: string) {
    let changed = false;
    for (let p = this.parent.get(key); p; p = this.parent.get(p.key)) if (this.collapsed.delete(p.key)) changed = true;
    if (changed) this.flatten();
    const i = this.flat.findIndex(r => r.id === key);
    if (i < 0) return;
    const el = this.sc.nativeElement;
    const y = i * ROW_H;
    if (y < el.scrollTop || y > el.scrollTop + el.clientHeight - ROW_H * 2) el.scrollTop = Math.max(0, y - el.clientHeight / 3);
    this.build();
  }

  tone(n: PbNode) { return BADGE_TONE[this.badge(n)] ?? 'blue'; }
  badge(n: PbNode) { return n.frame ? 'message' : AS_BADGE[n.as]; }

  /** Schema type when it decided the reading, otherwise the kind of value. */
  badgeText(n: PbNode) {
    if (n.type && n.as === n.auto && !n.frame) return n.as.startsWith('packed:') ? `${n.type}[]` : n.type;
    return this.badge(n);
  }

  choose(n: PbNode) { this.select.emit(n); }

  toggle(n: PbNode) {
    if (!n.children) return;
    if (!this.collapsed.delete(n.key)) this.collapsed.add(n.key);
    this.flatten();
  }

  openMenu(n: PbNode, e: MouseEvent) {
    if (n.options.length < 2) return;
    // The menu opens from an invisible anchor placed under the badge; Material flips it when there's no room below.
    const host = this.host.nativeElement.getBoundingClientRect();
    const t = (e.currentTarget as HTMLElement).getBoundingClientRect();
    this.menuNode = n;
    this.menuAt = { x: t.left - host.left, y: t.bottom - host.top };
    this.select.emit(n);
    this.cdr.detectChanges();
    this.asTrig?.openMenu();
  }

  setAs(n: PbNode, as: As) {
    this.readAs.emit({ path: n.path, as: as === n.auto ? null : as });
  }

  startRename(n: PbNode) {
    if (n.frame) return;
    this.renaming = n.key;
    setTimeout(() => {
      const input = this.sc.nativeElement.querySelector<HTMLInputElement>('input.rename');
      input?.focus(); input?.select();
    });
  }

  renameKey(e: KeyboardEvent, n: PbNode) {
    e.stopPropagation();
    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
    if (e.key === 'Escape') { this.renaming = null; this.sc.nativeElement.focus(); }
  }

  finishRename(n: PbNode, value: string) {
    if (this.renaming !== n.key) return;
    this.renaming = null;
    const name = value.trim();
    if (name !== (n.name ?? '')) this.rename.emit({ path: n.path, name });
    this.sc.nativeElement.focus();
  }

  onKey(e: KeyboardEvent) {
    if (this.renaming) return;
    const i = this.flat.findIndex(r => r.id === this.selectedKey);
    const node = i >= 0 ? this.flat[i].node : undefined;
    const go = (j: number) => {
      const r = this.flat[Math.max(0, Math.min(this.flat.length - 1, j))];
      if (r?.node) this.select.emit(r.node);
      else if (r) { const k = j > i ? j + 1 : j - 1; if (this.flat[k]?.node) this.select.emit(this.flat[k].node!); }
    };
    switch (e.key) {
      case 'ArrowDown': go(i + 1); break;
      case 'ArrowUp': go(i < 0 ? 0 : i - 1); break;
      case 'Home': go(0); break;
      case 'End': go(this.flat.length - 1); break;
      case 'ArrowRight':
        if (node?.children && this.collapsed.has(node.key)) this.toggle(node); else go(i + 1);
        break;
      case 'ArrowLeft':
        if (node?.children && !this.collapsed.has(node.key)) this.toggle(node);
        else if (node) { const p = this.parent.get(node.key); if (p) this.select.emit(p); }
        break;
      case 'Enter': case ' ': if (node?.children) this.toggle(node); break;
      case 'F2': if (node) this.startRename(node); break;
      case 'Escape': this.asTrig?.closeMenu(); break;
      default: return;
    }
    e.preventDefault();
  }

  copyValue(n: PbNode) {
    const v = n.children && n.json === undefined ? JSON.stringify(nodeJson(n), null, 2) : n.full ?? (typeof n.json === 'string' ? n.json : n.value);
    this.copy(v, 'value');
  }

  async copy(text: string, key: string) {
    await this.clip.copy(text, key);
  }

  focus() { this.sc.nativeElement.focus(); }
}
