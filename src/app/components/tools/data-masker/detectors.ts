/**
 * What counts as sensitive: value patterns (with checksums where the format has one)
 * and field names. Pure functions — no Angular, no DOM — so they run under Node for tests.
 */
import { Claimed } from '../../../lib/spans';
import { pad2 } from '../../../lib/values';

export type DetectorId =
  | 'email' | 'phone' | 'name' | 'address' | 'dob' | 'natid' | 'pan' | 'aadhaar' | 'passport' | 'gstin'
  | 'card' | 'upi' | 'bank' | 'ip' | 'token' | 'secret' | 'objectid' | 'custom';

export type Strategy = 'keep' | 'fake' | 'partial' | 'hash' | 'redact' | 'remove';

export interface DetectorInfo {
  id: DetectorId;
  label: string;
  hint: string;
  strategy: Strategy;
  /** Off unless the person turns it on. */
  off?: boolean;
}

export const DETECTORS: DetectorInfo[] = [
  { id: 'name', label: 'Person names', hint: 'name / customerName / firstName fields, "Name: …" in text', strategy: 'fake' },
  { id: 'email', label: 'Emails', hint: 'any email address', strategy: 'fake' },
  { id: 'phone', label: 'Phone numbers', hint: '+country numbers and common national formats', strategy: 'fake' },
  { id: 'address', label: 'Addresses', hint: 'address / street / postcode fields', strategy: 'fake' },
  { id: 'dob', label: 'Dates of birth', hint: 'dob / birthDate fields, "DOB: …" in text', strategy: 'fake' },
  { id: 'natid', label: 'National ID numbers', hint: 'US Social Security, UK National Insurance, nationalId fields', strategy: 'fake' },
  { id: 'passport', label: 'Passport numbers', hint: 'passport fields, "Passport: …" in text', strategy: 'fake' },
  { id: 'card', label: 'Card numbers', hint: '13–19 digits that pass the Luhn check', strategy: 'partial' },
  { id: 'bank', label: 'Bank accounts', hint: 'IBANs, account number / sort code / routing fields', strategy: 'partial' },
  { id: 'ip', label: 'IP addresses', hint: 'IPv4 and IPv6', strategy: 'fake' },
  { id: 'token', label: 'Tokens', hint: 'JWTs, Bearer / Basic credentials', strategy: 'redact' },
  { id: 'secret', label: 'Keys & secrets', hint: 'AWS keys, password= / apiKey=, private keys', strategy: 'redact' },
  { id: 'objectid', label: 'MongoDB ObjectIds', hint: '24 hex characters', strategy: 'fake', off: true },
  { id: 'aadhaar', label: 'Aadhaar (India)', hint: '12 digits with a valid check digit', strategy: 'partial' },
  { id: 'pan', label: 'PAN (India)', hint: 'ABCDE1234F', strategy: 'fake' },
  { id: 'gstin', label: 'GSTIN (India)', hint: '15-character tax number', strategy: 'fake' },
  { id: 'upi', label: 'UPI IDs (India)', hint: 'name@bank handles', strategy: 'fake' },
  { id: 'custom', label: 'Your fields', hint: 'field names you list, e.g. orderId', strategy: 'hash' },
];

export const DETECTOR = Object.fromEntries(DETECTORS.map(d => [d.id, d])) as Record<DetectorId, DetectorInfo>;

// ── Checksums ──────────────────────────────────────────────────────────────

/** Remainder of an IBAN-style string (letters count as 10–35) divided by 97. */
const mod97 = (s: string) => [...s].reduce((r, c) => { const n = parseInt(c, 36); return (r * (n > 9 ? 100 : 10) + n) % 97; }, 0);

/** An international bank account number with correct check digits. Spaces are fine. */
export function ibanValid(v: string): boolean {
  const s = v.replace(/\s/g, '').toUpperCase();
  return /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s) && mod97(s.slice(4) + s.slice(0, 4)) === 1;
}

/** Check digits for a country code and the rest of the number. */
export const ibanCheck = (country: string, rest: string) => pad2(98 - mod97(rest + country + '00'));

