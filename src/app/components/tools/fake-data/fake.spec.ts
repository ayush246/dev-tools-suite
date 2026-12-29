import { Names, PRESETS, TYPE, clean, columnNames, generate, makeField, toCsv, toSql } from './fake';

const names: Names = { seed() {}, first: () => 'Ana', last: () => 'Diaz', street: () => '1 Main St', company: () => 'Acme', job: () => 'Engineer', sentence: () => 'Hello.' };
const TODAY = Date.UTC(2026, 11, 28), make = (id: string, n: number) => {
  const p = PRESETS.find(x => x.id === id)!, fields = p.types.map((t, i) => makeField(t, i + 1));
  return { cols: p.types, rows: generate(fields, n, { country: 'US', seed: 42, today: TODAY }, names) };
};

describe('fake data', () => {
  it('knows every column its presets use', () => expect(PRESETS.flatMap(p => p.types).filter(t => !TYPE.has(t))).toEqual([]));
  it('gives the same rows for the same seed', () => expect(make('orders', 5).rows).toEqual(make('orders', 10).rows.slice(0, 5)));

  it('makes orders that add up and fit their dates', () => {
    const { cols, rows } = make('orders', 300), at = (r: unknown[], c: string) => r[cols.indexOf(c)];
    const now = '2026-12-28';
    for (const r of rows) {
      expect(at(r, 'total')).toBe(Math.round((at(r, 'rate') as number) * (at(r, 'quantity') as number) * 100) / 100);
      expect(at(r, 'deliveryDate')! > at(r, 'orderDate')!).toBe(true);
      if (at(r, 'status') === 'Delivered') expect((at(r, 'deliveryDate') as string) <= now).toBe(true);
      if (at(r, 'status') === 'Pending') expect((at(r, 'deliveryDate') as string) >= now).toBe(true);
    }
    expect(new Set(rows.map(r => at(r, 'status'))).size).toBeGreaterThan(3);
  });

  it('opens setups saved by older versions', () => {
    const s = clean({ fields: [{ type: 'bookingId', name: '', a: 'BK', b: '' }, { type: 'checkIn', a: '-30', b: '60' }, { type: 'constructor' }, null], country: 'IN', rows: 20, seed: 3, table: 'bookings' })!;
    expect(s.fields.map(f => f.type)).toEqual(['orderId', 'orderDate']);
    expect(s.fields[0].a).toBe('BK');
    expect(clean({ fields: 'x' })).toBeNull();
  });

  it('quotes CSV and SQL safely', () => {
    expect(toCsv(['a', 'b'], [['x,y', 'say "hi"']])).toBe('a,b\r\n"x,y","say ""hi"""');
    expect(toSql('t', ['a'], [["O'Neil"]])).toContain("'O''Neil'");
    expect(columnNames([makeField('city', 1), makeField('city', 2)], 'code')).toEqual(['city', 'city_2']);
  });
});
