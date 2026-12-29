import { toTable } from '../shared/table';
import { analyse, example, guessColumns, tone } from './reviews';

const report = (rows: (string | number)[][]) => { const t = toTable({ name: 's', first: 0, grid: rows }); return analyse(t, guessColumns(t)); };
const topic = (text: string) => { const r = report([['Review'], [text], ['ok']]); return Object.fromEntries(r.reviews[0].mentions.map(m => [m.theme, m.tone])); };

describe('review analyser', () => {
  it('tells praise from complaints, including turned-around words', () => {
    expect(tone('great quality')).toBeGreaterThan(0);
    expect(tone('not very good')).toBeLessThan(0);
    expect(tone('no complaints at all')).toBeGreaterThan(0);
    expect(tone('it stopped working')).toBeLessThan(0);
  });
  it('recognises topics for different kinds of business', () => {
    expect(topic('Delivery was late')).toMatchObject({ delivery: -1 });
    expect(topic('The app crashes, it is terrible')).toMatchObject({ website: -1 });
    expect(topic('The food was delicious')).toMatchObject({ food: 1 });
    expect(topic('Friendly staff')).toMatchObject({ staff: 1 });
    expect(topic('Overpriced for what it is')).toMatchObject({ value: -1 });
  });
  it('splits one review into its good and bad parts', () => expect(topic('Lovely design but the refund was slow')).toMatchObject({ size: 1, refund: -1 }));
  it('reads its own example', () => {
    const r = report(example() as (string | number)[][]);
    expect(r.reviews.length).toBe(16);
    expect(r.themes.slice(0, 2).map(t => t.theme.id)).toContain('delivery');
    expect(r.themes.find(t => t.theme.id === 'delivery')!.bad).toBe(3);
    expect(r.months.map(m => m.month)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(r.groups).toEqual(['Online Store', 'South Store']);
    expect(r.good + r.bad + r.mixed).toBe(16);
    // The words and the stars should mostly agree.
    const off = r.reviews.filter(x => x.feel === 1 && x.mentions.length && x.mentions.every(m => m.tone === -1) || x.feel === -1 && x.mentions.length && x.mentions.every(m => m.tone === 1));
    expect(off.map(x => x.text)).toEqual([]);
  });
});
