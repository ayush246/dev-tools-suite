/**
 * Review Analyser: groups customer reviews by topic and tells praise from complaints.
 * Word lists, not AI, so it is quick, private and explainable, and it will miss sarcasm.
 * Pure functions, no Angular.
 */
import { Cell, Table, date, num, text } from '../shared/table';

export interface Theme { id: string; label: string; icon: string; re: RegExp }
const w = (s: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${s})(?![\\p{L}\\p{N}])`, 'iu');
export const THEMES: Theme[] = [
  { id: 'staff', label: 'Staff and service', icon: 'support_agent', re: w('staffs?|service|support|reception(?:ist)?s?|front ?desk|manager|housekeep\\w*|team|host|hospitality|behaviou?r|attitude|polite|rude|courteous|helpful|unhelpful|friendly|agents?|representatives?') },
  { id: 'quality', label: 'Quality', icon: 'verified', re: w('quality|material|build|durab\\w*|sturdy|flims\\w*|well[- ]made|broke|broken|breaks?|cracked|torn|tore|defect\\w*|faulty|damaged?|worn|fell apart|stopped working|as described|genuine|fake|original|finish') },
  { id: 'delivery', label: 'Delivery and packaging', icon: 'local_shipping', re: w('deliver\\w*|shipp\\w*|courier|dispatch\\w*|parcels?|packag\\w*|packed|packing|arriv\\w*|tracking|missing item|wrong item') },
  { id: 'value', label: 'Price and value', icon: 'payments', re: w('price\\w*|value|money|expensive|costly|cheap|overpriced|budget|worth|paisa|charges?|charged|bill|billing|tariff|rates?|discount|offer') },
  { id: 'refund', label: 'Returns and refunds', icon: 'assignment_return', re: w('refund\\w*|return(?:ed|ing|s)?|exchange\\w*|replac\\w*|warranty|guarantee|cancel\\w*|money back') },
  { id: 'website', label: 'Website and app', icon: 'devices', re: w('websites?|web ?site|app|online|login|log ?in|sign ?up|account|checkout page|payment page|crash\\w*|interface|navigat\\w*|update') },
  { id: 'ease', label: 'Ease of use', icon: 'touch_app', re: w('easy|easily|simple|intuitive|confusing|complicated|user[- ]friendly|instructions?|manual|set ?up|install\\w*|assembl\\w*|learn') },
  { id: 'size', label: 'Size, fit and look', icon: 'straighten', re: w('siz\\w*|fits?|fitting|fitted|tight|loose|colou?rs?|design|style|looks?|appearance|comfort\\w*|comfy|uncomfortable') },
  { id: 'wait', label: 'Waiting and queues', icon: 'hourglass_top', re: w('wait(?:ed|ing|s)?|queues?|lines?|check(?:ed|ing)?[ -]?(?:in|out)|formalities|appointments?|booking|reservation|response time|on hold') },
  { id: 'food', label: 'Food and drink', icon: 'restaurant', re: w('food|breakfast|meals?|dinner|lunch|restaurant|buffet|tea|coffee|drinks?|menu|dish(?:es)?|portions?|taste\\w*|tasty|delicious|khana|kitchen') },
  { id: 'clean', label: 'Cleanliness', icon: 'cleaning_services', re: w('clean\\w*|unclean|dirty|dirt|dust\\w*|stain\\w*|hygien\\w*|unhygienic|smell\\w*|stink\\w*|odou?r|filthy|mould|mold|cockroach\\w*|insects?|mosquito\\w*|rats?|ganda|saaf|toilets?|wash ?rooms?|bath ?rooms?') },
  { id: 'place', label: 'Place and comfort', icon: 'chair', re: w('rooms?|spacious|cramped|interiors?|furniture|seating|seats?|beds?|view|decor|ambien[ct]e|atmosphere|ac|a/c|air ?con\\w*|cooling|heating|ventilation|noise|noisy|loud|quiet|peaceful|music|building|lifts?|elevators?|wi-? ?fi|internet|hot water|showers?') },
  { id: 'location', label: 'Location and parking', icon: 'location_on', re: w('location|located|metro|station|airport|market|nearby|close to|walking distance|area|neighbou?rhood|surroundings|parking|branch') },
  { id: 'safety', label: 'Safety and trust', icon: 'shield', re: w('safe|safety|unsafe|secure|security|theft|stolen|scam|fraud|trust\\w*|honest|dishonest|privacy') },
];

const GOOD = new Set('good great excellent amazing sturdy durable genuine reliable intuitive simple responsive honest seamless flawless awesome nice best love loved lovely perfect clean comfortable comfy cozy cosy friendly helpful polite courteous delicious tasty spacious wonderful fantastic superb pleasant quiet peaceful convenient beautiful smooth quick fast prompt safe secure recommend recommended happy satisfied neat tidy fresh hygienic warm welcoming impressive outstanding enjoyed enjoy worth affordable reasonable easy modern stylish professional kind spotless accommodating attentive central decent fine superior badhiya accha achha acha mast saaf'.split(' '));
const BAD = new Set('bad defective faulty damaged flimsy cracked torn confusing complicated misleading fake scam fraud useless crashes crashed poor worst terrible horrible awful pathetic dirty rude slow noisy loud smelly smell stink stinks stinking stained stains stain broken old outdated small tiny cramped uncomfortable cold expensive overpriced costly unhygienic unclean unhelpful unprofessional disappointed disappointing disappointment leaking leak leakage leaked cockroach cockroaches insects bugs mosquito mosquitoes ants rats filthy dusty dust mould mold issue issues problem problems complaint complained complain waste worse unsafe hard stale tasteless late delay delayed waited waiting ignored refused cheated fraud careless arrogant lacking missing dull damp torn weak patchy faulty rusty avoid never regret annoying disturbing disturbed bekar bakwas ganda kharab'.split(' '));
const NOT = new Set("not no never isn't wasn't aren't weren't don't didn't doesn't can't couldn't won't wouldn't hardly without nahi nahin isnt wasnt dont didnt doesnt cant couldnt wont wouldnt".split(' '));
const FLAT_GOOD = /\b(?:no|not any|without(?: any)?|zero|never (?:had|faced) (?:a|any)) (?:single )?(?:issues?|problems?|complaints?|complain|noise|smell|hassles?|disturbance)\b|\bnot (?:at all )?bad\b|\bnothing to complain\b|\bwell[- ](?:maintained|kept|located|connected|trained|equipped)\b|\bvalue for money\b|\bhome away\b|\bwill (?:definitely |surely )?(?:come|visit|stay|return)\b|\b(?:close|near) to\b/gi;
const FLAT_BAD = /\b(?:not|never|wasn'?t|isn'?t|doesn'?t|didn'?t|stopped|stops) (?:\w+ )?(?:work(?:ing|s)?|cool(?:ing)?|respond\w*|function\w*|available|provided|cleaned|changed|replaced)\b|\bno (?:hot |running )?(?:water|response|lift|parking|power|electricity|window|towels?|toiletries|wi-?fi|one|proper|signal|network)\b|\b(?:can|could|should|needs?|has) (?:\w+ )?(?:be|to be|to) (?:\w+ )?(?:better|improved?|improvement)\b|\bneeds? (?:improvement|attention|repair|maintenance|renovation)\b|\bkept (?:us |me )?waiting\b|\bhad to (?:wait|ask|call|complain|request)\b|\bwaste of money\b|\bpower ?cuts?\b|\bout of order\b|\bbelow average\b|\brun ?down\b/gi;

/** Above zero is praise, below zero a complaint. */
export function tone(clause: string): number {
  let s = clause.toLowerCase().replace(/[’`]/g, "'"), score = 0;
  s = s.replace(FLAT_GOOD, () => { score += 1; return ' , '; }).replace(FLAT_BAD, () => { score -= 1.5; return ' , '; });
  const words = s.match(/[\p{L}\p{M}']+|,/gu) ?? [];
  words.forEach((x, i) => {
    const v = GOOD.has(x) ? 1 : BAD.has(x) ? -1 : 0;
    if (!v || NOT.has(x)) { if (x === 'never' && !words.slice(i + 1, i + 4).some(y => GOOD.has(y) || BAD.has(y))) score -= 0.5; return; }
    // "not very clean" turns praise into a complaint; "not rude" does the reverse.
    let flip = false;
    for (let k = i - 1; k >= Math.max(0, i - 3) && words[k] !== ','; k--) if (NOT.has(words[k])) { flip = true; break; }
    score += flip ? -v : v;
  });
  return score;
}

const clauses = (t: string) => t.split(/[.!?;\n।]+|\s-\s|,?\s+(?:but|however|although|though|except|lekin|magar)\s+/iu).map(s => s.trim()).filter(s => /\p{L}{2}/u.test(s));

export interface Columns { text: number; good: number; bad: number; rating: number; date: number; group: number }
export interface Mention { theme: string; tone: 1 | -1 | 0; quote: string }
export interface Review { row: number; text: string; rating: number | null; month: string; date: string; group: string; mentions: Mention[]; feel: 1 | -1 | 0 }
export interface ThemeStat { theme: Theme; good: number; bad: number; total: number; quotes: { good: string[]; bad: string[] } }
export interface Report { reviews: Review[]; average: number | null; good: number; bad: number; mixed: number; themes: ThemeStat[]; months: { month: string; average: number | null; count: number; bad: number }[]; phrases: { text: string; n: number }[]; groups: string[]; scale: number }

export function guessColumns(t: Table): Columns {
  const find = (re: RegExp, type?: string) => t.heads.findIndex((h, c) => re.test(h.toLowerCase()) && (!type || t.types[c] === type));
  const good = find(/positive|liked|pros\b|what.*good/), bad = find(/negative|disliked|cons\b|what.*(bad|improve)/);
  const len = t.heads.map((_, c) => (t.types[c] === 'text' ? t.rows.slice(0, 300).reduce((n, r) => n + text(r[c]).length, 0) : 0));
  let body = len.map((n, c) => ({ n: n * (/review|comment|feedback|text|content/i.test(t.heads[c]) ? 3 : 1) * (/reply|response|title|url|link/i.test(t.heads[c]) ? 0.1 : 1), c })).sort((x, y) => y.n - x.n)[0]?.c ?? -1;
  if (good >= 0 && bad >= 0) body = -1;
  return { text: body, good: bad >= 0 ? good : -1, bad: good >= 0 ? bad : -1, rating: find(/rating|score|stars?/, 'number'), date: t.types.indexOf('date'), group: t.heads.findIndex((h, c) => /product|item|store|shop|hotel|property|branch|outlet|location|source|platform|channel|site/i.test(h) && c !== body && t.types[c] === 'text') };
}

export function analyse(t: Table, c: Columns): Report {
  const at = (r: Cell[], i: number) => (i < 0 ? '' : text(r[i]));
  const raw = t.rows.map(r => { const n = c.rating < 0 ? null : num(r[c.rating]); return n == null || Number.isNaN(n) ? null : n; });
  const max = raw.reduce<number>((m, n) => Math.max(m, n ?? 0), 0), scale = max <= 5 ? 5 : max <= 10 ? 10 : 100;
  const reviews: Review[] = [];
  t.rows.forEach((r, i) => {
    const parts: { s: string; lean: 1 | -1 | 0 }[] = [];
    for (const [col, lean] of [[c.text, 0], [c.good, 1], [c.bad, -1]] as const) {
      const s = at(r, col);
      if (!/^(na|n\/a|nil|none|nothing|no|-+|\.+)$/i.test(s)) for (const x of clauses(s)) parts.push({ s: x, lean });
    }
    const rating = raw[i] == null ? null : (raw[i]! / scale) * 5;
    if (!parts.length && rating == null) return;
    const d = c.date < 0 ? '' : date(r[c.date]) ?? '';
    const lean = rating == null ? 0 : rating >= 4 ? 1 : rating <= 2.5 ? -1 : 0;
    const mentions = new Map<string, Mention>();
    let sum = 0;
    for (const p of parts) {
      let v = tone(p.s);
      if (p.lean) v = p.lean * Math.max(0.5, v * p.lean);
      else if (!v && parts.length === 1) v = lean * 0.5;
      sum += v;
      const s = v > 0 ? 1 : v < 0 ? -1 : 0;
      for (const th of THEMES) if (th.re.test(p.s)) {
        const old = mentions.get(th.id);
        // One review counts once per topic; a complaint outranks praise.
        if (!old || s === -1 && old.tone !== -1 || s && !old.tone) mentions.set(th.id, { theme: th.id, tone: s, quote: p.s });
      }
    }
    reviews.push({ row: t.rowNo[i], text: [at(r, c.text), at(r, c.good), at(r, c.bad)].filter(Boolean).join('\n'), rating, month: d.slice(0, 7), date: d, group: at(r, c.group), mentions: [...mentions.values()], feel: rating != null ? lean as 1 | -1 | 0 : sum > 0 ? 1 : sum < 0 ? -1 : 0 });
  });
  return { ...summarise(reviews), scale };
}

const avg = (l: Review[]) => { const r = l.filter(x => x.rating != null); return r.length ? r.reduce((s, x) => s + x.rating!, 0) / r.length : null; };
const DULL = new Set('the a an and or of to in on at for with was were is are be been very too so it its this that we i my our us me they them their he she you your had have has not no as from by also just only there here which when what all any some one two did do does after before even more most much really but if then than will would could should get got'.split(' '));

export function summarise(reviews: Review[]): Omit<Report, 'scale'> {
  const themes = THEMES.map((theme): ThemeStat => {
    const m = reviews.flatMap(r => r.mentions.filter(x => x.theme === theme.id));
    const pick = (s: number) => m.filter(x => x.tone === s).map(x => x.quote).sort((a, b) => Math.abs(a.length - 70) - Math.abs(b.length - 70)).filter((q, i, l) => l.indexOf(q) === i).slice(0, 8);
    return { theme, good: m.filter(x => x.tone === 1).length, bad: m.filter(x => x.tone === -1).length, total: m.length, quotes: { good: pick(1), bad: pick(-1) } };
  }).filter(s => s.total).sort((a, b) => b.bad - a.bad || b.total - a.total);
  const by = new Map<string, Review[]>();
  for (const r of reviews) if (r.month) (by.get(r.month) ?? by.set(r.month, []).get(r.month)!).push(r);
  const pairs = new Map<string, number>();
  for (const r of reviews) {
    const seen = new Set<string>();
    for (const m of new Set(r.mentions.filter(x => x.tone === -1).map(x => x.quote))) {
      const ws = m.toLowerCase().match(/[\p{L}\p{M}']+/gu) ?? [];
      for (let i = 1; i < ws.length; i++) if (ws[i].length > 2 && ws[i - 1].length > 1 && !DULL.has(ws[i]) && (!DULL.has(ws[i - 1]) || ws[i - 1] === 'not' || ws[i - 1] === 'no')) seen.add(ws[i - 1] + ' ' + ws[i]);
    }
    for (const p of seen) pairs.set(p, (pairs.get(p) ?? 0) + 1);
  }
  return {
    reviews, average: avg(reviews), good: reviews.filter(r => r.feel === 1).length, bad: reviews.filter(r => r.feel === -1).length, mixed: reviews.filter(r => !r.feel).length, themes,
    months: [...by].sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, l]) => ({ month, average: avg(l), count: l.length, bad: l.filter(r => r.feel === -1).length })),
    phrases: [...pairs].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([text, n]) => ({ text, n })), groups: [...new Set(reviews.map(r => r.group).filter(Boolean))].sort(),
  };
}

