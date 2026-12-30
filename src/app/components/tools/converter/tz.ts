/** Time-zone maths on top of Intl (the browser's own zone database, so DST is handled). */
import { pad2 } from '../../../lib/values';

export interface Zoned { y: number; mo: number; d: number; h: number; mi: number; wd: number }

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function partsFmt(zone: string) {
  let f = fmtCache.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' });
    fmtCache.set(zone, f);
  }
  return f;
}

const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Wall-clock fields of an instant in a zone. */
export function zoned(ms: number, zone: string): Zoned {
  const p: Record<string, string> = {};
  for (const x of partsFmt(zone).formatToParts(ms)) p[x.type] = x.value;
  return { y: +p['year'], mo: +p['month'], d: +p['day'], h: +p['hour'] % 24, mi: +p['minute'], wd: WD[p['weekday']] ?? 0 };
}

/** Offset of the zone from UTC at that instant, in minutes. */
export function offsetMin(ms: number, zone: string): number {
  const z = zoned(ms, zone);
  const asUtc = Date.UTC(z.y, z.mo - 1, z.d, z.h, z.mi);
  return Math.round((asUtc - Math.floor(ms / 60000) * 60000) / 60000);
}

/** The instant when the wall clock in `zone` shows y-mo-d h:mi (handles DST gaps/overlaps sensibly). */
export function fromZoned(y: number, mo: number, d: number, h: number, mi: number, zone: string): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let t = guess - offsetMin(guess, zone) * 60000;
  const o2 = offsetMin(t, zone);
  t = guess - o2 * 60000;
  return t;
}

export function offsetLabel(min: number): string {
  if (min === 0) return 'UTC';
  const sign = min < 0 ? '−' : '+';
  const a = Math.abs(min);
  const h = Math.floor(a / 60), m = a % 60;
  return `UTC${sign}${h}${m ? ':' + pad2(m) : ''}`;
}

/** Short zone name such as IST, GST, EST or BST; '' when the browser only knows "GMT+4". */
export function abbr(ms: number, zone: string): string {
  for (const loc of ['en-US', 'en-IN', 'en-GB']) {
    try {
      const n = new Intl.DateTimeFormat(loc, { timeZone: zone, timeZoneName: 'short' }).formatToParts(ms).find(x => x.type === 'timeZoneName')?.value ?? '';
      if (n && !/^(GMT|UTC)[+-−]/.test(n)) return n;
    } catch { return ''; }
  }
  return '';
}

const LABELS: Record<string, string> = { 'Asia/Kolkata': 'India', 'Etc/UTC': 'UTC', 'Indian/Maldives': 'Maldives', 'Asia/Makassar': 'Bali (Makassar)' };

/** Old names some browsers still report (Chrome says Asia/Calcutta for India). */
const LEGACY: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata', 'Asia/Katmandu': 'Asia/Kathmandu', 'Asia/Saigon': 'Asia/Ho_Chi_Minh', 'Asia/Rangoon': 'Asia/Yangon',
  'Europe/Kiev': 'Europe/Kyiv', 'Asia/Dacca': 'Asia/Dhaka', 'Asia/Thimbu': 'Asia/Thimphu', 'Asia/Ujung_Pandang': 'Asia/Makassar',
  'Atlantic/Faeroe': 'Atlantic/Faroe', 'Pacific/Truk': 'Pacific/Chuuk', 'Pacific/Ponape': 'Pacific/Pohnpei', 'America/Godthab': 'America/Nuuk',
  UTC: 'Etc/UTC', 'Etc/GMT': 'Etc/UTC', GMT: 'Etc/UTC',
};
export const canonical = (z: string) => LEGACY[z] ?? z;

export function cityOf(zone: string): string {
  return LABELS[zone] ?? (zone.split('/').pop() ?? zone).replace(/_/g, ' ');
}

