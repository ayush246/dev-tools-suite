/** Cutting, joining and saving sound. Files are decoded by the browser and written with Mediabunny. */
import { ALL_FORMATS, AudioBufferSource, BlobSource, BufferTarget, Input, Mp3OutputFormat, Mp4OutputFormat, OggOutputFormat, Output, OutputFormat, WavOutputFormat, canEncodeAudio } from 'mediabunny';
import { readyMp3 } from '../shared/sound';

export interface Clip { id: number; name: string; buffer: AudioBuffer; /** Loudest point of each slice, 0 to 1. */ peaks: number[]; level: Level; start: number; end: number; /** Percent. */ volume: number; fadeIn: number; fadeOut: number }
export interface Level { rms: number; peak: number }
export type Format = 'mp3' | 'm4a' | 'wav' | 'ogg';
export interface Save { format: Format; /** Thousand bits per second; WAV has none. */ kbps: number; mono: boolean; even: boolean }

/** Everything is brought to this rate, so that any files can be joined. */
export const RATE = 48000;
/** Decoded sound takes a lot of memory. */
export const MAX_MINUTES = 45;
export const SLICES = 600;
export const MIME: Record<Format, string> = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg' };
export class Stopped extends Error {}

const CANT = 'This sound couldn\'t be opened. MP3, WAV, M4A, OGG and FLAC work, and the sound of most videos.';

async function length(f: File): Promise<number> {
  const input = new Input({ source: new BlobSource(f), formats: ALL_FORMATS });
  try { return await input.computeDuration(); } catch { return 0; } finally { input.dispose(); }
}

/** `room`: how many seconds still fit. Throws an Error with a message fit to show. */
export async function decode(f: File, room: number): Promise<AudioBuffer> {
  const long = `Up to ${MAX_MINUTES} minutes of sound fit in here at once. For a longer recording, first cut out a part with the Video Trimmer, which also takes sound files.`;
  if ((await length(f)) > room) throw new Error(long);
  let b: AudioBuffer;
  try { b = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(await f.arrayBuffer()); } catch { throw new Error(CANT); }
  if (!b.length) throw new Error(CANT);
  if (b.duration > room) throw new Error(long);
  return b;
}

export function measure(b: Pick<AudioBuffer, 'length' | 'numberOfChannels' | 'getChannelData'>): { peaks: number[]; level: Level } {
  const peaks = new Array<number>(SLICES).fill(0), block = 4800;
  let sum = 0, count = 0, peak = 0;
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < d.length; i += block) {
      let s = 0;
      const end = Math.min(d.length, i + block);
      for (let j = i; j < end; j++) {
        const a = Math.abs(d[j]), k = Math.floor((j / d.length) * SLICES);
        if (a > peaks[k]) peaks[k] = a;
        s += a * a;
      }
      // Silence between words doesn't make a recording quiet.
      if (s / (end - i) > 1e-5) { sum += s; count += end - i; }
    }
  }
  for (const p of peaks) if (p > peak) peak = p;
  return { peaks, level: { rms: count ? Math.sqrt(sum / count) : 0, peak } };
}

/** What brings a clip to the usual loudness of speech and music without distorting it. */
export const evenGain = (l: Level) => (l.rms ? Math.min(10, 0.12 / l.rms, 0.97 / l.peak) : 1);

/** How loud the clip is at `t` seconds after its start, with its fades. */
export function gainAt(t: number, c: Pick<Clip, 'start' | 'end' | 'volume' | 'fadeIn' | 'fadeOut' | 'level'>, even: boolean): number {
  const len = c.end - c.start, rise = c.fadeIn ? Math.min(1, t / c.fadeIn) : 1, fall = c.fadeOut ? Math.min(1, (len - t) / c.fadeOut) : 1;
  return (c.volume / 100) * (even ? evenGain(c.level) : 1) * Math.max(0, rise) * Math.max(0, fall);
}

export const total = (clips: readonly Clip[]) => clips.reduce((a, c) => a + c.end - c.start, 0);

