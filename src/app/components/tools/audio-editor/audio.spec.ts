import { readTime } from '../shared/sound';
import { SLICES, evenGain, gainAt, measure, sizeOf } from './audio';

const clip = { start: 2, end: 12, volume: 50, fadeIn: 2, fadeOut: 4, level: { rms: 0.06, peak: 0.2 } };

describe('Audio Editor', () => {
  it('fades in and out', () => {
    expect([0, 1, 2, 5, 8, 10].map(t => gainAt(t, clip, false))).toEqual([0, 0.25, 0.5, 0.5, 0.25, 0]);
    expect(gainAt(5, clip, true)).toBeCloseTo(1);
  });
  it('makes quiet sound louder without distorting it', () => {
    expect(evenGain({ rms: 0.06, peak: 0.2 })).toBeCloseTo(2);
    expect(evenGain({ rms: 0.02, peak: 0.97 })).toBeCloseTo(1);
    expect(evenGain({ rms: 0, peak: 0 })).toBe(1);
  });
  it('measures a sound, leaving silence out', () => {
    const d = new Float32Array(96000).fill(0.5, 48000), m = measure({ length: d.length, numberOfChannels: 1, getChannelData: () => d });
    expect(m.peaks.length).toBe(SLICES);
    expect([m.peaks[0], m.peaks[SLICES - 1], m.level.peak]).toEqual([0, 0.5, 0.5]);
    expect(m.level.rms).toBeCloseTo(0.5);
  });
  it('guesses the size and reads times', () => {
    expect(sizeOf(60, { format: 'mp3', kbps: 128, mono: false, even: false }, true)).toBe(960000);
    expect(sizeOf(1, { format: 'wav', kbps: 0, mono: false, even: false }, true)).toBe(192000);
    expect([readTime('1:23.5'), readTime('1:00:05'), readTime('7,5'), readTime('x')]).toEqual([83.5, 3605, 7.5, null]);
  });
});
