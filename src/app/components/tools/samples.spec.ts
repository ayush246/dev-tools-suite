/** Every "Try an example" button must show its tool working, so the examples are run through the real code. */
import { toTable } from './shared/table';
import { SAMPLE_CSV } from './csv-to-json/csv-json';
import { EMAIL_EXAMPLES, analyseEmail } from './email-check/email-analysis';
import { compare, example as matchExample, guess } from './excel-match/match';
import { extraIssues } from './grammar/rules';
import { LINK_EXAMPLE, analyseLink } from './link-check/link-analysis';
import { PIPELINE_SAMPLE, explain } from './mongo-helper/pipeline';
import { SQL_SAMPLE, translate } from './mongo-helper/sql';
import { EXAMPLE_TEXT } from './pii-finder/example';
import { findPii } from './pii-finder/pii';
import { QR_EXAMPLES, classifyQr } from './qr-check/qr-content';
import { SAMPLE_TEXT } from './regex-tester/library';

describe('examples', () => {
  it('email: scam, risky and safe', () => {
    const v = EMAIL_EXAMPLES.map(e => analyseEmail(e.text, []).verdict);
    expect(v[0]).toBe('bad'); expect(v[1]).not.toBe('ok'); expect(v[2]).toBe('ok');
  });
  it('links: the real website passes and the lookalike does not', () => {
    const lines = (Array.isArray(LINK_EXAMPLE) ? LINK_EXAMPLE : String(LINK_EXAMPLE).split('\n')) as string[];
    expect(analyseLink(lines.find(l => l.includes('www.amazon.com'))!).verdict).toBe('ok');
    expect(analyseLink(lines.find(l => l.includes('paypal.com.'))!).verdict).toBe('bad');
  });
  it('lists: most rows match, with a few to look at', () => {
    const e = matchExample(), a = toTable({ name: 'a', first: 0, grid: e.a }), b = toTable({ name: 'b', first: 0, grid: e.b }), g = guess(a, b);
    expect(g.by).toBe('ref');
    const r = compare(a, b, g.a, g.b, { by: 'ref', loose: true, near: 1, days: 3 } as never);
    expect(JSON.stringify(r)).toContain('5060');
  });
  it('SQL and pipeline explain themselves', () => {
    expect(translate(SQL_SAMPLE).shell).toContain('db.orders.aggregate');
    expect(explain(PIPELINE_SAMPLE)).toBeTruthy();
  });
  it('personal details are all found', () => {
    const kinds = new Set(findPii(EXAMPLE_TEXT).map(m => m.type));
    for (const k of ['card', 'email', 'phone', 'natid', 'account', 'passport']) expect([...kinds]).toContain(k);
  });
  it('QR codes: the payment example is caught as a scam', () => {
    const r = classifyQr(QR_EXAMPLES.find(e => e.label === 'Payment code')!.text);
    expect([r.kind, r.verdict]).toEqual(['sepa', 'bad']);
    expect(r.fields.find(f => f.label === 'Amount')!.value).toContain('249.99');
    expect(r.notes.some(n => /broken/.test(n.title))).toBe(false);
  });
  it('grammar: the example mistakes are caught', () => {
    const found = extraIssues("Your order are confirmed and will arrive in 2 day's. One of the customer told us.").map(i => i.text);
    expect(found.length).toBeGreaterThanOrEqual(3);
    expect(extraIssues('Your order is confirmed and will arrive in 2 days. One of the customers told us.')).toEqual([]);
  });
  it('regex and CSV samples use the shop wording', () => {
    expect(SAMPLE_TEXT.match(/\bORD-\d{5}\b/g)?.length).toBe(2);
    expect(String(SAMPLE_CSV)).toContain('ORD-1001');
  });
});
