/** Cutting and converting video and sound with the browser's own encoders, through Mediabunny. Loaded only by this tool. */
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import {
  ALL_FORMATS, BlobSource, BufferTarget, CanvasSink, Conversion, ConversionOptions, Input, InputVideoTrack, Mp3OutputFormat, Mp4OutputFormat, Output, OutputFormat, Quality, WavOutputFormat, canEncodeAudio,
} from 'mediabunny';
import { pause } from '../../../lib/platform';

export type Progress = (part: number) => void;
export interface Media { input: Input; duration: number; width: number; height: number; video: InputVideoTrack | null; sound: boolean }
export interface Cut { start: number; end: number }
export type Small = { side: 1080 | 720 | 480 } | { mb: number };

const CANT = 'This browser can\'t read this file. MP4, MOV, WebM and MKV videos and most sound files work, best in Chrome or Edge.';
export class Stopped extends Error {}

export async function open(file: File): Promise<Media> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack();
    if (!video && !audio) throw new Error(CANT);
    const duration = await input.computeDuration();
    if (!(duration > 0)) throw new Error(CANT);
    return { input, duration, video, sound: !!audio, width: video ? await video.getDisplayWidth() : 0, height: video ? await video.getDisplayHeight() : 0 };
  } catch { input.dispose(); throw new Error(CANT); }
}

/** Never bigger than it was, with even sides because encoders need them. */
export function fitSide(w: number, h: number, side: number): { width: number; height: number } {
  const k = Math.min(1, side / Math.min(w, h)), even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2);
  return { width: even(w), height: even(h) };
}

/** Bits per second for picture and sound that stay under `mb`; null when that would look too bad to use. */
export function budget(mb: number, seconds: number, sound: boolean): { video: number; audio: number; side: number } | null {
  const all = (mb * 1e6 * 8 * 0.94) / seconds, audio = !sound ? 0 : all > 700_000 ? 128_000 : 64_000, video = Math.floor(all - audio);
  if (video < 90_000) return null;
  return { video: Math.min(video, 12_000_000), audio, side: video > 3_500_000 ? 1080 : video > 1_200_000 ? 720 : video > 450_000 ? 480 : 360 };
}

/** One conversion that can be stopped. */
async function convert(m: Media, format: OutputFormat, cut: Cut, more: Partial<ConversionOptions>, step: Progress, signal: AbortSignal): Promise<{ data: ArrayBuffer; lostSound: boolean }> {
  const target = new BufferTarget(), output = new Output({ format, target });
  const job = await Conversion.init({ input: m.input, output, tracks: 'primary', trim: { start: cut.start, end: cut.end }, showWarnings: false, ...more });
  const lost = job.discardedTracks.filter(t => t.reason !== 'discarded_by_user');
  if (!job.isValid || lost.some(t => t.track.type === 'video')) throw new Error('This browser can\'t convert this kind of video. Try the newest Chrome or Edge.');
  job.onProgress = step;
  const stop = () => void job.cancel();
  signal.addEventListener('abort', stop);
  try { if (signal.aborted) throw new Stopped(); await job.execute(); } catch (e) { throw signal.aborted ? new Stopped() : e; } finally { signal.removeEventListener('abort', stop); }
  return { data: target.buffer!, lostSound: lost.some(t => t.track.type === 'audio') };
}
const mp4 = () => new Mp4OutputFormat({ fastStart: 'in-memory' });

/** Cut to the exact moment. The video is copied as it is where that's possible, and otherwise saved again in high quality. */
export const trim = (m: Media, cut: Cut, mute: boolean, step: Progress, signal: AbortSignal) =>
  convert(m, mp4(), cut, { copy: { boundaryTolerance: 0.05 }, video: { quality: new Quality('high') }, audio: mute ? { discard: true } : { quality: new Quality('high') } }, step, signal);

export async function shrink(m: Media, cut: Cut, how: Small, mute: boolean, step: Progress, signal: AbortSignal) {
  const sound = m.sound && !mute;
  if ('side' in how) {
    return convert(m, mp4(), cut, { copy: false, video: { ...fitSide(m.width, m.height, how.side), fit: 'fill', quality: new Quality('medium') }, audio: sound ? { quality: new Quality('medium') } : { discard: true } }, step, signal);
  }
  // Encoders don't hit a size exactly, so try again a little lower when it came out too big.
  for (let aim = how.mb, n = 0; ; n++) {
    const b = budget(aim, cut.end - cut.start, sound);
    if (!b) throw new Error(`This is too long to fit in ${how.mb} MB. Pick a shorter part or a bigger size.`);
    const out = await convert(m, mp4(), cut, { copy: false, video: { ...fitSide(m.width, m.height, b.side), fit: 'fill', bitrate: b.video }, audio: sound ? { bitrate: b.audio } : { discard: true } }, step, signal);
    if (out.data.byteLength <= how.mb * 1e6) return out;
    if (n === 2) throw new Error(`This couldn't be made to fit in ${how.mb} MB. Pick a shorter part or a bigger size.`);
    aim *= ((how.mb * 1e6) / out.data.byteLength) * 0.95;
  }
}

