import { ChangeDetectionStrategy, Component, computed, effect, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { CATEGORIES, Category, Unit, convert, fmt, plain } from './units';
import { readJson, writeJson } from '../../../lib/storage';
import { injectCopy } from '../../../lib/clipboard.service';

const KEY = 'app.converter.units';
interface Saved { cat: string; pairs: Record<string, [string, string]>; all: boolean }

function load(): Saved {
  try {
    const s = readJson(KEY, null);
    if (s && typeof s.cat === 'string' && s.pairs && typeof s.pairs === 'object') return { cat: s.cat, pairs: s.pairs, all: !!s.all };
  } catch { /* first visit */ }
  return { cat: 'length', pairs: {}, all: false };
}

@Component({
  selector: 'app-units-panel',
  imports: [MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, MatSlideToggleModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './units-panel.component.scss',
  templateUrl: './units-panel.component.html',
})
export class UnitsPanelComponent {
  readonly CATS = CATEGORIES;
  readonly fmt = fmt;
  private readonly saved = signal<Saved>(load());

  readonly raw = signal('1');
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  readonly cat = computed<Category>(() => CATEGORIES.find(c => c.id === this.saved().cat) ?? CATEGORIES[0]);
  private readonly pair = computed(() => {
    const c = this.cat();
    const p = this.saved().pairs[c.id] ?? c.def;
    const find = (id: string, fb: string) => c.units.find(x => x.id === id) ?? c.units.find(x => x.id === fb)!;
    return [find(p[0], c.def[0]), find(p[1], c.def[1])] as const;
  });
  readonly from = computed(() => this.pair()[0]);
  readonly to = computed(() => this.pair()[1]);
  readonly all = computed(() => this.saved().all);
  readonly value = computed(() => {
    const t = this.raw().trim().replace(/,/g, '').replace(/\s+/g, '');
    if (!t) return null;
    const n = Number(t);
    return isFinite(n) ? n : null;
  });
  readonly result = computed(() => convert(this.value() ?? 0, this.from(), this.to()));
  readonly rate = computed(() => (this.cat().id === 'temp' ? '' : fmt(convert(1, this.from(), this.to()))));
  readonly shown = computed(() => this.cat().units.filter(x => x.id !== this.from().id && (this.all() || x.common || x.id === this.to().id)));

  constructor() {
    effect(() => { writeJson(KEY, this.saved()); });
  }

  conv(x: Unit) { return convert(this.value() ?? 0, this.from(), x); }
  setCat(id: string) { this.saved.update(s => ({ ...s, cat: id })); }
  setAll(all: boolean) { this.saved.update(s => ({ ...s, all })); }
  setPair(a: string, b: string) { this.saved.update(s => ({ ...s, pairs: { ...s.pairs, [this.cat().id]: [a, b] } })); }

  swap() { this.setPair(this.to().id, this.from().id); }

  async copy(n: number, id: string) {
    await this.clip.copy(plain(n), id);
  }
}
