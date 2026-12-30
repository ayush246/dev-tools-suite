/**
 * Works out what a QR code contains (link, payment, Wi-Fi, contact…) and what to watch for.
 * Pure functions; links go through the shared link engine and are never opened.
 */
import { LOCALE } from '../../../lib/locale';
import { ibanValid } from '../data-masker/detectors';
import { LinkReport, analyseLink, extractLinks } from '../link-check/link-analysis';

export type QrKind = 'url' | 'upi' | 'sepa' | 'wifi' | 'contact' | 'tel' | 'sms' | 'email' | 'geo' | 'app' | 'text';

export interface QrField { label: string; value: string; secret?: boolean; mono?: boolean }
export interface QrNote { level: 'bad' | 'warn' | 'ok' | 'info'; title: string; detail: string }

export interface QrResult {
  kind: QrKind;
  /** Plain-language name of the kind, e.g. "Bank transfer". */
  label: string;
  icon: string;
  fields: QrField[];
  notes: QrNote[];
  links: LinkReport[];
  verdict: 'bad' | 'warn' | 'ok';
}

const KIND_INFO: Record<QrKind, [string, string]> = {
  url: ['Website link', 'link'], upi: ['UPI payment request', 'payments'], sepa: ['Bank transfer', 'account_balance'], wifi: ['Wi-Fi network', 'wifi'],
  contact: ['Contact card', 'contact_page'], tel: ['Phone number', 'call'], sms: ['Text message', 'sms'],
  email: ['Email', 'mail'], geo: ['Map location', 'location_on'], app: ['App link', 'apps'], text: ['Plain text', 'notes'],
};

const money = (n: number, currency: string) => {
  if (!Number.isFinite(n)) return '(not a number)';
  try { return n.toLocaleString(LOCALE, { style: 'currency', currency }); } catch { return `${currency} ${n}`; }
};

/** Split "A:1;B:2;;" style fields where \; \: \, \\ are escapes (Wi-Fi and MECARD formats). */
function splitEscaped(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  let key = '', val = '', inVal = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length) { (inVal ? (val += s[++i]) : (key += s[++i])); continue; }
    if (!inVal && c === ':') { inVal = true; continue; }
    if (c === ';') { if (key) out[key.toUpperCase()] = out[key.toUpperCase()] ? out[key.toUpperCase()] + ', ' + val : val; key = ''; val = ''; inVal = false; continue; }
    if (inVal) val += c; else key += c;
  }
  if (key) out[key.toUpperCase()] = val;
  return out;
}

