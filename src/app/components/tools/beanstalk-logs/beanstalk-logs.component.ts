import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { exampleText } from './example';
import { hide } from './hide';
import {
  Bucket, Deployment, Entry, KIND_LABEL, Kind, LogFile, Outage, Problem, STATUS, UrlRow, advice, deployments, newestDate, outages, parseFile, problems, readable,
  requestStats, route, stepName,
} from './parse';
import { Skipped, readUpload } from './read';
import { requestId, structured } from './structured';
import { saveBlob } from '../../../lib/files';
import { ToastService } from '../../../lib/toast.service';
import { ClipboardService } from '../../../lib/clipboard.service';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { NumPipe } from '../shared/num.pipe';
import { LOCALE } from '../../../lib/locale';
import { pause } from '../../../lib/platform';
import { pad2 } from '../../../lib/values';

type View = 'problems' | 'requests' | 'deployments' | 'lines';
type Zone = 'local' | 'UTC';
type Show = 'all' | 'error' | 'warn' | 'nodebug';

/** How far the chosen zone is from UTC at that moment (it changes with summer time). */
const offset = (t: number, zone: Zone) => zone === 'UTC' ? 0 : -new Date(t).getTimezoneOffset() * 60_000;
/** Short name of this device's time zone, such as ET or GMT+8. */
const LOCAL_ZONE = new Intl.DateTimeFormat(LOCALE, { timeZoneName: 'shortGeneric' }).formatToParts().find(p => p.type === 'timeZoneName')?.value ?? 'local time';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const plural = (n: number, one: string, many = one + 's') => `${n.toLocaleString(LOCALE)} ${n === 1 ? one : many}`;

