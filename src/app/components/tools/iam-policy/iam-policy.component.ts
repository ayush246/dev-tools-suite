import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { IamStatementComponent } from './statement-card.component';
import { IamFindingsComponent } from './findings.component';
import { IamSgRulesComponent } from './sg-rules.component';
import { Finding, TYPE_LABEL } from './policy';
import { EXAMPLES, review, reportMarkdown } from './review';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { injectCopy } from '../../../lib/clipboard.service';
import { DropZoneComponent } from '../shared/drop-zone.component';

/** AWS IAM Policy Explainer: plain-English statements, risk findings, and security-group review. Browser-only. */
@Component({
  selector: 'app-iam-policy',
  imports: [DropZoneComponent, ToolHeaderComponent, MatButtonModule, MatFormFieldModule, MatIconModule, MatSelectModule, MatTooltipModule, IamStatementComponent, IamFindingsComponent, IamSgRulesComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './iam-policy.component.scss',
  templateUrl: './iam-policy.component.html',
})
export class IamPolicyComponent {
  readonly EXAMPLES = EXAMPLES;
  readonly TYPE = TYPE_LABEL;

  readonly text = signal('');
  readonly pick = signal(0);
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  readonly flashed = signal<number | null>(null);
  private inputEl = viewChild<ElementRef<HTMLTextAreaElement>>('input');
  private rightEl = viewChild<ElementRef<HTMLElement>>('right');

  readonly result = computed(() => review(this.text(), this.pick()));
  readonly hasResult = computed(() => { const k = this.result().kind; return k === 'policy' || k === 'sg'; });
  readonly report = computed(() => reportMarkdown(this.result()));
  readonly subtitle = computed(() => {
    const r = this.result();
    if (r.kind === 'policy') return `${TYPE_LABEL[r.result.type]} · score ${r.result.score}/100`;
    if (r.kind === 'sg') return `Security group review · score ${r.result.score}/100`;
    return 'Policies in plain English, risky wildcards and public access flagged, security-group rules reviewed';
  });

  constructor() {
    inject(HandoffService).receive('/iam-policy', h => { if (h.text) this.load(h.text); });
  }

  setText(t: string) { this.text.set(t); this.pick.set(0); }

  load(t: string) {
    // Pretty-print JSON so the input is readable next to the explanation.
    let v = t.trim();
    try { v = JSON.stringify(JSON.parse(v), null, 2); } catch { /* keep as typed */ }
    this.setText(v);
    this.rightEl()?.nativeElement.scrollTo({ top: 0 });
  }

  clear() { this.setText(''); setTimeout(() => this.inputEl()?.nativeElement.focus()); }

  async pasteClipboard() {
    try { const t = await navigator.clipboard.readText(); if (t.trim()) this.load(t); } catch { this.inputEl()?.nativeElement.focus(); }
  }

  byStmt(f: Finding[], i: number) { return f.filter(x => x.stmt === i); }

  goto(i: number) {
    document.getElementById('iam-st-' + i)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    this.flashed.set(i);
    setTimeout(() => this.flashed.set(null), 1400);
  }

  async copyReport() {
    await this.clip.copy(this.report());
  }

  async openFile(f: File) { this.load(await f.text()); }
}