/** Shared with the Personal Data Finder, so both tools recognise the same formats. */
export const PATTERNS = {
  iban: /(?<![\w-])[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?(?![\w-])/g,
  /** 123-45-6789, leaving out numbers that are never issued. */
  ssn: /(?<![\w-])(?!000|666|9)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\w-])/g,
  nino: /(?<!\w)(?!BG|GB|NK|KN|TN|NT|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z] ?\d{2} ?\d{2} ?\d{2} ?[A-D](?!\w)/g,
  /** (202) 555-0143, 202-555-0143, 202.555.0143 */
  phoneUs: /(?<![\w+.-])(?<!\d[ -])(?:1[ .-])?(?:\([2-9]\d{2}\) ?|[2-9]\d{2}[ .-])[2-9]\d{2}[ .-]\d{4}(?![\w-])(?![ -]\d)/g,
  /** 020 7946 0958, 07700 900123, 01 23 45 67 89 */
  phoneTrunk: /(?<![\w+.-])(?<!\d[ -])0(?:\d{2} \d{4} \d{4}|\d{3} \d{3} ?\d{4}|\d{4} \d{3} ?\d{3}|[1-9](?:[ .]\d{2}){4})(?![\w-])(?![ -]\d)/g,
};

export function luhnValid(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

/** Digit that makes `body + digit` pass Luhn. */
export function luhnDigit(body: string): number {
  for (let d = 0; d < 10; d++) if (luhnValid(body + d)) return d;
  return 0;
}

const V_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const V_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
const V_INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];

/** Verhoeff check (Aadhaar's last digit). */
export function verhoeffValid(digits: string): boolean {
  let c = 0;
  for (let i = 0; i < digits.length; i++) c = V_D[c][V_P[i % 8][digits.charCodeAt(digits.length - 1 - i) - 48]];
  return c === 0;
}

export function verhoeffDigit(body: string): number {
  let c = 0;
  for (let i = 0; i < body.length; i++) c = V_D[c][V_P[(i + 1) % 8][body.charCodeAt(body.length - 1 - i) - 48]];
  return V_INV[c];
}

