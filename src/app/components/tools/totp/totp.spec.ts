import { Algo, DEFAULTS, check, code, fromBase32, newSecret, readUri, stepAt, toBase32, toUri } from './totp';

const key = (n: number) => new TextEncoder().encode('1234567890'.repeat(7).slice(0, n)) as Uint8Array<ArrayBuffer>;

describe('2FA codes', () => {
  // The test values of RFC 6238.
  it.each([[59, 'SHA1', 20, '94287082'], [59, 'SHA256', 32, '46119246'], [59, 'SHA512', 64, '90693936'], [1111111109, 'SHA1', 20, '07081804'], [20000000000, 'SHA1', 20, '65353130'], [20000000000, 'SHA256', 32, '77737706'], [20000000000, 'SHA512', 64, '47863826']] as [number, Algo, number, string][])('%s s, %s', async (t, algo, n, want) => {
    expect(await code(key(n), stepAt(t * 1000, 30), algo, 8)).toBe(want);
  });
  it('reads and writes Base32', () => {
    expect(new TextDecoder().decode(fromBase32('mzxw 6ytb-oi======')!)).toBe('foobar');
    expect(toBase32(new TextEncoder().encode('foobar'))).toBe('MZXW6YTBOI');
    for (const bad of ['', 'A', 'ABC1', 'hello!']) expect(fromBase32(bad)).toBeNull();
    const s = newSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(toBase32(fromBase32(s)!)).toBe(s);
  });
  it('reads and writes setup links', () => {
    const s = { ...DEFAULTS, secret: 'JBSWY3DPEHPK3PXP', issuer: 'Sample Store', account: 'alex@example.com' };
    expect(toUri(s)).toBe('otpauth://totp/Sample%20Store:alex%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Sample%20Store');
    expect(readUri(toUri(s))).toEqual(s);
    const odd = { ...s, algo: 'SHA256' as const, digits: 8, period: 60 };
    expect(readUri(toUri(odd))).toEqual(odd);
    expect(() => readUri('otpauth-migration://offline?data=x')).toThrow(/several accounts/);
    expect(() => readUri('otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP')).toThrow(/time-based/);
    expect(() => readUri('https://example.com')).toThrow(/otpauth/);
    expect(() => readUri('otpauth://totp/x?secret=1')).toThrow(/secret/);
  });
  it('says how far off a code is', async () => {
    const k = fromBase32('JBSWY3DPEHPK3PXP')!, now = 1_798_761_600_000, old = await code(k, stepAt(now, 30) - 2, 'SHA1', 6);
    expect(await check(old.slice(0, 3) + ' ' + old.slice(3), k, now, DEFAULTS)).toBe(-2);
    expect(await check('12', k, now, DEFAULTS)).toBeNull();
  });
});
