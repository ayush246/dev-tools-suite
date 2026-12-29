/**
 * Extra checks for mistakes Harper misses, tuned for everyday business English.
 * Pure. Every rule is written to stay quiet when unsure: a wrong correction is worse than a missed one.
 */
export type Group = 'spelling' | 'grammar' | 'style' | 'name';

export interface Issue {
  start: number;
  end: number;
  text: string;
  group: Group;
  title: string;
  why: string;
  /** Replacement texts, best first. '' means delete. */
  fixes: string[];
  /** Exactly one sensible fix that is safe to apply without looking. */
  sure: boolean;
}

interface Rule {
  re: RegExp;
  group: Group;
  title: string;
  why: string;
  /** Replacement(s) for the whole match; return null to skip. */
  fix: (m: RegExpExecArray, text: string) => string | string[] | null;
  sure?: boolean;
}

/** Copy the capital letter of `like` on to `s`. */
const cap = (like: string, s: string) => (/^[A-Z]/.test(like) ? s[0].toUpperCase() + s.slice(1) : s);

const THING = 'parcel|delivery|product|customer|client|subscription|project|meeting|website|app|booking|reservation|room|request|payment|invoice|refund|order|stay|bill|query|complaint|amount|account|email|report|rate|check-in|check-out|breakfast|luggage|feedback|application|deposit|voucher|confirmation|guest|manager|driver|team|taxi|cab|hotel';
const THINGS = 'parcels|deliveries|products|customers|clients|subscriptions|projects|meetings|websites|apps|bookings|reservations|rooms|requests|payments|invoices|refunds|orders|bills|queries|complaints|amounts|accounts|emails|reports|rates|guests|managers|drivers|teams|hotels|vouchers|deposits|employees|members|colleagues|towels|keys|charges|documents|details|files';
const NOUN_AFTER_YOUR = `(?:${THING}|name|help|time|reply|response|support|cooperation|patience|understanding|message|details|address|number|phone|visit|family|convenience|kind|prompt|valuable|recent|upcoming|earliest|best|own|id|passport|attention|information|reference|review|concern|interest|${THINGS})`;

/** Start of a sentence: beginning, new line, or after . ! ? */
const START = '(?<=^|[\\n.!?]\\s*|[\\n.!?]["”)]\\s*)';

const BASE: Record<string, string> = {
  went: 'go', gone: 'go', came: 'come', received: 'receive', recieved: 'receive', got: 'get', gave: 'give', given: 'give', took: 'take', taken: 'take', saw: 'see', seen: 'see',
  did: 'do', done: 'do', made: 'make', sent: 'send', paid: 'pay', told: 'tell', said: 'say', found: 'find', kept: 'keep', left: 'leave', knew: 'know', known: 'know', wrote: 'write', written: 'write',
  called: 'call', asked: 'ask', booked: 'book', confirmed: 'confirm', informed: 'inform', replied: 'reply', responded: 'respond', worked: 'work', arrived: 'arrive', mentioned: 'mention', checked: 'check',
  cleaned: 'clean', cancelled: 'cancel', canceled: 'cancel', updated: 'update', shared: 'share', provided: 'provide', processed: 'process', refunded: 'refund', charged: 'charge', wanted: 'want', needed: 'need', understood: 'understand', had: 'have', attached: 'attach', submitted: 'submit', completed: 'complete',
};
const PARTICIPLE: Record<string, string> = { came: 'come', went: 'gone', took: 'taken', gave: 'given', wrote: 'written', saw: 'seen', did: 'done', began: 'begun', forgot: 'forgotten', chose: 'chosen', spoke: 'spoken', broke: 'broken' };
const UNCOUNTABLE: Record<string, string[]> = {
  informations: ['information'], feedbacks: ['feedback'], equipments: ['equipment'], furnitures: ['furniture'], luggages: ['luggage'], baggages: ['baggage'], advices: ['advice'],
  softwares: ['software'], stationaries: ['stationery'], stationeries: ['stationery'], staffs: ['staff', 'staff members'], sceneries: ['scenery'], evidences: ['evidence'], homeworks: ['homework'], jewelleries: ['jewellery'],
};
const ING: Record<string, string> = {
  see: 'seeing', hear: 'hearing', meet: 'meeting', welcome: 'welcoming', host: 'hosting', receive: 'receiving', work: 'working', have: 'having', serve: 'serving', assist: 'assisting', get: 'getting', know: 'knowing', join: 'joining', visit: 'visiting', speak: 'speaking', discuss: 'discussing',
};

