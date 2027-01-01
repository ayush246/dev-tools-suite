import { blend, css } from './gradient';
import { Rgb, codes, contrast, fromOklch, hex, mainColors, oklch, palettes, parse, readable } from './color';

describe('Color Tools', () => {
  it('reads every way of writing a color', () => {
    const blue: Rgb = [76, 102, 245];
    for (const s of ['#4c66f5', '4C66F5', '#4c66f5ff', 'rgb(76, 102, 245)', 'rgb(76 102 245 / 50%)', '76,102,245']) expect(parse(s), s).toEqual(blue);
    expect(parse('#fff')).toEqual([255, 255, 255]);
    expect(parse('hsl(0, 100%, 50%)')).toEqual([255, 0, 0]);
    expect(parse('cmyk(0, 100, 100, 0)')).toEqual([255, 0, 0]);
    for (const s of ['', 'hello', '#12', '#12345', 'rgb(1,2)', '300, 1, 1']) expect(parse(s), s).toBeNull();
  });
  it('gets back to the same color from its own codes', () => {
    for (const c of [[76, 102, 245], [12, 200, 90], [255, 255, 255], [0, 0, 0], [250, 128, 10]] as Rgb[]) {
      for (const k of codes(c)) parse(k.code)!.forEach((x, i) => expect(Math.abs(x - c[i]), k.code).toBeLessThanOrEqual(4));
      const [L, C, h] = oklch(c);
      expect(fromOklch(L, C, h)).toEqual(c);
    }
  });
  it('measures contrast as the accessibility rules do', () => {
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(contrast([118, 118, 118], [255, 255, 255])).toBeCloseTo(4.54, 2);
    const fixed = readable([150, 180, 255], [255, 255, 255])!;
    expect(contrast(fixed, [255, 255, 255])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(fixed, [255, 255, 255])).toBeLessThan(5);
    expect(readable([90, 90, 90], [119, 119, 119], 7)).toBeNull();
  });
  it('builds palettes, and only shades for gray', () => {
    expect(palettes([76, 102, 245]).length).toBe(6);
    expect(palettes([128, 128, 128]).length).toBe(1);
  });
  it('finds the main colors of a picture', () => {
    const px = new Uint8ClampedArray(400 * 4);
    for (let i = 0; i < 400; i++) px.set(i < 240 ? [250, 10 + (i % 5), 10, 255] : i < 360 ? [10, 10, 250, 255] : [0, 0, 0, 0], i * 4);
    const m = mainColors(px);
    expect(m.length).toBe(2);
    expect(m[0].share).toBeCloseTo(2 / 3, 5);
    expect(hex(m[1].color)).toBe('#0a0afa');
  });
});

describe('gradients', () => {
  const stops = [{ color: [255, 0, 0] as [number, number, number], at: 100 }, { color: [0, 0, 255] as [number, number, number], at: 0 }];
  it('are written in order', () => {
    expect(css({ kind: 'linear', angle: 90, stops, vivid: false })).toBe('linear-gradient(90deg, #0000ff 0%, #ff0000 100%)');
    expect(css({ kind: 'radial', angle: 90, stops, vivid: false })).toBe('radial-gradient(circle, #0000ff 0%, #ff0000 100%)');
    expect(css({ kind: 'conic', angle: 45, stops, vivid: true })).toMatch(/^conic-gradient\(from 45deg, #0000ff 0%, #[0-9a-f]{6} 25%, /);
  });
  it('blend from one color to the other', () => {
    for (const [t, want] of [[0, [0, 0, 255]], [1, [255, 0, 0]]] as const) blend([0, 0, 255], [255, 0, 0], t).forEach((v, i) => expect(Math.abs(v - want[i])).toBeLessThan(3));
    const middle = blend([255, 255, 255], [0, 0, 255], 0.5);
    expect(middle[2]).toBeGreaterThan(middle[0]);
  });
});
