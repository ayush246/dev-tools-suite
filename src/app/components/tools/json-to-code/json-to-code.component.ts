import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { injectCopy } from '../../../lib/clipboard.service';
import { baseName, saveBlob } from '../../../lib/files';
import { HandoffService } from '../../../lib/handoff.service';
import { parseJson } from '../../../lib/json';
import { TOO_DEEP, nestedTooDeep } from '../../../lib/platform';
import { readJson, writeJson } from '../../../lib/storage';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { pascal } from './infer';
import { EXAMPLE, LANGS, Lang, write } from './write';

const KEY = 'app.jsonToCode';

@Component({
  selector: 'app-json-to-code',
  imports: [ToolHeaderComponent, DropZoneComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './json-to-code.component.scss',
  templateUrl: './json-to-code.component.html',
})
export class JsonToCodeComponent {
  readonly LANGS = LANGS;
  readonly copy = injectCopy();
  readonly text = signal('');
  readonly root = signal('Order');
  readonly dates = signal(true);
  readonly lang = signal<Lang>('typescript');
  /** The chosen style of each language. */
  readonly styles = signal<Partial<Record<Lang, string>>>({});
  readonly note = signal('');

  readonly info = computed(() => LANGS.find(l => l.id === this.lang())!);
  readonly style = computed(() => this.styles()[this.lang()] ?? this.info().styles[0]?.id ?? '');
  private readonly read = computed<{ value?: unknown; error?: string }>(() => {
    const t = this.text().replace(/^\uFEFF/, '').trim();
    if (!t) return {};
    if (nestedTooDeep(t)) return { error: TOO_DEEP };
    try { return { value: parseJson(t) }; } catch (e) {
      // One JSON value on each line is a list of examples.
      const lines = t.split(/\r?\n/).filter(l => l.trim());
      if (lines.length > 1) try { return { value: lines.map(parseJson) }; } catch { /* not that either */ }
      return { error: `This isn't valid JSON. ${(e as Error).message}` };
    }
  });
  readonly error = computed(() => this.note() || this.read().error || '');
  readonly out = computed(() => { const r = this.read(); return 'value' in r ? write(r.value, { lang: this.lang(), style: this.style(), root: this.root(), dates: this.dates() }) : ''; });

  constructor() {
    const s = readJson(KEY, null);
    if (LANGS.some(l => l.id === s?.lang)) this.lang.set(s.lang);
    for (const l of LANGS) if (l.styles.some(x => x.id === s?.styles?.[l.id])) this.styles.update(v => ({ ...v, [l.id]: s.styles[l.id] }));
    inject(HandoffService).receive('/json-to-code', h => { const f = h.file ?? h.files?.[0]; if (f) void this.open(f); else if (h.text) this.type(h.text); });
  }
  type(t: string) { this.note.set(''); this.text.set(t); }
  setLang(l: Lang) { this.lang.set(l); this.keep(); }
  setStyle(id: string) { this.styles.update(s => ({ ...s, [this.lang()]: id })); this.keep(); }
  private keep() { writeJson(KEY, { lang: this.lang(), styles: this.styles() }); }
  example() { this.root.set('Order'); this.type(EXAMPLE); }
  async open(f: File) {
    if (f.size > 10e6) { this.note.set('This file is too big for here. Files up to 10 MB work.'); return; }
    this.type(await f.text());
    this.root.set(pascal(baseName(f.name)));
  }
  save() { const i = this.info(), n = pascal(this.root() || 'Root'); saveBlob(this.out(), `${i.id === 'python' || i.id === 'go' ? n.toLowerCase() : n}.${i.ext}`, 'text/plain;charset=utf-8'); }
}
