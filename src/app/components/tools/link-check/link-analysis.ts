/**
 * Link safety engine — pure functions, no network. Works out where a link really goes and
 * explains every trick it finds in plain words. Used by Link Checker, Suspicious Email Checker
 * and QR Code Checker.
 */

export type Level = 'bad' | 'warn' | 'ok' | 'info';

export interface Reason {
  level: Level;
  /** Short plain-language headline. */
  title: string;
  /** One or two sentences explaining why it matters. */
  detail: string;
  /** Higher = more important within a level. */
  weight: number;
  /** Technical note for the "Technical details" section (alphabet names, encoded form…). */
  tech?: string;
}

export interface Anatomy {
  scheme: string;      // "https://" or "" when none was typed
  userinfo: string;    // "paypal.com@" — the part browsers ignore
  sub: string;         // "secure." (with trailing dot) — shown muted
  site: string;        // registrable domain, e.g. "paypal-help.xyz" — highlighted
  port: string;        // ":8080"
  rest: string;        // path + query + hash
}

export interface LinkReport {
  input: string;
  /** False when the text could not be read as a web address at all. */
  valid: boolean;
  scheme: string;
  /** Host as the browser will use it (ASCII / punycode). */
  host: string;
  /** Host with xn-- labels turned back into the letters people see. */
  hostShown: string;
  /** The real website ("registrable domain"), e.g. paypal.com. */
  site: string;
  isIp: boolean;
  /** Official brand this link belongs to, when it is a real brand site. */
  official?: string;
  /** Brand being imitated, if any. */
  imitates?: string;
  anatomy: Anatomy;
  reasons: Reason[];
  verdict: Exclude<Level, 'info'>;
  /** Links hidden inside this one (redirect parameters), analysed too. */
  nested: LinkReport[];
  /** True when the website name is written with special letters (xn--), so what people see differs from the real address. */
  disguised: boolean;
  /** Technical notes for the "Technical details" section. */
  tech: string[];
}

// ─── Public suffixes (compact) ───────────────────────────────────────────────
/** Multi-part endings under which people register names, plus hosting platforms where anyone can make a site. */
const MULTI_SUFFIX = new Set([
  'co.in', 'net.in', 'org.in', 'gov.in', 'ac.in', 'edu.in', 'res.in', 'nic.in', 'firm.in', 'gen.in', 'ind.in', 'mil.in',
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'nhs.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'co.nz', 'org.nz', 'govt.nz',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp', 'co.kr', 'or.kr', 'com.cn', 'net.cn', 'org.cn', 'gov.cn',
  'com.sg', 'edu.sg', 'gov.sg', 'com.my', 'com.hk', 'com.tw', 'co.th', 'in.th', 'com.ph', 'co.id', 'or.id', 'com.vn',
  'com.br', 'net.br', 'gov.br', 'com.mx', 'com.ar', 'com.co', 'com.pe', 'co.za', 'org.za', 'gov.za', 'co.ke', 'com.ng',
  'com.tr', 'gov.tr', 'com.sa', 'gov.sa', 'co.il', 'org.il', 'ac.il', 'com.eg', 'com.pk', 'gov.pk', 'com.bd', 'gov.bd',
  'com.np', 'com.lk', 'gov.lk', 'ae.org', 'co.ae', 'gov.ae', 'com.qa', 'com.kw', 'com.om', 'com.bh',
  'com.ru', 'org.ru', 'com.ua', 'com.pl', 'co.at', 'or.at', 'com.es', 'com.pt', 'com.gr', 'co.it',
  'us.com', 'uk.com', 'eu.com', 'cn.com', 'za.com',
]);

/** Free hosting / app platforms: each customer gets their own "website" one level below. */
const PLATFORMS: Record<string, string> = {
  'github.io': 'GitHub Pages', 'netlify.app': 'Netlify', 'vercel.app': 'Vercel', 'web.app': 'Firebase', 'firebaseapp.com': 'Firebase',
  'pages.dev': 'Cloudflare Pages', 'workers.dev': 'Cloudflare Workers', 'r2.dev': 'Cloudflare R2', 'herokuapp.com': 'Heroku',
  'blogspot.com': 'Blogger', 'wixsite.com': 'Wix', 'weebly.com': 'Weebly', 'square.site': 'Square', 'webflow.io': 'Webflow',
  '000webhostapp.com': '000webhost', 'glitch.me': 'Glitch', 'repl.co': 'Replit', 'replit.app': 'Replit', 'onrender.com': 'Render',
  'azurewebsites.net': 'Microsoft Azure', 'appspot.com': 'Google App Engine', 'ngrok.io': 'ngrok', 'ngrok-free.app': 'ngrok',
  'ngrok.app': 'ngrok', 'trycloudflare.com': 'Cloudflare tunnel', 'surge.sh': 'Surge', 'framer.website': 'Framer',
  'myshopify.com': 'Shopify', 'wordpress.com': 'WordPress.com', 'mystrikingly.com': 'Strikingly', 'carrd.co': 'Carrd',
};

