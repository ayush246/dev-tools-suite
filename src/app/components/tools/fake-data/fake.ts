/**
 * Fake data engine. Pure functions (no Angular, no DOM) so they run under Node for tests.
 * The same seed gives the same rows, and asking for more rows only adds to the end,
 * so the preview always matches the top of the downloaded file.
 */
import { Rand, rng } from '../data-masker/replace';
import { setOwn } from '../../../lib/safe-keys';
import { LOCALE } from '../../../lib/locale';

export type Country = 'IN' | 'US' | 'GB';
export const COUNTRIES: { id: Country; label: string }[] = [{ id: 'US', label: 'United States' }, { id: 'GB', label: 'United Kingdom' }, { id: 'IN', label: 'India' }];

/** The bits of faker we use, for one country. */
export interface Names {
  seed(n: number): void;
  first(sex: 'male' | 'female'): string;
  last(): string;
  street(): string;
  company(): string;
  job(): string;
  sentence(): string;
}

export type Value = string | number | boolean | null;

/** What a field type can be adjusted with. */
export type OptionKind = 'range' | 'days' | 'list' | 'text' | 'prefix';
/** `label` is what people see and the heading in Excel; `name` is the code-style name in JSON and SQL. */
export interface FieldType { id: string; label: string; group: string; name: string; option?: OptionKind; a?: string; b?: string }

const t = (group: string, id: string, label: string, name: string, option?: OptionKind, a?: string, b?: string): FieldType => ({ group, id, label, name, option, a, b });
/** a and b are the starting options. */
export const TYPES: FieldType[] = [
  t('Person', 'fullName', 'Full name', 'name'), t('Person', 'firstName', 'First name', 'first_name'), t('Person', 'lastName', 'Last name', 'last_name'),
  t('Person', 'gender', 'Gender', 'gender'), t('Person', 'email', 'Email', 'email'), t('Person', 'phone', 'Phone', 'phone'),
  t('Person', 'age', 'Age', 'age', 'range', '18', '75'), t('Person', 'username', 'Username', 'username'),
  t('Address', 'street', 'Street address', 'address'), t('Address', 'city', 'City', 'city'), t('Address', 'state', 'State', 'state'),
  t('Address', 'postcode', 'Postal code', 'postcode'), t('Address', 'country', 'Country', 'country'),
  t('Orders', 'orderId', 'Order ID', 'order_id', 'prefix', 'ORD-'), t('Orders', 'orderDate', 'Order date', 'order_date', 'days', '-60', '0'), t('Orders', 'deliveryDate', 'Delivery date', 'delivery_date'),
  t('Orders', 'product', 'Product', 'product', 'list', 'Coffee mug, Desk lamp, Backpack, Headphones, Notebook, Water bottle, T-shirt, Phone case'), t('Orders', 'quantity', 'Quantity', 'quantity'),
  t('Orders', 'rate', 'Price each', 'unit_price', 'range', '5', '250'), t('Orders', 'total', 'Total price', 'total'),
  t('Orders', 'status', 'Order status', 'status', 'list', 'Pending, Shipped, Delivered, Cancelled, Returned'),
  t('Orders', 'source', 'Ordered through', 'source', 'list', 'Website, App, Phone, Store, Marketplace'),
  t('Work', 'company', 'Company', 'company'), t('Work', 'job', 'Job title', 'job_title'), t('Work', 'employeeId', 'Employee ID', 'employee_id', 'prefix', 'EMP'),
  t('Work', 'department', 'Department', 'department', 'list', 'Sales, Marketing, Engineering, Support, Finance, HR'),
  t('Numbers, dates and more', 'row', 'Row number', 'id'), t('Numbers, dates and more', 'uuid', 'Unique code (UUID)', 'uuid'), t('Numbers, dates and more', 'number', 'Whole number', 'number', 'range', '1', '100'),
  t('Numbers, dates and more', 'decimal', 'Decimal number', 'amount', 'range', '1', '1000'), t('Numbers, dates and more', 'bool', 'Yes or No', 'active'),
  t('Numbers, dates and more', 'date', 'Date', 'date', 'days', '-365', '0'), t('Numbers, dates and more', 'datetime', 'Date and time', 'created_at', 'days', '-30', '0'),
  t('Numbers, dates and more', 'list', 'My own list', 'choice', 'list', 'Red, Green, Blue'), t('Numbers, dates and more', 'text', 'Same text in every row', 'note', 'text', 'Test'),
  t('Numbers, dates and more', 'sentence', 'Filler sentence', 'comment'), t('Numbers, dates and more', 'ip', 'IP address', 'ip'), t('Numbers, dates and more', 'url', 'Web address', 'url'),
];
export const TYPE = new Map(TYPES.map(x => [x.id, x]));
export const GROUPS = [...new Set(TYPES.map(x => x.group))];

