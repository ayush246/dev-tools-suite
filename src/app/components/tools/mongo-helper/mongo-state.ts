import { Injectable, signal } from '@angular/core';
import type { Format } from './bson';
import { readJson, writeJson } from '../../../lib/storage';

export type Tab = 'shell' | 'oid' | 'pipeline' | 'sql';

interface Prefs { format: Format; sqlOut: 'shell' | 'java'; pipeView: 'explain' | 'code'; zone: 'UTC' | 'local'; sqlDates: boolean }
const KEY = 'app.mongoHelper.prefs';
const DEFAULTS: Prefs = { format: 'plain', sqlOut: 'shell', pipeView: 'explain', zone: 'local', sqlDates: true };

/** Inputs (memory only — they may hold real data) and view preferences (saved) shared by the tabs. */
@Injectable()
export class MongoState {
  readonly tab = signal<Tab>('shell');
  readonly shellText = signal('');
  readonly oidText = signal('');
  readonly pipeText = signal('');
  readonly sqlText = signal('');
  readonly prefs = signal<Prefs>(load());

  setPref<K extends keyof Prefs>(k: K, v: Prefs[K]) {
    this.prefs.update(p => ({ ...p, [k]: v }));
    writeJson(KEY, this.prefs());
  }
}

function load(): Prefs {
  const p: Prefs = { ...DEFAULTS, ...readJson(KEY, {}) };
  return { ...p, zone: p.zone === 'UTC' ? 'UTC' : 'local' };
}
