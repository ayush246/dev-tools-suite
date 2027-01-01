import { curve, fitHeight, parse, zeros } from './formula';
import { fitLine, histogram, quantile, read, stats, ticks } from './stats';

describe('Statistics', () => {
  it('reads numbers however they are written', () => {
    expect(read('4, 8, 15, 16').values).toEqual([4, 8, 15, 16]);
    expect(read('4,8,15').values).toEqual([4, 8, 15]);
    expect(read('1,234.5\n2,000').values).toEqual([1234.5, 2000]);
    expect(read('3,5\n4,25').values).toEqual([3.5, 4.25]);
    expect(read('1 2 3\t4;5').values).toEqual([1, 2, 3, 4, 5]);
    expect(read('Score\n7\nn/a\n9')).toEqual({ values: [7, 9], pairs: null, skipped: ['Score', 'n/a'] });
  });
  it('reads two columns as pairs', () => {
    expect(read('Hours\tScore\n1\t52\n2\t58').pairs).toEqual([[1, 52], [2, 58]]);
    expect(read('1, 2\n3, 4').pairs).toEqual([[1, 2], [3, 4]]);
    expect(read('1 2 3\n4 5 6').pairs).toBeNull();
    expect(read('Hours,Exam score\n1,52\n2,58').pairs).toEqual([[1, 52], [2, 58]]);
    expect(read('1.5,2\n3,4').pairs).toEqual([[1.5, 2], [3, 4]]);
  });
  it('works out the figures', () => {
    const s = stats([2, 4, 4, 4, 5, 5, 7, 9])!;
    expect([s.mean, s.median, s.sdAll, s.modes, s.range, s.q1, s.q3]).toEqual([5, 4.5, 2, [4], 7, 4, 5.5]);
    expect(s.sd).toBeCloseTo(2.13809, 5);
    expect(stats([1, 2, 3, 4, 100])!.outliers).toEqual([100]);
    expect(stats([1, 2, 3])!.modes).toEqual([]);
    expect(stats([7])!.sd).toBeNull();
    expect(stats([])).toBeNull();
    expect(stats([0.1, 0.2, 0.3])!.sum).toBeCloseTo(0.6, 15);
    expect(quantile([1, 2, 3, 4], 0.25)).toBe(1.75);
  });
  it('groups them in round steps', () => {
    const b = histogram([1, 2, 2, 3, 9, 10]);
    expect(b.reduce((a, x) => a + x.count, 0)).toBe(6);
    expect(b[0].from).toBeLessThanOrEqual(1);
    expect(b[b.length - 1].to).toBeGreaterThanOrEqual(10);
    const far = histogram([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 60]);
    expect(far.filter(x => x.to <= 20).length).toBeGreaterThan(1);
    expect(histogram(Array.from({ length: 999 }, (_, i) => (i ? i / 1e6 : 0)).concat(1e6)).length).toBeLessThan(60);
    expect(histogram([3, 3])).toEqual([{ from: 3, to: 3, count: 2 }]);
    expect(ticks(0, 1, 5)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
  });
  it('fits a line', () => {
    expect(fitLine([[0, 1], [1, 3], [2, 5]])).toEqual({ slope: 2, intercept: 1, r: 1, r2: 1 });
    expect(fitLine([[1, 1], [1, 2]])).toBeNull();
  });
});

describe('Formulas', () => {
  it.each([['2x^2-1', 3, 17], ['-x^2', 3, -9], ['2^3^2', 0, 512], ['sin(pi/2)+cos 0', 0, 2], ['sin^2(x)+cos^2(x)', 1.3, 1], ['3(x+1)(x-1)', 2, 9], ['|x-5|', 2, 3], ['2|x|', -4, 8], ['y = sqrt(x)/2', 16, 2], ['f(x)=e^x', 0, 1],
    ['ln(e^2)', 0, 2], ['log 1000', 0, 3], ['x^(1/3)', -8, -2], ['2πx', 1, 2 * Math.PI], ['x²', 5, 25], ['1e3x', 2, 2000], ['6/2x', 3, 9], ['2^-1', 0, 0.5], ['log2(8)', 0, 3], ['xsin(x)', 0, 0], ['√(9)', 0, 3]] as [string, number, number][])('%s at %s', (s, x, y) => {
    expect(parse(s)(x)).toBeCloseTo(y, 9);
  });
  it('explains mistakes', () => {
    for (const s of ['', '2+', '(x', 'x)', 'foo(x)', '2 $ 3', 'alert(1)', 'x..y', '*2', '|x']) expect(() => parse(s), s).toThrow();
  });
  it('finds zeros but not jumps', () => {
    expect(zeros(parse('x^2-4'), -10, 10)).toEqual([-2, 2]);
    expect(zeros(parse('1/x'), -10, 10)).toEqual([]);
    expect(zeros(parse('tan(x)'), -2, 2)).toEqual([0]);
    expect(zeros(parse('0'), -10, 10)).toEqual([]);
  });
  it('draws curves and lifts the pen at gaps', () => {
    const v = { x0: -5, x1: 5, y0: -5, y1: 5 };
    expect(curve(parse('x'), v, 100, 100).match(/M/g)!.length).toBe(1);
    expect(curve(parse('1/x'), v, 100, 100).match(/M/g)!.length).toBe(2);
    expect(curve(parse('sqrt(x-10)'), v, 100, 100)).toBe('');
    const [lo, hi] = fitHeight([parse('x^2')], -10, 10);
    expect(lo).toBeLessThan(0); expect(hi).toBeGreaterThan(50);
  });
});
