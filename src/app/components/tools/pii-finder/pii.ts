/**
 * Personal data detectors for the Personal Data Finder. Pure functions (no Angular, no DOM)
 * so they run under Node for tests. Checksums are shared with the Data Masker.
 */
import { Claimed } from '../../../lib/spans';
import { PATTERNS, gstinCheck, ibanValid, luhnValid, verhoeffValid } from '../data-masker/detectors';

export type PiiType =
  | 'card' | 'cvv' | 'natid' | 'aadhaar' | 'passport' | 'account' | 'pan' | 'voter' | 'dl'
  | 'phone' | 'email' | 'upi' | 'dob' | 'ifsc' | 'gstin' | 'ip';

export type Risk = 'high' | 'medium' | 'low';

export interface PiiTypeInfo {
  id: PiiType;
  label: string;
  /** Singular, for "1 card number". */
  one: string;
  risk: Risk;
  /** Why it matters and what to do, in plain words. */
  advice: string;
}

export const PII_TYPES: PiiTypeInfo[] = [
  { id: 'card', label: 'Card numbers', one: 'card number', risk: 'high',
    advice: 'Card numbers must never be kept in spreadsheets, documents or email (PCI DSS). Delete them, or keep only the last 4 digits.' },
  { id: 'cvv', label: 'Card security codes (CVV)', one: 'card security code', risk: 'high',
    advice: 'The 3–4 digit code on a card must never be stored anywhere, even for a moment after payment. Delete it.' },
  { id: 'natid', label: 'National ID numbers', one: 'national ID number', risk: 'high',
    advice: 'Social Security, National Insurance and similar numbers let someone steal an identity. Keep them only where the law requires it, and mask all but the last 4 characters.' },
  { id: 'passport', label: 'Passport numbers', one: 'passport number', risk: 'high',
    advice: 'Keep passport numbers only where needed (e.g. to check someone\'s identity) and only for as long as required.' },
  { id: 'account', label: 'Bank account numbers', one: 'bank account number', risk: 'high',
    advice: 'Bank details let people commit fraud. Share them only through approved channels and mask them elsewhere.' },
  { id: 'dl', label: 'Driving licences', one: 'driving licence', risk: 'medium',
    advice: 'Driving licence numbers identify a person. Keep them only if you collected them as ID proof.' },
  { id: 'dob', label: 'Dates of birth', one: 'date of birth', risk: 'medium',
    advice: 'Dates of birth help identity thieves. Remove them when they are not needed for the task.' },
  { id: 'phone', label: 'Phone numbers', one: 'phone number', risk: 'medium',
    advice: 'Phone numbers are personal data. Share them only with people who need them.' },
  { id: 'email', label: 'Email addresses', one: 'email address', risk: 'medium',
    advice: 'Email addresses are personal data. Don\'t share customer or staff lists without a reason.' },
  { id: 'ip', label: 'IP addresses', one: 'IP address', risk: 'low',
    advice: 'IP addresses can identify a person\'s device or location. Remove them before sharing logs with others.' },
  // Formats that only one country uses.
  { id: 'aadhaar', label: 'Aadhaar numbers (India)', one: 'Aadhaar number', risk: 'high',
    advice: 'Aadhaar numbers should be masked to the last 4 digits (XXXX XXXX 1234). Keep a full number only where the law requires it.' },
  { id: 'pan', label: 'PAN (India)', one: 'PAN', risk: 'medium',
    advice: 'PAN is a financial identity number. Keep it only where tax rules need it, and mask it in reports.' },
  { id: 'voter', label: 'Voter IDs (India)', one: 'voter ID', risk: 'medium',
    advice: 'Voter ID numbers identify a person. Keep them only if you collected them as ID proof, and mask them in reports.' },
  { id: 'upi', label: 'UPI IDs (India)', one: 'UPI ID', risk: 'medium',
    advice: 'UPI IDs often contain a phone number or name and are linked to a bank account. Treat them like bank details.' },
  { id: 'ifsc', label: 'IFSC codes (India)', one: 'IFSC code', risk: 'low',
    advice: 'An IFSC code only names a bank branch, but next to an account number it completes someone\'s bank details.' },
  { id: 'gstin', label: 'GST numbers (India)', one: 'GST number', risk: 'low',
    advice: 'GST numbers are public for businesses, but for a sole trader they contain a personal tax number.' },
];

