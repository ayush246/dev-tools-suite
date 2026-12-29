import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { injectCopy } from '../../../lib/clipboard.service';
import { baseName, saveBlob } from '../../../lib/files';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { DropZoneComponent } from '../shared/drop-zone.component';
import * as f from './format';

const EXAMPLES: Record<f.Lang, string> = {
  sql: `select c.name,count(o.id) as orders,sum(o.total) as spent from customers c left join orders o on o.customer_id=c.id where o.placed_at>='2026-01-01' and o.status in ('paid','shipped') group by c.name having sum(o.total)>100 order by spent desc limit 10;`,
  json: `{"order":{"id":"ORD-24017","customer":"Mia Clark","items":[{"name":"Tea set","qty":1,"price":48.5},{"name":"Cup","qty":4,"price":6}],"paid":true}}`,
  xml: `<?xml version="1.0"?><order id="ORD-24017"><customer>Mia Clark</customer><items><item qty="1">Tea set</item><item qty="4">Cup</item></items><paid>true</paid></order>`,
  yaml: `shop:   Corner Shop\nopen: true\nhours:\n    monday:   "9:00-18:00"\n    sunday: closed\ntags: [tea,cups,   gifts]`,
  html: `<main><h1>Your order</h1><ul><li>Tea set</li><li>Cup</li></ul><button class="primary" type="button" onclick="track('ORD-24017')">Track it</button></main>`,
  css: `.card{display:flex;gap:16px;padding:24px;border-radius:12px}.card:hover{border-color:#4c66f5}@media (max-width:760px){.card{padding:16px}}`,
  js: `const total=items.reduce((sum,i)=>sum+i.price*i.qty,0);if(total>100){applyDiscount(total,{percent:10,reason:"Big order"})}else{checkout(total)}`,
};

@Component({
  selector: 'app-code-formatter',
  imports: [ToolHeaderComponent, DropZoneComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatSelectModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './code-formatter.component.scss',
  templateUrl: './code-formatter.component.html',
})
export class CodeFormatterComponent implements OnDestroy {
  readonly LANGS = f.LANGS;
  readonly DIALECTS = f.DIALECTS;
  readonly copy = injectCopy();
  readonly text = signal('');
  readonly name = signal('');
  /** '' = work it out from the text. */
  readonly chosen = signal<f.Lang | ''>('');
  readonly target = signal<f.Lang | ''>('');
  readonly indent = signal<2 | 4 | 'tab'>(2);
  readonly dialect = signal<f.Dialect>('sql');
  readonly upper = signal(true);
  readonly small = signal(false);
  readonly out = signal('');
  readonly error = signal<{ text: string; line?: number } | null>(null);
  readonly busy = signal(false);

  readonly guess = computed(() => f.detect(this.text()));
  readonly lang = computed(() => this.chosen() || this.guess());
  readonly isData = computed(() => f.DATA.includes(this.lang()!));
  readonly targets = computed(() => (this.isData() ? this.LANGS.filter(l => f.DATA.includes(l.id)) : []));
  readonly to = computed(() => (this.isData() && this.target() ? (this.target() as f.Lang) : this.lang()));
  readonly canShrink = computed(() => this.to() === 'json' || this.to() === 'xml');
  private timer?: ReturnType<typeof setTimeout>;
  private n = 0;

  constructor() { inject(HandoffService).receive('/code-formatter', h => { const file = h.file ?? h.files?.[0]; if (file) void this.open(file); else if (h.text) this.put(h.text); }); }
  ngOnDestroy() { clearTimeout(this.timer); }

  label(l: f.Lang | null) { return this.LANGS.find(x => x.id === l)?.label ?? ''; }
  put(text: string, name = '') { this.chosen.set(''); this.target.set(''); this.name.set(name); this.type(text); }
  type(text: string) { this.text.set(text); this.later(200); }
  /** Give the browser a moment, then run with the settings of that moment. */
  later(ms = 0) { clearTimeout(this.timer); this.timer = setTimeout(() => void this.run(), ms); }
  private async run() {
    const n = ++this.n, text = this.text(), from = this.lang(), to = this.to();
    if (!text.trim() || !from || !to) { this.out.set(''); this.error.set(null); this.busy.set(false); return; }
    this.busy.set(true);
    let out = '', error: { text: string; line?: number } | null = null;
    try {
      out = await f.run(text, from, to, { indent: this.indent(), dialect: this.dialect(), upper: this.upper() });
      if (this.small() && this.canShrink()) out = f.compact(out, to);
    } catch (e) { error = e instanceof f.CodeError ? { text: e.message, line: e.line } : { text: 'This couldn\'t be read. Check that the language is right.' }; }
    if (n !== this.n) return;
    this.out.set(out); this.error.set(error); this.busy.set(false);
  }
  /** Select the line with the problem. */
  jump(box: HTMLTextAreaElement, line: number) {
    const lines = this.text().split('\n'), start = lines.slice(0, line - 1).reduce((a, l) => a + l.length + 1, 0);
    box.focus(); box.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
    box.scrollTop = Math.max(0, (line - 4) * 20);
  }
  example() { const l = this.chosen() || 'sql'; this.name.set(''); this.type(EXAMPLES[l]); }
  clear() { this.put(''); }
  async open(file: File) {
    if (file.size > 5e6) { this.error.set({ text: 'This file is too big for here. Files up to 5 MB work.' }); return; }
    this.put(await file.text(), file.name);
    const ext = /\.([a-z]+)$/i.exec(file.name)?.[1].toLowerCase() ?? '';
    const by: Record<string, f.Lang> = { json: 'json', yaml: 'yaml', yml: 'yaml', xml: 'xml', xsd: 'xml', sql: 'sql', html: 'html', htm: 'html', css: 'css', scss: 'css', js: 'js', mjs: 'js', ts: 'js' };
    if (by[ext]) this.chosen.set(by[ext]);
  }
  save() { const l = this.LANGS.find(x => x.id === this.to())!; saveBlob(this.out(), `${this.name() ? baseName(this.name()) : 'code'}.${l.ext}`, 'text/plain;charset=utf-8'); }
}
