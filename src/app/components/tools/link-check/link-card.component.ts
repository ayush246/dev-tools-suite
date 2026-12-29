import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { LinkReport, realSite, verdictText } from './link-analysis';
import { LEVEL_ICON, ReasonListComponent } from './reason-list.component';

interface Piece { t: string; odd: boolean }
/** Split text so letters that aren't plain English (look-alikes) can be highlighted. */
function pieces(s: string): Piece[] {
  const out: Piece[] = [];
  for (const ch of s) {
    const odd = ch.codePointAt(0)! > 127;
    const last = out[out.length - 1];
    if (last && last.odd === odd) last.t += ch; else out.push({ t: ch, odd });
  }
  return out;
}

/**
 * One analysed link. Collapsed: one line (verdict, real website, main reason) — click to open.
 * Open: the address with the real website highlighted, the reasons, links it passes you on to, technical details.
 * Never a clickable link.
 */
@Component({
  selector: 'app-link-card',
  imports: [MatButtonModule, MatIconModule, MatTooltipModule, ReasonListComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './link-card.component.scss',
  host: { '[class]': 'report().verdict' },
  templateUrl: './link-card.component.html',
})
export class LinkCardComponent {
  readonly report = input.required<LinkReport>();
  readonly depth = input(0);
  /** Show the one-line "highlighted part is the real website" hint (first card only). */
  readonly legend = input(false);
  /** Start opened (true) or as a one-line summary (false). */
  readonly expanded = input(true);
  readonly open = linkedSignal(() => this.expanded());
  readonly copied = signal(false);
  readonly ICON = LEVEL_ICON;
  readonly verdictText = verdictText;

  readonly real = computed(() => realSite(this.report()));
  readonly sitePieces = computed(() => pieces(this.report().anatomy.site));
  readonly subPieces = computed(() => pieces(this.report().anatomy.sub));
  /** The brand's own domain when this imitates a known brand (e.g. booking.com). */
  readonly imitatesSite = computed(() => {
    const r = this.report();
    const hit = r.reasons.find(x => /^Pretends to be|^Uses .* name/.test(x.title));
    const m = hit && /look like ([a-z0-9.-]+\.[a-z]{2,})/i.exec(hit.detail);
    return m ? m[1] : r.imitates ?? '';
  });
  /** Technical notes for this link and the links it passes you on to. */
  readonly allTech = computed(() => {
    const out: string[] = [];
    const walk = (r: LinkReport, d: number) => { for (const t of r.tech) out.push(d ? `→ ${t}` : t); r.nested.forEach(n => walk(n, d + 1)); };
    walk(this.report(), 0);
    return out;
  });

  short(s: string): string { return s.length > 160 ? s.slice(0, 160) + '…' : s; }
  copy(s: string): void {
    navigator.clipboard?.writeText(s).then(() => { this.copied.set(true); setTimeout(() => this.copied.set(false), 1200); }).catch(() => {});
  }
}
