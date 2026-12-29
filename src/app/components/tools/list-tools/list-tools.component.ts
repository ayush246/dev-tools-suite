import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import {
  CleanOpts, Compared, MatchOpts, Side, Table, cleanList, compare, looksLikeHeader, parseTable, toCsv, toTsv,
} from './lists';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob } from '../../../lib/files';
import { readJson, writeJson } from '../../../lib/storage';
import { injectCopy } from '../../../lib/clipboard.service';

type Tab = 'clean' | 'compare';
type Group = 'onlyA' | 'onlyB' | 'both' | 'fuzzy';
const KEY = 'app.listTools';
const SHOW = 300;

interface Saved { tab: Tab; clean: CleanOpts; match: MatchOpts; fuzzy: boolean }
const DEF: Saved = {
  tab: 'clean',
  clean: { trim: true, removeEmpty: true, dedupe: true, ignoreCase: true, stripBullets: false, caseMode: 'none', sort: 'none', extract: 'none', splitCommas: false },
  match: { ignoreCase: true, ignoreSpaces: false, ignorePunct: false, digitsOnly: false },
  fuzzy: true,
};
function load(): Saved {
  try { const s = readJson(KEY, null); return { ...DEF, ...s, clean: { ...DEF.clean, ...s.clean }, match: { ...DEF.match, ...s.match } }; } catch { return DEF; }
}

class ListInput {
  readonly text = signal('');
  readonly name = signal('');
  readonly header = signal<boolean | null>(null); // null = guess
  readonly key = signal(0);
  readonly table = computed<Table>(() => parseTable(this.text()));
  readonly hasHeader = computed(() => this.header() ?? looksLikeHeader(this.table()));
  readonly side = computed<Side>(() => {
    const t = this.table(), h = this.hasHeader();
    return { rows: h ? t.rows.slice(1) : t.rows, header: h ? t.rows[0] ?? null : null, key: Math.min(this.key(), Math.max(0, t.cols - 1)) };
  });
  readonly colNames = computed(() => {
    const t = this.table(), hdr = this.hasHeader() ? t.rows[0] : null;
    return Array.from({ length: t.cols }, (_, i) => (hdr?.[i] ? hdr[i] : `Column ${i + 1}`) + (hdr?.[i] || !t.rows[0]?.[i] ? '' : ` (e.g. ${t.rows[0][i].slice(0, 24)})`));
  });
  constructor(public readonly fallback: string) {}
  label() { return this.name().trim() || this.fallback; }
  reset() { this.text.set(''); this.header.set(null); this.key.set(0); }
}

