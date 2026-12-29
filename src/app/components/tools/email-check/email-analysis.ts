/**
 * Suspicious-email analysis — pure functions. Uses the shared link engine for every link and the
 * sender's domain. Nothing is fetched; links are never opened.
 */
import {
  BRANDS, FREE_MAIL, Level, LinkReport, analyseDomain, analyseLink, brandsWith, extractLinks, registrable, sortReasons,
} from '../link-check/link-analysis';
import { ParsedEmail, parseEmail } from './email-parse';

export type Group = 'sender' | 'checks' | 'links' | 'words' | 'attachments' | 'general';

export interface EmailReason {
  level: Level;
  weight: number;
  group: Group;
  title: string;
  detail: string;
  evidence?: string[];
}

export interface LinkItem { href: string; text: string; report: LinkReport; mismatch?: string }

export interface Segment { text: string; level?: Level }

export interface EmailReport {
  parsed: ParsedEmail;
  verdict: 'bad' | 'warn' | 'ok';
  reasons: EmailReason[];
  links: LinkItem[];
  segments: Segment[];
}

interface WordRule { id: string; level: Level; weight: number; title: string; detail: string; re: RegExp[] }

const WORD_RULES: WordRule[] = [
  { id: 'pay-change', level: 'bad', weight: 9, title: 'Asks you to pay to new or changed bank details',
    detail: 'This is the most costly scam for businesses. Before paying, phone the company on a number you already have (not one in this email) and confirm the details.',
    re: [/\b(?:new|updated?|changed?|revised|different|alternate)\s+(?:bank(?:ing)?|account|beneficiary|payment|remittance)\s+(?:details?|information|info|number|account)\b/gi,
      /\bchange\s+(?:of|in|to)\s+(?:our\s+)?(?:bank|account|beneficiary|banking)\b/gi,
      /\bupdate\s+(?:our|the|your\s+records\s+with\s+our)\s+(?:bank|banking|beneficiary|account)\s+(?:details|information|account)\b/gi,
      /\b(?:our|the)\s+(?:old|previous)\s+(?:bank\s+)?account\s+(?:is|has\s+been)\s+(?:closed|frozen|under\s+audit|blocked)\b/gi] },
  { id: 'gift', level: 'bad', weight: 9, title: 'Asks for gift cards or vouchers',
    detail: 'No real company, manager or government office asks to be paid in gift cards. This is always a scam.',
    re: [/\b(?:gift\s?cards?|google\s+play\s+(?:cards?|codes?|vouchers?)|itunes\s+(?:cards?|codes?)|apple\s+gift\s+cards?|amazon\s+(?:pay\s+)?(?:gift\s+)?(?:cards?|vouchers?)|steam\s+(?:cards?|wallet\s+codes?)|scratch\s+(?:off\s+)?the\s+(?:back|code))\b/gi] },
  { id: 'secret', level: 'warn', weight: 6, title: 'Asks you to keep it quiet or not to call',
    detail: 'Scammers pretending to be a manager often say they are busy, in a meeting or travelling, so you won\'t check with them. Call them on their usual number.',
    re: [/\b(?:keep\s+(?:this|it)\s+(?:confidential|between\s+us|private|quiet)|don'?t\s+(?:tell|discuss\s+(?:this\s+)?with|share\s+(?:this\s+)?with)\s+anyone|i'?m\s+(?:in\s+a\s+meeting|travelling|traveling|in\s+a\s+conference|busy)(?:\s+(?:and|so))?\s+(?:can'?t|cannot|unable\s+to)\s+(?:talk|call|take\s+calls)|are\s+you\s+(?:available|at\s+your\s+desk)\??|reply\s+only\s+(?:by|via)\s+email|do\s+not\s+call)\b/gi] },
  { id: 'creds', level: 'warn', weight: 6, title: 'Asks for passwords, OTPs or card details',
    detail: 'Real companies never ask you to send or type your password, OTP, PIN or card security code from an email link.',
    re: [/\b(?:password|passcode|OTP|one[-\s]time\s+(?:password|code|pin)|verification\s+code|security\s+code|\bPIN\b|CVV|CVC|card\s+(?:number|details)|net\s?banking\s+(?:details|credentials|password)|login\s+(?:details|credentials)|log\s?in\s+details|sign[-\s]in\s+details|credentials)\b/gi] },
  { id: 'verify', level: 'warn', weight: 5, title: 'Asks you to "verify" or "update" your account',
    detail: 'This is how most fake sign-in pages are sent. If you think it might be real, go to the website yourself instead of using the link.',
    re: [/\b(?:verify|confirm|validate|re-?activate|unlock|restore)\s+(?:your\s+)?(?:account|identity|details|information|email|mailbox|property|listing|payment\s+method)\b/gi,
      /\bupdate\s+(?:your\s+)?(?:account|details|information|KYC|payment\s+(?:method|details)|billing)\b/gi, /\bKYC\b/g] },
  { id: 'urgent', level: 'warn', weight: 4, title: 'Pushes you to act fast or threatens you',
    detail: 'Scams rush you so you don\'t stop to check. A real company will give you time and won\'t threaten to close things straight away.',
    re: [/\b(?:urgent(?:ly)?|immediately|as\s+soon\s+as\s+possible|ASAP|within\s+(?:the\s+next\s+)?(?:\d{1,2}|twenty[-\s]four|forty[-\s]eight)\s*(?:hours|hrs|minutes)|today\s+only|final\s+(?:notice|warning|reminder)|last\s+(?:chance|warning|reminder)|act\s+now|right\s+away|without\s+delay)\b/gi,
      /\b(?:account|listing|property|mailbox|service)\s+(?:will\s+be|has\s+been|is\s+being)\s+(?:suspended|closed|blocked|locked|deactivated|terminated|restricted|deleted|removed)\b/gi,
      /\b(?:legal\s+action|penalty|police\s+complaint|arrest|court\s+notice)\b/gi] },
  { id: 'booking', level: 'warn', weight: 4, title: 'Uses a common story aimed at online sellers and hosts',
    detail: 'Fake customer complaints, review threats and "confirm your listing" messages are often sent to shops, hosts and small businesses. Log in to the website yourself, not through this email.',
    re: [/\b(?:(?:guest|customer|buyer)\s+(?:complaint|claim|review)|negative\s+review|(?:reservation|booking|order|payout)\s+(?:has\s+been\s+|was\s+)?(?:cancelled|canceled|on\s+hold|disputed)|(?:confirm|verify)\s+(?:your\s+)?(?:property|listing|hotel)|extranet|(?:partner|seller)\s+(?:hub|centre|center|portal)|chargeback|bed\s?bugs?)\b/gi] },
  { id: 'prize', level: 'warn', weight: 5, title: 'Promises a prize, reward or refund',
    detail: 'Unexpected winnings, cash-back or refunds that need you to click or pay a small fee are scams.',
    re: [/\b(?:you\s+(?:have\s+)?won|winner|lottery|lucky\s+draw|claim\s+your\s+(?:reward|prize|refund|gift)|cash\s?back\s+reward|congratulations,?\s+you|tax\s+refund)\b/gi] },
  { id: 'money', level: 'info', weight: 2, title: 'Talks about payments or invoices',
    detail: 'Many genuine emails do, but invoice and payment emails are the most common way scams arrive. Check the sender carefully.',
    re: [/\b(?:invoice|payment\s+(?:link|request|due|pending|overdue|reminder)|overdue|outstanding\s+(?:amount|balance|payment)|wire\s+transfer|bank\s+transfer|remittance|transfer\s+(?:the\s+)?(?:amount|funds|money)|pay\s+(?:now|immediately|today))\b/gi] },
  { id: 'attach-words', level: 'warn', weight: 3, title: 'Points you to an attachment or file',
    detail: 'Scam emails use attached files (especially .html, .zip and Office files with macros) to hide fake sign-in pages or malware.',
    re: [/\b(?:open|see|view|download|check)\s+(?:the\s+)?(?:attached|attachment|enclosed)\b/gi, /\b[\w-]+\.(?:html?|zip|rar|iso|img|exe|scr|js|vbs|docm|xlsm|one|svg)\b/gi] },
];

const RISKY_EXT = /\.(html?|shtml|xhtml|svg|zip|rar|7z|gz|iso|img|vhdx?|exe|scr|msi|bat|cmd|com|pif|js|jse|vbs|vbe|wsf|hta|ps1|lnk|jar|one|docm|xlsm|pptm|dotm|xlam|reg|cab|url)$/i;

function brandInName(name: string, orgDomains: string[]) {
  const n = name.toLowerCase();
  for (const b of brandsWith(orgDomains)) {
    if (b.words.some(w => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(n))) return b;
  }
  return undefined;
}

const onDomain = (domain: string, domains: string[]) => domains.some(d => domain === d || domain.endsWith('.' + d));

export function analyseEmail(raw: string, orgDomains: string[] = []): EmailReport {
  const p = parseEmail(raw);
  const reasons: EmailReason[] = [];
  const add = (r: EmailReason) => reasons.push(r);

  // ── Who sent it ──
  if (!p.hasHeaders) {
    add({ level: 'info', weight: 3, group: 'general', title: 'Only the message text was checked',
      detail: 'Paste the full original email (with headers) to also check who really sent it. See "How do I copy the full email?".' });
  }
  const from = p.from;
  let claimed = from?.name ? brandInName(from.name, orgDomains) : undefined;
  if (from?.domain) {
    if (claimed && !onDomain(from.domain, claimed.domains)) {
      const free = FREE_MAIL.has(from.domain);
      const who = claimed.name === 'your organisation' ? 'your organisation' : claimed.name;
      add({ level: 'bad', weight: 10, group: 'sender', title: `Says it is from ${who}, but the address is ${from.address}`,
        detail: free ? `Anyone can make a free ${from.domain} address and call it "${from.name}". ${who === 'your organisation' ? 'Your colleagues' : who} would not email you from one.`
          : `The name shown is "${from.name}", but the email came from ${from.domain}, which does not belong to ${who}.`,
        evidence: [from.name, from.address] });
    }
    const nameAddr = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(from.name);
    if (nameAddr && registrable(nameAddr[0].split('@')[1].toLowerCase()) !== registrable(from.domain)) {
      add({ level: 'bad', weight: 9, group: 'sender', title: 'The sender\'s name shows a different email address',
        detail: `The name says "${nameAddr[0]}" so you trust it, but the email really came from ${from.address}.`, evidence: [nameAddr[0], from.address] });
    }
    const dom = analyseDomain(from.domain, orgDomains);
    for (const r of dom.reasons) {
      if (r.level === 'ok') continue;
      add({ ...r, group: 'sender', title: `Sender: ${r.title.charAt(0).toLowerCase()}${r.title.slice(1)}`, evidence: [from.address] });
    }
    if (dom.official && (!claimed || onDomain(from.domain, claimed.domains))) {
      add({ level: 'ok', weight: 2, group: 'sender', title: `The address belongs to ${dom.official.name === 'your organisation' ? 'your organisation' : dom.official.name}`,
        detail: 'Names can be faked; that is why the sender checks below matter too.', evidence: [from.address] });
    }
    if (!claimed && dom.imitates) claimed = dom.imitates;
  }
  if (from?.domain && p.replyTo?.domain && registrable(p.replyTo.domain) !== registrable(from.domain)) {
    const freeReply = FREE_MAIL.has(p.replyTo.domain) && !FREE_MAIL.has(from.domain);
    add({ level: freeReply || claimed ? 'bad' : 'warn', weight: freeReply ? 8 : 5, group: 'sender', title: `Your reply would go to someone else: ${p.replyTo.address}`,
      detail: `The email is from ${from.domain}, but pressing Reply sends your answer to ${p.replyTo.domain}. Scammers do this to get your reply while looking like someone you trust.`,
      evidence: [p.replyTo.address] });
  }
  if (from?.domain && p.returnPath?.domain && registrable(p.returnPath.domain) !== registrable(from.domain)) {
    add({ level: 'info', weight: 1, group: 'sender', title: `Sent through ${registrable(p.returnPath.domain)}`,
      detail: 'Bounce messages go to a different company. This is normal for newsletters and mailing services, so it is only a small clue on its own.' });
  }

  // ── Sender checks ──
  if (p.hasHeaders) {
    const a = p.auth;
    const dname = from?.domain ?? 'the sender\'s domain';
    if (a.dmarc === 'fail') add({ level: 'bad', weight: 9, group: 'checks', title: 'Failed the sender check',
      detail: `Your mail system checked whether this really came from ${dname}, and it did not. The "From" address is probably fake.` });
    if (a.spf === 'fail' || a.spf === 'softfail') add({ level: 'warn', weight: a.spf === 'fail' ? 7 : 5, group: 'checks', title: `Sent from a server ${dname} didn't allow`,
      detail: `${dname} keeps a list of servers allowed to send its email. This one is not on it.` });
    if (a.dkim === 'fail') add({ level: 'warn', weight: 5, group: 'checks', title: 'Its digital seal didn\'t match',
      detail: 'The email may have been changed on the way, or not signed by who it claims.' });
    if ((a.dmarc === 'pass' || (a.spf === 'pass' && a.dkim === 'pass')) && !reasons.some(r => r.group === 'checks')) {
      add({ level: 'ok', weight: 3, group: 'checks', title: `Passed the sender checks for ${dname}`,
        detail: `It really came from ${dname}'s mail system. That proves who sent it — not that it is safe, if ${dname} itself is a scam address.` });
    }
    if (!a.spf && !a.dkim && !a.dmarc) add({ level: 'info', weight: 2, group: 'checks', title: 'No sender checks recorded',
      detail: 'The headers you pasted don\'t include "Authentication-Results", so we can\'t tell whether the sender is genuine. Copy the full original if you can.' });
  }

  // ── Links ──
  const links: LinkItem[] = [];
  const seen = new Set<string>();
  for (const l of p.htmlLinks) {
    if (seen.has(l.href) || /^(tel|sms|cid):/i.test(l.href)) continue;
    seen.add(l.href);
    const report = analyseLink(l.href, orgDomains);
    const item: LinkItem = { href: l.href, text: l.text, report };
    const shown = extractLinks(l.text)[0];
    if (shown && report.valid) {
      const shownReport = analyseLink(shown.url, orgDomains);
      if (shownReport.valid && shownReport.site && shownReport.site !== report.site) item.mismatch = shownReport.hostShown;
    }
    links.push(item);
  }
  const isVisibleTextOfLink = (u: string) => p.htmlLinks.some(h => h.text.includes(u));
  const isBareName = (u: string) => !/[/:?#]/.test(u) && !/^www\./i.test(u);
  for (const l of extractLinks(`${p.text}\n${p.altText}`)) {
    if (seen.has(l.url) || [...seen].some(s => s.replace(/\/$/, '') === l.url.replace(/\/$/, ''))) continue;
    if (isVisibleTextOfLink(l.url)) continue; // the words of an HTML link, not a link itself
    seen.add(l.url);
    const report = analyseLink(l.url, orgDomains);
    if (isBareName(l.url) && report.verdict === 'ok') continue; // e.g. "Booking.com" in a signature
    links.push({ href: l.url, text: '', report });
  }
  const mism = links.filter(l => l.mismatch);
  if (mism.length) add({ level: 'bad', weight: 10, group: 'links', title: mism.length === 1 ? 'A link shows one address but goes to another' : `${mism.length} links show one address but go to another`,
    detail: `For example, it shows "${mism[0].mismatch}" but really opens ${mism[0].report.hostShown}. Genuine emails don't hide where their links go.`,
    evidence: mism.map(m => `${m.mismatch} → ${m.report.hostShown}`) });
  const badLinks = links.filter(l => l.report.verdict === 'bad' && !l.mismatch);
  const warnLinks = links.filter(l => l.report.verdict === 'warn' && !l.mismatch);
  if (badLinks.length) add({ level: 'bad', weight: 9, group: 'links', title: badLinks.length === 1 ? `A dangerous link: ${badLinks[0].report.hostShown || badLinks[0].href}` : `${badLinks.length} dangerous links`,
    detail: badLinks[0].report.reasons[0]?.detail ?? '', evidence: badLinks.map(l => l.report.hostShown || l.href) });
  if (warnLinks.length) add({ level: 'warn', weight: 4, group: 'links', title: warnLinks.length === 1 ? `A link to be careful with: ${warnLinks[0].report.hostShown || warnLinks[0].href}` : `${warnLinks.length} links to be careful with`,
    detail: warnLinks[0].report.reasons.find(r => r.level === 'warn')?.detail ?? '', evidence: warnLinks.map(l => l.report.hostShown || l.href) });

  // ── Wording ──
  const ranges: { start: number; end: number; level: Level }[] = [];
  const hay = `${p.subject}\n${p.text}\n${p.altText}`;
  const offset = p.subject.length + 1;
  const found = new Map<string, string[]>();
  for (const rule of WORD_RULES) {
    const phrases: string[] = [];
    for (const re of rule.re) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(hay))) {
        if (!m[0]) { re.lastIndex++; continue; }
        const ph = m[0].replace(/\s+/g, ' ');
        if (!phrases.some(x => x.toLowerCase() === ph.toLowerCase())) phrases.push(ph);
        if (m.index >= offset && m.index - offset + m[0].length <= p.text.length) ranges.push({ start: m.index - offset, end: m.index - offset + m[0].length, level: rule.level === 'info' ? 'warn' : rule.level });
      }
    }
    if (phrases.length) found.set(rule.id, phrases);
  }
  const riskyLinks = links.some(l => l.report.verdict !== 'ok');
  for (const rule of WORD_RULES) {
    const ph = found.get(rule.id);
    if (!ph) continue;
    let level = rule.level;
    let detail = rule.detail;
    if ((rule.id === 'creds' || rule.id === 'verify') && riskyLinks) {
      level = 'bad';
      detail += ' Here it comes with a link that is not the company\'s real website — a classic fake sign-in.';
    }
    if (rule.id === 'money' && (found.has('pay-change') || found.has('urgent'))) level = 'warn';
    add({ level, weight: rule.weight, group: 'words', title: rule.title, detail, evidence: ph.slice(0, 6) });
  }

  // ── Attachments ──
  for (const a of p.attachments) {
    const dbl = /\.(pdf|docx?|xlsx?|pptx?|jpe?g|png|txt|csv)\.[a-z0-9]{2,5}$/i.test(a.filename);
    if (dbl || /[\u202e\u202d]/.test(a.filename)) {
      add({ level: 'bad', weight: 10, group: 'attachments', title: `Attachment with a disguised name: ${a.filename.replace(/[\u202e\u202d]/g, '')}`,
        detail: 'The file name pretends to be a document but really ends in a different type. Don\'t open it.', evidence: [a.filename] });
    } else if (RISKY_EXT.test(a.filename)) {
      const ext = a.filename.split('.').pop()!.toLowerCase();
      add({ level: 'bad', weight: 8, group: 'attachments', title: `Risky attachment: ${a.filename}`,
        detail: /^(html?|shtml|xhtml|svg)$/.test(ext) ? 'Web-page attachments are almost always fake sign-in pages. Real companies send links or PDFs, not .html files.'
          : /^(zip|rar|7z|gz|iso|img|vhdx?|cab)$/.test(ext) ? 'Packed files (.zip, .iso…) are used to sneak harmful programs past email filters. Don\'t open it unless you were expecting exactly this file.'
          : /^(docm|xlsm|pptm|dotm|xlam)$/.test(ext) ? 'This Office file contains macros (small programs). Never click "Enable content" on a file you were emailed.'
          : 'This kind of file can run a program on your computer. Don\'t open it.', evidence: [a.filename] });
    }
  }
  if (p.attachments.length && !reasons.some(r => r.group === 'attachments')) {
    add({ level: 'info', weight: 1, group: 'attachments', title: `${p.attachments.length} attachment${p.attachments.length > 1 ? 's' : ''}`,
      detail: 'Use Attachment Safety Check (in Tools) before opening files you didn\'t expect.', evidence: p.attachments.map(a => a.filename) });
  }

  if (claimed && !reasons.some(r => r.level === 'bad') && links.some(l => l.report.official === claimed!.name)) {
    add({ level: 'ok', weight: 2, group: 'links', title: `Links go to the real ${claimed.name} website`, detail: 'Still go to the site yourself if you are asked to sign in or pay.' });
  }

  // ── Highlighting in the message text ──
  for (const l of extractLinks(p.text)) {
    const hidden = links.find(x => x.text && x.text.includes(l.url));
    const li = hidden ?? links.find(x => x.href === l.url);
    if (!li) continue;
    const lv = hidden?.mismatch ? 'bad' : li.report.verdict;
    ranges.push({ start: l.index, end: l.index + l.url.length, level: lv });
  }
  const segments = buildSegments(p.text, ranges);

  const sorted = sortReasons(reasons as never) as unknown as EmailReason[];
  const verdict = sorted.some(r => r.level === 'bad') ? 'bad' : sorted.some(r => r.level === 'warn') ? 'warn' : 'ok';
  return { parsed: p, verdict, reasons: sorted, links, segments };
}

function buildSegments(text: string, ranges: { start: number; end: number; level: Level }[]): Segment[] {
  const order: Record<Level, number> = { bad: 0, warn: 1, info: 2, ok: 3 };
  const rs = [...ranges].filter(r => r.end > r.start).sort((a, b) => a.start - b.start || order[a.level] - order[b.level]);
  const out: Segment[] = [];
  let pos = 0;
  for (const r of rs) {
    if (r.start < pos) continue; // overlapping — first (most severe at same start) wins
    if (r.start > pos) out.push({ text: text.slice(pos, r.start) });
    out.push({ text: text.slice(r.start, r.end), level: r.level });
    pos = r.end;
  }
  if (pos < text.length) out.push({ text: text.slice(pos) });
  return out;
}

export function emailVerdictText(v: 'bad' | 'warn' | 'ok'): string {
  return v === 'bad' ? 'Dangerous' : v === 'warn' ? 'Be careful' : 'Looks safe';
}

export { BRANDS };

// ─── Examples (synthetic — no real people) ──────────────────────────────────
export const EMAIL_EXAMPLES: { label: string; text: string }[] = [
  { label: 'Fake PayPal customer dispute', text: [
    'Return-Path: <bounce@mailer-7781.top>',
    'Authentication-Results: mx.example-shop.com; spf=softfail smtp.mailfrom=mailer-7781.top; dkim=none; dmarc=fail header.from=paypal-sellerhub.com',
    'From: "PayPal Seller Support" <noreply@paypal-sellerhub.com>',
    'Reply-To: seller.support.desk@gmail.com',
    'To: orders@example-shop.com',
    'Subject: =?UTF-8?Q?Urgent:_Customer_complaint_=E2=80=93_action_required_within_24_hours?=',
    'Date: Mon, 21 Dec 2026 09:14:02 +0530',
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="b1"',
    '',
    '--b1',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Dear Seller,',
    '',
    'A customer has disputed a payment and posted a negative review. Your account will be susp=',
    'ended within 24 hours unless you verify your account and confirm the customer refund.',
    '',
    'Review the dispute here: https://www.paypal.com/disputes/88213',
    '',
    'PayPal Seller Team',
    '--b1',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<html><body><p>Dear Seller,</p><p>A customer has <b>disputed a payment</b> and posted a negative review. Your account will be suspended within 24 hours unless you verify your account and confirm the customer refund.</p>',
    '<p>Review the dispute here: <a href="https://paypal.com.seller-dispute-claims.xyz/login?id=88213">https://www.paypal.com/disputes/88213</a></p>',
    '<p>You will need to sign in with your PayPal password.</p><p>PayPal Seller Team</p></body></html>',
    '--b1--',
  ].join('\n') },
  { label: 'Supplier "new bank details"', text: [
    'Authentication-Results: mx.example-shop.com; spf=pass smtp.mailfrom=brightpaper-supplies.co; dkim=pass header.d=brightpaper-supplies.co; dmarc=pass header.from=brightpaper-supplies.co',
    'From: Accounts – Bright Paper Supplies <accounts@brightpaper-supplies.co>',
    'Reply-To: Accounts <accounts.brightpaper@outlook.com>',
    'To: accounts@example-shop.com',
    'Subject: Updated bank details for invoice INV-20419',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Hello,',
    '',
    'Please note our old account has been frozen due to an audit. Kindly update your records with our new bank details',
    'before paying invoice INV-20419 ($3,485.00):',
    '',
    'Beneficiary: Bright Paper Supplies',
    'Account no: 000123456789',
    'SWIFT code: TESTGB2L',
    '',
    'Please process the payment today and keep this confidential until our auditors finish. I am in a meeting and can\'t talk, reply only by email.',
    '',
    'Regards,',
    'Accounts team',
  ].join('\n') },
  { label: 'Ordinary newsletter', text: [
    'Authentication-Results: mx.example-shop.com; spf=pass smtp.mailfrom=news.tripadvisor.com; dkim=pass header.d=tripadvisor.com; dmarc=pass header.from=tripadvisor.com',
    'From: Tripadvisor <news@tripadvisor.com>',
    'Return-Path: <bounces@em.tripadvisor.com>',
    'To: marketing@example-shop.com',
    'Subject: Your December highlights',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<html><body><h1>December highlights</h1><p>Your page was viewed 1,240 times this month.</p>',
    '<p><a href="https://www.tripadvisor.com/Owners">See your dashboard</a> · <a href="https://www.tripadvisor.com/help">Help centre</a></p></body></html>',
  ].join('\n') },
];