/** Specific pages where anyone can build a form or page under a well-known name. */
const OPEN_PAGES: { host: RegExp; path?: RegExp; name: string }[] = [
  { host: /^forms\.gle$/, name: 'Google Forms' },
  { host: /^docs\.google\.com$/, path: /^\/forms\//, name: 'Google Forms' },
  { host: /^sites\.google\.com$/, name: 'Google Sites' },
  { host: /^storage\.googleapis\.com$/, name: 'Google Cloud Storage' },
  { host: /(^|\.)typeform\.com$/, name: 'Typeform' },
  { host: /(^|\.)jotform\.com$/, name: 'Jotform' },
  { host: /(^|\.)surveymonkey\.com$/, name: 'SurveyMonkey' },
  { host: /(^|\.)ipfs\.io$|\.ipfs\./, name: 'IPFS' },
  { host: /^(www\.)?dropbox\.com$/, name: 'Dropbox' },
  { host: /^(www\.)?wetransfer\.com$|^we\.tl$/, name: 'WeTransfer' },
  { host: /\.sharepoint\.com$/, name: 'SharePoint' },
  { host: /^1drv\.ms$|^onedrive\.live\.com$/, name: 'OneDrive' },
  { host: /^drive\.google\.com$/, name: 'Google Drive' },
];

const SHORTENERS = new Set([
  'bit.ly', 'bitly.com', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'v.gd', 'buff.ly', 'rebrand.ly', 'cutt.ly', 'shorturl.at',
  'rb.gy', 't.ly', 'tiny.cc', 's.id', 'bl.ink', 'short.io', 'shorte.st', 'adf.ly', 'surl.li', 'urlz.fr', 'trib.al', 'qrco.de',
  'qr.codes', 'tiny.one', 'shrtco.de', 'lnkd.in', 'clck.ru', 'u.to', 'x.gd', 'kutt.it', 'chilp.it', 'shorturl.asia', 'urlr.me',
  'zpr.io', 'rotf.lol', 'han.gl', 'me-qr.com', 'qrfy.io', 'l.ead.me', 'linktr.ee', 'bit.do', 'mcaf.ee', 'ln.run', 'snip.ly',
]);
/** Short links run by the brand itself — fine, but say where they belong. */
const OFFICIAL_SHORT: Record<string, string> = {
  'youtu.be': 'YouTube', 'amzn.to': 'Amazon', 'amzn.in': 'Amazon', 'wa.me': 'WhatsApp', 'fb.me': 'Facebook', 'm.me': 'Messenger',
  'g.co': 'Google', 'maps.app.goo.gl': 'Google Maps', 'aka.ms': 'Microsoft', 'apple.co': 'Apple', 'spoti.fi': 'Spotify',
};

const RISKY_TLDS: Record<string, string> = {
  zip: 'looks like a file name (".zip") but is a website', mov: 'looks like a video file name (".mov") but is a website',
  xyz: '', top: '', click: '', link: '', tk: '', ml: '', ga: '', cf: '', gq: '', buzz: '', rest: '', cam: '', icu: '',
  monster: '', work: '', support: '', loan: '', win: '', bid: '', kim: '', country: '', stream: '', download: '', racing: '',
  date: '', review: '', men: '', party: '', science: '', gdn: '', lol: '', quest: '', sbs: '', cfd: '', cyou: '', bond: '',
  online: '', site: '', live: '', shop: '', fit: '', life: '', vip: '', asia: '', mom: '', beauty: '', hair: '', skin: '',
  autos: '', boats: '', yachts: '', homes: '', motorcycles: '', ru: '', su: '', cn: '',
};

/** Common endings, used to spot bare addresses like "paypal-help.xyz/login" inside text. */
const KNOWN_TLDS = new Set([
  'com', 'net', 'org', 'in', 'io', 'co', 'info', 'biz', 'me', 'ly', 'gl', 'to', 'uk', 'au', 'us', 'ca', 'de', 'fr', 'es', 'it',
  'nl', 'be', 'ch', 'at', 'se', 'no', 'dk', 'fi', 'pl', 'pt', 'gr', 'ie', 'nz', 'sg', 'my', 'hk', 'jp', 'kr', 'ae', 'sa', 'qa',
  'pk', 'bd', 'lk', 'np', 'za', 'ng', 'ke', 'br', 'mx', 'ar', 'cl', 'pe', 'tv', 'cc', 'ws', 'app', 'dev', 'ai', 'gov', 'edu',
  'mil', 'int', 'sbi', 'bank', 'travel', 'hotel', 'hotels', 'tech', 'store', 'cloud', 'one', 'page', 'news', 'email', 'id',
  'ms', 'be', 'gle', 'gd', 'is', 'eu', 'asia', 'world', 'global', 'digital', 'services', 'network', 'company', 'group', 'help',
  ...Object.keys(RISKY_TLDS),
]);

// ─── Brands staff are likely to see imitated ────────────────────────────────
export interface Brand {
  name: string;
  /** The brand's own registrable domains. */
  domains: string[];
  /** Name fragments to look for in imitations (skeleton-compared). */
  keys: string[];
  /** Words that mean this brand in an email display name. */
  words: string[];
}

export const BRANDS: Brand[] = [
  { name: 'Booking.com', domains: ['booking.com', 'bstatic.com'], keys: ['booking'], words: ['booking.com', 'booking'] },
  { name: 'Expedia', domains: ['expedia.com', 'expedia.co.in', 'expediapartnercentral.com', 'expediagroup.com'], keys: ['expedia'], words: ['expedia'] },
  { name: 'Airbnb', domains: ['airbnb.com', 'airbnb.co.in'], keys: ['airbnb'], words: ['airbnb'] },
  { name: 'Agoda', domains: ['agoda.com', 'agoda.net'], keys: ['agoda'], words: ['agoda'] },
  { name: 'MakeMyTrip', domains: ['makemytrip.com', 'mmtcdn.com'], keys: ['makemytrip'], words: ['makemytrip', 'make my trip', 'mmt'] },
  { name: 'Goibibo', domains: ['goibibo.com'], keys: ['goibibo'], words: ['goibibo'] },
  { name: 'TripAdvisor', domains: ['tripadvisor.com', 'tripadvisor.in'], keys: ['tripadvisor'], words: ['tripadvisor', 'trip advisor'] },
  { name: 'Hotels.com', domains: ['hotels.com'], keys: ['hotelscom'], words: ['hotels.com'] },
  { name: 'Trivago', domains: ['trivago.com', 'trivago.in'], keys: ['trivago'], words: ['trivago'] },
  { name: 'Yatra', domains: ['yatra.com'], keys: ['yatra'], words: ['yatra'] },
  { name: 'Cleartrip', domains: ['cleartrip.com'], keys: ['cleartrip'], words: ['cleartrip'] },
  { name: 'EaseMyTrip', domains: ['easemytrip.com'], keys: ['easemytrip'], words: ['easemytrip'] },
  { name: 'Google', domains: ['google.com', 'google.co.in', 'gmail.com', 'googleusercontent.com', 'youtube.com', 'goo.gl', 'g.co'], keys: ['google', 'gmail'], words: ['google', 'gmail', 'google workspace'] },
  { name: 'Microsoft', domains: ['microsoft.com', 'live.com', 'outlook.com', 'office.com', 'office365.com', 'microsoftonline.com', 'sharepoint.com', 'onedrive.com', 'hotmail.com', 'aka.ms', 'msn.com', 'windows.net', 'azure.com', 'skype.com', 'bing.com', 'teams.microsoft.com'], keys: ['microsoft', 'office365', 'outlook', 'onedrive', 'sharepoint', 'hotmail'], words: ['microsoft', 'outlook', 'office 365', 'office365', 'microsoft 365', 'onedrive', 'sharepoint', 'teams'] },
  { name: 'Apple', domains: ['apple.com', 'icloud.com', 'apple.co'], keys: ['apple', 'icloud'], words: ['apple', 'icloud', 'itunes', 'app store'] },
  { name: 'PayPal', domains: ['paypal.com', 'paypal.me'], keys: ['paypal'], words: ['paypal'] },
  { name: 'Amazon', domains: ['amazon.com', 'amazon.in', 'amazon.co.uk', 'amazonaws.com', 'amzn.to', 'amzn.in', 'amazon.ae'], keys: ['amazon'], words: ['amazon'] },
  { name: 'Bank of America', domains: ['bankofamerica.com', 'bofa.com'], keys: ['bankofamerica'], words: ['bank of america'] },
  { name: 'Wells Fargo', domains: ['wellsfargo.com'], keys: ['wellsfargo'], words: ['wells fargo'] },
  { name: 'Chase', domains: ['chase.com', 'jpmorganchase.com'], keys: ['chasebank'], words: ['chase bank', 'jpmorgan chase'] },
  { name: 'HSBC', domains: ['hsbc.com', 'hsbc.co.uk', 'hsbc.com.hk', 'hsbc.co.in'], keys: ['hsbc'], words: ['hsbc'] },
  { name: 'Barclays', domains: ['barclays.co.uk', 'barclays.com', 'barclaycard.co.uk'], keys: ['barclays'], words: ['barclays'] },
  { name: 'Santander', domains: ['santander.com', 'santander.co.uk', 'bancosantander.es', 'santander.com.br'], keys: ['santander'], words: ['santander'] },
  { name: 'Revolut', domains: ['revolut.com'], keys: ['revolut'], words: ['revolut'] },
  { name: 'HDFC Bank', domains: ['hdfcbank.com', 'hdfc.com', 'hdfcbank.net'], keys: ['hdfcbank', 'hdfc'], words: ['hdfc'] },
  { name: 'ICICI Bank', domains: ['icicibank.com', 'icici.com', 'icicibank.co.in'], keys: ['icicibank', 'icici'], words: ['icici'] },
  { name: 'State Bank of India', domains: ['sbi.co.in', 'onlinesbi.sbi', 'sbi.bank.in', 'onlinesbi.com', 'sbicard.com'], keys: ['onlinesbi', 'sbi'], words: ['sbi', 'state bank'] },
  { name: 'Axis Bank', domains: ['axisbank.com', 'axisbank.co.in'], keys: ['axisbank'], words: ['axis bank'] },
  { name: 'Kotak Mahindra Bank', domains: ['kotak.com', 'kotakbank.com'], keys: ['kotakbank', 'kotak'], words: ['kotak'] },
  { name: 'Yes Bank', domains: ['yesbank.in'], keys: ['yesbank'], words: ['yes bank'] },
  { name: 'Punjab National Bank', domains: ['pnbindia.in', 'netpnb.com'], keys: ['pnbindia', 'netpnb'], words: ['punjab national bank', 'pnb'] },
  { name: 'Bank of Baroda', domains: ['bankofbaroda.in', 'bankofbaroda.com', 'bobibanking.com'], keys: ['bankofbaroda'], words: ['bank of baroda'] },
  { name: 'Paytm', domains: ['paytm.com', 'paytm.in', 'paytmbank.com'], keys: ['paytm'], words: ['paytm'] },
  { name: 'PhonePe', domains: ['phonepe.com'], keys: ['phonepe'], words: ['phonepe', 'phone pe'] },
  { name: 'Google Pay', domains: ['pay.google.com'], keys: ['googlepay', 'gpay'], words: ['google pay', 'gpay'] },
  { name: 'BHIM / NPCI', domains: ['npci.org.in', 'bhimupi.org.in'], keys: ['npci', 'bhimupi'], words: ['npci', 'bhim'] },
  { name: 'Income Tax Department', domains: ['incometax.gov.in', 'incometaxindia.gov.in'], keys: ['incometax'], words: ['income tax'] },
  { name: 'GST portal', domains: ['gst.gov.in'], keys: ['gstgov'], words: ['gst portal'] },
  { name: 'USPS', domains: ['usps.com'], keys: ['usps'], words: ['usps'] },
  { name: 'UPS', domains: ['ups.com'], keys: [], words: ['ups'] },
  { name: 'Royal Mail', domains: ['royalmail.com'], keys: ['royalmail'], words: ['royal mail'] },
  { name: 'DHL', domains: ['dhl.com', 'dhl.co.in', 'dhl.de'], keys: ['dhl'], words: ['dhl'] },
  { name: 'FedEx', domains: ['fedex.com'], keys: ['fedex'], words: ['fedex'] },
  { name: 'Blue Dart', domains: ['bluedart.com'], keys: ['bluedart'], words: ['blue dart', 'bluedart'] },
  { name: 'India Post', domains: ['indiapost.gov.in'], keys: ['indiapost'], words: ['india post'] },
  { name: 'WhatsApp', domains: ['whatsapp.com', 'whatsapp.net', 'wa.me'], keys: ['whatsapp'], words: ['whatsapp'] },
  { name: 'Facebook / Meta', domains: ['facebook.com', 'fb.com', 'fb.me', 'meta.com', 'instagram.com', 'messenger.com', 'm.me'], keys: ['facebook', 'instagram', 'meta'], words: ['facebook', 'meta', 'instagram'] },
  { name: 'LinkedIn', domains: ['linkedin.com', 'lnkd.in'], keys: ['linkedin'], words: ['linkedin'] },
  { name: 'DocuSign', domains: ['docusign.com', 'docusign.net'], keys: ['docusign'], words: ['docusign'] },
  { name: 'Adobe', domains: ['adobe.com', 'adobesign.com', 'acrobat.com'], keys: ['adobe'], words: ['adobe', 'acrobat'] },
  { name: 'Dropbox', domains: ['dropbox.com'], keys: ['dropbox'], words: ['dropbox'] },
  { name: 'Netflix', domains: ['netflix.com'], keys: ['netflix'], words: ['netflix'] },
];

/** Webmail anyone can sign up for — fine for people, odd for companies. */
export const FREE_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'ymail.com', 'outlook.com', 'hotmail.com', 'live.com',
  'msn.com', 'aol.com', 'icloud.com', 'me.com', 'rediffmail.com', 'protonmail.com', 'proton.me', 'zoho.com', 'zohomail.in',
  'mail.com', 'gmx.com', 'gmx.net', 'yandex.com', 'yandex.ru', 'mail.ru', 'tutanota.com', 'tuta.io', 'hey.com', 'fastmail.com',
]);

