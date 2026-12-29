import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, NgZone, computed, effect, inject, signal } from '@angular/core';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { abbr, canonical, cityOf, fromZoned, localZone, offsetLabel, offsetMin, searchZones, zoned, zones } from './tz';
import { readJson, writeJson } from '../../../lib/storage';

const KEY = 'app.converter.tz';
const DEFAULT = ['America/New_York', 'Europe/London', 'Asia/Dubai', 'Asia/Singapore', 'Australia/Sydney'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

interface Saved { zones: string[]; h12: boolean }
function load(): Saved {
  const h12 = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12 ?? true;
  try {
    const s = readJson(KEY, null);
    const valid = new Set(zones());
    if (Array.isArray(s?.zones)) return { zones: [...new Set<string>(s.zones.map((z: unknown) => (typeof z === 'string' ? canonical(z) : z)))].filter((z: unknown) => typeof z === 'string' && valid.has(z)), h12: s.h12 ?? h12 };
  } catch { /* first visit */ }
  const here = localZone();
  return { zones: [here, ...DEFAULT.filter(z => z !== here)], h12 };
}

@Component({
  selector: 'app-tz-panel',
  imports: [MatAutocompleteModule, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './tz-panel.component.scss',
  templateUrl: './tz-panel.component.html',
})
export class TzPanelComponent {
  readonly cityOf = cityOf;
  private readonly cdr = inject(ChangeDetectorRef);

  readonly saved = signal<Saved>(load());
  readonly base = signal(this.saved().zones[0] ?? localZone());
  readonly live = signal(true);
  /** The instant being shown (follows the clock while live). */
  readonly at = signal(Date.now());

  readonly baseQuery = signal(cityOf(this.base()));
  readonly addQuery = signal('');
  readonly baseOptions = computed(() => searchZones(this.baseQuery() === cityOf(this.base()) ? '' : this.baseQuery(), this.at()));
  readonly addOptions = computed(() => searchZones(this.addQuery(), this.at()).filter(o => !this.saved().zones.includes(o.zone)));

  private readonly baseWall = computed(() => zoned(this.at(), this.base()));
  readonly dateStr = computed(() => { const z = this.baseWall(); return `${z.y}-${pad(z.mo)}-${pad(z.d)}`; });
  readonly timeStr = computed(() => { const z = this.baseWall(); return `${pad(z.h)}:${pad(z.mi)}`; });
  /** Column of the selected hour in the strips (= base-zone hour). */
  readonly selHour = computed(() => this.baseWall().h);

  readonly rows = computed(() => {
    const at = this.at(), base = this.base(), h12 = this.saved().h12;
    const b = this.baseWall();
    const baseOff = offsetMin(at, base);
    const baseDay = Date.UTC(b.y, b.mo - 1, b.d);
    // Instants for each hour of the base day, used by every strip.
    const hours = Array.from({ length: 24 }, (_, h) => fromZoned(b.y, b.mo, b.d, h, 0, base));
    const zs = this.saved().zones.includes(base) ? this.saved().zones : [base, ...this.saved().zones];
    return zs.map(zone => {
      const z = zoned(at, zone);
      const off = offsetMin(at, zone);
      const dd = Math.round((Date.UTC(z.y, z.mo - 1, z.d) - baseDay) / 86400000);
      const delta = off - baseOff;
      return {
        zone,
        city: cityOf(zone),
        abbr: this.zoneName(at, zone, off),
        time: this.clock(z.h, z.mi, h12),
        date: `${DAYS[z.wd]}, ${z.d} ${MONTHS[z.mo - 1]}`,
        dayDiff: dd > 0 ? 'next day' : dd < 0 ? 'previous day' : '',
        diff: zone === base ? 'base' : delta === 0 ? 'same time' : `${this.span(Math.abs(delta))} ${delta > 0 ? 'ahead' : 'behind'}`,
        cells: hours.map(t => {
          const w = zoned(t, zone);
          const kind = w.h >= 9 && w.h < 18 ? 'work' : (w.h >= 7 && w.h < 9) || (w.h >= 18 && w.h < 22) ? 'edge' : 'night';
          const label = w.mi ? `${w.h}:${pad(w.mi)}` : h12 ? `${w.h % 12 || 12}${w.h < 12 ? 'a' : 'p'}` : String(w.h);
          return { kind, label, midnight: w.h === 0, title: `${this.clock(w.h, w.mi, h12)} ${DAYS[w.wd]} ${w.d} ${MONTHS[w.mo - 1]} in ${cityOf(zone)}` };
        }),
      };
    });
  });

  constructor() {
    effect(() => { writeJson(KEY, this.saved()); });
    // Follow the clock while live; re-render only when the minute changes.
    const zone = inject(NgZone);
    zone.runOutsideAngular(() => {
      const id = setInterval(() => {
        if (!this.live() || document.hidden) return;
        const now = Date.now();
        if (Math.floor(now / 60000) !== Math.floor(this.at() / 60000)) { this.at.set(now); this.cdr.detectChanges(); }
      }, 1000);
      inject(DestroyRef).onDestroy(() => clearInterval(id));
    });
    effect(() => { if (this.live()) this.at.set(Date.now()); });
  }

  setBase(zone: string) {
    this.base.set(zone);
    this.baseQuery.set(cityOf(zone));
    if (!this.saved().zones.includes(zone)) this.add(zone, true);
  }

  setDate(v: string) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!m) return;
    const z = this.baseWall();
    this.live.set(false);
    this.at.set(fromZoned(+m[1], +m[2], +m[3], z.h, z.mi, this.base()));
  }

  setTime(v: string) {
    const m = /^(\d{1,2}):(\d{2})/.exec(v);
    if (!m) return;
    const z = this.baseWall();
    this.live.set(false);
    this.at.set(fromZoned(z.y, z.mo, z.d, +m[1], +m[2], this.base()));
  }

  pickHour(h: number) {
    const z = this.baseWall();
    this.live.set(false);
    this.at.set(fromZoned(z.y, z.mo, z.d, h, 0, this.base()));
  }

  add(zone: string, first = false) {
    this.saved.update(s => s.zones.includes(zone) ? s : { ...s, zones: first ? [zone, ...s.zones] : [...s.zones, zone] });
  }

  remove(zone: string) {
    this.saved.update(s => ({ ...s, zones: s.zones.filter(z => z !== zone) }));
    if (zone === this.base()) this.setBase(this.saved().zones[0] ?? localZone());
  }

  setH12(h12: boolean) { this.saved.update(s => ({ ...s, h12 })); }

  private clock(h: number, mi: number, h12: boolean) {
    return h12 ? `${h % 12 || 12}:${pad(mi)} ${h < 12 ? 'AM' : 'PM'}` : `${pad(h)}:${pad(mi)}`;
  }

  /** "IST · UTC+5:30", "GMT", or just "UTC+8" when there is no well-known short name. */
  private zoneName(at: number, zone: string, off: number) {
    const a = abbr(at, zone), o = offsetLabel(off);
    if (!a || a === o) return o;
    return off === 0 ? a : `${a} · ${o}`;
  }

  private span(min: number) {
    const h = Math.floor(min / 60), m = min % 60;
    return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
  }
}
