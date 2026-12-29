import { Injectable, computed, effect, signal } from '@angular/core';
import { DETECTORS, DetectorId, Strategy } from './detectors';
import { FieldRule, Format, MaskResult, Settings, defaultSettings, mask } from './mask';
import { NameSource } from './replace';
import { readJson, writeJson } from '../../../lib/storage';

const KEY = 'app.dataMasker.settings';

export const STRATEGIES: Array<{ id: Strategy; label: string; hint: string }> = [
  { id: 'fake', label: 'Fake', hint: 'Realistic replacement in the same format' },
  { id: 'partial', label: 'Partly hide', hint: 'a***@gmail.com, ********1234' },
  { id: 'hash', label: 'Hash', hint: 'Short stable code (SHA-256), same input → same code' },
  { id: 'redact', label: 'Redact', hint: '[REDACTED]' },
  { id: 'remove', label: 'Remove field', hint: 'Drop the field / column (in text: redact)' },
  { id: 'keep', label: 'Keep', hint: 'Leave as is' },
];
export const STRATEGY_LABEL = Object.fromEntries(STRATEGIES.map(s => [s.id, s.label])) as Record<Strategy, string>;

function loadSettings(): Settings {
  const d = defaultSettings();
  try {
    const s = readJson(KEY, null);
    if (!s) return d;
    return {
      enabled: { ...d.enabled, ...s.enabled },
      strategy: { ...d.strategy, ...s.strategy },
      custom: Array.isArray(s.custom) ? s.custom.filter((x: unknown) => typeof x === 'string') : [],
      seed: typeof s.seed === 'string' ? s.seed : '',
    };
  } catch { return d; }
}

/** Shared by the masker's components. Input, output and mapping are memory-only; only settings persist. */
@Injectable()
export class MaskState {
  readonly input = signal('');
  readonly fileName = signal<string | null>(null);
  readonly settings = signal<Settings>(loadSettings());
  readonly rules = signal<Record<string, FieldRule>>({});
  readonly format = signal<Format | 'auto'>('auto');
  readonly names = signal<NameSource | null>(null);
  readonly sessionSeed = Math.random().toString(36).slice(2);

  /** Input as last committed to the engine (debounced for big inputs). */
  private readonly committed = signal('');
  private timer?: ReturnType<typeof setTimeout>;

  readonly result = computed<MaskResult | null>(() => {
    const text = this.committed();
    const names = this.names();
    if (!text.trim() || !names) return null;
    return mask(text, { settings: this.settings(), rules: this.rules(), format: this.format(), names, sessionSeed: this.sessionSeed });
  });

  /** Count of settings that differ from the defaults (Options badge). */
  readonly changed = computed(() => {
    const s = this.settings(), d = defaultSettings();
    return DETECTORS.filter(x => s.enabled[x.id] !== d.enabled[x.id] || s.strategy[x.id] !== d.strategy[x.id]).length
      + (s.custom.length ? 1 : 0) + (s.seed ? 1 : 0) + (this.format() !== 'auto' ? 1 : 0);
  });

  constructor() {
    effect(() => {
      const s = this.settings();
      writeJson(KEY, { enabled: s.enabled, strategy: s.strategy, custom: s.custom, seed: s.seed });
    });
    import('@faker-js/faker/locale/en').then(({ faker }) => this.names.set({
      seed: n => { faker.seed(n); },
      firstName: () => faker.person.firstName(),
      lastName: () => faker.person.lastName(),
      street: () => `${faker.location.buildingNumber()} ${faker.location.street()}`,
    }));
  }

  setInput(text: string, fileName: string | null = null) {
    this.input.set(text);
    this.fileName.set(fileName);
    clearTimeout(this.timer);
    if (text.length < 200_000) this.committed.set(text);
    else this.timer = setTimeout(() => this.committed.set(text), 300);
  }

  clear() {
    this.setInput('');
    this.rules.set({});
  }

  toggle(id: DetectorId) { this.settings.update(s => ({ ...s, enabled: { ...s.enabled, [id]: !s.enabled[id] } })); }
  setStrategy(id: DetectorId, st: Strategy) { this.settings.update(s => ({ ...s, strategy: { ...s.strategy, [id]: st } })); }
  setRule(path: string, r: FieldRule) {
    this.rules.update(x => { const n = { ...x }; if (r === 'auto') delete n[path]; else n[path] = r; return n; });
  }
  reset() { this.settings.set(defaultSettings()); this.format.set('auto'); this.rules.set({}); }
}
