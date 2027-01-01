import { readTime } from '../shared/sound';
import { budget, fitSide } from './video';

describe('Video Trimmer', () => {
  it('reads times', () => { expect(['83.5', '1:23.5', '1:02:03', '0:05', '1,5', 'x', ''].map(readTime)).toEqual([83.5, 83.5, 3723, 5, 1.5, null, null]); });
  it('keeps the shape, never enlarges, and uses even sides', () => {
    expect(fitSide(1920, 1080, 720)).toEqual({ width: 1280, height: 720 });
    expect(fitSide(1080, 1920, 480)).toEqual({ width: 480, height: 854 });
    expect(fitSide(641, 361, 720)).toEqual({ width: 642, height: 362 });
  });
  it('stays under the size that was asked for', () => {
    const b = budget(25, 60, true)!;
    expect(((b.video + b.audio) * 60) / 8).toBeLessThan(25e6);
    expect(b.side).toBe(720);
    expect(budget(10, 3600, true)).toBeNull();
  });
});
