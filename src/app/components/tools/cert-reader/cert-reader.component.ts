import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { dump } from './asn1';
import { ChainReport, Coverage, Finding, Level, SigResult, analyseChain, certFindings, covers, daysLeft, fingerprints, fmt, resolveKey, verify } from './chain';
import { SAMPLE_CHAIN, SAMPLE_KEY } from './samples';
import { Cert, Csr, Item, OID_NAMES, PrivKey, readFile, readText, toPem } from './x509';
import { injectCopy } from '../../../lib/clipboard.service';
import { DropZoneComponent } from '../shared/drop-zone.component';

interface CertView { idx: number; cert: Cert; source: string; role: string; findings: Finding[]; fp?: { sha256: string; sha1: string } }
interface CsrView { csr: Csr; source: string; sig?: SigResult; fp?: string }
interface KeyView { key: PrivKey; source: string; id: string | null; matches: string[]; resolved: boolean }

interface Overview { level: 'ok' | 'warn' | 'bad'; title: string; parts: string[]; todo: string[] }
const VERDICT = { ok: { title: 'Looks good', icon: 'check_circle' }, warn: { title: 'Be careful', icon: 'warning' }, bad: { title: 'Needs fixing', icon: 'dangerous' } };

const ICON: Record<Level, string> = { bad: 'cancel', warn: 'warning', ok: 'check_circle', info: 'info' };
const COLOR: Record<Level, string> = { bad: 'var(--mat-sys-error)', warn: 'var(--app-warn-ink)', ok: 'var(--app-green-ink)', info: 'var(--app-blue-ink)' };

/**
 * Certificate Reader: paste or drop certificates, chains, CSRs, keys or PKCS#7 bundles and get
 * the details, chain order, signature checks and key matching. Everything stays in this tab;
 * private keys are held in memory only and wiped on Clear or when leaving the tool.
 */
