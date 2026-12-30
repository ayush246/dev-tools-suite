import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { LinkCardComponent } from '../link-check/link-card.component';
import { OrgSettingsComponent } from '../link-check/org-settings.component';
import { orgDomains } from '../link-check/org-domains';
import { ReasonListComponent } from '../link-check/reason-list.component';
import { VerdictBannerComponent } from '../link-check/verdict-banner.component';
import { realSite, verdictText } from '../link-check/link-analysis';
import { AuthValue } from './email-parse';
import { EMAIL_EXAMPLES, EmailReport, LinkItem, analyseEmail, emailVerdictText } from './email-analysis';
import { formatBytes } from '../../../lib/files';
import { ClipboardService } from '../../../lib/clipboard.service';

const MAX_BYTES = 15 * 1024 * 1024;

@Component({
  selector: 'app-email-check',
  imports: [ToolHeaderComponent, MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule,
    LinkCardComponent, OrgSettingsComponent, ReasonListComponent, VerdictBannerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './email-check.component.html',
  styleUrl: './email-check.component.scss',
})
export class EmailCheckComponent implements OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly clipboard = inject(ClipboardService);
  readonly EXAMPLES = EMAIL_EXAMPLES;
  readonly verdictText = verdictText;
  readonly orgDomains = orgDomains;
  readonly emailVerdictText = emailVerdictText;

  /** What is in the text box (updates on every key). */
  readonly text = signal('');
  /** What has been analysed (debounced). */
  private readonly source = signal('');
  readonly help = signal(false);
  readonly showOkLinks = signal(false);
  readonly dragging = signal(false);
  readonly fileNote = signal('');
  private timer?: ReturnType<typeof setTimeout>;

  readonly report = computed<EmailReport | null>(() => {
    const s = this.source();
    return s.trim() ? analyseEmail(s, orgDomains()) : null;
  });
  readonly counts = computed(() => {
    const r = this.report();
    const c = { bad: 0, warn: 0 };
    for (const x of r?.reasons ?? []) if (x.level === 'bad' || x.level === 'warn') c[x.level]++;
    return c;
  });
  readonly riskyLinks = computed(() => this.report()?.links.filter(l => l.report.verdict !== 'ok' || l.mismatch) ?? []);
  readonly hasMarks = computed(() => this.report()?.segments.some(s => s.level) ?? false);
  readonly okLinks = computed(() => this.report()?.links.filter(l => l.report.verdict === 'ok' && !l.mismatch) ?? []);

  readonly mainReasons = computed(() => this.report()?.reasons ?? []);
  readonly hops = computed(() => this.report()?.parsed.headers.get('received')?.length ?? 0);

  constructor() {
    inject(HandoffService).receive('/email-check', h => { if (h.file) void this.openFile(h.file); else this.load(h.text ?? ''); });
  }

  /** One line under the verdict (≤ 15 words). */
  summary(): string {
    const r = this.report();
    const c = this.counts();
    const n = c.bad + c.warn;
    if (r?.verdict === 'bad') return `This looks like a scam: ${n} warning sign${n === 1 ? '' : 's'} found.`;
    if (r?.verdict === 'warn') return `${n} thing${n === 1 ? '' : 's'} to check before you trust it.`;
    return 'No warning signs found. Still trust your instincts.';
  }

  /** "What to do": three short points, the rest behind "More advice". */
  readonly todo = computed(() => {
    const v = this.report()?.verdict;
    if (v === 'bad') return {
      main: ['<b>Don\'t click</b> links, open attachments or reply.', '<b>Report it as phishing</b> in your email app, then delete it.', 'Check with the sender using details you <b>already have</b>.'],
      more: ['Already clicked, typed a password or paid? <b>Change that password straight away</b>, and call your bank if money is involved. At work, tell your IT team too.',
        'Don\'t call phone numbers written in the email.', 'Use your mail\'s "Report phishing" button if you have one.'],
    };
    if (v === 'warn') return {
      main: ['Don\'t use its links or attachments yet.', '<b>Phone the sender</b> on a number you already know.', 'Never send passwords, OTPs or card details by email.'],
      more: ['Go to the website yourself instead of clicking.', 'Still unsure? Ask the company through its official website or phone number.'],
    };
    return { main: ['No warning signs, but scams change all the time.', 'Unusual request about money or passwords? <b>Check by phone.</b>'], more: [] };
  });

  realName(l: LinkItem): string { return realSite(l.report).name; }
  plainCheck(v: string): string {
    return v === 'pass' ? 'Passed — it really came from this domain' : v === 'fail' ? 'Failed — the From address is probably fake'
      : v ? 'Not clear' : 'Not recorded in what you pasted';
  }

  onInput(v: string): void {
    this.text.set(v);
    this.fileNote.set('');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.source.set(v), 300);
  }

  load(v: string, note = ''): void {
    clearTimeout(this.timer);
    this.text.set(v);
    this.source.set(v);
    this.fileNote.set(note);
    this.showOkLinks.set(false);
    this.host.nativeElement.querySelector('.out')?.scrollTo({ top: 0 });
  }

  clear(): void { this.load(''); }

  async paste(): Promise<void> {
    const t = await this.clipboard.paste(this.host.nativeElement.querySelector('textarea'));
    if (t) this.load(t);
  }

  async openFile(f: File | undefined | null): Promise<void> {
    if (!f) return;
    if (/\.msg$/i.test(f.name)) {
      this.fileNote.set('Outlook .msg files can\'t be read here. Open the email and copy its source instead — see "How do I copy the full email?".');
      this.help.set(true);
      return;
    }
    if (f.size > MAX_BYTES) { this.fileNote.set('That file is very large (over 15 MB). Copy just the email text and headers instead.'); return; }
    const t = await f.text();
    this.load(t, `Opened ${f.name} — read on this computer only.`);
  }

  onPick(e: Event): void {
    const inp = e.target as HTMLInputElement;
    this.openFile(inp.files?.[0]);
    inp.value = '';
  }
  onDrop(e: DragEvent): void {
    e.preventDefault();
    this.dragging.set(false);
    const f = e.dataTransfer?.files?.[0];
    if (f) this.openFile(f);
    else {
      const t = e.dataTransfer?.getData('text/plain');
      if (t) this.load(t);
    }
  }

  authLabel(v: AuthValue): string {
    return v === 'pass' ? 'Passed' : v === 'fail' ? 'Failed' : v === 'softfail' ? 'Weak fail' : v === 'none' ? 'Not set up' : v === 'neutral' ? 'No answer' : v ? v : 'Not recorded';
  }
  authLevel(v: AuthValue): string {
    return v === 'pass' ? 'ok' : v === 'fail' ? 'bad' : v === 'softfail' || v === 'permerror' || v === 'temperror' ? 'warn' : 'info';
  }
  readonly size = formatBytes;

  ngOnDestroy(): void { clearTimeout(this.timer); }
}