/** `name` is empty until someone renames the column. */
export interface Field { id: number; name: string; type: string; a: string; b: string; /** Percent of rows left empty. */ blank: number }

export const PRESETS: { id: string; label: string; icon: string; about: string; table: string; types: string[] }[] = [
  { id: 'people', label: 'People', icon: 'person', about: 'Names, emails, phones, cities', table: 'customers', types: ['row', 'firstName', 'lastName', 'gender', 'email', 'phone', 'city', 'state', 'country'] },
  { id: 'orders', label: 'Orders', icon: 'shopping_bag', about: 'Products, prices, status', table: 'orders', types: ['orderId', 'fullName', 'email', 'orderDate', 'deliveryDate', 'product', 'quantity', 'rate', 'total', 'status'] },
  { id: 'staff', label: 'Staff', icon: 'badge', about: 'Employees, departments, jobs', table: 'staff', types: ['employeeId', 'fullName', 'email', 'phone', 'department', 'job'] },
  { id: 'users', label: 'App users', icon: 'account_circle', about: 'Logins and sign-up dates', table: 'users', types: ['uuid', 'username', 'email', 'bool', 'datetime'] },
];

export const ICONS: Record<string, string> = {
  fullName: 'person', firstName: 'person', lastName: 'person', gender: 'wc', email: 'mail', phone: 'call', age: 'cake', username: 'alternate_email',
  street: 'home', city: 'location_city', state: 'map', postcode: 'pin_drop', country: 'public',
  orderId: 'receipt_long', orderDate: 'shopping_cart', deliveryDate: 'local_shipping', product: 'inventory_2', quantity: 'numbers', rate: 'sell', total: 'payments', status: 'task_alt', source: 'storefront',
  company: 'apartment', job: 'work', employeeId: 'badge', department: 'groups',
  row: 'format_list_numbered', uuid: 'fingerprint', number: 'tag', decimal: 'percent', bool: 'toggle_on', date: 'calendar_today', datetime: 'schedule', list: 'checklist', text: 'title', sentence: 'notes', ip: 'lan', url: 'link',
};

/** Date ranges in words, as days from today. */
export const PERIODS: { label: string; a: string; b: string }[] = [
  { label: 'Last 30 days', a: '-30', b: '0' }, { label: 'Last 12 months', a: '-365', b: '0' }, { label: 'Next 30 days', a: '0', b: '30' },
  { label: 'Next 12 months', a: '0', b: '365' }, { label: 'Last month and next 2 months', a: '-30', b: '60' },
];

export function makeField(type: string, id: number): Field {
  const d = TYPE.get(type)!;
  return { id, name: '', type, a: d.a ?? '', b: d.b ?? '', blank: 0 };
}

/** Headings for people ("First name") or for code ("first_name"). Names someone typed are kept as they are. */
export function columnNames(fields: Field[], style: 'plain' | 'code'): string[] {
  const used = new Set(fields.map(f => f.name.trim().toLowerCase()).filter(Boolean));
  return fields.map(f => {
    if (f.name.trim()) return f.name.trim();
    const d = TYPE.get(f.type)!, base = style === 'code' ? d.name : d.label;
    let n = base;
    for (let i = 2; used.has(n.toLowerCase()); i++) n = style === 'code' ? `${base}_${i}` : `${base} ${i}`;
    used.add(n.toLowerCase());
    return n;
  });
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A value as people write it: 25 Feb 2027, 12,500, Yes. */
export function display(type: string, v: Value): string {
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (type === 'rate' || type === 'total' || type === 'decimal') return Number(v).toLocaleString(LOCALE);
  const m = /^(orderDate|deliveryDate|date|datetime)$/.test(type) && String(v).match(/^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d:\d\d))?/);
  return m ? `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}${m[4] ? ', ' + m[4] : ''}` : String(v);
}