@Component({
  selector: 'app-cert-reader',
  imports: [DropZoneComponent, ToolHeaderComponent, MatButtonModule, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './cert-reader.component.html',
  styleUrl: './cert-reader.component.scss',
})
export class CertReaderComponent {
  readonly ICON = ICON;
  readonly VERDICT = VERDICT;
  readonly COLOR = COLOR;
  readonly fmt = fmt;

  readonly text = signal('');
  readonly fileItems = signal<Item[]>([]);
  readonly host = signal('');
  readonly open = signal<Set<string>>(new Set());
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;

  readonly items = computed<Item[]>(() => [...(this.text().trim() ? readText(this.text()) : []), ...this.fileItems()]);
  readonly certs = computed(() => this.items().flatMap(i => i.kind === 'cert' ? [{ cert: i.cert, source: i.source }] : []));
  readonly csrs = computed(() => this.items().flatMap(i => i.kind === 'csr' ? [{ csr: i.csr, source: i.source }] : []));
  readonly keys = computed(() => this.items().flatMap(i => i.kind === 'key' ? [{ key: i.key, source: i.source }] : []));
  readonly pubs = computed(() => this.items().flatMap(i => i.kind === 'pub' ? [i] : []));
  readonly notes = computed(() => this.items().flatMap(i => i.kind === 'note' ? [i] : []));

  // Async results (WebCrypto), recomputed when the input changes.
  readonly chain = signal<ChainReport | null>(null);
  readonly certViews = signal<CertView[]>([]);
  readonly csrViews = signal<CsrView[]>([]);
  readonly keyViews = signal<KeyView[]>([]);
  private run = 0;

  readonly leaf = computed(() => { const c = this.chain(), v = this.certViews(); return c && v.length ? v.find(x => x.idx === c.order[0]) ?? null : null; });
  readonly coverage = computed<Coverage | null>(() => { const l = this.leaf(); return l && this.host().trim() ? covers(l.cert, this.host()) : null; });
  readonly orderedPem = computed(() => { const c = this.chain(), certs = this.certs(); return c ? c.order.map(i => toPem(certs[i].cert.der)).join('') : ''; });
  readonly serverPem = computed(() => {
    const c = this.chain(), certs = this.certs();
    if (!c) return '';
    const top = c.links[c.links.length - 1];
    return c.order.filter(i => !(top.sig === 'self' && i === top.index && c.order.length > 1)).map(i => toPem(certs[i].cert.der)).join('');
  });
  readonly empty = computed(() => !this.items().length);
  readonly summary = computed(() => {
    const p: string[] = [];
    const n = (k: number, one: string, many: string) => k && p.push(`${k} ${k === 1 ? one : many}`);
    n(this.certs().length, 'certificate', 'certificates'); n(this.csrs().length, 'certificate request', 'certificate requests');
    n(this.keys().length, 'private key', 'private keys'); n(this.pubs().length, 'public key', 'public keys');
    return p.join(' · ');
  });

  /** One plain-language summary of everything pasted, shown above the details. */
  readonly overview = computed<Overview | null>(() => {
    const ch = this.chain(), views = this.certViews(), keys = this.keyViews(), csrs = this.csrViews(), notes = this.notes();
    if (!views.length && !keys.length && !csrs.length && !notes.length) return null;
    const parts: string[] = [], todo: string[] = [];
    let level: Overview['level'] = 'ok';
    const raise = (l: Overview['level']) => { if (l === 'bad' || (l === 'warn' && level === 'ok')) level = l; };
    const leaf = ch ? views.find(v => v.idx === ch.order[0]) : undefined;
    if (leaf) {
      const c = leaf.cert, d = daysLeft(c);
      parts.push(`${leaf.role} for ${c.subject.cn}`);
      if (c.notBefore.getTime() > Date.now()) { parts.push('not valid yet'); raise('bad'); todo.push("Check the server's clock, or wait until the start date."); }
      else if (d < 0) { parts.push(`expired ${-d} ${-d === 1 ? 'day' : 'days'} ago`); raise('bad'); todo.push('Renew the certificate now — visitors see a security warning.'); }
      else if (d <= 30) { parts.push(`expires in ${d} ${d === 1 ? 'day' : 'days'}`); raise('warn'); todo.push(`Renew it within ${d} ${d === 1 ? 'day' : 'days'}.`); }
      else parts.push(`valid for ${d} more days`);
      const lf = leaf.findings;
      if (lf.some(f => /^Weak (key|signature)/.test(f.title))) { raise('bad'); todo.push('Request a new certificate with a 2048-bit key or stronger.'); }
      if (lf.some(f => f.title.startsWith('No subject alternative names'))) { raise('bad'); todo.push('Request a new certificate that lists the website names.'); }
    }
    if (ch && (views.length > 1 || ch.links[ch.links.length - 1].sig === 'missing')) {
      const broken = ch.findings.some(f => f.level === 'bad'), messy = !ch.inOrder || ch.unrelated.length > 0;
      const missing = ch.findings.some(f => f.title.startsWith('Intermediate certificate missing'));
      if (broken) { parts.push('chain is broken'); raise('bad'); todo.push('Get the matching intermediate certificate from your provider.'); }
      else if (messy || missing) { parts.push('chain needs fixing'); raise('warn'); }
      else parts.push('chain is complete');
      if (!ch.inOrder && views.length > 1) todo.push("Send the certificates in the right order — use 'Copy in the right order'.");
      if (ch.unrelated.length) todo.push('Remove the certificates that don\'t belong to this chain.');
      if (missing) todo.push('Add the intermediate certificate from your provider.');
    }
    for (const k of keys) {
      if (k.matches.length) parts.push('private key matches');
      else if (k.resolved && (views.length || csrs.length)) { parts.push("private key doesn't match"); raise('bad'); todo.push("Use the private key that was made with this certificate's request."); }
    }
    for (const r of csrs) { if (!leaf) parts.push(`certificate request for ${r.csr.subject.cn || 'no name'}`); if (r.sig === 'bad') { raise('bad'); todo.push('Make the certificate request again — this one is damaged.'); } }
    if (notes.some(n => n.level === 'bad')) { raise('warn'); todo.push('Some files need converting first — see the notes below.'); }
    if (!parts.length) parts.push(this.summary());
    return { level, title: VERDICT[level].title, parts, todo: [...new Set(todo)].slice(0, 3) };
  });

  constructor() {
    inject(HandoffService).receive('/cert-reader', h => {
      this.clear();
      if (h.text) this.setText(h.text);
      void this.addFiles(h.files ?? (h.file ? [h.file] : []));
    });
    effect(() => { this.analyse(this.certs(), this.csrs(), this.keys()); });
    inject(Router).events.pipe(filter(e => e instanceof NavigationEnd), takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(e => { if (!(e as NavigationEnd).urlAfterRedirects.startsWith('/cert-reader')) this.clear(); });
  }

  private async analyse(certs: { cert: Cert; source: string }[], csrs: { csr: Csr; source: string }[], keys: { key: PrivKey; source: string }[]) {
    const run = ++this.run;
    const report = certs.length ? await analyseChain(certs.map(c => c.cert)) : null;
    const roleOf = (i: number) => {
      const c = certs[i].cert;
      if (!report || !report.order.includes(i)) return c.ca ? (c.selfIssued ? 'Root certificate' : 'CA certificate') : 'Certificate';
      const pos = report.order.indexOf(i);
      if (c.selfIssued && c.ca !== false) return report.order.length === 1 && !c.ca ? 'Self-signed certificate' : 'Root certificate';
      return pos === 0 && !c.ca ? 'Website certificate' : c.ca ? 'Intermediate certificate' : 'Certificate';
    };
    const views: CertView[] = [];
    for (const [i, c] of certs.entries()) {
      views.push({ idx: i, cert: c.cert, source: c.source, role: roleOf(i), findings: certFindings(c.cert, report?.order[0] === i), fp: await fingerprints(c.cert.der) });
    }
    const cv: CsrView[] = [];
    for (const c of csrs) cv.push({ ...c, sig: await verify(c.csr.info, c.csr.signature, c.csr.sigAlg, c.csr.key) });
    const kv: KeyView[] = [];
    for (const k of keys) {
      const id = await resolveKey(k.key);
      const matches = [
        ...certs.filter(c => id && c.cert.key.id === id).map(c => `certificate "${c.cert.subject.cn}"`),
        ...csrs.filter(c => id && c.csr.key.id === id).map(c => `certificate request "${c.csr.subject.cn}"`),
      ];
      kv.push({ ...k, id, matches, resolved: !!id });
    }
    if (run !== this.run) return;
    this.chain.set(report);
    this.certViews.set(views);
    this.csrViews.set(cv);
    this.keyViews.set(kv);
  }

  certAt(i: number) { return this.certs()[i]?.cert; }
  viewAt(i: number) { return this.certViews().find(v => v.idx === i); }
  daysLeft = daysLeft;

  validity(c: Cert): { level: Level; text: string } {
    const d = daysLeft(c);
    if (c.notBefore.getTime() > Date.now()) return { level: 'bad', text: 'Not valid yet' };
    if (d < 0) return { level: 'bad', text: 'Expired' };
    if (d <= 30) return { level: 'warn', text: `${d} days left` };
    return { level: 'ok', text: d > 730 ? `${Math.round(d / 365)} years left` : `${d} days left` };
  }

  sigText(l: ChainReport['links'][number]): { level: Level; text: string } {
    switch (l.sig) {
      case 'ok': return { level: 'ok', text: 'Signature checked' };
      case 'bad': return { level: 'bad', text: 'Signature does not match' };
      case 'unsupported': return { level: 'info', text: "Signature can't be checked here" };
      case 'self': return l.selfSig === 'bad' ? { level: 'bad', text: 'Broken self-signature' } : { level: 'info', text: 'Signs itself (root)' };
      default: return { level: 'info', text: 'Issuer not included' };
    }
  }

  validationText(v: string | null): string {
    return v === 'EV' ? 'Extended Validation: the provider checked the company in depth.'
      : v === 'OV' ? 'Organization Validated: the provider checked the company exists.'
        : v === 'IV' ? 'Individual Validated: the provider checked the person.'
          : v === 'DV' ? 'Domain Validated: the provider only checked control of the domain name.' : '';
  }

  toggle(id: string) { this.open.update(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }
  isOpen(id: string) { return this.open().has(id); }
  asn1(c: { root: Parameters<typeof dump>[0] }) { return dump(c.root, OID_NAMES); }

  setText(v: string) { this.text.set(v); this.open.set(new Set()); }

  example() { this.fileItems.set([]); this.setText(SAMPLE_CHAIN + '\n' + SAMPLE_KEY); this.host.set('www.example.test'); }

  clear() {
    this.text.set(''); this.fileItems.set([]); this.host.set(''); this.open.set(new Set());
    this.chain.set(null); this.certViews.set([]); this.csrViews.set([]); this.keyViews.set([]);
  }

  async addFiles(list: FileList | File[] | null) {
    if (!list?.length) return;
    const add: Item[] = [];
    for (const f of Array.from(list)) {
      if (f.size > 5 * 1024 * 1024) { add.push({ kind: 'note', source: f.name, level: 'bad', title: 'File too large', detail: 'Certificate files are only a few kilobytes. This is probably not a certificate.' }); continue; }
      add.push(...readFile(f.name, new Uint8Array(await f.arrayBuffer())));
    }
    this.fileItems.update(x => [...x, ...add]);
  }

  readonly fileNames = computed(() => [...new Set(this.fileItems().map(i => i.source.replace(/ (block \d+|\(#\d+\))$/, '')))]);
  removeFile(name: string) { this.fileItems.update(x => x.filter(i => i.source.replace(/ (block \d+|\(#\d+\))$/, '') !== name)); }

  async copy(text: string, what: string) {
    await this.clip.copy(text, what);
  }

  toPemOf(c: Cert) { return toPem(c.der); }
  purpose(a: string[], b: string[]) { return [...a, ...b].join(', '); }
  policyNames(c: Cert) { return c.policies.map(p => p.name).join(', '); }

  levelOf(f: Finding[]): Level {
    return f.some(x => x.level === 'bad') ? 'bad' : f.some(x => x.level === 'warn') ? 'warn' : 'ok';
  }
}