@Component({
  selector: 'app-beanstalk-logs',
  imports: [NumPipe, DropZoneComponent, 
    ToolHeaderComponent, ScrollingModule, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatMenuModule, MatProgressBarModule, MatSelectModule, MatSlideToggleModule, MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './beanstalk-logs.component.html',
  styleUrl: './beanstalk-logs.component.scss',
})
export class BeanstalkLogsComponent {
  private readonly clipboard = inject(ClipboardService);
  private readonly toast = inject(ToastService);
  private handoff = inject(HandoffService);
  private viewport = viewChild(CdkVirtualScrollViewport);

  readonly KIND_LABEL = KIND_LABEL;
  readonly plural = plural;
  readonly advice = advice;
  readonly stepName = stepName;

  readonly files = signal<LogFile[]>([]);
  readonly entries = signal<Entry[]>([]);
  readonly skipped = signal<Skipped[]>([]);
  readonly showSkipped = signal(false);
  readonly busy = signal('');
  readonly paste = signal('');

  readonly view = signal<View>('problems');
  readonly zone = signal<Zone>('local');
  readonly zoneName = computed(() => this.zone() === 'UTC' ? 'UTC' : LOCAL_ZONE);
  readonly masked = signal(true);
  readonly health = signal(false);
  readonly source = signal('');

  // Filters of the "All lines" view.
  readonly query = signal('');
  readonly show = signal<Show>('all');
  readonly newest = signal(false);
  readonly showTimes = signal(false);
  readonly kind = signal<Kind | 'all'>('all');
  readonly from = signal<number | null>(null);
  readonly to = signal<number | null>(null);
  readonly selected = signal<Entry | null>(null);
  readonly openKey = signal('');

  /** Newest file date on disk: the year for logs that carry none. */
  private fileDate = 0;
  private hidden = new Map<string, string>();

  constructor() {
    this.handoff.receive('/beanstalk-logs', h => {
      if (h.text) this.loadText(h.text);
      const fs = h.files ?? (h.file ? [h.file] : []);
      if (fs.length) this.addFiles(fs);
    });
  }

  // ── Derived ──────────────────────────────────────────────────────────────

  readonly sources = computed(() => [...new Set(this.files().map(f => f.source))]);
  /** Everything for the chosen server, without health checks unless asked for. */
  readonly scoped = computed(() => {
    const s = this.source(), h = this.health();
    return this.entries().filter(e => (!s || e.file.source === s) && (h || !e.req?.health));
  });
  readonly healthCount = computed(() => this.entries().reduce((n, e) => n + (e.req?.health ? 1 : 0), 0));
  readonly kinds = computed(() => (['app', 'access', 'nginx', 'engine', 'other'] as Kind[]).filter(k => this.entries().some(e => e.kind === k)));
  /** Health checks always count here: on a quiet site they are the first to notice. */
  readonly outages = computed(() => { const s = this.source(); return outages(s ? this.entries().filter(e => e.file.source === s) : this.entries()); });
  /** What the outages don't already explain. */
  readonly problems = computed(() => {
    const covered = this.outages().map(o => o.covers);
    return problems(this.scoped().filter(e => !covered.some(c => c.has(e))));
  });
  readonly found = computed(() => this.outages().length + this.problems().length);
  readonly verdict = computed(() => {
    const o = this.outages().length, p = this.problems().length;
    if (!o && !p) return 'No errors in these logs';
    const parts = [...(o ? [plural(o, 'outage')] : []), ...(p ? [plural(p, o ? 'other problem' : 'problem')] : [])];
    return `Found ${parts.join(' and ')}`;
  });
  readonly stats = computed(() => requestStats(this.scoped()));
  readonly runs = computed(() => deployments(this.scoped()));
  readonly peak = computed(() => Math.max(1, ...this.stats().buckets.map(b => b.ok + b.bad + b.fail)));
  readonly span = computed(() => {
    let lo = Infinity, hi = -Infinity;
    for (const e of this.entries()) if (e.time !== null) { if (e.time < lo) lo = e.time; if (e.time > hi) hi = e.time; }
    return hi >= lo ? { lo, hi } : null;
  });
  readonly lines = computed(() => {
    const q = this.query().trim().toLowerCase(), show = this.show(), k = this.kind(), from = this.from(), to = this.to();
    const list = this.scoped().filter(e =>
      (show === 'all' || e.level === 'error' || (show === 'warn' && e.level === 'warn') || (show === 'nodebug' && e.level !== 'debug')) &&
      (k === 'all' || e.kind === k) &&
      (from === null || (e.time !== null && e.time >= from)) &&
      (to === null || (e.time !== null && e.time <= to)) &&
      (!q || e.raw.toLowerCase().includes(q) || ((e.req || e.kind === 'nginx') && readable(e).toLowerCase().includes(q))));
    return this.newest() ? list.reverse() : list;
  });
  readonly hasDebug = computed(() => this.entries().some(e => e.level === 'debug'));
  /** The open entry's request id, when other entries share it. */
  readonly linked = computed(() => {
    const e = this.selected(), id = e ? requestId(e) : '';
    const count = id ? this.scoped().reduce((n, x) => n + (x.raw.includes(id) ? 1 : 0), 0) : 0;
    return count > 1 ? { id, count } : null;
  });
  /** Named values of the open entry. Hidden values can't be searched for: that would reveal them. */
  readonly details = computed(() => {
    const e = this.selected(), st = e ? structured(e) : null;
    if (!st) return null;
    const rows = st.fields.map(f => {
      const line = this.safe(`${f.key}: ${f.value}`), head = f.key + ': ';
      const shown = line.startsWith(head) ? line.slice(head.length) : '[HIDDEN]';
      return { key: f.key, raw: f.value, shown, open: shown === f.value && f.value.length <= 200 };
    });
    return { message: this.safe(st.message), error: this.safe(st.error.slice(0, 20_000)), rows };
  });
  readonly filtered = computed(() => !!this.query() || this.show() !== 'all' || this.kind() !== 'all' || this.from() !== null || this.to() !== null);

  // ── Input ────────────────────────────────────────────────────────────────

  pick(input: HTMLInputElement) {
    if (input.files?.length) this.addFiles([...input.files]);
    input.value = '';
  }

  async addFiles(list: File[]) {
    if (this.busy()) return;
    const files = [...this.files()], skipped = [...this.skipped()];
    const before = files.length;
    try {
      for (const f of list) {
        this.busy.set(`Reading ${f.name}`);
        await pause();
        try {
          const r = readUpload(f.name, new Uint8Array(await f.arrayBuffer()), files.reduce((n, x) => n + x.text.length, 0));
          // Two downloads can share a name; keep the servers apart.
          const names = new Set(files.map(x => x.source));
          const rename = new Map<string, string>();
          for (const s of new Set(r.files.map(x => x.source))) {
            let name = s;
            for (let i = 2; names.has(name); i++) name = `${s} (${i})`;
            names.add(name);
            rename.set(s, name);
          }
          for (const x of r.files) files.push({ ...x, source: rename.get(x.source)! });
          for (const x of r.skipped) skipped.push(x);
          this.fileDate = Math.max(this.fileDate, f.lastModified);
        } catch {
          skipped.push({ path: f.name, reason: 'could not be read (damaged or password-protected?)' });
        }
      }
      this.skipped.set(skipped);
      if (files.length === before) { this.toast.show('No readable logs found in that file'); return; }
      await this.parse(files);
    } finally { this.busy.set(''); }
  }

  async loadText(text: string) {
    if (!text.trim() || this.busy()) return;
    const r = readUpload('Pasted text', new TextEncoder().encode(text), 0);
    if (!r.files.length) { this.toast.show(r.skipped[0] ? `Not opened: ${r.skipped[0].reason}` : 'No readable logs found'); return; }
    this.clear();
    try { await this.parse(r.files); } finally { this.busy.set(''); }
  }

  example() { this.loadText(exampleText()); }

  onPaste() { setTimeout(() => this.loadText(this.paste())); }

  private async parse(files: LogFile[]) {
    const now = newestDate(files, this.fileDate || Date.now());
    const parts: Entry[][] = [];
    let n = 0;
    for (const f of files) {
      this.busy.set(`Reading ${f.path}`);
      await pause();
      const es = parseFile(f, now, n);
      n += es.length;
      parts.push(es);
    }
    // Stable sort: lines with the same time keep their order in the file.
    const all = parts.flat().sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
    this.hidden.clear();
    this.selected.set(null);
    this.files.set(files);
    this.entries.set(all);
    this.openKey.set('');
    this.view.set('problems');
  }

  clear() {
    this.files.set([]); this.entries.set([]); this.skipped.set([]);
    this.paste.set(''); this.source.set(''); this.selected.set(null); this.openKey.set('');
    this.showSkipped.set(false);
    this.fileDate = 0;
    this.hidden.clear();
    this.resetFilters();
  }

  // ── Showing ──────────────────────────────────────────────────────────────

  /** Text as it may be shown: personal data and secrets hidden unless switched off. */
  safe(text: string): string {
    if (!this.masked()) return text;
    let h = this.hidden.get(text);
    if (h === undefined) {
      if (this.hidden.size > 3000) this.hidden.clear();
      this.hidden.set(text, (h = hide(text)));
    }
    return h;
  }
  /** One-line version for the list. */
  row(e: Entry): string { return this.safe(readable(e).slice(0, 4000)).slice(0, 600); }
  /** The row cut into pieces, every second one being what was searched for. */
  pieces(e: Entry): string[] {
    const t = this.row(e), q = this.query().trim().toLowerCase();
    if (!q) return [t];
    const out: string[] = [], low = t.toLowerCase();
    let at = 0;
    for (let i = low.indexOf(q); i >= 0; i = low.indexOf(q, at)) { out.push(t.slice(at, i), t.slice(i, i + q.length)); at = i + q.length; }
    return [...out, t.slice(at)];
  }
  extra(e: Entry): number { let n = 0; for (let i = e.msg.indexOf('\n'); i >= 0; i = e.msg.indexOf('\n', i + 1)) n++; return n; }

  clock(t: number, seconds = false): string { return this.time(t, seconds).split(' ').pop()!; }
  /** "27 Dec, 14:42 to 14:46" */
  between(a: number, b: number): string {
    const [x, y] = [this.time(a, false), this.time(b, false)];
    const day = (v: string) => v.slice(0, v.lastIndexOf(' '));
    return x === y ? `${day(x)}, ${this.clock(a)}` : day(x) === day(y) ? `${day(x)}, ${this.clock(a)} to ${this.clock(b)}` : `${x} to ${y}`;
  }
  private duration(ms: number): string {
    const s = Math.max(1, Math.round(ms / 1000)), m = Math.round(s / 60);
    return s < 90 ? plural(s, 'second') : m < 90 ? plural(m, 'minute') : plural(Math.round(m / 6) / 10, 'hour');
  }
  outageTitle(o: Outage): string {
    const what = o.kind === 'down' ? 'Your app was down' : o.kind === 'slow' ? 'Your app was too slow to answer' : 'Some requests failed';
    return o.recovered === null ? `${what}, and had not recovered when the logs end` : `${what} for about ${this.duration(o.recovered - o.start)}`;
  }
  when(p: Problem): string { return p.first === null || p.last === null ? 'Time unknown' : this.between(p.first, p.last); }

  time(t: number | null, seconds = true): string {
    if (t === null) return 'no time';
    const d = new Date(t + offset(t, this.zone()));
    return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}${seconds ? ':' + pad2(d.getUTCSeconds()) : ''}`;
  }
  took(d: Deployment): string {
    if (d.start === null || d.end === null) return '';
    const s = Math.round((d.end - d.start) / 1000);
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
  }
  fileName(f: LogFile): string { return f.path.replace(/^var\/log\//, ''); }
  short(e: Entry): string { return this.fileName(e.file).split('/').pop()!; }
  barTip(b: Bucket): string {
    return `${this.time(b.start, false)}: ${plural(b.ok + b.bad + b.fail, 'request')}` + (b.fail ? `, ${b.fail} failed (5xx)` : '') + (b.bad ? `, ${b.bad} refused (4xx)` : '');
  }
  readonly timeLabel = computed(() => {
    const a = this.from(), b = this.to();
    return a !== null && b !== null ? this.between(a, b) : a !== null ? `From ${this.time(a, false)}` : b !== null ? `Until ${this.time(b, false)}` : 'Any time';
  });
  statusTip(status: number): string { const a = STATUS[status]; return a ? `${a.meaning} ${a.fix}` : 'See the first one in the logs'; }
  toggle(p: Problem) { this.openKey.set(this.openKey() === p.key ? '' : p.key); }
  /** JSON logs keep the stack trace in a field of its own. */
  private trace(e: Entry): string { return structured(e)?.error || e.msg; }
  isJava(e: Entry): boolean { return /^\s+at [\w$.]+\([\w$]+\.java:\d+\)|^\s+at [\w$.<>]+\((?:Native Method|Unknown Source)\)/m.test(this.trace(e)); }
  openTrace(e: Entry) { this.handoff.send({ path: '/stack-trace', text: this.safe(this.trace(e)) }); }

  // ── Moving between views ─────────────────────────────────────────────────

  resetFilters() {
    this.query.set(''); this.show.set('all'); this.showTimes.set(false); this.kind.set('all'); this.from.set(null); this.to.set(null);
  }

  /** All logs, two minutes either side: what else happened at that moment. */
  around(e: Entry) {
    this.resetFilters();
    if (e.req?.health) this.health.set(true);
    if (e.time !== null) { this.from.set(e.time - 120_000); this.to.set(e.time + 120_000); }
    this.view.set('lines');
    this.selected.set(e);
    this.scrollTo(e);
  }
  /** Every log from just before the outage until it was over. */
  openOutage(o: Outage) {
    this.resetFilters();
    this.from.set(Math.min(o.start, o.moments[0].time) - 30_000); this.to.set((o.recovered ?? o.end) + 30_000);
    this.selected.set(null);
    this.view.set('lines');
  }
  /** Every entry that contains this value, such as one request's id. */
  follow(value: string) {
    const e = this.selected();
    this.resetFilters();
    this.query.set(value);
    if (e) this.scrollTo(e);
  }
  openBucket(b: Bucket) {
    this.resetFilters();
    this.from.set(b.start); this.to.set(b.start + this.stats().step - 1);
    this.selected.set(null);
    this.view.set('lines');
  }
  openUrl(r: UrlRow) {
    const e = this.scoped().find(x => x.req && x.req.method === r.method && route(x.req.url) === r.path && (!r.status || x.req.status === r.status));
    if (e) this.around(e);
  }
  private scrollTo(e: Entry) {
    setTimeout(() => {
      const v = this.viewport();
      v?.checkViewportSize();
      v?.scrollToIndex(Math.max(0, this.lines().indexOf(e) - 5));
    }, 50);
  }
  readonly trackId = (_: number, e: Entry) => e.id;

  /** datetime-local value in the chosen time zone, and back. */
  toInput(t: number | null): string { return t === null ? '' : new Date(t + offset(t, this.zone())).toISOString().slice(0, 19); }
  fromInput(v: string): number | null {
    const t = v ? Date.parse(v + 'Z') : NaN;
    return Number.isNaN(t) ? null : t - offset(t - offset(t, this.zone()), this.zone());
  }

  // ── Output ───────────────────────────────────────────────────────────────

  private note() { return this.masked() ? ' with personal data and secrets hidden. Check for names before sharing.' : '. Personal data is NOT hidden.'; }

  async copy(text: string, what: string) {
    if (await this.clipboard.copy(this.safe(text))) this.toast.show(what + this.note());
  }

  copyProblem(p: Problem) {
    const e = p.entries[0];
    this.copy([`${p.title} (${plural(p.entries.length, 'time')})`, `When: ${this.when(p)} ${this.zoneName()}`, `Log: ${this.fileName(e.file)}`,
      ...(p.advice ? [`What it means: ${p.advice.meaning}`, `What to do: ${p.advice.fix}`] : []), '', e.raw.slice(0, 20_000)].join('\n'), 'Copied');
  }

  copyOutage(o: Outage) {
    const a = o.cause?.advice;
    this.copy([this.outageTitle(o), `When: ${this.between(o.start, o.recovered ?? o.end)} ${this.zoneName()}`,
      ...(o.failed ? [`Failed requests: ${o.failed}`] : []),
      ...(o.cause ? [`${o.sure ? 'Likely cause' : 'Possible cause'}: ${o.cause.title}`] : []),
      ...(a ? [`What it means: ${a.meaning}`, `What to do: ${a.fix}`] : []),
      '', ...o.moments.map(m => `${this.clock(m.time, true)}  ${m.text}${m.detail ? ': ' + m.detail : ''}`)].join('\n'), 'Summary copied');
  }

  async download() {
    if (this.busy()) return;
    const list = this.lines(), out: string[] = [];
    try {
      for (let i = 0; i < list.length; i += 500) {
        this.busy.set(`Preparing ${Math.round((i / list.length) * 100)}%`);
        const t = list.slice(i, i + 500).map(e => `[${this.short(e)}] ${e.raw}`).join('\n');
        out.push(this.masked() ? hide(t, 'X') : t, '\n');
        await pause();
      }
    } finally { this.busy.set(''); }
    saveBlob(new Blob(out, { type: 'text/plain' }), 'beanstalk-logs.txt');
    this.toast.show('Downloaded' + this.note());
  }
}
