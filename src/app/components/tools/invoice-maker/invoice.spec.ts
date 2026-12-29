import { Invoice, digits, nextNumber, totals } from './invoice';

const base: Invoice = {
  kind: 'Invoice', number: 'INV-001', date: '2026-12-29', due: '', from: '', to: '', logo: '', currency: 'USD', taxName: 'VAT', tax: '20', ownTax: false, discount: '', paid: '',
  lines: [{ text: 'Tea set', qty: '2', price: '48.50', tax: '' }, { text: 'Cup', qty: '', price: '6', tax: '5' }], pay: '', notes: '', color: '#3b5bdb', paper: 'a4',
};

describe('Invoice Maker', () => {
  it('adds up lines, discount, tax and what is left to pay', () => {
    expect(totals(base)).toMatchObject({ lines: [97, 6], subtotal: 103, taxes: [{ rate: 20, tax: 20.6 }], total: 123.6, left: 123.6 });
    expect(totals({ ...base, discount: '10', paid: '50' })).toMatchObject({ discount: 10.3, taxes: [{ base: 92.7, tax: 18.54 }], total: 111.24, left: 61.24 });
  });
  it('keeps tax rates apart', () => {
    expect(totals({ ...base, ownTax: true }).taxes).toEqual([{ rate: 20, base: 97, tax: 19.4 }, { rate: 5, base: 6, tax: 0.3 }]);
    expect(totals({ ...base, tax: '' }).taxes).toEqual([]);
  });
  it('rounds the way the currency does', () => {
    expect(digits('JPY')).toBe(0);
    expect(totals({ ...base, currency: 'JPY', tax: '10', lines: [{ text: 'x', qty: '3', price: '333', tax: '' }] })).toMatchObject({ subtotal: 999, total: 1099 });
  });
  it('counts on to the next number', () => {
    expect(['INV-001', '2026/099', 'A9B', '', 'Draft'].map(nextNumber)).toEqual(['INV-002', '2026/100', 'A10B', 'INV-001', 'Draft-2']);
  });
});