@Component({
  selector: 'app-list-tools',
  imports: [ToolHeaderComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatMenuModule, MatSelectModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './list-tools.component.scss',
  templateUrl: './list-tools.component.html',
})
export class ListToolsComponent {
  readonly SHOW = SHOW;
  readonly toCsv = toCsv;
  readonly toTsv = toTsv;
  readonly s = signal<Saved>(load());
  readonly c = computed(() => this.s().clean);
  readonly m = computed(() => this.s().match);

  // Inputs stay in memory only.
  readonly cleanIn = signal('');
  readonly A = new ListInput('List A');
  readonly B = new ListInput('List B');
  readonly group = signal<Group>('onlyA');
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  readonly dragOver = signal('');

  readonly cleaned = computed(() => cleanList(this.cleanIn(), this.c()));
  readonly cleanedItems = computed(() => this.cleaned().items);
  readonly cleanOut = computed(() => this.cleanedItems().join('\n'));

  readonly cmp = computed<Compared | null>(() => {
    const a = this.A.side(), b = this.B.side();
    if (!a.rows.length || !b.rows.length) return null;
    return compare(a, b, this.m(), this.s().fuzzy);
  });

  private heads(L: ListInput) {
    const sd = L.side(), t = L.table();
    return Array.from({ length: Math.max(1, t.cols) }, (_, i) => sd.header?.[i] || (t.cols === 1 ? L.label() : `Column ${i + 1}`));
  }
  private pad(r: string[], n: number) { return Array.from({ length: n }, (_, i) => r[i] ?? ''); }
  private pairRows(list: { a: string[]; b: string[] }[], extra?: (i: number) => string) {
    const ha = this.heads(this.A), hb = this.heads(this.B);
    const head = [...ha.map(h => `${this.A.label()}: ${h}`), ...hb.map(h => `${this.B.label()}: ${h}`)];
    if (ha.length === 1 && hb.length === 1) head.splice(0, 2, this.A.label(), this.B.label());
    if (extra) head.push('Similarity');
    return [head, ...list.map((p, i) => [...this.pad(p.a, ha.length), ...this.pad(p.b, hb.length), ...(extra ? [extra(i)] : [])])];
  }

  /** Rows of the selected group, first row = headings. */
  readonly groupRows = computed<string[][]>(() => this.rowsOf(this.group()));
  readonly sepAt = computed(() => (this.group() === 'both' || this.group() === 'fuzzy' ? this.heads(this.A).length : -1));

  rowsOf(g: Group): string[][] {
    const r = this.cmp();
    if (!r) return [];
    if (g === 'onlyA') { const h = this.heads(this.A); return [h, ...r.onlyA.map(x => this.pad(x, h.length))]; }
    if (g === 'onlyB') { const h = this.heads(this.B); return [h, ...r.onlyB.map(x => this.pad(x, h.length))]; }
    if (g === 'both') return this.pairRows(r.both);
    return this.pairRows(r.fuzzy, i => `${Math.round(r.fuzzy[i].score * 100)}%`);
  }

  readonly groupTitle = computed(() => ({
    onlyA: `In ${this.A.label()} but missing from ${this.B.label()}`,
    onlyB: `In ${this.B.label()} but missing from ${this.A.label()}`,
    both: 'Found in both lists',
    fuzzy: 'Spelled a little differently: probably the same, please check',
  })[this.group()]);
  readonly groupFile = computed(() => this.groupTitle().split(':')[0].replace(/[^\w]+/g, '-').toLowerCase().replace(/^-|-$/g, ''));
  readonly emptyText = computed(() => ({
    onlyA: `Everything in ${this.A.label()} is also in ${this.B.label()}.`,
    onlyB: `Everything in ${this.B.label()} is also in ${this.A.label()}.`,
    both: 'The two lists have nothing in common. Check that you are matching the right column, or relax the options above.',
    fuzzy: this.cmp()?.fuzzySkipped ? 'The lists are too long to look for near matches.' : 'No near matches found.',
  })[this.group()]);
  readonly notes = computed(() => {
    const r = this.cmp();
    if (!r) return [];
    const n: string[] = [];
    if (r.dupesA) n.push(`${this.A.label()} has ${r.dupesA} repeated entr${r.dupesA === 1 ? 'y' : 'ies'} (counted once).`);
    if (r.dupesB) n.push(`${this.B.label()} has ${r.dupesB} repeated entr${r.dupesB === 1 ? 'y' : 'ies'} (counted once).`);
    if (r.blankA + r.blankB) n.push(`${r.blankA + r.blankB} row${r.blankA + r.blankB === 1 ? '' : 's'} had nothing in the matching column and were skipped.`);
    return n;
  });

  constructor() {
    effect(() => { writeJson(KEY, this.s()); });
    inject(HandoffService).receive('/list-tools', h => {
      if (h.file) void this.readFile(h.file, 'clean');
      else if (h.text != null) { this.patch({ tab: 'clean' }); this.cleanIn.set(h.text); }
    });
  }

  patch(p: Partial<Saved>) { this.s.update(s => ({ ...s, ...p })); }
  setClean(p: Partial<CleanOpts>) { this.s.update(s => ({ ...s, clean: { ...s.clean, ...p } })); }
  setMatch(p: Partial<MatchOpts>) { this.s.update(s => ({ ...s, match: { ...s.match, ...p } })); }
  asRows(items: string[]) { return items.map(x => [x]); }

  async copy(text: string, what: string) {
    await this.clip.copy(text, what);
  }

  // ── Files ────────────────────────────────────────────────────────────────

  openFile(target: 'clean' | ListInput) {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.csv,.tsv,.txt,.xlsx,.xls,.ods,text/plain,text/csv';
    inp.onchange = () => { const f = inp.files?.[0]; if (f) void this.readFile(f, target); };
    inp.click();
  }
  over(e: DragEvent, id: string) { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); this.dragOver.set(id); } }
  dropFile(e: DragEvent, target: 'clean' | ListInput) {
    this.dragOver.set('');
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    e.preventDefault();
    void this.readFile(f, target);
  }

  private async readFile(f: File, target: 'clean' | ListInput) {
    let text: string;
    if (/\.(xlsx|xls|ods)$/i.test(f.name)) {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await f.arrayBuffer());
      const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, blankrows: false });
      text = toTsv(rows.map(r => Array.from(r ?? [], c => String(c ?? ''))));
    } else text = await f.text();
    if (target === 'clean') { this.patch({ tab: 'clean' }); this.cleanIn.set(text); }
    else {
      target.reset();
      target.text.set(text);
      if (!target.name()) target.name.set(f.name.replace(/\.[^.]+$/, '').slice(0, 30));
    }
  }

  saveText(text: string, name: string, type: string) {
    saveBlob(type === 'text/csv' ? '\ufeff' + text : text, name, type);
  }

  async saveXlsx(sheets: { name: string; rows: string[][] }[], file: string) {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    const used = new Set<string>();
    for (const sh of sheets) {
      let n = sh.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet';
      while (used.has(n)) n = n.slice(0, 28) + '_' + used.size;
      used.add(n);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sh.rows), n);
    }
    XLSX.writeFile(wb, file);
  }

  saveAll() {
    const groups: Group[] = this.s().fuzzy ? ['onlyA', 'onlyB', 'both', 'fuzzy'] : ['onlyA', 'onlyB', 'both'];
    const names: Record<Group, string> = { onlyA: `Only in ${this.A.label()}`, onlyB: `Only in ${this.B.label()}`, both: 'In both', fuzzy: 'Near matches' };
    void this.saveXlsx(groups.map(g => ({ name: names[g], rows: this.rowsOf(g) })), 'list-comparison.xlsx');
  }
}
