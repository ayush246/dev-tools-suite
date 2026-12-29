import { KINDS, checkDigit, clean, draw, fullLength } from './barcode';

describe('Barcode Generator', () => {
  it('works out and checks the last digit', () => {
    expect(checkDigit('590123412345')).toBe(7);
    expect(clean('ean13', '590123412345')).toEqual({ value: '5901234123457' });
    expect(clean('ean13', '5 901234 123457')).toEqual({ value: '5901234123457' });
    expect(clean('upca', '03600029145')).toEqual({ value: '036000291452' });
    expect(clean('ean13', '5901234123450')).toEqual({ error: expect.stringContaining('should be 7') });
    expect(clean('ean13', '123')).toHaveProperty('error');
    expect(clean('ean13', 'abc')).toHaveProperty('error');
  });
  it('puts back the zeros Excel dropped', () => {
    expect(fullLength('upca', ['36000291452', '12345678905'])).toBe(12);
    expect(fullLength('upca', ['3600029145', '1234567890'])).toBe(11);
    expect(fullLength('code128', ['12'])).toBe(0);
  });
  it('refuses what a scanner could not read', () => {
    expect(clean('code128', 'café')).toHaveProperty('error');
    expect(clean('code39', 'item_1')).toHaveProperty('error');
    expect(clean('code39', 'item-1')).toEqual({ value: 'ITEM-1' });
    expect(clean('gs1-128', 'hello')).toHaveProperty('error');
  });
  it('draws every kind from its own sample', async () => {
    for (const k of KINDS) {
      const c = clean(k.id, k.sample);
      expect(c, k.id).toHaveProperty('value');
      const d = await draw(k.id, (c as { value: string }).value, { height: 10, text: true });
      expect(d.paths.length, k.id).toBeGreaterThan(0);
      expect(d.width).toBeGreaterThan(10);
    }
    await expect(draw('gs1-128', '(01)123', { height: 10, text: true })).rejects.toThrow(/\w+/);
  });
});
