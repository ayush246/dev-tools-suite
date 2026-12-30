import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { decodeObjectId, findObjectIds, fmtIn, newObjectId, objectIdForDate, wallClockToMs } from './objectid';
import { MongoState } from './mongo-state';
import { injectCopy } from '../../../lib/clipboard.service';
import { relative } from '../../../lib/values';

const ZONES = [
  { id: 'local', label: 'Local', tz: Intl.DateTimeFormat().resolvedOptions().timeZone },
  { id: 'UTC', label: 'UTC', tz: 'UTC' },
] as const;

const MAX = 500;

@Component({
  selector: 'app-mongo-oid-tab',
  imports: [MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './oid-tab.component.scss',
  templateUrl: './oid-tab.component.html',
})
export class OidTabComponent {
  readonly st = inject(MongoState);
  readonly ZONES = ZONES;
  readonly max = MAX;
  readonly sample = '6765a1b2c3d4e5f601234567\nObjectId("676c3e10a1b2c3d4e5f60001")\n{ "$oid": "5f1e2d3c4b5a697887766554" }';
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  readonly from = signal('');
  readonly to = signal('');
  readonly coll = signal('orders');
  readonly newId = () => newObjectId();
  readonly fresh = signal(newObjectId());

  readonly zone = computed(() => ZONES.find(z => z.id === this.st.prefs().zone) ?? ZONES[0]);
  readonly ids = computed(() => findObjectIds(this.st.oidText()));
  readonly decoded = computed(() => {
    const tz = this.zone().tz, now = Date.now();
    return this.ids().slice(0, MAX).map(h => {
      const d = decodeObjectId(h);
      return { hex: h, zoned: fmtIn(d.ms, tz), utc: fmtIn(d.ms, 'UTC'), rel: relative(d.ms, now), counter: d.counter, random: d.random };
    });
  });

  readonly gen = computed(() => {
    if (!this.from()) return null;
    const zone = this.st.prefs().zone;
    const a = wallClockToMs(this.from(), zone);
    const b = this.to() ? wallClockToMs(this.to(), zone) : NaN;
    if (!Number.isFinite(a)) return { error: 'Pick a date and time.' };
    if (Number.isFinite(b) && b <= a) return { error: '“To” must be after “From”.' };
    try {
      const oa = objectIdForDate(a);
      const ob = Number.isFinite(b) ? objectIdForDate(b) : '';
      const c = /^[A-Za-z_$][\w$]*$/.test(this.coll()) ? `db.${this.coll()}` : `db.getCollection(${JSON.stringify(this.coll())})`;
      const iso = (ms: number) => new Date(ms).toISOString();
      const shell = ob
        ? `${c}.find({ _id: { $gte: ObjectId('${oa}'), $lt: ObjectId('${ob}') } })`
        : `${c}.find({ _id: { $gte: ObjectId('${oa}') } })`;
      const java = ob
        ? `Filters.and(Filters.gte("_id", new ObjectId(Date.from(Instant.parse("${iso(a)}")))), Filters.lt("_id", new ObjectId(Date.from(Instant.parse("${iso(b)}")))))`
        : `Filters.gte("_id", new ObjectId(Date.from(Instant.parse("${iso(a)}"))))`;
      const tz = this.zone().label;
      return {
        oid: oa, shell, java,
        explain: `Finds documents created ${ob ? `from ${fmtIn(a, this.zone().tz)} up to (not including) ${fmtIn(b, this.zone().tz)}` : `on or after ${fmtIn(a, this.zone().tz)}`} ${tz} (${iso(a)}${ob ? ' – ' + iso(b) : ''}). Only works for documents whose _id is an auto-generated ObjectId.`,
      };
    } catch (e) { return { error: (e as Error).message }; }
  });

  /** "YYYY-MM-DDTHH:mm:ss" wall clock for now in the chosen zone. */
  private wall(ms: number) { return fmtIn(ms, this.zone().tz).replace(' ', 'T'); }
  setNow() { this.from.set(this.wall(Date.now())); }
  setToday() { this.from.set(this.wall(Date.now()).slice(0, 10) + 'T00:00:00'); }

  async copy(text: string | undefined, id: string) {
    await this.clip.copy(text ?? '', id);
  }
}