const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** GSTIN check character for the first 14 characters. */
export function gstinCheck(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = B36.indexOf(first14[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return B36[(36 - (sum % 36)) % 36];
}

// ── Value patterns ─────────────────────────────────────────────────────────

export interface Hit { start: number; end: number; detector: DetectorId }

interface Scanner {
  detector: DetectorId;
  re: RegExp;
  /** Capture group to mask (default: the whole match). */
  group?: number;
  ok?: (value: string) => boolean;
}

/** Case-insensitive letters without making the whole regex /i (names must stay capitalised). */
const ci = (src: string) => src.replace(/[a-z]/g, c => `[${c}${c.toUpperCase()}]`);

const digitsOf = (s: string) => s.replace(/\D/g, '');

// Order = priority when matches overlap (earlier wins).
const SCANNERS: Scanner[] = [
  { detector: 'secret', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { detector: 'token', re: /\beyJ[\w-]{5,}\.eyJ[\w-]{5,}\.[\w-]*/g },
  { detector: 'token', re: /\b(?:Bearer|Basic)\s+([A-Za-z0-9\-._~+/]{8,}=*)/g, group: 1 },
  { detector: 'secret', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  {
    detector: 'secret', group: 1,
    re: /\b(?:api[_-]?key|apikey|x-api-key|secret(?:[_-]?key)?|client[_-]?secret|aws[_-]?secret[_-]?access[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|password|passwd|pwd|private[_-]?key)["']?\s*[:=]\s*["']?([^\s"',;&}]{4,})/gi,
  },
  { detector: 'bank', re: PATTERNS.iban, ok: ibanValid },
  { detector: 'natid', re: PATTERNS.ssn },
  { detector: 'natid', re: PATTERNS.nino },
  { detector: 'email', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g },
  { detector: 'upi', re: /(?<![\w.@-])[A-Za-z0-9._-]{2,64}@[A-Za-z]{2,20}(?![\w.@-])/g, ok: v => !/@localhost$/i.test(v) },
  { detector: 'gstin', re: /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g },
  { detector: 'pan', re: /\b[A-Z]{3}[PCHABGJLFT][A-Z]\d{4}[A-Z]\b/g },
  // Card: starts 2–6 (networks) so 13-digit epoch milliseconds (start with 1) don't qualify.
  {
    detector: 'card', re: /(?<![\w.-])[2-6]\d{3}(?:[ -]?\d){9,15}(?![\w-])/g,
    ok: v => { const d = digitsOf(v); return d.length >= 13 && d.length <= 19 && luhnValid(d); },
  },
  { detector: 'aadhaar', re: /(?<![\w.-])[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?![\w-])/g, ok: v => verhoeffValid(digitsOf(v)) },
  { detector: 'phone', re: PATTERNS.phoneUs },
  { detector: 'phone', re: PATTERNS.phoneTrunk },
  { detector: 'phone', re: /(?<![\w+.-])(?:\+91[ -]?|91[ -]|0)?[6-9]\d{4}[ -]?\d{5}(?![\w-])/g },
  {
    detector: 'phone', re: /(?<![\w+])\+(?!91)\d{1,3}[ -]?(?:\(\d{1,4}\)[ -]?)?\d{2,5}(?:[ -]?\d{2,5}){1,3}(?![\w-])/g,
    ok: v => { const n = digitsOf(v).length; return n >= 8 && n <= 15; },
  },
  { detector: 'bank', re: /\b[A-Z]{4}0[A-Z0-9]{6}\b/g },
  { detector: 'bank', re: /\b(?:a\/c|acct|account)(?:\s*(?:no\.?|number|#))?\s*[:=#]?\s*(\d{8,18})\b/gi, group: 1 },
  { detector: 'passport', re: /\bpassport(?:\s*(?:no\.?|number|#))?\s*[:=#-]?\s*([A-Z]{0,2}\d{6,9})\b/gi, group: 1 },
  { detector: 'dob', re: /\b(?:dob|d\.o\.b\.?|date of birth|birth ?date)\s*[:=-]?\s*(\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4})/gi, group: 1 },
  {
    detector: 'ip', re: /(?<![\w.])(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?![\w.])/g,
  },
  {
    detector: 'ip', re: /(?<![\w:])(?:[0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F]{0,4}(?![\w:])/g,
    ok: v => /[0-9a-f]/i.test(v) && (v.includes('::') || v.split(':').length === 8) && v.length > 3 && !/^\d+:\d+(:\d+)?$/.test(v),
  },
  { detector: 'objectid', re: /\b[0-9a-f]{24}\b/g },
  // "Name: Emma Clark", "customer=Lucas Silva" — labelled only; never guess free words.
  {
    detector: 'name', group: 1,
    re: new RegExp(`\\b(?:${ci('name|full[ _]?name|first[ _]?name|last[ _]?name|guest(?:[ _]?name)?|customer(?:[ _]?name)?|contact(?:[ _]?name)?|passenger|traveller|card[ _]?holder')})["']?\\s*[:=]\\s*["']?([A-Z][a-z]+(?:[ .][A-Z][a-z]*\\.?){0,3})`, 'g'),
  },
];

const COMPILED: Scanner[] = SCANNERS.map(s => ({ ...s, re: new RegExp(s.re.source, s.re.flags + 'd') }));

/** All sensitive spans in a string, non-overlapping, sorted by position. */
export function scan(text: string, enabled: (d: DetectorId) => boolean): Hit[] {
  const found = new Claimed<Hit>();
  for (const s of COMPILED) {
    if (!enabled(s.detector)) continue;
    found.next();
    for (const m of text.matchAll(s.re)) {
      const span = m.indices![s.group ?? 0];
      if (!span) continue;
      const value = text.slice(span[0], span[1]);
      if (s.ok && !s.ok(value)) continue;
      if (found.free(span[0], span[1])) found.add({ start: span[0], end: span[1], detector: s.detector });
    }
  }
  return found.all();
}

/** The detector whose pattern covers the whole value, if any. */
export function wholeMatch(value: string, enabled: (d: DetectorId) => boolean): DetectorId | null {
  const v = value.trim();
  if (!v) return null;
  const hits = scan(v, enabled);
  return hits.length === 1 && hits[0].start === 0 && hits[0].end === v.length ? hits[0].detector : null;
}

// ── Field names ────────────────────────────────────────────────────────────

const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, '');

const NAME_KEYS = new Set([
  'fullname', 'firstname', 'lastname', 'middlename', 'givenname', 'familyname', 'surname', 'guestname', 'customername',
  'contactname', 'holdername', 'cardholder', 'cardholdername', 'accountholder', 'accountholdername', 'travellername',
  'travelername', 'passengername', 'employeename', 'personname', 'bookername', 'ownername', 'fname', 'lname', 'nameoncard',
]);
const PERSON_CONTEXT = /^(guest|guests|customer|customers|user|users|contact|contacts|employee|employees|traveller|travellers|traveler|travelers|person|people|member|members|holder|passenger|passengers|owner|booker|primaryguest|bookedby|createdby)$/;
const PERSONAL_SIBLING = /^(email|emailaddress|emailid|phone|mobile|phonenumber|mobilenumber|dob|dateofbirth|gender|firstname|lastname)$/;
const ADDRESS_KEYS = /^(address|addressline\d?|line[12]|street|streetaddress|landmark|pincode|pin|zip|zipcode|postcode|postalcode|homeaddress|billingaddress|permanentaddress)$/;
const DOB_KEYS = /^(dob|dateofbirth|birthdate|birthday|bdate)$/;
const BANK_KEYS = /^(accountnumber|accountno|acctno|accno|bankaccount|bankaccountnumber|iban|bic|swift|swiftcode|sortcode|routingnumber|routingno|ifsc|ifsccode)$/;
const PHONE_KEYS = /^(phone|phoneno|phonenumber|mobile|mobileno|mobilenumber|contactnumber|contactno|tel|telephone|whatsapp|altphone|alternatephone)$/;
const EMAIL_KEYS = /^(email|emailaddress|emailid|mail)$/;
const PASSPORT_KEYS = /^(passport|passportno|passportnumber)$/;
const NATID_KEYS = /^(ssn|socialsecurity|socialsecurityno|socialsecuritynumber|nino|nationalinsurance|nationalinsurancenumber|nationalid|nationalidnumber|taxid|taxnumber|tin|sin|idcardnumber)$/;
const PAN_KEYS = /^(pan|panno|pannumber|pancard)$/;
const AADHAAR_KEYS = /^(aadhaar|aadhar|aadhaarno|aadharno|aadhaarnumber|aadharnumber|uid|uidai)$/;
const CARD_KEYS = /^(card|cardno|cardnumber|ccnumber|creditcard|debitcard)$/;
const SECRET_KEYS = /^(password|passwd|pwd|secret|secretkey|clientsecret|apikey|xapikey|privatekey|awssecretaccesskey)$/;
const TOKEN_KEYS = /^(token|accesstoken|refreshtoken|idtoken|authtoken|authorization|sessiontoken|jwt)$/;

/**
 * What a field's name says about its value.
 * `ancestors` are the enclosing keys (nearest last); `siblings` the other keys of the same object.
 */
export function fieldKind(key: string, ancestors: string[], siblings: string[], custom: Set<string>): DetectorId | null {
  const k = norm(key);
  if (custom.has(k)) return 'custom';
  if (NAME_KEYS.has(k)) return 'name';
  if (k === 'name' || k === 'displayname') {
    const parent = norm(ancestors.filter(a => !/^\d+$/.test(a)).pop() ?? '');
    if (PERSON_CONTEXT.test(parent) || siblings.some(s => PERSONAL_SIBLING.test(norm(s)))) return 'name';
  }
  if (EMAIL_KEYS.test(k)) return 'email';
  if (PHONE_KEYS.test(k)) return 'phone';
  if (ADDRESS_KEYS.test(k)) return 'address';
  if (DOB_KEYS.test(k)) return 'dob';
  if (BANK_KEYS.test(k)) return 'bank';
  if (PASSPORT_KEYS.test(k)) return 'passport';
  if (NATID_KEYS.test(k)) return 'natid';
  if (PAN_KEYS.test(k)) return 'pan';
  if (AADHAAR_KEYS.test(k)) return 'aadhaar';
  if (CARD_KEYS.test(k)) return 'card';
  if (SECRET_KEYS.test(k)) return 'secret';
  if (TOKEN_KEYS.test(k)) return 'token';
  return null;
}

export const normKey = norm;