const RULES: Rule[] = [
  // ── Mixed-up words ──
  { re: new RegExp(`\\byou['’]re(?=\\s+${NOUN_AFTER_YOUR}\\b)`, 'gi'), group: 'grammar', title: '“you’re” should be “your”', why: '“You’re” is short for “you are”. For something that belongs to the reader, write “your”.', fix: m => cap(m[0], 'your'), sure: true },
  { re: /\byour(?=\s+(?:welcome\b(?!\s+(?:drink|kit|email|letter|note|message|card|pack|amenit|gift|desk|call|package))|going to\b|not\s+(?:able|sure|happy|allowed|satisfied)\b|looking for\b|able to\b|requested to\b|entitled to\b))/gi, group: 'grammar', title: '“your” should be “you’re”', why: '“You’re” is short for “you are”.', fix: m => cap(m[0], "you're"), sure: true },
  { re: /\bits(?=\s+(?:effective from|been|not|a|an|the|very|important|necessary|possible|okay|ok|fine|working|available|raining|too|going to|my|our|because|just)\b)/gi, group: 'grammar', title: '“its” should be “it’s”', why: '“It’s” is short for “it is” or “it has”. “Its” means “belonging to it”.', fix: m => cap(m[0], "it's"), sure: true },
  { re: new RegExp(`\\bwho['’]s(?=\\s+(?:${THING}|bag|bags|name|car|phone|turn|idea|responsibility|shift|key|keys|${THINGS})\\b)`, 'gi'), group: 'grammar', title: '“who’s” should be “whose”', why: '“Who’s” is short for “who is”. To ask who something belongs to, write “whose”.', fix: m => cap(m[0], 'whose'), sure: false },
  { re: /\bloose(?=\s+(?:the|your|our|my|their|his|her|this|that|it|money|time|business|guests?|customers?|bookings?)\b)/gi, group: 'grammar', title: 'Did you mean “lose”?', why: '“Lose” means to no longer have something. “Loose” means not tight.', fix: m => cap(m[0], 'lose') },
  { re: /\b(better|more|less|higher|lower|earlier|later|cheaper|faster|bigger|smaller|greater|fewer|rather|other) then\b/gi, group: 'grammar', title: '“then” should be “than”', why: 'Use “than” to compare two things. “Then” is about time.', fix: m => `${m[1]} than`, sure: true },
  { re: /\b(please|will|would|can|could|to|may) advice\b/gi, group: 'grammar', title: '“advice” should be “advise”', why: '“Advise” is the action. “Advice” is the thing you give.', fix: m => (/^to$/i.test(m[1]) ? null : `${m[1]} advise`), sure: true },

  // ── is / are ──
  { re: new RegExp(`${START}((?:Your|The|Our|My|This|His|Her|Their)\\s+(?:room\\s+|hotel\\s+)?(?:${THING}))\\s+(are|were|have)\\b(?=\\s)`, 'gi'), group: 'grammar', title: 'One thing needs “is”, not “are”', why: 'Use “is” for one person or thing.',
    fix: m => (/team$/i.test(m[1]) ? null : `${m[1]} ${({ are: 'is', were: 'was', have: 'has' } as Record<string, string>)[m[2].toLowerCase()]}`), sure: true },
  { re: new RegExp(`(?:${START}(?:Your|The|Our|My|These|Those|Some|Many|All(?: the| our)?|Few|Both|Several)|\\ba?\\s?lots? of|\\bmany|\\bseveral)\\s+(?:${THINGS})\\s+(is|was|has|doesn['’]t)\\b(?=\\s)`, 'gi'), group: 'grammar', title: 'More than one needs “are”, not “is”', why: 'Use “are” for more than one person or thing.',
    fix: m => m[0].slice(0, -m[1].length) + ({ is: 'are', was: 'were', has: 'have', "doesn't": "don't", 'doesn’t': 'don’t' } as Record<string, string>)[m[1].toLowerCase()], sure: true },
  { re: /\b(one of (?:the|our|my|your|their|these|those))\s+(guest|customer|client|product|project|order|room|booking|manager|colleague|hotel|property|employee|member|reason|issue|problem|option|driver|vendor|document)\b(?!['’])/gi, group: 'grammar', title: '“One of the…” needs a plural', why: 'It means one out of several, so write “one of the customers”.', fix: m => `${m[1]} ${m[2].replace(/y$/, 'ie')}s`, sure: true },
  { re: /\b(\d+|two|three|four|five|six|seven|eight|nine|ten)\s+(night|day|item|customer|order|parcel|room|guest|adult|hour|week|month|person|bed|year|minute|key|towel)['’]s\b(?=\s*(?:$|[.,;!?)]|at|in|for|from|and|on|with|to|only|per)(?:\b|\s|$))/gi, group: 'grammar', title: 'No apostrophe for plurals', why: 'Just add “s” when there is more than one: “2 days”.', fix: m => `${m[1]} ${m[2]}s`, sure: true },

  // ── Verb forms ──
  { re: new RegExp(`\\b(did not|didn['’]t|does not|doesn['’]t|do not|don['’]t|did you|did they|did he|did she)\\s+(${Object.keys(BASE).join('|')})\\b`, 'gi'), group: 'grammar', title: 'Use the basic verb after “did not”', why: '“Did” already shows the past, so the next verb stays in its basic form: “did not receive”.',
    fix: m => (/^left$/i.test(m[2]) && !/^did/i.test(m[1]) ? null : `${m[1]} ${BASE[m[2].toLowerCase()]}`), sure: true },
  { re: new RegExp(`\\b(has|have|had)\\s+(not\\s+|already\\s+|just\\s+)?(${Object.keys(PARTICIPLE).join('|')})\\b`, 'gi'), group: 'grammar', title: 'Wrong verb form after “has” or “have”', why: 'After “has”, “have” or “had”, use the third form of the verb: “has come”, “has gone”.', fix: m => `${m[1]} ${m[2] ?? ''}${PARTICIPLE[m[3].toLowerCase()]}`, sure: true },
  { re: new RegExp(`\\blook(ing)? forward to (${Object.keys(ING).join('|')})\\b(?=\\s+(?:you|from|with|your|the|it|a|again|soon))`, 'gi'), group: 'grammar', title: '“Look forward to” needs an -ing word', why: 'Write “look forward to seeing you”.', fix: m => m[0].slice(0, -m[2].length) + ING[m[2].toLowerCase()], sure: true },
  { re: /\b(could|can)\s+able\s+to\b/gi, group: 'grammar', title: 'Say “can” or “am able to”, not both', why: '“Can” and “able to” mean the same thing.', fix: m => m[1] },
  { re: /\b(since)\s+((?:the )?(?:last |past )?(?:\d+|two|three|four|five|six|seven|eight|nine|ten|many|several|few)\s+(?:minutes?|hours?|days?|weeks?|months?|years?))\b(?!\s+ago)/gi, group: 'grammar', title: '“since” should be “for”', why: 'Use “for” with a length of time (“for 3 days”) and “since” with a starting point (“since Monday”).', fix: m => (/^S/.test(m[1]) ? null : `for ${m[2]}`), sure: true },
  { re: new RegExp(`${START}Myself\\s+(?=(?:Mr|Mrs|Ms|Dr)?\\.?\\s?[A-Z][a-z]+)`, 'g'), group: 'grammar', title: 'Introduce yourself with “I am”', why: '“Myself Alex” is not standard English. Write “I am Alex”.', fix: () => 'I am ', sure: true },
  { re: /\bmore (better|easier|faster|cheaper|bigger|cleaner|safer|nicer|quicker|higher|lower)\b/gi, group: 'grammar', title: 'No “more” needed', why: 'The word already means “more”.', fix: m => cap(m[0], m[1]), sure: true },
  { re: /\bdiscuss(ed|ing|es)?\s+about\b/gi, group: 'grammar', title: '“discuss” doesn’t need “about”', why: 'Write “discuss the rates”, not “discuss about the rates”.', fix: m => `${m[0].split(/\s/)[0]}`, sure: true },
  { re: /\bcope up with\b/gi, group: 'grammar', title: 'It’s “cope with”', why: '“Cope” doesn’t take “up”.', fix: m => cap(m[0], 'cope with'), sure: true },
  { re: /\bcompris(es|ed|e|ing) of\b/gi, group: 'grammar', title: '“comprise” doesn’t need “of”', why: 'Write “the package comprises…” or “the package consists of…”.', fix: m => cap(m[0], 'compris' + m[1]) },
  { re: /\b(explain|suggest|recommend|inform|tell)(ed)? to me that\b/gi, group: 'grammar', title: 'Check this phrase', why: '“Inform” and “tell” go straight to the person: “informed me that”.', fix: m => (/inform|tell/i.test(m[1]) ? `${m[1]}${m[2] ?? ''} me that` : null) },
  { re: new RegExp(`\\b(${Object.keys(UNCOUNTABLE).join('|')})\\b`, 'gi'), group: 'grammar', title: 'This word has no plural “s”', why: 'Words like “staff”, “information” and “luggage” already cover more than one.', fix: m => UNCOUNTABLE[m[1].toLowerCase()].map(x => cap(m[1], x)) },

  // ── Clearer wording (style) ──
  { re: /\b(revert|reply|respond|return) back\b/gi, group: 'style', title: '“back” is not needed', why: 'These words already mean “back”. In international English, “revert” means “go back to how it was”, so “reply” is clearer.', fix: m => cap(m[0], /^return/i.test(m[1]) ? 'return' : 'reply') },
  { re: /\brevert(?=\s+(?:to (?:me|us|you|this|the (?:email|mail|guest|customer|client))|at the earliest|asap|soon|on (?:this|the|priority)|with|by)\b)/gi, group: 'style', title: '“reply” is clearer than “revert”', why: 'In most countries “revert” means “go back to how it was”, so readers may not follow it.', fix: m => cap(m[0], 'reply') },
  { re: /\b(?:kindly |please )?do the needful\b/gi, group: 'style', title: 'Say what you need', why: 'Readers in other countries may not know this phrase. Say exactly what should be done if you can.', fix: m => cap(m[0], 'please take care of this') },
  { re: /\bprepon(e|ed|ing)\b/gi, group: 'style', title: 'Readers may not know “prepone”', why: 'It is only used in some countries. “Bring forward” is understood everywhere.', fix: m => cap(m[0], ({ e: 'bring forward', ed: 'brought forward', ing: 'bringing forward' } as Record<string, string>)[m[1].toLowerCase()]) },
  { re: /\bat the earliest\b(?!\s+(?:possible|opportunity|convenience|by))/gi, group: 'style', title: '“as soon as possible” is clearer', why: 'Elsewhere, “at the earliest” means “not before”.', fix: m => cap(m[0], 'as soon as possible') },
  { re: /\btoday (morning|afternoon|evening)\b/gi, group: 'style', title: 'Say “this morning”', why: 'The usual phrase is “this morning”, “this afternoon” or “this evening”.', fix: m => cap(m[0], `this ${m[1].toLowerCase()}`) },
  { re: /\byesterday night\b/gi, group: 'style', title: 'Say “last night”', why: 'The usual phrase is “last night”.', fix: m => cap(m[0], 'last night') },
  { re: /\bupdation\b/gi, group: 'style', title: 'Use “update”', why: '“Updation” is not a standard word.', fix: m => cap(m[0], 'update') },
  { re: /\bout of station\b/gi, group: 'style', title: '“out of town” is clearer', why: '“Out of station” is only used in some countries.', fix: m => cap(m[0], 'out of town') },
  { re: /\bdue to the fact that\b/gi, group: 'style', title: 'Shorter: “because”', why: 'One word does the job.', fix: m => cap(m[0], 'because') },
  { re: /\bin order to\b/gi, group: 'style', title: 'Shorter: “to”', why: 'One word does the job.', fix: m => cap(m[0], 'to') },
  { re: /\bplease find (?:the )?attached (?:herewith|herein)\b/gi, group: 'style', title: '“herewith” is not needed', why: 'Plain words read better: “I have attached…”.', fix: m => cap(m[0], 'please find attached') },
];

export function extraIssues(text: string): Issue[] {
  const out: Issue[] = [];
  for (const r of RULES) {
    r.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = r.re.exec(text))) {
      if (!m[0]) { r.re.lastIndex++; continue; }
      const f = r.fix(m, text);
      if (f === null) continue;
      const fixes = (Array.isArray(f) ? f : [f]).filter(x => x !== m![0]);
      if (!fixes.length) continue;
      // Trim what the fix leaves unchanged at the start, so only the wrong word is underlined.
      out.push({ ...narrow(m.index, m[0], fixes), group: r.group, title: r.title, why: r.why, sure: !!r.sure && fixes.length === 1 });
    }
  }
  return out;
}

/** Cut whole words shared by the match and every fix from both ends. */
function narrow(start: number, match: string, fixes: string[]): Pick<Issue, 'start' | 'end' | 'text' | 'fixes'> {
  for (;;) {
    const w = /^\S+\s+/.exec(match)?.[0];
    if (!w || w.length >= match.length || !fixes.every(f => f.startsWith(w) && f.length > w.length)) break;
    start += w.length; match = match.slice(w.length); fixes = fixes.map(f => f.slice(w.length));
  }
  for (;;) {
    const w = /\s+\S+$/.exec(match)?.[0];
    if (!w || w.length >= match.length || !fixes.every(f => f.endsWith(w) && f.length > w.length)) break;
    match = match.slice(0, -w.length); fixes = fixes.map(f => f.slice(0, -w.length));
  }
  return { start, end: start + match.length, text: match, fixes };
}
