/** Dates, phone numbers, bank accounts and ID numbers from more than one country. */
import { takeDate } from '../../lib/nl-date';
import { parseHolidays } from './calendar/dates';
import { ibanValid, scan } from './data-masker/detectors';
import { SAMPLE_JSON, SAMPLE_LOG } from './data-masker/samples';
import { replaceValue, shiftDate } from './data-masker/replace';
import { findPii } from './pii-finder/pii';
import { date, num } from './shared/cell';

const kinds = (t: string, ctx = '') => findPii(t, ctx).map(m => `${m.type}:${m.value}`);
const hits = (t: string) => scan(t, () => true).map(h => `${h.detector}:${t.slice(h.start, h.end)}`);

describe('dates', () => {
  it('reads 3/4 the way the country writes it', () => {
    expect([date('03/04/2026', false), date('03/04/2026', true)]).toEqual(['2026-04-03', '2026-03-04']);
    expect([date('Mar 4, 2026'), date('4 March 2026'), date('2026-03-04')]).toEqual(['2026-03-04', '2026-03-04', '2026-03-04']);
    expect(date('hello')).toBeNull();
    expect(takeDate(' pay rent 3/4 ', '2026-01-10', false)?.date).toBe('2026-04-03');
    expect(takeDate(' pay rent 3/4 ', '2026-01-10', true)?.date).toBe('2026-03-04');
    expect(takeDate(' pay rent 25/4 ', '2026-01-10', true)?.date).toBe('2026-04-25');
    expect(parseHolidays('07/04/2027 Independence Day', true).ok[0].date).toBe('2027-07-04');
    expect(parseHolidays('July 4, 2027 Independence Day').ok[0]).toEqual({ date: '2027-07-04', name: 'Independence Day' });
  });
  it('reads amounts in any common currency', () => expect(['$1,200.50', '€80', '£(20)', '¥5000', 'n/a'].map(v => num(v))).toEqual([1200.5, 80, -20, 5000, NaN]));
  it('shifts dates of birth without changing how they are written', () => expect(shiftDate('12/31/1990', 1)).toBe('01/01/1991'));
});

describe('personal data from different countries', () => {
  it('knows phone numbers', () => {
    for (const p of ['(202) 555-0143', '202-555-0143', '020 7946 0958', '07700 900123', '01 99 00 12 34', '+49 30 901820', '+1 202 555 0143']) {
      expect(kinds(`Call ${p} today`)).toEqual([`phone:${p}`]);
      expect(hits(`Call ${p} today`)).toEqual([`phone:${p}`]);
    }
    expect(kinds('2025550143', 'Phone')).toEqual(['phone:2025550143']);
  });
  it('knows ID numbers and bank accounts', () => {
    expect(kinds('SSN 123-45-6789, NI AB 12 34 56 C')).toEqual(['natid:123-45-6789', 'natid:AB 12 34 56 C']);
    expect(kinds('123456789', 'SSN')).toEqual(['natid:123456789']);
    expect(kinds('passport 123456789')).toEqual(['passport:123456789']);
    expect(kinds('Pay DE89 3704 0044 0532 0130 00 now')).toEqual(['account:DE89 3704 0044 0532 0130 00']);
    expect(hits('Pay DE89370400440532013000 now')).toEqual(['bank:DE89370400440532013000']);
  });
  it('stays quiet about ordinary numbers', () => {
    for (const t of ['Order 2026-12-22 total 1,240.50', 'Invoice INV-20419 of 12/11/2026', 'version 10.2.3 build 48213', '000-12-3456', 'DE00 3704 0044 0532 0130 00', '2026-12-22 09:14:03.512 took 1204 ms']) {
      expect([t, kinds(t)]).toEqual([t, []]);
      expect([t, hits(t)]).toEqual([t, []]);
    }
  });
  it('finds everything in the masker samples', () => {
    const seen = new Set([...scan(SAMPLE_JSON, () => true), ...scan(SAMPLE_LOG, () => true)].map(h => h.detector));
    for (const d of ['email', 'phone', 'card', 'bank', 'natid', 'token', 'secret', 'ip', 'dob', 'name']) expect([...seen]).toContain(d);
  });
  it('makes fakes that keep their shape and are never real IDs', () => {
    const ctx = { seed: 's', names: null, dateShift: 0 };
    expect(replaceValue(ctx, 'natid', 'fake', '123-45-6789')).toMatch(/^9\d\d-\d\d-\d{4}$/);
    expect(replaceValue(ctx, 'natid', 'fake', 'AB 12 34 56 C')).toMatch(/^QQ \d\d \d\d \d\d C$/);
    const iban = replaceValue(ctx, 'bank', 'fake', 'GB82 WEST 1234 5698 7654 32');
    expect(iban).toMatch(/^GB\d\d [A-Z]{4} \d{4} \d{4} \d{4} \d\d$/);
    expect(ibanValid(iban)).toBe(true);
    expect(replaceValue(ctx, 'phone', 'fake', '+1 202 555 0143')).toMatch(/^\+1 \d{3} \d{3} \d{4}$/);
  });
});