export async function sound(m: Media, cut: Cut, kind: 'mp3' | 'wav' | 'm4a', step: Progress, signal: AbortSignal) {
  if (kind === 'mp3' && !(await canEncodeAudio('mp3'))) (await import('@mediabunny/mp3-encoder')).registerMp3Encoder();
  const out = await convert(m, kind === 'mp3' ? new Mp3OutputFormat() : kind === 'wav' ? new WavOutputFormat() : mp4(), cut, { copy: { boundaryTolerance: 0.05 }, video: { discard: true }, audio: kind === 'mp3' ? { bitrate: 192_000 } : kind === 'm4a' ? { quality: new Quality('high') } : {} }, step, signal);
  if (out.lostSound) throw new Error('This browser can\'t save this kind of sound. Try another format.');
  return out;
}

export async function gif(m: Media, cut: Cut, width: number, fps: number, step: Progress, signal: AbortSignal): Promise<ArrayBuffer> {
  if (!m.video || !(await m.video.canDecode())) throw new Error(CANT);
  const w = Math.max(2, Math.round(Math.min(width, m.width))), h = Math.max(2, Math.round((w * m.height) / m.width)), frames = Math.max(1, Math.floor((cut.end - cut.start) * fps));
  const sink = new CanvasSink(m.video, { width: w, height: h, fit: 'fill', poolSize: 2 }), out = GIFEncoder(), first = await m.video.getFirstTimestamp();
  const times = Array.from({ length: frames }, (_, i) => Math.max(first, cut.start + i / fps));
  let i = 0;
  for await (const f of sink.canvasesAtTimestamps(times)) {
    if (signal.aborted) throw new Stopped();
    i++;
    if (!f) continue;
    const { data } = (f.canvas.getContext('2d') as CanvasRenderingContext2D).getImageData(0, 0, w, h), palette = quantize(data, 256, { format: 'rgb444' });
    out.writeFrame(applyPalette(data, palette, 'rgb444'), w, h, { palette, delay: Math.round(1000 / fps) });
    step(i / frames);
    if (i % 3 === 0) await pause();
  }
  out.finish();
  return out.bytes().slice().buffer as ArrayBuffer;
}

/** "1:23.5" or "83.5" → 83.5 */
export function readTime(s: string): number | null {
  const m = /^\s*(?:(\d+):)?(?:(\d+):)?(\d+(?:[.,]\d+)?)\s*$/.exec(s);
  if (!m) return null;
  const last = +m[3].replace(',', '.'), [a, b] = m[2] === undefined ? [0, +(m[1] ?? 0)] : [+m[1], +m[2]];
  return a * 3600 + b * 60 + last;
}

/** A few seconds of a moving ball with a soft tone, so people can try the tool without a file. */
export async function sample(): Promise<File> {
  const { AudioBufferSource, CanvasSource } = await import('mediabunny');
  const c = document.createElement('canvas'), g = c.getContext('2d')!, target = new BufferTarget(), out = new Output({ format: mp4(), target }), fps = 30, seconds = 8;
  c.width = 1280; c.height = 720;
  const video = new CanvasSource(c, { codec: 'avc', bitrate: 4_000_000 });
  out.addVideoTrack(video, { frameRate: fps });
  const aac = await canEncodeAudio('aac'), tone = aac ? new AudioBufferSource({ codec: 'aac', bitrate: 128_000 }) : null;
  if (tone) out.addAudioTrack(tone);
  await out.start();
  if (tone) {
    const rate = 48000, buf = new AudioBuffer({ length: rate * seconds, sampleRate: rate, numberOfChannels: 1 }), d = buf.getChannelData(0), notes = [262, 330, 392, 523];
    for (let i = 0; i < d.length; i++) { const t = i / rate, k = t % 0.5; d[i] = 0.2 * Math.sin(2 * Math.PI * notes[Math.floor(t * 2) % 4] * t) * Math.min(1, k * 40) * Math.exp(-k * 5); }
    await tone.add(buf); tone.close();
  }
  for (let i = 0; i < fps * seconds; i++) {
    const t = i / fps;
    const bg = g.createLinearGradient(0, 0, 1280, 720); bg.addColorStop(0, '#4c66f5'); bg.addColorStop(1, '#8f5bf0');
    g.fillStyle = bg; g.fillRect(0, 0, 1280, 720);
    g.fillStyle = '#fff'; g.beginPath(); g.arc(140 + (t / seconds) * 1000, 560 - Math.abs(Math.sin(t * 3)) * 320, 56, 0, 7); g.fill();
    g.font = '600 64px "Inter Variable", Arial, sans-serif'; g.fillText(`Sample video ${t.toFixed(1)} s`, 64, 120);
    await video.add(t, 1 / fps);
  }
  video.close();
  await out.finalize();
  return new File([target.buffer!], 'sample-video.mp4', { type: 'video/mp4' });
}
