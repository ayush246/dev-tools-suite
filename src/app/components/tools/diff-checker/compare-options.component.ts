import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { CHANGING_FIELDS, CompareOptions, DEFAULT_OPTIONS, ListMatch, MONGO_ID_FIELDS } from './compare';

export interface SideNames { a: string; b: string }

const NAME_PICKS: SideNames[] = [
  { a: 'Before', b: 'After' }, { a: 'QA', b: 'Prod' }, { a: 'Staging', b: 'Prod' }, { a: 'Old', b: 'New' }, { a: 'Expected', b: 'Actual' },
];

/** "Compare options" button + popover: names, ignored fields, list matching, value rules. */
@Component({
  selector: 'app-compare-options',
  imports: [MatButtonModule, MatChipsModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, MatSlideToggleModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:mousedown)': 'onDocDown($event)', '(document:keydown.escape)': 'onEsc($event)' },
  styleUrl: './compare-options.component.scss',
  templateUrl: './compare-options.component.html',
})
export class CompareOptionsComponent {
  readonly opts = input.required<CompareOptions>();
  readonly names = input.required<SideNames>();
  readonly matches = input<ListMatch[]>([]);
  readonly optsChange = output<CompareOptions>();
  readonly namesChange = output<SideNames>();
  /** Latest options, so several quick changes before the parent re-renders all stick. */
  readonly cur = linkedSignal(() => this.opts());
  private curNames = linkedSignal(() => this.names());

  readonly Math = Math;
  readonly PICKS = NAME_PICKS; readonly CHANGING = CHANGING_FIELDS; readonly MONGO = MONGO_ID_FIELDS;
  readonly open = signal(false);
  private host = inject(ElementRef<HTMLElement>);

  /** How many options differ from the defaults (shown on the button). */
  readonly changedCount = computed(() => {
    const o = this.cur(), d = DEFAULT_OPTIONS;
    return [o.ignoreKeyOrder !== d.ignoreKeyOrder, o.ignoreArrayOrder, o.ignore.length > 0, !o.matchByKey,
      Object.keys(o.matchOverrides).length > 0, o.tolerance > 0, o.looseTypes, o.nullIsMissing].filter(Boolean).length;
  });

  /** Lists that could be matched by an ID, plus any overrides for lists not in the current data. */
  readonly listRows = computed(() => this.matches().slice(0, 30));

  set(p: Partial<CompareOptions>) { const next = { ...this.cur(), ...p }; this.cur.set(next); this.optsChange.emit(next); }

  setName(side: 'a' | 'b', v: string) { const n = { ...this.curNames(), [side]: v }; this.curNames.set(n); this.namesChange.emit(n); }

  addRule(el: HTMLInputElement) {
    const parts = el.value.split(',').map(s => s.trim()).filter(Boolean);
    el.value = '';
    if (parts.length) this.addMany(parts);
  }

  addMany(rules: string[]) {
    const cur = this.cur().ignore;
    const lower = new Set(cur.map(r => r.toLowerCase()));
    const add = rules.filter(r => !lower.has(r.toLowerCase()));
    if (add.length) this.set({ ignore: [...cur, ...add] });
  }

  removeRule(r: string) { this.set({ ignore: this.cur().ignore.filter(x => x !== r) }); }

  selectValue(m: ListMatch) {
    const ov = this.cur().matchOverrides[m.pattern];
    return ov === undefined ? '@auto' : ov;
  }

  setMatch(pattern: string, v: string) {
    const o = { ...this.cur().matchOverrides };
    if (v === '@auto') delete o[pattern]; else o[pattern] = v;
    this.set({ matchOverrides: o });
  }

  reset() { this.set({ ...DEFAULT_OPTIONS, matchOverrides: {} }); }

  onDocDown(e: MouseEvent) {
    const t = e.target as HTMLElement;
    // Clicks in Material overlays (select options, tooltips) belong to the panel.
    if (t.closest?.('.cdk-overlay-container')) return;
    if (this.open() && !this.host.nativeElement.contains(t)) this.open.set(false);
  }

  /** Escape closes the panel, unless it was used to close an open select inside it. */
  onEsc(e: Event) { if (!e.defaultPrevented) this.open.set(false); }
}
