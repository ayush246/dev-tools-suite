import { ico } from './favicon';
import { ID_SIZES, px, sheet } from './id-photo';

describe('Image Editor output', () => {
  it('writes an .ico that points at each picture', () => {
    const f = ico([{ size: 16, png: new Uint8Array([1, 2, 3]) }, { size: 256, png: new Uint8Array([4, 5]) }]), v = new DataView(f.buffer);
    expect([v.getUint16(0, true), v.getUint16(2, true), v.getUint16(4, true)]).toEqual([0, 1, 2]);
    expect([f[6], f[22]]).toEqual([16, 0]);
    const at = v.getUint32(22 + 12, true);
    expect([...f.slice(at, at + v.getUint32(22 + 8, true))]).toEqual([4, 5]);
  });
  it('fits ID photos on a print without overlap or running off the paper', () => {
    expect(px(35)).toBe(413);
    for (const s of ID_SIZES) {
      const p = sheet(s);
      expect(p.spots.length, s.id).toBeGreaterThanOrEqual(2);
      for (const a of p.spots) { expect(a.x).toBeGreaterThanOrEqual(2.9); expect(a.x + s.w).toBeLessThan(p.width - 2.9); expect(a.y + s.h).toBeLessThan(p.height - 2.9); }
      for (const a of p.spots) for (const b of p.spots) if (a !== b) expect(Math.abs(a.x - b.x) >= s.w || Math.abs(a.y - b.y) >= s.h).toBe(true);
    }
    expect(sheet(ID_SIZES[0]).spots.length).toBe(8);
  });
});