/** Excel cell: dates become real dates, so they sort and filter as dates. */
export function excelCell(type: string, v: Value): { t: 'n' | 's'; v: string | number; z?: string } | null {
  if (v === null) return null;
  if (typeof v === 'boolean') return { t: 's', v: v ? 'Yes' : 'No' };
  if (typeof v === 'number') return type === 'rate' || type === 'total' || type === 'decimal' ? { t: 'n', v, z: Number.isInteger(v) ? '#,##0' : '#,##0.00' } : { t: 'n', v };
  if (/^(orderDate|deliveryDate|date|datetime)$/.test(type)) return { t: 'n', v: Date.parse(v) / DAY + 25569, z: type === 'datetime' ? 'dd mmm yyyy hh:mm' : 'dd mmm yyyy' };
  return { t: 's', v };
}

// Cities with their own state and postcode area, so an address makes sense.
const PLACES: Record<Country, [string, string, string][]> = {
  IN: [['Bengaluru', 'Karnataka', '560'], ['Mumbai', 'Maharashtra', '400'], ['Pune', 'Maharashtra', '411'], ['New Delhi', 'Delhi', '110'], ['Chennai', 'Tamil Nadu', '600'], ['Hyderabad', 'Telangana', '500'],
    ['Kolkata', 'West Bengal', '700'], ['Ahmedabad', 'Gujarat', '380'], ['Jaipur', 'Rajasthan', '302'], ['Lucknow', 'Uttar Pradesh', '226'], ['Kochi', 'Kerala', '682'], ['Panaji', 'Goa', '403'], ['Gurugram', 'Haryana', '122'], ['Bhopal', 'Madhya Pradesh', '462']],
  US: [['New York', 'New York', '100'], ['Los Angeles', 'California', '900'], ['Chicago', 'Illinois', '606'], ['Houston', 'Texas', '770'], ['Phoenix', 'Arizona', '850'], ['Seattle', 'Washington', '981'], ['Denver', 'Colorado', '802'], ['Miami', 'Florida', '331'], ['Boston', 'Massachusetts', '021'], ['Atlanta', 'Georgia', '303']],
  GB: [['London', 'England', 'SW'], ['Manchester', 'England', 'M'], ['Birmingham', 'England', 'B'], ['Leeds', 'England', 'LS'], ['Bristol', 'England', 'BS'], ['Edinburgh', 'Scotland', 'EH'], ['Glasgow', 'Scotland', 'G'], ['Cardiff', 'Wales', 'CF'], ['Belfast', 'Northern Ireland', 'BT']],
};

const DAY = 86_400_000;
const int = (r: Rand, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const digits = (r: Rand, n: number) => Array.from({ length: n }, () => int(r, 0, 9)).join('');
const slug = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '');
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const listOf = (s: string) => s.split(/[,\n]/).map(x => x.trim()).filter(Boolean);

/** The two ends of a range in the right order, whatever was typed. */
function range(f: Field): [number, number] {
  const d = TYPE.get(f.type)!;
  const num = (v: string, or: string | undefined) => (v.trim() !== '' && Number.isFinite(+v) ? +v : +(or ?? 0));
  const a = num(f.a, d.a), b = num(f.b, d.b);
  return a <= b ? [a, b] : [b, a];
}

/** Statuses that can't be true for these dates: nothing is delivered before its delivery date. */
function fits(status: string, ordered: number, delivery: number, today: number): boolean {
  const s = status.toLowerCase().replace(/[^a-z]/g, '');
  if (ordered > today) return !/^(shipped|delivered|returned|completed)$/.test(s);
  if (delivery < today) return !/^(pending|processing|shipped)$/.test(s);
  return !/^(delivered|returned|completed)$/.test(s);
}

export interface Options { country: Country; seed: number; today: number }