export const PII = Object.fromEntries(PII_TYPES.map(t => [t.id, t])) as Record<PiiType, PiiTypeInfo>;

export interface PiiMatch {
  type: PiiType;
  start: number;
  end: number;
  value: string;
  /** A checksum passed (Luhn, Verhoeff, GSTIN) — not just the shape. */
  checked: boolean;
  /** Extra detail, e.g. the card network. */
  note?: string;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

const digitsOf = (s: string) => s.replace(/\D/g, '');
const allSame = (d: string) => /^(\d)\1+$/.test(d);

/** Card network from the first digits (IIN), or '' if no known network fits. */
export function cardBrand(d: string): string {
  const L = d.length, n2 = +d.slice(0, 2), n3 = +d.slice(0, 3), n4 = +d.slice(0, 4);
  if (d[0] === '4' && (L === 13 || L === 16 || L === 19)) return 'Visa';
  if (((n2 >= 51 && n2 <= 55) || (n4 >= 2221 && n4 <= 2720)) && L === 16) return 'Mastercard';
  if ((n2 === 34 || n2 === 37) && L === 15) return 'American Express';
  if (n4 === 6011 || (n3 >= 644 && n3 <= 649)) return L >= 16 ? 'Discover' : '';
  if (/^(60|65|81|82|508|353|356)/.test(d) && L === 16) return 'RuPay';
  if (n4 >= 3528 && n4 <= 3589 && L >= 16) return 'JCB';
  if (((n3 >= 300 && n3 <= 305) || n2 === 36 || n2 === 38 || n2 === 39) && L >= 14) return 'Diners Club';
  if (/^(5018|5020|5038|5893|6304|6759|676[1-3])/.test(d) && L >= 12) return 'Maestro';
  if (n2 === 62 && L >= 16) return 'UnionPay';
  return '';
}

/** Separators, if any, must split the number into the usual groups (4-4-4-4, 4-6-5…). */
function groupsOk(v: string, card: boolean): boolean {
  const parts = v.split(/[ -]+/);
  if (parts.length === 1) return true;
  if (new Set(v.match(/[ -]+/g)).size > 1) return false;
  const lens = parts.map(p => p.length);
  if (lens.slice(0, -1).every(l => l === 4) && lens[lens.length - 1] >= 1 && lens[lens.length - 1] <= 4) return true;
  return card && (lens.join() === '4,6,5' || lens.join() === '4,6,4');
}

const CTX = {
  aadhaar: /aadh?aa?r|\buid\b|uidai|आधार/i,
  natid: /\bssn\b|social security|\bnino?\b|national insurance|national id|\btin\b|tax id|\bsin\b/i,
  phone: /phone|mobile|\bcell\b|\btel\b|whatsapp|\bcall\b/i,
  driver: /driv\w*['’]?s? licen[cs]e|\bd\.?l\.?\s*(?:no|num)/i,
  passport: /passport|पासपोर्ट/i,
  voter: /voter|\bepic\b|election/i,
  dl: /licen[cs]e|\bd\.?l\.?\b|driving/i,
  account: /a\/c|account|acct|\bacc\.?\s*(no|num)|bank/i,
  dob: /\bdob\b|d\.o\.b|date of birth|birth\s*date|\bborn\b|birthday/i,
  cvv: /\bcvv2?\b|\bcvc2?\b|security code|card verification|\bcsc\b/i,
};

/** Text just before a match plus the column/field label, for "needs context" detectors. */
const before = (text: string, i: number, ctx: string, n = 40) => ctx + ' ' + text.slice(Math.max(0, i - n), i);

/** Popular UPI handles (the part after @). Email addresses have a dot after @, so never clash. */
export const UPI_HANDLES = new Set(('okaxis oksbi okhdfcbank okicici ybl ibl axl paytm pthdfc ptsbi ptaxis ptyes upi apl yapl rapl abfspay ' +
  'axisbank axisb icici sbi hdfcbank kotak kmbl idfcbank idfcfirst freecharge airtel airtelpaymentsbank jio fbl rbl yesbank yesbankltd ' +
  'indus federal aubank barodampay pnb unionbank uboi cnrb boi mahb centralbank indianbank iob ucobank dbs hsbc citi sc idbi ' +
  'jupiteraxis slice fam superyes naviaxis dlb pingpay postbank ikwik timecosmos waicici wahdfcbank waaxis wasbi equitas ' +
  'kvb kbl csbpay jkb tjsb dcb ujjivan esaf utkarsh nsdl fino ezeepay amazonpay apay icicipay mobikwik bhim').split(' '));

const DL_STATES = new Set(('AN AP AR AS BR CG CH DD DL DN GA GJ HP HR JH JK KA KL LA LD MH ML MN MP MZ NL OD OR PB PY RJ SK TN TR TS UK UA UP WB').split(' '));

// ── Scanners ────────────────────────────────────────────────────────────────

interface Scanner {
  type: PiiType;
  re: RegExp;
  group?: number;
  /** Return false to drop; or { checked, note } to keep. */
  test?: (value: string, text: string, start: number, ctx: string) => false | { checked?: boolean; note?: string } | true;
}

const DATE = String.raw`(?:\d{1,2}[-/. ]\d{1,2}[-/. ]\d{2,4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}(?:st|nd|rd|th)?[ -](?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[ -,]*\d{2,4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]* \d{1,2},? \d{4})`;

// Order = priority when matches overlap (earlier wins).
const SCANNERS: Scanner[] = [
  {
    type: 'email', re: /(?<![\w.%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}(?![\w-])/g,
  },
  {
    type: 'upi', re: /(?<![\w.@-])[A-Za-z0-9._-]{2,64}@([A-Za-z]{2,24})(?![\w@-]|\.\w)/g,
    test: v => UPI_HANDLES.has(v.split('@')[1].toLowerCase()),
  },
  {
    type: 'gstin', re: /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g,
    test: v => +v.slice(0, 2) >= 1 && +v.slice(0, 2) <= 38 && gstinCheck(v.slice(0, 14)) === v[14] ? { checked: true } : false,
  },
  { type: 'account', re: PATTERNS.iban, test: v => (ibanValid(v) ? { checked: true, note: 'IBAN' } : false) },
  { type: 'natid', re: PATTERNS.ssn, test: () => ({ note: 'US Social Security' }) },
  { type: 'natid', re: PATTERNS.nino, test: () => ({ note: 'UK National Insurance' }) },
  // Nine digits in a row are only an ID next to a label or under a column that says so.
  { type: 'natid', re: /(?<![\w.-])(\d{9})(?![\w-])/g, group: 1, test: (v, t, s, c) => !allSame(v) && CTX.natid.test(before(t, s, c, 25)) },
  {
    type: 'card', re: /(?<![\w.,/-])(?<!\d[ -])\d(?:[ -]?\d){11,18}(?![\w/-])(?![ -]\d)/g,
    test: v => {
      const d = digitsOf(v);
      if (d.length < 13 || d.length > 19 || allSame(d) || !groupsOk(v, true) || !luhnValid(d)) return false;
      const brand = cardBrand(d);
      return brand ? { checked: true, note: brand } : false;
    },
  },
  {
    // 12 digits, first 2–9, Verhoeff. Without spaces/dashes it needs the word Aadhaar nearby
    // (plain 12-digit numbers are often booking or order IDs).
    type: 'aadhaar', re: /(?<![\w.,/-])(?<!\d[ -])[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?![\w/-])(?![ -]\d)/g,
    test: (v, t, s, c) => {
      const d = digitsOf(v);
      if (allSame(d.slice(1)) || !groupsOk(v, false) || !verhoeffValid(d)) return false;
      if (!/[ -]/.test(v) && !CTX.aadhaar.test(before(t, s, c, 60))) return false;
      return { checked: true };
    },
  },
  {
    type: 'cvv', group: 1,
    re: /(?:\bcvv2?|\bcvc2?|security code|card verification(?: value| code)?|\bcsc)\b[^\d\n]{0,12}?(\d{3,4})(?!\d)/gi,
  },
  // A cell under a "CVV" column.
  { type: 'cvv', re: /^\s*(\d{3,4})\s*$/g, group: 1, test: (v, t, s, c) => CTX.cvv.test(c) },
  {
    type: 'pan', re: /\b[A-Z]{3}[PCHABGJLFT][A-Z]\d{4}[A-Z]\b/g,
    test: v => !/^(\d)\1+$/.test(v.slice(5, 9)) && { note: PAN_HOLDER[v[3]] },
  },
  {
    type: 'passport', re: /\b([A-Z]{1,2}[ -]?\d{6,8}|\d{9})\b/g, group: 1,
    test: (v, t, s, c) => CTX.passport.test(before(t, s, c, 50)),
  },
  {
    type: 'voter', re: /\b([A-Z]{3}\d{7})\b/g, group: 1,
    test: (v, t, s, c) => CTX.voter.test(before(t, s, c, 50)),
  },
  {
    type: 'dl', re: /\b([A-Z]{2}[ -]?\d{2}[ -]?(?:19|20)\d{2}[ -]?\d{7}|[A-Z]{2}\d{13})\b/g, group: 1,
    test: (v, t, s, c) => DL_STATES.has(v.slice(0, 2)) && CTX.dl.test(before(t, s, c, 50)),
  },
  {
    type: 'account', re: /(?<![\w.-])(\d{8,18})(?![\w-])/g, group: 1,
    test: (v, t, s, c) => !allSame(v) && CTX.account.test(before(t, s, c, 40)),
  },
  {
    type: 'dob', re: new RegExp(`(?<![\\w/.-])(${DATE})(?![\\w/-])`, 'gi'), group: 1,
    test: (v, t, s, c) => CTX.dob.test(before(t, s, c, 30)),
  },
  {
    type: 'phone', re: /(?<![\w+.-])(?<!\d[ -])(?:\+91[ -]?|0091[ -]?|91[ -]|0)?[6-9]\d{2}(?:\d{2}[ -]?\d{5}|[ -]\d{3}[ -]\d{4})(?![\w-])(?![ -]\d)/g,
    test: v => !allSame(digitsOf(v).slice(-10)),
  },
  {
    type: 'phone', re: /(?<![\w+])\+(?!91)\d{1,3}[ -]?(?:\(\d{1,4}\)[ -]?)?\d{2,5}(?:[ -]?\d{2,5}){1,3}(?![\w-])/g,
    test: v => { const n = digitsOf(v).length; return n >= 8 && n <= 15; },
  },
  { type: 'phone', re: PATTERNS.phoneUs },
  { type: 'phone', re: PATTERNS.phoneTrunk },
  // Any other run of digits next to a word such as "Phone".
  { type: 'phone', re: /(?<![\w.+-])(\d{7,12})(?![\w-])/g, group: 1, test: (v, t, s, c) => !allSame(v) && CTX.phone.test(before(t, s, c, 20)) },
  {
    type: 'dl', re: /\b([A-Z]\d{7,14}|[A-Z9]{5}\d{6}[A-Z0-9]{5})\b/g, group: 1,
    test: (v, t, s, c) => CTX.driver.test(before(t, s, c, 40)),
  },
  { type: 'ifsc', re: /\b[A-Z]{4}0[A-Z0-9]{6}\b/g },
  {
    type: 'ip', re: /(?<![\w.])(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?![\w.])/g,
    test: v => !/^(0\.0\.0\.0|127\.|255\.)/.test(v),
  },
  {
    type: 'ip', re: /(?<![\w:])(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}(?![\w:])|(?<![\w:])(?:[0-9a-fA-F]{1,4}:){1,6}:(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,5})?(?![\w:])/g,
    test: v => /[0-9a-f]{2}/i.test(v) && v.replace(/[^:]/g, '').length >= 2 && v !== '::1',
  },
];

const PAN_HOLDER: Record<string, string> = {
  P: 'person', C: 'company', H: 'family (HUF)', A: 'association', B: 'body of individuals', G: 'government',
  J: 'artificial person', L: 'local authority', F: 'firm', T: 'trust',
};

const COMPILED: Scanner[] = SCANNERS.map(s => ({ ...s, re: new RegExp(s.re.source, s.re.flags + 'd') }));

/** Characters that every detector needs at least one of — lets most cells skip the regexes. */
const MAYBE = /[\d@]/;

/**
 * All personal data in a piece of text, non-overlapping, sorted by position.
 * `context` is extra text that labels it (a spreadsheet column header, a field name).
 */
export function findPii(text: string, context = '', enabled?: (t: PiiType) => boolean): PiiMatch[] {
  if (!text || !MAYBE.test(text)) return [];
  const out = new Claimed<PiiMatch>();
  for (const s of COMPILED) {
    if (enabled && !enabled(s.type)) continue;
    out.next();
    for (const m of text.matchAll(s.re)) {
      const span = m.indices![s.group ?? 0];
      if (!span) continue;
      const [start, end] = span;
      const value = text.slice(start, end);
      if (!out.free(start, end)) continue;
      const r = s.test ? s.test(value, text, start, context) : true;
      if (!r) continue;
      out.add({ type: s.type, start, end, value, checked: typeof r === 'object' && !!r.checked, ...(typeof r === 'object' && r.note ? { note: r.note } : {}) });
    }
  }
  return out.all();
}

// ── Masking ─────────────────────────────────────────────────────────────────

/** Replace letters/digits with `ch`, keeping the last `keep` of them and all separators. */
function keepEnd(v: string, keep: number, ch: string): string {
  let seen = 0;
  const arr = [...v];
  for (let i = arr.length - 1; i >= 0; i--) {
    if (!/[A-Za-z0-9]/.test(arr[i])) continue;
    if (seen++ >= keep) arr[i] = ch;
  }
  return arr.join('');
}

function maskEmail(v: string, ch: string): string {
  const at = v.lastIndexOf('@');
  const local = v.slice(0, at);
  return local[0] + ch.repeat(Math.max(3, Math.min(local.length - 1, 6))) + v.slice(at);
}

/** A masked version of a value that is safe to show or share. `ch` = • on screen, X in files. */
export function maskValue(type: PiiType, v: string, ch = '•'): string {
  switch (type) {
    case 'card': case 'natid': case 'aadhaar': case 'account': case 'voter': case 'dl': case 'pan': case 'gstin': return keepEnd(v, 4, ch);
    case 'passport': return keepEnd(v, 3, ch);
    case 'phone': {
      const m = v.match(/^(\+\d{1,3}|0091|91(?=[ -])|0)?([\s\S]*)$/)!;
      return (m[1] ?? '') + keepEnd(m[2], 4, ch);
    }
    case 'email': case 'upi': return maskEmail(v, ch);
    case 'ifsc': return v.slice(0, 4) + ch.repeat(v.length - 4);
    case 'ip': return v.includes(':') ? v.split(':')[0] + ':' + v.split(':').slice(1).map(p => (p ? ch.repeat(p.length) : '')).join(':') : v.split('.')[0] + '.' + v.split('.').slice(1).map(p => ch.repeat(p.length)).join('.');
    case 'cvv': case 'dob': default: return v.replace(/[A-Za-z0-9]/g, ch);
  }
}

/** The text with every match replaced by its masked form. */
export function maskText(text: string, matches: PiiMatch[], ch = 'X'): string {
  let out = '', at = 0;
  for (const m of [...matches].sort((a, b) => a.start - b.start)) {
    if (m.start < at) continue;
    out += text.slice(at, m.start) + maskValue(m.type, m.value, ch);
    at = m.end;
  }
  return out + text.slice(at);
}

/** Excel-style column letters: 0 → A, 25 → Z, 26 → AA. */
export function colName(c: number): string {
  let s = '';
  for (c++; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s;
  return s;
}

/** "Customers!C14" — sheet names with spaces or punctuation get quotes, like Excel. */
export function cellAddress(sheet: string, r: number, c: number): string {
  const s = /^[A-Za-z_][\w.]*$/.test(sheet) ? sheet : `'${sheet.replace(/'/g, "''")}'`;
  return `${s}!${colName(c)}${r + 1}`;
}

export const RISK_ORDER: Record<Risk, number> = { high: 0, medium: 1, low: 2 };