// ─── Text helpers ───────────────────────────────────────────────────────────
const BASE = 36, TMIN = 1, TMAX = 26, SKEW = 38, DAMP = 700;
function adapt(delta: number, points: number, first: boolean): number {
  delta = first ? Math.floor(delta / DAMP) : delta >> 1;
  delta += Math.floor(delta / points);
  let k = 0;
  while (delta > ((BASE - TMIN) * TMAX) >> 1) { delta = Math.floor(delta / (BASE - TMIN)); k += BASE; }
  return k + Math.floor(((BASE - TMIN + 1) * delta) / (delta + SKEW));
}

/** RFC 3492 Punycode decoder for one label (without the "xn--" prefix). Throws on bad input. */
export function punyDecode(input: string): string {
  const out: number[] = [];
  let n = 128, i = 0, bias = 72;
  const b = input.lastIndexOf('-');
  for (let j = 0; j < Math.max(b, 0); j++) {
    if (input.charCodeAt(j) >= 0x80) throw new Error('bad punycode');
    out.push(input.charCodeAt(j));
  }
  for (let idx = b > 0 ? b + 1 : 0; idx < input.length;) {
    const oldi = i;
    let w = 1;
    for (let k = BASE; ; k += BASE) {
      if (idx >= input.length) throw new Error('bad punycode');
      const c = input.charCodeAt(idx++);
      const digit = c >= 48 && c <= 57 ? c - 22 : c >= 65 && c <= 90 ? c - 65 : c >= 97 && c <= 122 ? c - 97 : BASE;
      if (digit >= BASE) throw new Error('bad punycode');
      i += digit * w;
      const t = k <= bias ? TMIN : k >= bias + TMAX ? TMAX : k - bias;
      if (digit < t) break;
      w *= BASE - t;
    }
    const len = out.length + 1;
    bias = adapt(i - oldi, len, oldi === 0);
    n += Math.floor(i / len);
    i %= len;
    out.splice(i++, 0, n);
  }
  return String.fromCodePoint(...out);
}

