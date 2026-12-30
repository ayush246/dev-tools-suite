import { base64Text, fromBase64, fromHex, hex2, toBase64, toBase64Url, toHex } from './bytes';
import { nestedTooDeep } from './platform';
import { localDay, maxOf, pad2 } from './values';
import { ellipsis, fitCount, wrapWords } from './wrap-text';

describe('bytes', () => {
  const all = Uint8Array.from({ length: 256 }, (_, i) => i);
  it('goes to Base64 and back, in both alphabets', () => {
    expect(fromBase64(toBase64(all))).toEqual(all);
    expect(toBase64Url(all)).not.toMatch(/[+/=]/);
    expect(fromBase64(toBase64Url(all))).toEqual(all);
    expect(fromBase64(' aGk \n')).toEqual(fromBase64('aGk='));
    expect(() => fromBase64('a*b')).toThrow('Not valid Base64');
  });
  it('copes with more bytes than a call takes arguments', () => expect(fromBase64(toBase64(new Uint8Array(300_000))).length).toBe(300_000));
  it('only calls it text when it is', () => {
    expect(base64Text('4pyT')).toBe('✓');
    expect(base64Text('/////w')).toBeNull();
    expect(base64Text('?')).toBeNull();
  });
  it('goes to hex and back', () => {
    expect(fromHex(toHex(all))).toEqual(all);
    expect(toHex(all.subarray(9, 12), ':')).toBe('09:0a:0b');
    expect(hex2(7)).toBe('07');
    expect(() => fromHex('abc')).toThrow();
    expect(() => fromHex('zz')).toThrow();
  });
});

describe('values', () => {
  it('writes local days', () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(pad2(3)).toBe('03');
  });
  it('finds the largest of a very long list', () => {
    expect(maxOf(Array.from({ length: 300_000 }, (_, i) => i), x => x)).toBe(299_999);
    expect(maxOf([], () => 1)).toBe(0);
  });
});

describe('nestedTooDeep', () => {
  it('counts brackets, but not those inside text', () => {
    expect(nestedTooDeep('['.repeat(501))).toBe(true);
    expect(nestedTooDeep('[]'.repeat(5000))).toBe(false);
    expect(nestedTooDeep(JSON.stringify({ a: '['.repeat(900) + '"\\' }))).toBe(false);
  });
});

describe('wrapping text', () => {
  const upTo = (n: number) => (s: string) => s.length <= n;
  it('fills lines with whole words', () => expect(wrapWords('the quick brown fox'.split(' '), upTo(9))).toEqual(['the quick', 'brown fox']));
  it('keeps an empty paragraph as an empty line', () => {
    expect(wrapWords([], upTo(9))).toEqual(['']);
    expect(wrapWords([''], upTo(9))).toEqual(['']);
  });
  it('cuts words that are too long, losing nothing', () => {
    const word = 'x'.repeat(1003), lines = wrapWords(['a', word], upTo(40));
    expect(lines.every(l => l.length <= 40)).toBe(true);
    expect(lines.join('')).toBe('a' + word);
  });
  it('measures a very long word only a few times', () => {
    let calls = 0;
    fitCount('x'.repeat(100_000), s => { calls++; return s.length <= 50; });
    expect(calls).toBeLessThan(12);
  });
  it('always moves on, even when nothing fits, and keeps emoji whole', () => {
    expect(wrapWords(['ab'], () => false)).toEqual(['a', 'b']);
    expect(wrapWords(['😀😀'], () => false)).toEqual(['😀', '😀']);
  });
  it('ends a cut line in …', () => {
    expect(ellipsis('short', upTo(9))).toBe('short');
    expect(ellipsis('a longer line', upTo(9))).toBe('a longer…');
  });
});
