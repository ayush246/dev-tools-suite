import { Component, ChangeDetectionStrategy, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import {
  CookieInfo, Header, Level, Message, SAMPLE, Section, analyse, describe, isSensitive, mask, parse, parseSetCookie,
  peekJwt, redactedText, statusText,
} from './headers';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { injectCopy } from '../../../lib/clipboard.service';

interface View {
  msg: Message;
  title: string;
  sections: Section[];
  counts: Record<Level, number>;
  cookies: CookieInfo[];
  jwt: string | null;
  origin: string;
}

@Component({
  selector: 'app-http-inspector',
  imports: [ToolHeaderComponent, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './http-inspector.component.scss',
  templateUrl: './http-inspector.component.html',
})
export class HttpInspectorComponent {
  readonly ICON: Record<Level, string> = { ok: 'check_circle', warn: 'warning', bad: 'cancel', info: 'info' };
  readonly COLOR: Record<Level, string> = { ok: 'var(--app-green-ink)', warn: 'var(--app-warn-ink)', bad: 'var(--mat-sys-error)', info: 'var(--mat-sys-on-surface-variant)' };
  readonly SAMPLE = SAMPLE;
  readonly describe = describe; readonly isSensitive = isSensitive; readonly mask = mask;

  private handoff = inject(HandoffService);

  input = '';
  views: View[] = [];
  reveal = false;
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  /** Origin typed into a response's CORS box, by message index. */
  private origins = new Map<number, string>();

  constructor() {
    this.handoff.receive('/http-inspector', h => this.setInput(h.text ?? ''));
  }

  setInput(v: string) {
    this.input = v;
    this.origins.clear();
    this.reveal = false;
    this.build();
  }

  setOrigin(i: number, v: string) {
    this.origins.set(i, v);
    this.build();
  }

  /** The CORS box defaults to the Origin of a request pasted just before this response. */
  originFor(i: number, v: View) { return this.origins.get(i) ?? v.origin; }

  private build() {
    const { messages } = parse(this.input);
    this.views = messages.map((msg, i) => {
      const prev = messages[i - 1];
      const pairedOrigin = msg.kind === 'response' && prev?.kind === 'request' ? prev.headers.find(h => h.lower === 'origin')?.value ?? '' : '';
      const origin = this.origins.get(i) ?? pairedOrigin;
      const sections = analyse(msg, origin);
      const cookies = msg.kind === 'response' ? msg.headers.filter(h => h.lower === 'set-cookie').map(h => parseSetCookie(h.value)) : [];
      const counts: Record<Level, number> = { ok: 0, warn: 0, bad: 0, info: 0 };
      for (const f of [...sections.flatMap(s => s.findings), ...cookies.flatMap(c => c.findings)]) counts[f.level]++;
      const auth = msg.headers.find(h => h.lower === 'authorization')?.value ?? '';
      const bearer = auth.match(/^bearer\s+(\S+)/i)?.[1] ?? null;
      return {
        msg, sections, counts, cookies, origin: pairedOrigin,
        jwt: bearer && peekJwt(bearer) ? bearer : null,
        title: msg.kind === 'response'
          ? (msg.status ? `${msg.status} ${msg.statusText || statusText(msg.status)}` : 'Response headers')
          : (msg.method ? `${msg.method} ${msg.url ?? ''}` : `Request headers${msg.headers.find(h => h.lower === 'host') ? ' · ' + msg.headers.find(h => h.lower === 'host')!.value : ''}`),
      };
    });
  }

  hasSecrets(m: Message) { return m.headers.some((h: Header) => isSensitive(h.lower)); }

  openJwt(token: string) { this.handoff.send({ path: '/jwt-decoder', text: token }); }

  copyRedacted() {
    void this.clip.copy(redactedText(this.views.map(v => v.msg)), 'redacted');
  }
}