/** Turn xn-- labels back into the letters a person sees. */
export function toUnicodeHost(host: string): string {
  return host.split('.').map(l => {
    if (!/^xn--/i.test(l)) return l;
    try { return punyDecode(l.slice(4).toLowerCase()); } catch { return l; }
  }).join('.');
}

/** Letters from other alphabets that look like Latin ones. */
const CONFUSABLE: Record<string, string> = {
  // Cyrillic
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'у': 'y', 'х': 'x', 'і': 'i', 'ј': 'j', 'ѕ': 's', 'һ': 'h', 'ԁ': 'd',
  'ӏ': 'l', 'к': 'k', 'м': 'm', 'ո': 'n', 'ԛ': 'q', 'ԝ': 'w', 'ь': 'b', 'в': 'b', 'п': 'n', 'т': 't', 'г': 'r',
  // Greek
  'α': 'a', 'ο': 'o', 'ρ': 'p', 'ν': 'v', 'ι': 'i', 'κ': 'k', 'τ': 't', 'υ': 'u', 'ε': 'e', 'χ': 'x', 'ω': 'w', 'β': 'b',
  // Latin look-alikes
  'ı': 'i', 'ł': 'l', 'ɩ': 'i', 'ɡ': 'g', 'ɑ': 'a', 'ß': 'ss', 'ø': 'o', 'đ': 'd', 'ħ': 'h',
};

/** A simplified "shape" of a name, so b00king, bооking (Cyrillic) and booklng all compare equal to booking. */
export function skeleton(s: string): string {
  let t = s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  t = [...t].map(ch => CONFUSABLE[ch] ?? ch).join('');
  t = t.replace(/0/g, 'o').replace(/[1!|]/g, 'l').replace(/3/g, 'e').replace(/5/g, 's').replace(/\$/g, 's').replace(/@/g, 'a');
  t = t.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/i/g, 'l');
  return t.replace(/[-_.]/g, '');
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

function scriptOf(ch: string): 'latin' | 'cyrillic' | 'greek' | 'other' | 'common' {
  const c = ch.codePointAt(0)!;
  if (/[0-9\-_.]/.test(ch)) return 'common';
  if (c < 0x250 || (c >= 0x1e00 && c <= 0x1eff)) return 'latin';
  if (c >= 0x400 && c <= 0x52f) return 'cyrillic';
  if (c >= 0x370 && c <= 0x3ff) return 'greek';
  return 'other';
}

