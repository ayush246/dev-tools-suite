import * as c from './calc';
import { age, change, discount, loan, margin, priceFor, tax, tip } from './calc';
import { readNumber } from '../shared/cell';

describe('Everyday Calculator', () => {
  it('reads numbers the way people type them', () => {
    expect(['1,250.50', '1.250,50', '12,5', '1,250', '$ 40', '1 250', '', 'abc', '-3', '1,250,000'].map(readNumber)).toEqual([1250.5, 1250.5, 12.5, 1250, 40, 1250, null, null, -3, 1250000]);
  });
  it('works out discounts, tips and tax', () => {
    expect(discount(80, 25, 10)).toEqual({ pay: 54, save: 26, total: 32.5 });
    expect(tip(100, 15, 3)).toEqual({ tip: 15, total: 115, each: 38.34, people: 3 });
    expect(tip(90, 0, 3)?.each).toBe(30);
    expect(tax(120, 20, true)).toEqual({ net: 100, tax: 20, gross: 120 });
    expect(tax(1.005, 0, false)?.net).toBe(1.01);
    expect(change(80, 60)).toBe(-25);
  });
  it('tells margin and markup apart', () => {
    expect(margin(60, 100)).toEqual({ profit: 40, margin: 40, markup: 40 / 60 * 100 });
    expect(priceFor(60, 40)).toBe(100);
    expect(priceFor(60, 100)).toBeNull();
  });
  it('pays a loan down to zero', () => {
    const l = loan(200000, 6, 360)!;
    expect(l.monthly).toBe(1199.1);
    expect(l.months).toBe(360);
    expect(l.years.at(-1)!.left).toBe(0);
    expect(Math.abs(l.total - l.interest - 200000)).toBeLessThan(0.01);
    expect(loan(1200, 0, 12)!.monthly).toBe(100);
    expect(loan(200000, 6, 360, 200)!.months).toBeLessThan(300);
  });
  it('counts ages, also across short months and leap days', () => {
    expect(age('1990-05-17', '2026-12-29')).toMatchObject({ years: 36, months: 7, days: 12 });
    expect(age('2024-01-31', '2024-03-01')).toMatchObject({ years: 0, months: 1, days: 1 });
    expect(age('2000-02-29', '2026-02-28')).toMatchObject({ years: 26, until: 0 });
    expect(age('2026-01-02', '2026-01-01')).toBeNull();
  });
  it('turns pay into other periods', () => {
    expect(c.wage(25, 'hour', 40, 5, 52)).toEqual({ hour: 25, day: 200, week: 1000, month: 4333.33, year: 52000 });
    expect(c.wage(52000, 'year', 40, 5, 52)!.hour).toBe(25);
    expect(c.wage(25, 'hour', 0, 5, 52)).toBeNull();
  });
  it('grows savings with interest on interest', () => {
    expect(c.grow(1000, null, 12, 1, 12)!.total).toBe(1126.83);
    expect(c.grow(1000, 0, 10, 2, 1)!.total).toBe(1210);
    expect(c.grow(null, 100, 0, 1, 12)).toEqual({ total: 1200, paid: 1200, interest: 0, years: [{ year: 1, paid: 1200, interest: 0, total: 1200 }] });
    expect(c.grow(null, null, 5, 1, 12)).toBeNull();
  });
  it('works out the body mass index', () => {
    const b = c.bmi(70, 175)!;
    expect(b.value).toBeCloseTo(22.86, 2); expect(b.range).toBe('Healthy weight'); expect(Math.round(b.from)).toBe(57);
    expect(c.bmi(70, 0)).toBeNull();
  });
  it('finds the shape of a picture', () => {
    expect([c.shape(1920, 1080), c.shape(1080, 1350), c.shape(2048, 858), c.shape(858, 2048), c.shape(0, 5)]).toEqual(['16:9', '4:5', '2.39:1', '1:2.39', null]);
    expect([c.sameShape(1920, 1080, 1280, 'w'), c.sameShape(1920, 1080, 720, 'h')]).toEqual([720, 1280]);
  });
});
