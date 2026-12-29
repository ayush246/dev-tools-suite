import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { type Format, ParseError, parseShell, writeAll } from './bson';
import { MongoState } from './mongo-state';
import { injectCopy } from '../../../lib/clipboard.service';

const FORMATS: { id: Format; label: string; hint: string }[] = [
  { id: 'plain', label: 'Plain JSON', hint: 'Normal JSON for any tool: ObjectIds and dates become strings, numbers stay numbers' },
  { id: 'relaxed', label: 'Extended JSON', hint: 'Relaxed Extended JSON (what mongoexport writes): keeps types with $oid / $date' },
  { id: 'canonical', label: 'Canonical', hint: 'Canonical Extended JSON: every type spelled out, e.g. {"$numberInt": "2"}' },
  { id: 'shell', label: 'mongosh', hint: 'mongosh syntax: ObjectId(\'…\'), ISODate(\'…\') — paste back into the shell' },
];

export const SHELL_SAMPLE = `store> db.orders.find({ status: 'CONFIRMED' }).limit(2)
[
  {
    _id: ObjectId('6765a1b2c3d4e5f601234567'),
    orderId: 'ORD-24017',
    customer: { name: 'Emma Clark', email: 'emma@example.com' },
    orderDate: ISODate('2026-12-22T00:00:00.000Z'),
    quantity: 2,
    total: Long('6720'),
    rate: Decimal128('3360.00'),
    tags: [ 'vip', 'gift-wrap' ]
  },
  {
    _id: ObjectId('6765a1b2c3d4e5f601234568'),
    orderId: 'ORD-24018',
    customer: { name: 'Lucas Silva', email: 'lucas.s@example.com' },
    orderDate: ISODate('2026-12-23T00:00:00.000Z'),
    quantity: 3,
    total: Long('14160'),
    rate: Decimal128('4720.00'),
    tags: []
  }
]
Type "it" for more`;

@Component({
  selector: 'app-mongo-shell-tab',
  imports: [MatButtonModule, MatButtonToggleModule, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './shell-tab.component.scss',
  templateUrl: './shell-tab.component.html',
})
export class ShellTabComponent {
  readonly st = inject(MongoState);
  private handoff = inject(HandoffService);
  readonly FORMATS = FORMATS;
  readonly sample = SHELL_SAMPLE;
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  readonly fmt = computed(() => this.st.prefs().format);

  private parsed = computed(() => {
    const t = this.st.shellText();
    if (!t.trim()) return null;
    try { return parseShell(t); } catch (e) {
      return { error: e instanceof ParseError ? `${e.message} (line ${e.line}, column ${e.col})` : String((e as Error).message) };
    }
  });

  readonly result = computed(() => {
    const p = this.parsed();
    if (!p) return { text: '', meta: '', error: '' };
    if ('error' in p) return { text: '', meta: '', error: p.error };
    const s = p.stats;
    const bits = [
      `${s.docs} ${s.docs === 1 ? 'document' : 'documents'}`,
      s.oids && `${s.oids} ObjectId${s.oids === 1 ? '' : 's'}`,
      s.dates && `${s.dates} date${s.dates === 1 ? '' : 's'}`,
      s.longs && `${s.longs} Long${s.longs === 1 ? '' : 's'}`,
      s.other && `${s.other} other typed value${s.other === 1 ? '' : 's'}`,
    ].filter(Boolean);
    return { text: writeAll(p.values, this.fmt()), meta: bits.join(' · ') + (this.fmt() === 'plain' ? ' · dates in UTC; Longs too big for JavaScript stay as text' : ''), error: '' };
  });

  async paste() {
    try { const t = await navigator.clipboard.readText(); if (t) this.st.shellText.set(t); } catch { /* permission denied: user can Ctrl+V */ }
  }

  async copy() {
    await this.clip.copy(this.result().text);
  }

  /** Other tools expect plain JSON. */
  open(path: string) {
    const p = this.parsed();
    if (!p || 'error' in p) return;
    this.handoff.send({ path, text: writeAll(p.values, 'plain') });
  }
}