// ─── Domains ────────────────────────────────────────────────────────────────
export function isIpHost(host: string): boolean {
  return /^\[?[0-9a-f:]+\]?$/i.test(host) && host.includes(':') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

/** The part of a host name someone actually registered: "secure.booking-help.co.uk" → "booking-help.co.uk". */
export function registrable(host: string): string {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (isIpHost(h)) return h;
  const labels = h.split('.');
  if (labels.length <= 2) return h;
  const last2 = labels.slice(-2).join('.');
  const last3 = labels.slice(-3).join('.');
  if (PLATFORMS[last3] || MULTI_SUFFIX.has(last3)) return labels.slice(-4).join('.');
  if (PLATFORMS[last2] || MULTI_SUFFIX.has(last2)) return labels.length >= 3 ? last3 : h;
  return last2;
}

/** Ending of a registrable domain: "co.in", "com", "github.io". */
export function suffixOf(site: string): string {
  const labels = site.split('.');
  if (labels.length >= 3) {
    const l2 = labels.slice(-2).join('.');
    if (MULTI_SUFFIX.has(l2) || PLATFORMS[l2]) return l2;
  }
  if (labels.length >= 4) {
    const l3 = labels.slice(-3).join('.');
    if (PLATFORMS[l3]) return l3;
  }
  return labels[labels.length - 1];
}

function platformOf(site: string): string | undefined {
  const s = suffixOf(site);
  return PLATFORMS[s];
}

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith('.' + domain);
}

export function officialBrand(host: string): Brand | undefined {
  const h = host.toLowerCase();
  return BRANDS.find(b => b.domains.some(d => hostMatches(h, d)));
}

/** Brand list for one check: built-in brands plus the user's own organisation domains. */
export function brandsWith(orgDomains: string[] = []): Brand[] {
  const org = orgDomains.map(d => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')).filter(d => /\./.test(d));
  if (!org.length) return BRANDS;
  const core = (d: string) => { const s = registrable(d); return s.slice(0, s.length - suffixOf(s).length - 1); };
  return [
    { name: 'your organisation', domains: org, keys: [...new Set(org.map(core).filter(k => k.length >= 3))], words: [] },
    ...BRANDS,
  ];
}

export interface DomainFinding {
  site: string;
  official?: Brand;
  imitates?: Brand;
  reasons: Reason[];
}

/**
 * Lookalike / brand-abuse checks on a host name. Used for link hosts and for email sender domains.
 */
export function analyseDomain(host: string, orgDomains: string[] = []): DomainFinding {
  const reasons: Reason[] = [];
  const brands = brandsWith(orgDomains);
  const h = host.toLowerCase().replace(/\.$/, '');
  const shown = toUnicodeHost(h);
  const site = registrable(h);
  const siteShown = toUnicodeHost(site);
  const official = brands.find(b => b.domains.some(d => hostMatches(h, d)));
  const suffix = suffixOf(site);
  const core = site.slice(0, Math.max(0, site.length - suffix.length - 1));
  const coreShown = toUnicodeHost(core);
  let imitates: Brand | undefined;

  // Special letters / mixed alphabets.
  if (/(^|\.)xn--/i.test(h)) {
    const scripts = new Set([...shown.replace(/\./g, '')].map(scriptOf).filter(s => s !== 'common'));
    if (scripts.size > 1) {
      reasons.push({ level: 'bad', weight: 9, title: 'Uses letters from another alphabet that look the same',
        detail: `"${shown}" looks like normal letters, but some come from another alphabet. Its real address is "${h}". Scammers do this so a fake looks exactly like the real one.`,
        tech: `The name mixes ${[...scripts].join(' and ')} letters. Shown as "${shown}", real (encoded) address "${h}".` });
    } else {
      reasons.push({ level: 'warn', weight: 4, title: 'Uses special (non-English) letters',
        detail: `It shows as "${shown}" but the real address is "${h}". Fine for some local-language sites, but also used to fake well-known names.`,
        tech: `Encoded (punycode) address: "${h}", shown as "${shown}".` });
    }
  }

  if (!official) {
    const sk = skeleton(coreShown);
    const rawTokens = coreShown.split(/[-_]/).filter(Boolean);
    const tokens = rawTokens.map(skeleton);
    for (const b of brands) {
      for (const key of b.keys) {
        const k = skeleton(key);
        if (!k) continue;
        const literalSame = coreShown.toLowerCase() === key;
        let hit = '';
        const ti = tokens.indexOf(k);
        if (sk === k) hit = literalSame ? 'same-name' : 'disguised';
        else if (k.length >= 5 && levenshtein(sk, k) <= (k.length >= 9 ? 2 : 1)) hit = 'typo';
        else if (ti >= 0 && rawTokens[ti].toLowerCase() !== key) hit = 'disguised';
        else if (k.length >= 5 && tokens.some(t => t !== k && levenshtein(t, k) <= (k.length >= 9 ? 2 : 1))) hit = 'typo';
        else if (ti >= 0) hit = 'contains';
        else if (k.length >= 6 && sk.startsWith(k)) hit = 'contains';
        else if (k.length >= 4 && tokens.some(t => t.startsWith(k))) hit = 'starts';
        else if (k.length >= 6 && sk.includes(k)) hit = 'inside';
        if (!hit) continue;
        imitates = b;
        const owner = b.name === 'your organisation' ? 'your organisation' : b.name;
        const real = b.domains[0];
        if (hit === 'same-name') {
          reasons.push({ level: 'warn', weight: 6, title: `Uses ${owner}'s name with a different ending`,
            detail: `"${site}" is not ${real}. Big companies sometimes own other endings, but scammers register them too. Check the address you normally use.` });
        } else if (hit === 'disguised' || hit === 'typo') {
          reasons.push({ level: 'bad', weight: 10, title: `Pretends to be ${owner}`,
            detail: `"${site}" is made to look like ${real}, but it is a different website${hit === 'disguised' ? ' (letters are swapped for look-alike characters)' : ' (one or two letters are changed)'}.` });
        } else if (hit === 'starts' || hit === 'inside') {
          reasons.push({ level: 'warn', weight: 5, title: `Contains ${owner}'s name`,
            detail: `"${site}" includes "${key}" but does not belong to ${owner} (their site is ${real}). It may be an unrelated business — or an imitation.` });
        } else {
          reasons.push({ level: 'bad', weight: 8, title: `Uses ${owner}'s name, but is not ${owner}`,
            detail: `"${site}" contains "${key}", but it does not belong to ${owner} (their site is ${real}). Anyone can register a name like this.` });
        }
        break;
      }
      if (imitates) break;
    }

    // Brand placed in the sub-domain part: booking.com.secure-check.xyz
    if (!imitates && h !== site) {
      const subPart = shown.slice(0, shown.length - siteShown.length - 1);
      const subTokens = subPart.split(/[-.]/).filter(Boolean).map(skeleton);
      for (const b of brands) {
        const k = b.keys.map(skeleton).find(k => k.length >= 3 && subTokens.includes(k));
        const domHit = b.domains.find(d => subPart.toLowerCase().includes(d));
        if (k || domHit) {
          imitates = b;
          reasons.push({ level: 'bad', weight: 9, title: `"${domHit ?? b.name}" is only at the front — the real site is ${siteShown}`,
            detail: `Web addresses are read from the right. Everything before "${site}" can be typed by whoever owns that site, so this is not ${b.name === 'your organisation' ? 'your organisation' : b.name}.` });
          break;
        }
      }
    }
  }
  return { site, official, imitates, reasons };
}

// ─── Link analysis ──────────────────────────────────────────────────────────
const REDIRECT_KEYS = /^(url|u|redirect|redirect_uri|redirect_url|redirecturl|redir|next|continue|return|returnurl|return_url|returnto|goto|go|target|dest|destination|link|out|to|q|r|ref|forward|view|page|site|data|rurl|service|callback|success_url)$/i;

const BAD_SCHEMES: Record<string, string> = {
  'javascript:': 'This is not a website — it runs code in your browser when clicked.',
  'data:': 'This is not a website — the whole page is hidden inside the link itself, a common way to show fake sign-in pages.',
  'vbscript:': 'This runs a script when clicked.',
  'ms-msdt:': 'This opens a Windows troubleshooting tool that has been used to install malware.',
  'search-ms:': 'This opens Windows search pointed at files somewhere else — used to trick people into running files.',
  'ms-officecmd:': 'This tells Office apps to run a command.',
  'file:': 'This opens a file on your computer or the network, not a website.',
};

function looksRandom(label: string): boolean {
  if (label.length < 12) return false;
  const letters = label.replace(/[^a-z]/g, '');
  const vowels = (letters.match(/[aeiou]/g) || []).length;
  const digits = (label.match(/\d/g) || []).length;
  const counts: Record<string, number> = {};
  for (const ch of label) counts[ch] = (counts[ch] || 0) + 1;
  const entropy = -Object.values(counts).reduce((s, n) => s + (n / label.length) * Math.log2(n / label.length), 0);
  return (letters.length > 0 && vowels / letters.length < 0.2) || (digits >= 4 && digits / label.length > 0.25) || entropy > 3.9;
}

function safeDecode(s: string): string {
  try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; }
}

