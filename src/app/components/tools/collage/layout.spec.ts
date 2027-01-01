import { MAX, crop, layouts, place } from './layout';

describe('Collage Maker', () => {
  it('fills the whole picture, without overlaps, for any number of photos', () => {
    for (let n = 1; n <= MAX; n++) for (const l of layouts(n)) {
      expect(l.cells.length, `${l.id} ${n}`).toBe(n);
      expect(l.cells.reduce((a, c) => a + c.w * c.h, 0), `${l.id} ${n}`).toBeCloseTo(1, 9);
      for (const c of l.cells) { expect(c.x).toBeGreaterThan(-1e-9); expect(c.x + c.w).toBeLessThan(1 + 1e-9); expect(c.y + c.h).toBeLessThan(1 + 1e-9); }
    }
    expect(layouts(2).length).toBeGreaterThan(2);
    expect(layouts(0)).toEqual([]);
  });
  it('keeps the same gap everywhere', () => {
    const [a, b] = place([{ x: 0, y: 0, w: 0.5, h: 1 }, { x: 0.5, y: 0, w: 0.5, h: 1 }], 1000, 500, 20);
    expect([a.x, a.y, 1000 - b.x - b.w, 500 - a.y - a.h]).toEqual([20, 20, 20, 20]);
    expect(b.x - a.x - a.w).toBeCloseTo(20);
  });
  it('shows a part of the photo with the right shape', () => {
    expect(crop(400, 200, 100, 100, 1, 0, 0)).toEqual({ x: 100, y: 0, w: 200, h: 200 });
    expect(crop(400, 200, 100, 100, 2, 1, -1)).toEqual({ x: 300, y: 0, w: 100, h: 100 });
  });
});