/** Places people type that aren't in IANA names. Key = search word, value = zone. */
export const ALIASES: Record<string, string> = {
  india: 'Asia/Kolkata', mumbai: 'Asia/Kolkata', delhi: 'Asia/Kolkata', 'new delhi': 'Asia/Kolkata', bangalore: 'Asia/Kolkata', bengaluru: 'Asia/Kolkata',
  chennai: 'Asia/Kolkata', hyderabad: 'Asia/Kolkata', goa: 'Asia/Kolkata', pune: 'Asia/Kolkata', jaipur: 'Asia/Kolkata', ist: 'Asia/Kolkata',
  uae: 'Asia/Dubai', 'abu dhabi': 'Asia/Dubai', sharjah: 'Asia/Dubai', oman: 'Asia/Muscat', qatar: 'Asia/Qatar', doha: 'Asia/Qatar',
  'saudi arabia': 'Asia/Riyadh', jeddah: 'Asia/Riyadh', bahrain: 'Asia/Bahrain', kuwait: 'Asia/Kuwait', nepal: 'Asia/Kathmandu',
  'sri lanka': 'Asia/Colombo', maldives: 'Indian/Maldives', male: 'Indian/Maldives', bhutan: 'Asia/Thimphu', bangladesh: 'Asia/Dhaka',
  thailand: 'Asia/Bangkok', phuket: 'Asia/Bangkok', bali: 'Asia/Makassar', indonesia: 'Asia/Jakarta', malaysia: 'Asia/Kuala_Lumpur',
  vietnam: 'Asia/Ho_Chi_Minh', hanoi: 'Asia/Bangkok', philippines: 'Asia/Manila', china: 'Asia/Shanghai', beijing: 'Asia/Shanghai',
  japan: 'Asia/Tokyo', korea: 'Asia/Seoul', 'south korea': 'Asia/Seoul', uk: 'Europe/London', 'united kingdom': 'Europe/London',
  england: 'Europe/London', scotland: 'Europe/London', ireland: 'Europe/Dublin', france: 'Europe/Paris', germany: 'Europe/Berlin',
  frankfurt: 'Europe/Berlin', munich: 'Europe/Berlin', italy: 'Europe/Rome', milan: 'Europe/Rome', spain: 'Europe/Madrid',
  netherlands: 'Europe/Amsterdam', switzerland: 'Europe/Zurich', geneva: 'Europe/Zurich', russia: 'Europe/Moscow', turkey: 'Europe/Istanbul',
  egypt: 'Africa/Cairo', kenya: 'Africa/Nairobi', 'south africa': 'Africa/Johannesburg', 'cape town': 'Africa/Johannesburg',
  usa: 'America/New_York', 'united states': 'America/New_York', 'new york': 'America/New_York', washington: 'America/New_York',
  boston: 'America/New_York', miami: 'America/New_York', 'san francisco': 'America/Los_Angeles', 'los angeles': 'America/Los_Angeles',
  seattle: 'America/Los_Angeles', 'las vegas': 'America/Los_Angeles', dallas: 'America/Chicago', houston: 'America/Chicago',
  canada: 'America/Toronto', vancouver: 'America/Vancouver', mexico: 'America/Mexico_City', brazil: 'America/Sao_Paulo',
  australia: 'Australia/Sydney', 'new zealand': 'Pacific/Auckland', est: 'America/New_York', pst: 'America/Los_Angeles',
  gmt: 'Etc/UTC', utc: 'Etc/UTC', cet: 'Europe/Paris',
};

let allZones: string[] | null = null;
export function zones(): string[] {
  if (!allZones) {
    const s = new Set<string>(((Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? []).map(canonical));
    for (const z of Object.values(ALIASES)) s.add(z);
    s.add('Etc/UTC');
    allZones = [...s].sort();
  }
  return allZones;
}

export function searchZones(q: string, ms: number, limit = 40): { zone: string; label: string; match?: string }[] {
  const t = q.trim().toLowerCase();
  const out: { zone: string; label: string; match?: string; score: number }[] = [];
  const seen = new Set<string>();
  const push = (zone: string, score: number, match?: string) => {
    if (seen.has(zone)) return;
    seen.add(zone);
    out.push({ zone, label: `${cityOf(zone)} · ${offsetLabel(offsetMin(ms, zone))}`, match, score });
  };
  if (!t) { for (const z of ['America/Los_Angeles', 'America/New_York', 'America/Sao_Paulo', 'Europe/London', 'Europe/Paris', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney']) push(z, 0); }
  for (const [k, z] of Object.entries(ALIASES)) if (t && k.startsWith(t)) push(z, k === t ? 0 : 1, k.replace(/\b\w/g, c => c.toUpperCase()));
  for (const z of zones()) {
    const city = z.toLowerCase().replace(/_/g, ' ');
    if (!t) continue;
    if (city.split('/').pop()!.startsWith(t)) push(z, 2);
    else if (city.includes(t)) push(z, 3);
  }
  return out.sort((a, b) => a.score - b.score).slice(0, limit);
}

export const localZone = () => canonical(Intl.DateTimeFormat().resolvedOptions().timeZone || 'Etc/UTC');