function levelOf(reasons: Reason[]): Exclude<Level, 'info'> {
  if (reasons.some(r => r.level === 'bad')) return 'bad';
  if (reasons.some(r => r.level === 'warn')) return 'warn';
  return 'ok';
}

export function sortReasons(reasons: Reason[]): Reason[] {
  const order: Record<Level, number> = { bad: 0, warn: 1, info: 2, ok: 3 };
  return [...reasons].sort((a, b) => order[a.level] - order[b.level] || b.weight - a.weight);
}

/** Analyse one link. Never opens it. */
export function analyseLink(raw: string, orgDomains: string[] = [], depth = 0): LinkReport {
  const input = raw.trim();
  const reasons: Reason[] = [];
  const blank: Anatomy = { scheme: '', userinfo: '', sub: '', site: '', port: '', rest: '' };
  const fail = (title: string, detail: string, level: Level = 'warn'): LinkReport => ({
    input, valid: false, scheme: '', host: '', hostShown: '', site: '', isIp: false, anatomy: { ...blank, rest: input },
    reasons: [{ level, weight: 5, title, detail }], verdict: level === 'bad' ? 'bad' : level === 'ok' ? 'ok' : 'warn', nested: [], disguised: false, tech: [`Full text: ${input}`],
  });

  const schemeM = /^([a-z][a-z0-9+.-]*:)(\/\/)?/i.exec(input);
  const scheme = schemeM ? schemeM[1].toLowerCase() : '';
  if (scheme && BAD_SCHEMES[scheme]) {
    const level: Level = scheme === 'file:' ? 'warn' : 'bad';
    return { ...fail(scheme === 'file:' ? 'Opens a file, not a website' : `Dangerous link type (${scheme})`, BAD_SCHEMES[scheme], level), scheme };
  }
  if (scheme && !['http:', 'https:', 'ftp:'].includes(scheme) && !(schemeM && schemeM[2])) {
    // e.g. "booking.com:443/..." would be misread as scheme — only treat as non-web when no host-like part follows.
    if (!/^[a-z0-9-]+\.[a-z]/i.test(input)) {
      return { ...fail('Not a web address', `This starts with "${scheme}", which opens an app rather than a website. Only use it if you know what it is.`, 'info'), scheme };
    }
  }

  // Raw authority, before the browser tidies it up — needed to explain "@" and disguised IPs.
  const noScheme = schemeM && schemeM[2] ? input.slice(schemeM[0].length) : input.replace(/^\/\//, '');
  const authEnd = noScheme.search(/[/?#\\]/);
  const rawAuthority = authEnd < 0 ? noScheme : noScheme.slice(0, authEnd);

  let url: URL;
  try {
    url = new URL(scheme && schemeM && schemeM[2] ? input : 'http://' + input.replace(/^\/\//, ''));
  } catch {
    return fail('This doesn\'t look like a complete web address', 'Check it was copied in full.', 'info');
  }
  if (!url.hostname) return fail('No website in this link', 'There is no website name to check.', 'info');

  const host = url.hostname.toLowerCase();
  const hostShown = toUnicodeHost(host);
  const isIp = isIpHost(host);
  const site = registrable(host);
  const siteShown = toUnicodeHost(site);
  let official: Brand | undefined;
  let imitates: Brand | undefined;

  // "@" trick
  const at = rawAuthority.lastIndexOf('@');
  if (at >= 0) {
    const before = rawAuthority.slice(0, at);
    reasons.push({ level: 'bad', weight: 10, title: `The "${before}" part is a disguise`,
      detail: `Everything before the "@" is ignored by the browser. This link really goes to ${host}.` });
  }

  if (isIp) {
    const rawHost = rawAuthority.slice(at + 1).replace(/:\d+$/, '');
    const disguised = rawHost.toLowerCase() !== host && !rawHost.startsWith('[');
    reasons.push({ level: 'bad', weight: 9, title: 'Goes to a bare computer address, not a named website',
      detail: `${disguised ? `"${rawHost}" is a disguised way of writing ${host}. ` : ''}Real companies use names (like paypal.com), not number addresses. Links like this are often used to avoid being blocked.` });
  } else {
    const d = analyseDomain(host, orgDomains);
    official = d.official;
    imitates = d.imitates;
    reasons.push(...d.reasons);

    const tld = host.split('.').pop()!;
    if (!official && tld in RISKY_TLDS) {
      const special = RISKY_TLDS[tld];
      reasons.push({ level: 'warn', weight: special ? 5 : 3, title: special ? `".${tld}" ${special}` : `".${tld}" addresses are often used for scams`,
        detail: special ? 'People see the name and think it is a file. Be very careful.' : `".${tld}" names are cheap and easy to get, so many scam sites use them. Genuine sites use them too — treat it as one warning sign.` });
    }
    const plat = platformOf(site);
    if (plat && !official) {
      reasons.push({ level: 'warn', weight: 4, title: `Made on ${plat}, where anyone can make a site`,
        detail: `The real website is "${site}", a page someone built on ${plat}. The address alone does not tell you who made it.` });
    }
    const open = OPEN_PAGES.find(o => o.host.test(host) && (!o.path || o.path.test(url.pathname)));
    if (open) {
      reasons.push({ level: 'warn', weight: 3, title: `A ${open.name} page — anyone can create one`,
        detail: `${open.name} is genuine, but anyone can make a page or form there. Never type passwords, card numbers or OTPs into a form you were sent.` });
    }
    if (SHORTENERS.has(host) || SHORTENERS.has(site)) {
      reasons.push({ level: 'warn', weight: 6, title: 'Short link — the real destination is hidden',
        detail: 'A short link sends you somewhere else, and there is no way to see where without opening it. If you weren\'t expecting it, ask the sender for the full address.' });
    } else if (OFFICIAL_SHORT[host] || OFFICIAL_SHORT[site]) {
      reasons.push({ level: 'info', weight: 2, title: `${OFFICIAL_SHORT[host] ?? OFFICIAL_SHORT[site]}'s own short link`,
        detail: 'This short link service belongs to the company itself, but it can still point to anything on their platform.' });
    }
    const labels = host.split('.');
    if (host.length > 60 || labels.length > 5) {
      reasons.push({ level: 'warn', weight: 3, title: 'Unusually long address',
        detail: 'Very long addresses with many dots are often used to push the real website name out of view on phones.' });
    }
    const coreLabel = site.split('.')[0];
    if (!official && looksRandom(coreLabel)) {
      reasons.push({ level: 'warn', weight: 3, title: 'The website name looks random',
        detail: `"${site}" looks like jumbled letters. Throwaway scam sites often have names like this.` });
    }
    if (/%[0-9a-f]{2}/i.test(rawAuthority)) {
      reasons.push({ level: 'bad', weight: 8, title: 'The website name is hidden with codes',
        detail: 'Parts of the website name are written as "%" codes so you can\'t read it. Genuine links never do this.' });
    }
    if (official) {
      reasons.push({ level: 'ok', weight: 5, title: `This is ${official.name === 'your organisation' ? 'your organisation\'s' : `the real ${official.name}`} website`,
        detail: `${siteShown} belongs to ${official.name}. Still check that you expected this link.` });
    }
  }

  if (scheme === 'http:') {
    reasons.push({ level: 'warn', weight: 2, title: 'Not a secure (https) link',
      detail: 'Anything you type on this page could be seen by others on the same network. Never enter passwords or card details on an "http://" page.' });
  }
  if (url.port && !['80', '443'].includes(url.port)) {
    reasons.push({ level: 'warn', weight: 3, title: `Uses an unusual door (port ${url.port})`,
      detail: 'Normal websites don\'t need a number after the name. It is common for test servers and for some scam sites.' });
  }
  const restRaw = url.pathname + url.search + url.hash;
  const pct = (restRaw.match(/%[0-9a-f]{2}/gi) || []).length * 3;
  if (restRaw.length > 40 && pct / restRaw.length > 0.3) {
    reasons.push({ level: 'warn', weight: 2, title: 'Much of the link is scrambled',
      detail: 'A large part of the address is written as "%" codes, which hides what it says.' });
  }
  if (/\.(exe|scr|msi|bat|cmd|js|vbs|hta|iso|img|apk|lnk|ps1|jar)$/i.test(url.pathname)) {
    reasons.push({ level: 'bad', weight: 8, title: 'Downloads a program',
      detail: `The link ends in "${url.pathname.split('.').pop()}", a file that can install software on your device. Don't open it unless you were expecting it.` });
  } else if (/\.(zip|rar|7z|docm|xlsm|pptm)$/i.test(url.pathname)) {
    reasons.push({ level: 'warn', weight: 4, title: 'Downloads a file',
      detail: `The link downloads a ".${url.pathname.split('.').pop()}" file. Scam emails often use files like this to hide fake sign-in pages or malware.` });
  }
  if (/(login|log-in|signin|sign-in|verify|verification|account|password|secure|update|confirm|unlock|wallet|kyc|otp|billing|payment|invoice)/i.test(host) && !official && !isIp) {
    reasons.push({ level: 'warn', weight: 3, title: 'The website name uses "sign-in" words',
      detail: 'Words like "secure", "verify" or "login" in the name are meant to make a site feel official. Real companies rarely need them in their address.' });
  }

  // Links hidden inside this link.
  const nested: LinkReport[] = [];
  if (depth < 3) {
    const seen = new Set<string>();
    const candidates: string[] = [];
    url.searchParams.forEach((v, k) => {
      const val = safeDecode(v).trim();
      if (/^(https?:)?\/\/[^/\s]+\.[^/\s]+/i.test(val) || (REDIRECT_KEYS.test(k) && /^www\.[^/\s]+\.[a-z]{2,}/i.test(val))) candidates.push(val);
    });
    const inPath = /\/(https?(?::|%3A)(?:\/|%2F){2}[^?#\s]+)/i.exec(url.pathname);
    if (inPath) candidates.push(safeDecode(inPath[1]));
    if (url.hash.length > 1) {
      const h = safeDecode(url.hash.slice(1));
      const m = /(https?:\/\/[^\s&]+)/i.exec(h);
      if (m) candidates.push(m[1]);
    }
    for (const c of candidates) {
      const norm = c.startsWith('//') ? 'https:' + c : c;
      if (seen.has(norm)) continue;
      seen.add(norm);
      const inner = analyseLink(norm, orgDomains, depth + 1);
      if (!inner.valid) continue;
      if (inner.site === site) continue;
      nested.push(inner);
      reasons.push({
        level: inner.verdict === 'bad' ? 'bad' : 'warn', weight: inner.verdict === 'bad' ? 9 : 4,
        title: `Passes you on to ${inner.host}`,
        detail: `Hidden inside this link is a second address. After opening ${siteShown}${official ? ` (${official.name})` : ''}, you may be sent on to ${inner.site}. ${inner.verdict === 'bad' ? 'That second site looks dangerous — see below.' : 'See below for what we found about it.'}`,
      });
    }
  }

  const sub = !isIp && host !== site ? hostShown.slice(0, hostShown.length - siteShown.length) : '';
  const anatomy: Anatomy = {
    scheme: scheme && schemeM && schemeM[2] ? scheme + '//' : '',
    userinfo: at >= 0 ? rawAuthority.slice(0, at + 1) : '',
    sub, site: isIp ? host : siteShown, port: url.port ? ':' + url.port : '', rest: url.pathname === '/' && !url.search && !url.hash && !/\/$/.test(input) ? '' : safeDecodeKeep(restRaw),
  };
  const sorted = sortReasons(reasons);
  return {
    input, valid: true, scheme, host, hostShown, site, isIp, official: official?.name, imitates: imitates?.name, anatomy,
    reasons: sorted, verdict: levelOf(sorted), nested,
    disguised: !isIp && site !== siteShown,
    tech: techNotes(input, host, sorted),
  };
}

function techNotes(input: string, host: string, reasons: Reason[]): string[] {
  const out = [`Full address: ${input}`, `Server name: ${host}`];
  for (const r of reasons) if (r.tech) out.push(r.tech);
  return out;
}

/** The real website for display: the encoded form when the name is disguised with look-alike letters. */
export function realSite(r: LinkReport): { name: string; looksLike?: string } {
  if (!r.valid) return { name: r.input };
  if (r.isIp) return { name: r.host };
  if (r.disguised) return { name: r.site, looksLike: r.anatomy.site };
  return { name: r.anatomy.site };
}

function safeDecodeKeep(s: string): string {
  try { return decodeURI(s); } catch { return s; }
}

/** Every link written in a piece of text (full URLs, www. addresses and bare domains with a known ending). */
export function extractLinks(text: string): { url: string; index: number }[] {
  const out: { url: string; index: number }[] = [];
  const re = /\b(?:https?|ftp|file):\/\/[^\s<>"'`]+|\b(?:javascript|data|vbscript|ms-msdt|search-ms):[^\s<>"'`]+|\bwww\.[^\s<>"'`]+|(?:^|(?<=[\s(<"'[]))(?:[a-z0-9\u00a1-\uffff](?:[a-z0-9\u00a1-\uffff-]{0,62})\.)+(?:xn--[a-z0-9-]+|[a-z]{2,24})(?::\d{2,5})?(?:[/?#][^\s<>"'`]*)?/giu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let u = m[0];
    // Drop trailing punctuation; keep a ")" only when it closes a "(" inside the link (Wikipedia style).
    for (;;) {
      const last = u[u.length - 1];
      if (/[.,;:!?'"\]}>]/.test(last)) { u = u.slice(0, -1); continue; }
      if (last === ')' && (u.match(/\(/g) || []).length < (u.match(/\)/g) || []).length) { u = u.slice(0, -1); continue; }
      break;
    }
    const isFull = /^[a-z][a-z0-9+.-]*:/i.test(u) || /^www\./i.test(u);
    if (!isFull) {
      const hostPart = u.split(/[/?#:]/)[0];
      const tld = hostPart.split('.').pop()!.toLowerCase();
      if (!KNOWN_TLDS.has(tld) && !/^xn--/.test(tld)) continue;
      // Skip e-mail addresses (handled separately) and file names like report.zip without a path.
      const pre = text[m.index - 1];
      if (pre === '@') continue;
      if (/^\d+(\.\d+)+$/.test(hostPart)) continue;
    }
    out.push({ url: u, index: m.index + (m[0].length - m[0].trimStart().length) });
  }
  return out;
}

export function verdictText(v: Exclude<Level, 'info'>): string {
  return v === 'bad' ? 'Dangerous' : v === 'warn' ? 'Be careful' : 'Looks safe';
}

export const LINK_EXAMPLE = [
  'Here are some links to try:',
  'https://www.amazon.com/gp/help/customer/display.html',
  'https://paypal.com.account-verify.xyz/login?case=48213',
  'http://b00king-extranet.com/secure/account',
  'https://xn--bking-jyea.com/extranet',
  'https://www.google.com/url?q=https://hsbc-account-update.top/verify&sa=D',
  'https://bit.ly/3xYz9Qk',
  'https://expedia.com@198.51.100.23/partner/payments',
  'invoice-portal.web.app/view?id=88123',
].join('\n');