const FORMATS: Record<Format, { make: () => OutputFormat; codec: 'mp3' | 'aac' | 'pcm-s16' | 'opus' }> = {
  mp3: { make: () => new Mp3OutputFormat(), codec: 'mp3' }, m4a: { make: () => new Mp4OutputFormat({ fastStart: 'in-memory' }), codec: 'aac' },
  wav: { make: () => new WavOutputFormat(), codec: 'pcm-s16' }, ogg: { make: () => new OggOutputFormat(), codec: 'opus' },
};

/** All clips one after the other, in one file. */
export async function save(clips: readonly Clip[], o: Save, step: (part: number) => void, signal: AbortSignal): Promise<Blob> {
  const { make, codec } = FORMATS[o.format], channels = o.mono || clips.every(c => c.buffer.numberOfChannels === 1) ? 1 : 2;
  if (o.format === 'mp3') await readyMp3();
  const bitrate = o.format === 'wav' ? undefined : o.kbps * 1000;
  if (!(await canEncodeAudio(codec, { numberOfChannels: channels, sampleRate: RATE, ...(bitrate ? { bitrate } : {}) }))) throw new Error('This browser can\'t save this kind of sound. Try MP3 or WAV.');
  const target = new BufferTarget(), out = new Output({ format: make(), target }), source = new AudioBufferSource(bitrate ? { codec, bitrate } as never : { codec } as never);
  out.addAudioTrack(source);
  await out.start();
  const all = total(clips), block = RATE * 5;
  let done = 0;
  try {
    for (const c of clips) {
      const from = Math.round(c.start * RATE), to = Math.min(c.buffer.length, Math.round(c.end * RATE));
      for (let at = from; at < to; at += block) {
        if (signal.aborted) throw new Stopped();
        const n = Math.min(block, to - at), part = new AudioBuffer({ length: n, sampleRate: RATE, numberOfChannels: channels }), from2 = Array.from({ length: c.buffer.numberOfChannels }, (_, i) => c.buffer.getChannelData(i));
        const gains = new Float32Array(Math.ceil(n / 48) + 1);
        for (let g = 0; g < gains.length; g++) gains[g] = gainAt((at - from) / RATE + g / 1000, c, o.even);
        for (let ch = 0; ch < channels; ch++) {
          const d = part.getChannelData(ch), a = from2[Math.min(ch, from2.length - 1)], b = channels === 1 && from2.length > 1 ? from2[1] : null;
          for (let i = 0; i < n; i++) { const v = (b ? (a[at + i] + b[at + i]) / 2 : a[at + i]) * gains[Math.floor(i / 48)]; d[i] = v > 1 ? 1 : v < -1 ? -1 : v; }
        }
        await source.add(part);
        done += n / RATE; step(done / all);
      }
    }
    source.close();
    await out.finalize();
  } catch (e) { if (out.state !== 'finalized') await out.cancel().catch(() => 0); throw e; }
  return new Blob([target.buffer!], { type: MIME[o.format] });
}

/** About how big the file will be. */
export const sizeOf = (seconds: number, o: Save, stereo: boolean) => (o.format === 'wav' ? seconds * RATE * 2 * (stereo && !o.mono ? 2 : 1) : (seconds * o.kbps * 1000) / 8);

/** Two short sounds, so people can try the tool without a file. */
export function samples(): { name: string; buffer: AudioBuffer }[] {
  const tune = (notes: number[], beat: number, loud: number) => {
    const n = Math.round(RATE * beat * notes.length), b = new AudioBuffer({ length: n, sampleRate: RATE, numberOfChannels: 2 });
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < n; i++) {
        const t = i / RATE, k = t % beat, f = notes[Math.floor(t / beat)] ?? 0, side = c ? 0.8 : 1;
        d[i] = f ? loud * side * (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(4 * Math.PI * f * t)) * Math.min(1, k * 60) * Math.exp(-k * 3.2) : 0;
      }
    }
    return b;
  };
  return [{ name: 'intro.wav', buffer: tune([262, 330, 392, 523, 392, 330, 262, 196, 262, 392, 523, 659], 0.4, 0.45) }, { name: 'ending.wav', buffer: tune([523, 494, 440, 392, 349, 330, 294, 262], 0.5, 0.16) }];
}
