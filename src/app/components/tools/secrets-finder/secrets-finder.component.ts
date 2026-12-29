import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { zipSync, strToU8 } from 'fflate';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { HandoffService } from '../../../lib/handoff.service';
import { Finding, RULES, RiskyFile, SEVERITY_ORDER, Severity, redact, riskyFile, scanSecrets } from './secrets';
import { MAX_FILE, Skipped, countSkippedDirs, decode, isBinary, readZip, skipReason } from './project';
import { exampleFiles } from './example';
import { saveBlob } from '../../../lib/files';
import { ToastService } from '../../../lib/toast.service';
import { ClipboardService } from '../../../lib/clipboard.service';
import { DropZoneComponent } from '../shared/drop-zone.component';

interface Doc {
  id: number;
  path: string;
  text: string;
  findings: Finding[];
  risky: RiskyFile | null;
  pasted?: boolean;
}

type Piece = { t: string; f?: number };

const SEV_LABEL: Record<Severity, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
const tick = () => new Promise<void>(r => setTimeout(r));

@Component({
  selector: 'app-secrets-finder',
  imports: [DropZoneComponent, ToolHeaderComponent, MatButtonModule, MatIconModule, MatMenuModule, MatProgressBarModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './secrets-finder.component.html',
  styleUrl: './secrets-finder.component.scss',
})
export class SecretsFinderComponent {
  private readonly clipboard = inject(ClipboardService);
  private readonly toast = inject(ToastService);
  private host = inject(ElementRef<HTMLElement>);
  private handoff = inject(HandoffService);
  readonly SEV_LABEL = SEV_LABEL;
  readonly SEVS: Severity[] = ['critical', 'high', 'medium', 'low'];
  readonly RULE_LABELS = [...new Set(RULES.map(r => r.label))];
  /** Rule kinds plus risky file names. */
  readonly KINDS = this.RULE_LABELS.length + 1;

  readonly paste = signal('');
  readonly files = signal<Doc[]>([]);
  readonly skipped = signal<Skipped[]>([]);
  readonly skippedDirs = signal(0);
  readonly currentId = signal(0);
  readonly selected = signal<Finding | null>(null);
  readonly editing = signal(true);
  readonly busy = signal<{ name: string; pct: number } | null>(null);
  readonly sevFilter = signal<Severity | null>(null);
  readonly showSkipped = signal(false);
  /** "More advice" under What to do now. */
  readonly showHelp = signal(false);
  readonly showKinds = signal(false);
  private pasteTimer?: ReturnType<typeof setTimeout>;
  private nextId = 1;
  readonly pasteDoc = signal<Doc | null>(null);

  constructor() {
    this.handoff.receive('/secrets-finder', h => {
      if (h.text) this.setPaste(h.text, true);
      const fs = h.files ?? (h.file ? [h.file] : []);
      if (fs.length) this.addFiles(fs);
    });
  }

  readonly docs = computed(() => { const p = this.pasteDoc(); return p ? [p, ...this.files()] : this.files(); });
  readonly current = computed(() => this.docs().find(d => d.id === this.currentId()) ?? this.docs()[0] ?? null);
  readonly all = computed(() => this.docs().flatMap(d => d.findings));
  readonly counts = computed(() => {
    const c: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const f of this.all()) c[f.rule.severity]++;
    for (const d of this.docs()) if (d.risky) c[d.risky.severity]++;
    return c;
  });
  readonly total = computed(() => this.all().length + this.docs().filter(d => d.risky).length);
  /** Docs that have something to show, with their findings filtered by severity. */
  readonly groups = computed(() => {
    const f = this.sevFilter();
    return this.docs()
      .map(d => ({ d, items: d.findings.filter(x => !f || x.rule.severity === f), risky: d.risky && (!f || d.risky.severity === f) ? d.risky : null }))
      .filter(g => g.items.length || g.risky)
      .sort((a, b) => worst(a) - worst(b));
  });
  readonly hasInput = computed(() => this.docs().length > 0 || !!this.busy());
  readonly gutter = computed(() => {
    const d = this.current();
    if (!d) return '';
    const n = d.text.split('\n').length;
    let s = '';
    for (let i = 1; i <= n; i++) s += i + '\n';
    return s;
  });
  readonly pieces = computed<Piece[]>(() => {
    const d = this.current();
    if (!d) return [];
    const out: Piece[] = [];
    let at = 0;
    d.findings.forEach((f, i) => {
      if (f.start < at) return;
      out.push({ t: d.text.slice(at, f.start) }, { t: d.text.slice(f.start, f.end), f: i });
      at = f.end;
    });
    out.push({ t: d.text.slice(at) });
    return out;
  });
  readonly verdict = computed(() => {
    const n = this.total();
    if (!n) return 'No secrets found';
    const c = this.counts();
    return `Found ${n} ${n === 1 ? 'secret' : 'secrets'}` + (c.critical ? ` — ${c.critical} critical` : '');
  });

  // ── Input ────────────────────────────────────────────────────────────────

  setPaste(text: string, now = false) {
    this.paste.set(text);
    clearTimeout(this.pasteTimer);
    const run = () => {
      const t = this.paste();
      if (!t.trim()) { this.pasteDoc.set(null); this.editing.set(true); return; }
      this.pasteDoc.set({ id: 0, path: 'Pasted text', text: t, findings: scanSecrets(t, 'Pasted text'), risky: null, pasted: true });
      if (!this.files().length) this.currentId.set(0);
    };
    if (now) run(); else this.pasteTimer = setTimeout(run, 250);
  }

  onPasteEvent() {
    // After pasting a block, show it highlighted straight away.
    setTimeout(() => { this.setPaste(this.paste(), true); if (this.pasteDoc()) { this.editing.set(false); this.currentId.set(0); } });
  }

  editPaste() {
    this.currentId.set(0);
    this.editing.set(true);
    setTimeout(() => (this.host.nativeElement as HTMLElement).querySelector<HTMLTextAreaElement>('textarea.ed')?.focus());
  }

  pick(input: HTMLInputElement) {
    if (input.files?.length) this.addFiles([...input.files]);
    input.value = '';
  }

  async addFiles(list: File[]) {
    const added: Doc[] = [];
    const skipped: Skipped[] = [];
    for (const file of list) {
      const path = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      this.busy.set({ name: file.name, pct: 0 });
      await tick();
      try {
        if (/\.zip$/i.test(file.name)) {
          const data = new Uint8Array(await file.arrayBuffer());
          const z = readZip(data, '');
          this.skippedDirs.update(n => n + countSkippedDirs(data));
          skipped.push(...z.skipped);
          for (const k of z.keyFiles) added.push({ id: this.nextId++, path: k, text: '', findings: [], risky: riskyFile(k) });
          for (let i = 0; i < z.files.length; i++) {
            const f = z.files[i];
            added.push(this.doc(f.path, f.text));
            if (i % 200 === 0) { this.busy.set({ name: file.name, pct: Math.round((i / z.files.length) * 100) }); await tick(); }
          }
          continue;
        }
        const risky = riskyFile(path);
        const why = skipReason(path, file.size);
        if (why) {
          if (risky) added.push({ id: this.nextId++, path, text: '', findings: [], risky });
          else skipped.push({ path, reason: why });
          continue;
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (isBinary(bytes)) { risky ? added.push({ id: this.nextId++, path, text: '', findings: [], risky }) : skipped.push({ path, reason: 'not a text file' }); continue; }
        added.push(this.doc(path, decode(bytes)));
      } catch {
        skipped.push({ path, reason: 'could not be read (damaged or password-protected zip?)' });
      }
    }
    this.files.update(f => [...f, ...added]);
    this.skipped.update(s => [...s, ...skipped]);
    this.busy.set(null);
    const first = this.groups().find(g => !g.d.pasted)?.d ?? added[0];
    if (first) { this.currentId.set(first.id); this.selected.set(null); }
    if (!added.length && skipped.length) this.toast.show(`Nothing to check — ${skipped.length} ${skipped.length === 1 ? 'file was' : 'files were'} skipped`);
  }

  private doc(path: string, text: string): Doc {
    return { id: this.nextId++, path, text, findings: scanSecrets(text, path), risky: riskyFile(path) };
  }

  example() {
    this.clear();
    const docs = exampleFiles().map(f => this.doc(f.path, f.text));
    this.files.set(docs);
    this.currentId.set(docs[0].id);
    this.editing.set(false);
  }

  clear() {
    this.paste.set('');
    this.pasteDoc.set(null);
    this.files.set([]);
    this.skipped.set([]);
    this.skippedDirs.set(0);
    this.selected.set(null);
    this.sevFilter.set(null);
    this.editing.set(true);
    this.currentId.set(0);
  }

  removeDoc(d: Doc) {
    if (d.pasted) { this.paste.set(''); this.pasteDoc.set(null); this.editing.set(true); }
    else this.files.update(f => f.filter(x => x.id !== d.id));
    if (this.selected()?.file === d.path) this.selected.set(null);
  }

  // ── Viewing ──────────────────────────────────────────────────────────────

  openDoc(d: Doc) {
    this.currentId.set(d.id);
    this.selected.set(null);
    if (!d.pasted) this.editing.set(false);
    else this.editing.set(!d.findings.length && this.editing());
    setTimeout(() => (this.host.nativeElement as HTMLElement).querySelector('.code')?.scrollTo({ top: 0 }));
  }

  select(d: Doc, f: Finding) {
    this.currentId.set(d.id);
    this.editing.set(false);
    this.selected.set(f);
    setTimeout(() => {
      const el = (this.host.nativeElement as HTMLElement).querySelector('.code mark.sel');
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  }

  clickMark(i: number) {
    const d = this.current();
    if (!d) return;
    const f = d.findings[i];
    this.selected.set(f);
    setTimeout(() => (this.host.nativeElement as HTMLElement).querySelector(`[data-fid="${d.id}-${i}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }

  findingIndex(d: Doc, f: Finding) { return d.findings.indexOf(f); }
  setSev(s: Severity) { this.sevFilter.set(this.sevFilter() === s ? null : s); }

  // ── Output ───────────────────────────────────────────────────────────────

  redacted(d: Doc) { return redact(d.text, d.findings); }

  async copyRedacted() {
    const d = this.current();
    if (!d) return;
    if (await this.clipboard.copy(this.redacted(d))) this.toast.show(d.findings.length ? `Copied with ${d.findings.length} ${d.findings.length === 1 ? 'secret' : 'secrets'} hidden` : 'Copied — nothing needed hiding');
  }

  downloadRedacted() {
    const docs = this.docs().filter(d => d.text);
    if (!docs.length) return;
    if (docs.length === 1) {
      const d = docs[0];
      saveBlob(this.redacted(d), d.pasted ? 'redacted.txt' : d.path.split('/').pop()!, 'text/plain');
    } else {
      const z: Record<string, Uint8Array> = {};
      for (const d of docs) z[d.pasted ? 'pasted-text.txt' : d.path.replace(/^\/+/, '')] = strToU8(this.redacted(d));
      saveBlob(zipSync(z) as BlobPart, 'redacted-files.zip', 'application/zip');
    }
    this.toast.show('Redacted copy downloaded. Remember: the real keys still need to be changed.');
  }

  private reportRows() {
    const rows: { file: string; line: number; column: number; severity: Severity; type: string; value: string; note: string }[] = [];
    for (const d of this.docs()) {
      if (d.risky) rows.push({ file: d.path, line: 0, column: 0, severity: d.risky.severity, type: d.risky.label, value: '', note: 'File should not be shared' });
      for (const f of d.findings) rows.push({ file: d.path, line: f.line, column: f.col, severity: f.rule.severity, type: f.rule.label, value: f.masked, note: f.note ?? '' });
    }
    return rows.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  }

  exportJson() {
    saveBlob(JSON.stringify({ checked: new Date().toISOString(), findings: this.reportRows() }, null, 2), 'secrets-report.json', 'application/json');
    this.toast.show('Report downloaded (values are masked)');
  }

  exportCsv() {
    const q = (v: string | number) => { const s = String(v); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s; };
    const rows = this.reportRows();
    const csv = ['File,Line,Column,Severity,Type,Value (masked),Note', ...rows.map(r => [r.file, r.line, r.column, r.severity, r.type, r.value, r.note].map(q).join(','))].join('\r\n');
    saveBlob('\ufeff' + csv, 'secrets-report.csv', 'text/csv');
    this.toast.show('Report downloaded (values are masked)');
  }

  readonly MAX_MB = MAX_FILE / 1024 / 1024;
  fileName(p: string) { return p.split('/').pop(); }
  dirName(p: string) { const i = p.lastIndexOf('/'); return i > 0 ? p.slice(0, i + 1) : ''; }
}

function worst(g: { items: Finding[]; risky: RiskyFile | null }): number {
  let w = 9;
  for (const f of g.items) w = Math.min(w, SEVERITY_ORDER[f.rule.severity]);
  if (g.risky) w = Math.min(w, SEVERITY_ORDER[g.risky.severity]);
  return w;
}