export function example(): Cell[][] {
  const T: [string, number, string][] = [
    ['Great quality and the delivery was quick. Very happy.', 5, '2026-09-04'], ['The mug looks lovely. But the parcel arrived two days late.', 3, '2026-09-11'],
    ['Support kept me waiting and nobody could help with my refund.', 2, '2026-09-18'], ['Excellent service, easy to set up and very comfortable.', 5, '2026-09-25'],
    ['The lamp stopped working after a week. Had to call three times.', 2, '2026-10-03'], ['Good value for money. A bit small but well made.', 4, '2026-10-09'],
    ['Delivery was late and the box was damaged.', 1, '2026-10-15'], ['Staff were polite and quick to replace the wrong item!', 5, '2026-10-21'],
    ['Returns took too long, waited 40 minutes on the phone.', 2, '2026-10-28'], ['Lovely backpack. No complaints at all, will visit again.', 5, '2026-11-02'],
    ['The app was slow. Checkout page crashed twice.', 2, '2026-11-08'], ['Sturdy, simple design with a nice finish.', 5, '2026-11-13'],
    ['Good colours, but the instructions were confusing.', 3, '2026-11-19'], ['Helpful team in the store, and it feels safe to pay online.', 5, '2026-11-24'],
    ['Delivery was late again, tracking did not work.', 2, '2026-11-27'], ['Not good quality, the strap was torn.', 1, '2026-11-29'],
  ];
  return [['Store', 'Date', 'Rating', 'Review'], ...T.map(([t, r, d], i): Cell[] => [i % 2 ? 'South Store' : 'Online Store', d, r, t])];
}