export function generate(fields: Field[], count: number, o: Options, names: Names): Value[][] {
  const r = rng(o.seed);
  names.seed(o.seed);
  const today = Math.floor(o.today / DAY) * DAY;
  // Dates and rates that other fields depend on come from the matching field's own options.
  const find = (type: string) => fields.find(f => f.type === type) ?? makeField(type, 0);
  const [inLo, inHi] = range(find('orderDate')), [rateLo, rateHi] = range(find('rate'));
  const lists = new Map(fields.filter(f => TYPE.get(f.type)?.option === 'list').map(f => [f.id, listOf(f.a)]));
  const logins = new Set<string>();
  const out: Value[][] = [];

  for (let i = 0; i < count; i++) {
    const female = r() < 0.5;
    const first = names.first(female ? 'female' : 'male'), last = names.last();
    const [city, state, area] = PLACES[o.country][int(r, 0, PLACES[o.country].length - 1)];
    const base = [slug(first), slug(last)].filter(Boolean).join('.') || 'user';
    let login = base;
    for (let n = 2; logins.has(login); n++) login = base + n;
    logins.add(login);
    const ordered = today + int(r, Math.round(inLo), Math.round(inHi)) * DAY;
    const delivery = ordered + int(r, 1, 7) * DAY, quantity = Math.min(int(r, 1, 6), int(r, 1, 6));
    const step = rateHi - rateLo >= 1000 ? 50 : 1;
    const rate = Math.min(rateHi, rateLo + int(r, 0, Math.floor((rateHi - rateLo) / step)) * step);

    out.push(fields.map((f): Value => {
      const empty = f.blank > 0 && r() * 100 < f.blank;
      const v = value(f);
      return empty ? null : v;
    }));

    function value(f: Field): Value {
      switch (f.type) {
        case 'fullName': return `${first} ${last}`;
        case 'firstName': return first;
        case 'lastName': return last;
        case 'gender': return female ? 'Female' : 'Male';
        // example.com is reserved for testing: mail to it never reaches anyone.
        case 'email': return `${login}@example.com`;
        case 'username': return login;
        // US 555-01xx and UK 07700 900xxx are reserved for fiction. India has no such range.
        case 'phone': return o.country === 'US' ? `+1 ${int(r, 2, 9)}${digits(r, 2)}-555-01${digits(r, 2)}` : o.country === 'GB' ? `+44 7700 900${digits(r, 3)}` : `+91 ${int(r, 6, 9)}${digits(r, 9)}`;
        case 'street': return names.street();
        case 'city': return city;
        case 'state': return state;
        case 'postcode': return o.country === 'GB' ? `${area}${int(r, 1, 9)} ${int(r, 1, 9)}${'ABDEFGHJLN'[int(r, 0, 9)]}${'PQRSTUWXYZ'[int(r, 0, 9)]}` : o.country === 'US' ? area + digits(r, 2) : `${area}0${digits(r, 2)}`;
        case 'country': return COUNTRIES.find(c => c.id === o.country)!.label;
        case 'orderId': case 'employeeId': return f.a + String((f.type === 'orderId' ? 100_000 : 1000) + i + 1);
        case 'orderDate': return isoDay(ordered);
        case 'deliveryDate': return isoDay(delivery);
        case 'quantity': return quantity;
        case 'rate': return rate;
        case 'total': return Math.round(rate * quantity * 100) / 100;
        case 'company': return names.company();
        case 'job': return names.job();
        case 'row': return i + 1;
        case 'uuid': return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => (c === 'x' ? int(r, 0, 15) : int(r, 8, 11)).toString(16));
        case 'number': case 'age': { const [a, b] = range(f); return int(r, Math.ceil(a), Math.max(Math.ceil(a), Math.floor(b))); }
        case 'decimal': { const [a, b] = range(f); return Math.round((a + r() * (b - a)) * 100) / 100; }
        case 'bool': return r() < 0.5;
        case 'date': { const [a, b] = range(f); return isoDay(today + int(r, Math.round(a), Math.round(b)) * DAY); }
        case 'datetime': { const [a, b] = range(f); return new Date(today + int(r, Math.round(a), Math.round(b)) * DAY + int(r, 0, 86_399) * 1000).toISOString().replace('.000', ''); }
        case 'status': {
          const all = lists.get(f.id) ?? [], ok = all.filter(s => fits(s, ordered, delivery, today)), l = ok.length ? ok : all;
          return l.length ? l[int(r, 0, l.length - 1)] : null;
        }
        case 'text': return f.a;
        case 'sentence': return names.sentence();
        // 203.0.113.x is reserved for examples.
        case 'ip': return `203.0.113.${int(r, 1, 254)}`;
        case 'url': return `https://www.example.com/${slug(first)}-${int(r, 100, 999)}`;
        default: { const l = lists.get(f.id); return l?.length ? l[int(r, 0, l.length - 1)] : null; }
      }
    }
  }
  return out;
}