/** %20 and the like as text; a stray % ("50% off") is left alone. */
function unescape(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

function qs(s: string): URLSearchParams {
  const q = s.indexOf('?');
  return new URLSearchParams(q >= 0 ? s.slice(q + 1) : '');
}

function worst(notes: QrNote[], links: LinkReport[]): 'bad' | 'warn' | 'ok' {
  if (notes.some(n => n.level === 'bad') || links.some(l => l.verdict === 'bad')) return 'bad';
  if (notes.some(n => n.level === 'warn') || links.some(l => l.verdict === 'warn')) return 'warn';
  return 'ok';
}

export function classifyQr(raw: string, orgDomains: string[] = []): QrResult {
  const text = raw.trim();
  const fields: QrField[] = [];
  const notes: QrNote[] = [];
  const links: LinkReport[] = [];
  let kind: QrKind = 'text';

  const lower = text.toLowerCase();
  if (/^upi:\/\//i.test(text)) {
    kind = 'upi';
    const p = qs(text);
    const pa = p.get('pa') ?? '', pn = p.get('pn') ?? '', am = p.get('am') ?? '', cu = p.get('cu') ?? 'INR', tn = p.get('tn') ?? '';
    const mc = p.get('mc') ?? '';
    fields.push({ label: 'Pays to (UPI ID)', value: pa || '(missing)', mono: true });
    if (pn) fields.push({ label: 'Name shown', value: pn });
    fields.push({ label: 'Amount', value: am ? money(Number(am), cu) : 'Not set — you type it in' });
    if (tn) fields.push({ label: 'Note', value: tn });
    if (mc) fields.push({ label: 'Merchant code', value: mc, mono: true });
    if (/\/mandate|collect/i.test(text) || p.get('mode') === 'collect') {
      notes.push({ level: 'bad', title: 'This asks for permission to take money', detail: 'It sets up a collect or auto-pay request. Only accept if you know exactly what it is for.' });
    }
    notes.push({ level: 'warn', title: 'Scanning this sends money — it never receives it',
      detail: `Check that "${pn || pa}" is who you mean to pay before entering your PIN. If someone said "scan to receive a refund or payment", it is a scam: you never need to scan or enter a PIN to receive money.` });
    if (/refund|cash\s?back|prize|reward|lottery|kyc|verification|winning|claim/i.test(`${pn} ${tn}`)) {
      notes.unshift({ level: 'bad', title: 'Talks about a refund, prize or verification — but would take money',
        detail: `The payment says "${[pn, tn].filter(Boolean).join(' — ')}". Refunds and prizes are never collected by paying or entering a PIN. This is a known scam.` });
    }
    if (!pa || !/^[\w.-]+@[\w.-]+$/.test(pa)) notes.push({ level: 'bad', title: 'The UPI ID looks broken', detail: 'A real payment code always has an ID like name@bank.' });
    if (pn && pa && /^\d{10}@/.test(pa)) notes.push({ level: 'info', title: 'Pays a personal mobile-number UPI ID', detail: 'Businesses usually have a business UPI ID. A personal number is not always a problem, but check before paying a "company".' });
    if (am && Number(am) >= 10000) notes.push({ level: 'warn', title: 'Large amount already filled in', detail: 'Double-check the amount on your phone before paying.' });
  } else if (/^BCD\r?\n/.test(text)) {
    // European "GiroCode": service, version, character set, SCT, BIC, name, IBAN, amount, purpose, reference, text.
    kind = 'sepa';
    const l = text.split(/\r?\n/).map(x => x.trim()), name = l[5] ?? '', iban = l[6] ?? '', am = /^([A-Z]{3})([\d.]+)$/.exec(l[7] ?? ''), note = l[10] || l[9] || '';
    fields.push({ label: 'Pays to', value: name || '(missing)' }, { label: 'Bank account (IBAN)', value: iban || '(missing)', mono: true });
    fields.push({ label: 'Amount', value: am ? money(Number(am[2]), am[1]) : 'Not set — you type it in' });
    if (note) fields.push({ label: 'Reference', value: note });
    notes.push({ level: 'warn', title: 'Scanning this sends money — it never receives it', detail: `Your banking app will open with a transfer to "${name || iban}" filled in. Check the name, account and amount against a bill you were expecting.` });
    if (/refund|cash\s?back|prize|reward|lottery|verification|winning|claim/i.test(`${name} ${note}`)) {
      notes.unshift({ level: 'bad', title: 'Talks about a refund, prize or verification — but would take money', detail: 'You never have to send money to receive a refund or a prize. This is a known scam.' });
    }
    if (!ibanValid(iban)) notes.push({ level: 'bad', title: 'The account number looks broken', detail: 'Its check digits don\'t add up, so it was mistyped or tampered with.' });
  } else if (/^wifi:/i.test(text)) {
    kind = 'wifi';
    const f = splitEscaped(text.slice(5));
    fields.push({ label: 'Network name', value: f['S'] || '(hidden)' });
    const t = (f['T'] || 'nopass').toUpperCase();
    fields.push({ label: 'Security', value: t === 'NOPASS' || t === '' ? 'None (open network)' : t === 'WEP' ? 'WEP (old, weak)' : t === 'WPA' ? 'WPA/WPA2' : t });
    if (f['P']) fields.push({ label: 'Password', value: f['P'], secret: true, mono: true });
    if (f['H'] === 'true') fields.push({ label: 'Hidden network', value: 'Yes' });
    if (t === 'NOPASS' || t === '') notes.push({ level: 'warn', title: 'Open network with no password', detail: 'Others nearby can see what you send. Avoid signing in to work or bank accounts on it.' });
    else if (t === 'WEP') notes.push({ level: 'warn', title: 'Uses old, easily broken security (WEP)', detail: 'The owner should switch this network to WPA2 or WPA3.' });
    else notes.push({ level: 'ok', title: 'Joins a password-protected Wi-Fi network', detail: 'Make sure the network name matches the one the café, office or venue actually uses — fake networks can copy real names.' });
  } else if (/^(begin:vcard|mecard:)/i.test(text)) {
    kind = 'contact';
    if (/^mecard:/i.test(text)) {
      const f = splitEscaped(text.slice(7));
      if (f['N']) fields.push({ label: 'Name', value: f['N'].split(',').reverse().join(' ').trim() });
      if (f['ORG']) fields.push({ label: 'Organisation', value: f['ORG'] });
      if (f['TEL']) fields.push({ label: 'Phone', value: f['TEL'], mono: true });
      if (f['EMAIL']) fields.push({ label: 'Email', value: f['EMAIL'], mono: true });
      if (f['URL']) { fields.push({ label: 'Website', value: f['URL'], mono: true }); links.push(analyseLink(f['URL'], orgDomains)); }
      if (f['ADR']) fields.push({ label: 'Address', value: f['ADR'] });
    } else {
      const lines = text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
      const get = (k: string) => lines.filter(l => new RegExp(`^(?:[\\w-]+\\.)?${k}[;:]`, 'i').test(l)).map(l => l.slice(l.indexOf(':') + 1).replace(/\\,/g, ',').replace(/\\;/g, ';').trim());
      const fn = get('FN')[0] || get('N')[0]?.split(';').filter(Boolean).reverse().join(' ');
      if (fn) fields.push({ label: 'Name', value: fn });
      for (const o of get('ORG')) fields.push({ label: 'Organisation', value: o.replace(/;/g, ' ').trim() });
      for (const t of get('TITLE')) fields.push({ label: 'Job title', value: t });
      for (const t of get('TEL')) fields.push({ label: 'Phone', value: t, mono: true });
      for (const e of get('EMAIL')) fields.push({ label: 'Email', value: e, mono: true });
      for (const u of get('URL')) { fields.push({ label: 'Website', value: u, mono: true }); links.push(analyseLink(u, orgDomains)); }
      for (const a of get('ADR')) fields.push({ label: 'Address', value: a.split(';').filter(Boolean).join(', ') });
    }
    notes.push({ level: 'info', title: 'Saves a contact to your phone', detail: 'Anyone can make a contact card with any name. Don\'t trust a number just because it is saved as "Bank" or "Manager".' });
  } else if (/^(tel:)/i.test(text)) {
    kind = 'tel';
    fields.push({ label: 'Calls', value: unescape(text.slice(4)), mono: true });
    if (/^tel:\s*(\+|00)/i.test(text)) notes.push({ level: 'warn', title: 'Number with a country code', detail: 'If it is not your own country, calling it may be expensive. Scam codes sometimes use premium or overseas numbers.' });
    else notes.push({ level: 'info', title: 'Starts a phone call', detail: 'Check the number is the one you expected before calling.' });
  } else if (/^(sms:|smsto:)/i.test(text)) {
    kind = 'sms';
    const body = text.replace(/^smsto:/i, 'sms:');
    const [num, msg] = body.slice(4).split(/[?:]body=|:(?=.)/i);
    fields.push({ label: 'Sends a text to', value: unescape(num ?? '').split('?')[0], mono: true });
    const m = msg ?? qs(body).get('body') ?? '';
    if (m) fields.push({ label: 'Message', value: unescape(m) });
    notes.push({ level: 'warn', title: 'Sends a text message from your phone', detail: 'Read the message before sending. Some scams sign you up to paid services by text.' });
  } else if (/^(mailto:|matmsg:)/i.test(text)) {
    kind = 'email';
    if (/^matmsg:/i.test(text)) {
      const f = splitEscaped(text.slice(7));
      fields.push({ label: 'To', value: f['TO'] ?? '', mono: true });
      if (f['SUB']) fields.push({ label: 'Subject', value: f['SUB'] });
      if (f['BODY']) fields.push({ label: 'Message', value: f['BODY'] });
    } else {
      const addr = unescape(text.slice(7).split('?')[0]);
      const p = qs(text);
      fields.push({ label: 'To', value: addr, mono: true });
      if (p.get('subject')) fields.push({ label: 'Subject', value: p.get('subject')! });
      if (p.get('body')) fields.push({ label: 'Message', value: p.get('body')! });
    }
    notes.push({ level: 'info', title: 'Starts an email', detail: 'Check who it goes to before sending.' });
  } else if (/^geo:/i.test(text)) {
    kind = 'geo';
    const [lat, lon = ''] = text.slice(4).split(/[,;?]/);
    fields.push({ label: 'Latitude', value: lat, mono: true }, { label: 'Longitude', value: lon, mono: true });
    notes.push({ level: 'ok', title: 'Opens a place on a map', detail: 'Location codes are generally harmless.' });
  } else {
    const single = !/\s/.test(text) && (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^www\./i.test(lower) || extractLinks(text).length === 1 && extractLinks(text)[0].url === text);
    if (single && /^https?:|^www\.|^[a-z0-9.-]+\.[a-z]{2,}/i.test(text)) {
      kind = 'url';
      const r = analyseLink(text, orgDomains);
      links.push(r);
      fields.push({ label: 'Opens', value: text, mono: true });
    } else if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/\s/.test(text)) {
      kind = 'app';
      fields.push({ label: 'Opens', value: text, mono: true });
      const r = analyseLink(text, orgDomains);
      if (r.verdict === 'bad') links.push(r);
      notes.push({ level: 'warn', title: `Opens an app ("${text.split(':')[0]}:")`, detail: 'This is not a normal web address. Only continue if you know which app it is meant for.' });
    } else {
      kind = 'text';
      fields.push({ label: 'Text', value: text });
      for (const l of extractLinks(text)) links.push(analyseLink(l.url, orgDomains));
      if (/\b(otp|password|pin|cvv)\b/i.test(text)) notes.push({ level: 'warn', title: 'Mentions passwords or OTPs', detail: 'Never share codes or passwords because a QR code or message asked you to.' });
      if (!links.length && !notes.length) notes.push({ level: 'ok', title: 'Just text', detail: 'This code only contains text and does nothing on its own.' });
    }
  }

  const [label, icon] = KIND_INFO[kind];
  return { kind, label, icon, fields, notes, links, verdict: worst(notes, links) };
}

/** Synthetic example payloads for the "Try an example" buttons. */
export const QR_EXAMPLES: { label: string; text: string }[] = [
  { label: 'Restaurant menu sticker', text: 'https://menu-order.cfd/pay?table=12&r=https%3A%2F%2Fpaypal-secure-check.top%2Flogin' },
  { label: 'Payment code', text: 'BCD\n002\n1\nSCT\n\nRefund Help Desk\nDE89370400440532013000\nEUR249.99\n\n\nRefund processing fee' },
  { label: 'Guest Wi-Fi', text: 'WIFI:T:WPA;S:Example Cafe Guest;P:Welcome\\;2026;;' },
];