// ── Files ───────────────────────────────────────────────────────────────────

export function toCsv(names: string[], rows: Value[][], sep = ','): string {
  const q = (v: Value) => { const s = v === null ? '' : String(v); return s.includes(sep) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [names, ...rows].map(r => r.map(q).join(sep)).join('\r\n');
}

export function toJson(names: string[], rows: Value[][]): string {
  return JSON.stringify(rows.map(r => { const o = {}; names.forEach((n, i) => setOwn(o, n, r[i])); return o; }), null, 2);
}

/**
 * INSERT statements, 500 rows each. True/false is written as '1'/'0' in quotes, which MySQL, PostgreSQL,
 * SQL Server and SQLite all accept for their own yes/no column type.
 */
export function toSql(table: string, names: string[], rows: Value[][]): string {
  const id = (s: string) => (/^[a-z_][a-z0-9_]*$/i.test(s) ? s : `"${s.replace(/"/g, '""')}"`);
  const v = (x: Value) => (x === null ? 'NULL' : typeof x === 'string' ? `'${x.replace(/'/g, "''")}'` : typeof x === 'boolean' ? (x ? "'1'" : "'0'") : String(x));
  const out: string[] = [];
  for (let i = 0; i < rows.length; i += 500)
    out.push(`INSERT INTO ${id(table.trim() || 'test_data')} (${names.map(id).join(', ')}) VALUES\n` + rows.slice(i, i + 500).map(r => `  (${r.map(v).join(', ')})`).join(',\n') + ';');
  return out.join('\n\n');
}

/** Two columns with the same name would overwrite each other. Only names someone typed can clash. */
export function nameProblem(fields: Field[]): string {
  const seen = new Set<string>();
  for (const f of fields) {
    const n = f.name.trim().toLowerCase();
    if (n && seen.has(n)) return `Two columns are called "${f.name.trim()}". Please rename one.`;
    seen.add(n);
  }
  return '';
}

/** Kinds of column that had another name in older versions, so saved lists still open. */
const RENAMED: Record<string, string> = { bookingId: 'orderId', checkIn: 'orderDate', checkOut: 'deliveryDate', nights: 'quantity', guests: 'quantity', roomNumber: 'number', roomType: 'product' };

export interface Saved { fields: Field[]; country: Country; rows: number; seed: number; table: string }
/** Anything read back from the browser's storage, checked, or null. */
export function clean(x: unknown): Saved | null {
  const s = x as Partial<Saved> | null;
  if (!s || !Array.isArray(s.fields)) return null;
  const fields = s.fields.filter(Boolean).map(f => ({ ...f, type: Object.hasOwn(RENAMED, f.type) ? RENAMED[f.type] : f.type })).filter(f => TYPE.has(f.type)).slice(0, 60).map((f, i) => ({ id: i + 1, name: String(f.name ?? ''), type: f.type, a: String(f.a ?? ''), b: String(f.b ?? ''), blank: Math.min(100, Math.max(0, +f.blank || 0)) }));
  if (!fields.length) return null;
  return { fields, country: COUNTRIES.some(c => c.id === s.country) ? s.country! : 'US', rows: rowCount(s.rows), seed: Math.max(1, Math.floor(+s.seed!) || 1), table: String(s.table ?? 'test_data') };
}
export const MAX_ROWS = 10_000;
export const rowCount = (v: unknown) => Math.min(MAX_ROWS, Math.max(1, Math.floor(Number(v)) || 1));
