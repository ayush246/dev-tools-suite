/**
 * Screen Recorder — media helpers. Everything uses browser APIs (getDisplayMedia, MediaRecorder,
 * canvas); recordings exist only as in-memory Blobs until the user downloads them.
 */
import fixWebmDuration from 'fix-webm-duration';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { pause } from '../../../lib/platform';
import { pad2 } from '../../../lib/values';

export type AudioMode = 'none' | 'system' | 'mic' | 'both';

export interface Recording {
  id: string;
  name: string;
  blob: Blob;
  url: string;
  mime: string;
  ext: string;
  duration: number; // seconds
  width: number;
  height: number;
  createdAt: number;
  saved: boolean;
}

export const supported = () => !!navigator.mediaDevices?.getDisplayMedia && typeof MediaRecorder !== 'undefined';

/** MP4 (H.264) plays everywhere, including Jira and Slack previews; Chrome 126+ and Safari can record it. */
export function pickMime(): { mime: string; ext: string } {
  const options: [string, string][] = [
    ['video/mp4;codecs=avc1,mp4a.40.2', 'mp4'], ['video/mp4', 'mp4'],
    ['video/webm;codecs=vp9,opus', 'webm'], ['video/webm;codecs=vp8,opus', 'webm'], ['video/webm', 'webm'],
  ];
  for (const [mime, ext] of options) if (MediaRecorder.isTypeSupported(mime)) return { mime, ext };
  return { mime: '', ext: 'webm' };
}

export interface Capture { stream: MediaStream; cleanup: () => void; width: number; height: number; }

/** Ask the user what to share, optionally mix in tab/system audio and the microphone. */
export async function capture(audio: AudioMode): Promise<Capture> {
  const wantSystem = audio === 'system' || audio === 'both';
  const wantMic = audio === 'mic' || audio === 'both';
  const display = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 30 } },
    audio: wantSystem,
    // Chrome hints: offer tabs first, let the user switch tabs mid-recording, keep this tab out of the list.
    ...({ preferCurrentTab: false, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: wantSystem ? 'include' : 'exclude' } as object),
  } as DisplayMediaStreamOptions);
  let mic: MediaStream | null = null;
  if (wantMic) {
    try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { /* mic denied: record without it */ }
  }
  const audioSources = [display, mic].filter((s): s is MediaStream => !!s && s.getAudioTracks().length > 0);
  let ctx: AudioContext | null = null;
  const tracks: MediaStreamTrack[] = [...display.getVideoTracks()];
  if (audioSources.length === 1) tracks.push(...audioSources[0].getAudioTracks());
  else if (audioSources.length > 1) {
    // Two audio sources must be mixed into one track: MediaRecorder records only the first.
    ctx = new AudioContext();
    const dest = ctx.createMediaStreamDestination();
    for (const s of audioSources) ctx.createMediaStreamSource(s).connect(dest);
    tracks.push(...dest.stream.getAudioTracks());
  }
  const settings = display.getVideoTracks()[0]?.getSettings() ?? {};
  return {
    stream: new MediaStream(tracks),
    width: settings.width ?? 0,
    height: settings.height ?? 0,
    cleanup: () => {
      display.getTracks().forEach(t => t.stop());
      mic?.getTracks().forEach(t => t.stop());
      void ctx?.close();
    },
  };
}

/** Chrome's WebM files have no duration, so players can't seek; patch it in. MP4 is fine as is. */
export async function finalise(blob: Blob, durationMs: number, mime: string): Promise<Blob> {
  if (!mime.includes('webm')) return blob;
  try { return await fixWebmDuration(blob, durationMs, { logger: false }); } catch { return blob; }
}

function loadVideo(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.preload = 'auto';
    v.playsInline = true;
    v.src = url;
    v.onloadedmetadata = () => resolve(v);
    v.onerror = () => reject(new Error('Could not load the recording'));
  });
}

function seek(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise(resolve => {
    if (Math.abs(v.currentTime - t) < 0.001) { resolve(); return; }
    v.onseeked = () => resolve();
    v.currentTime = t;
  });
}

/**
 * Cut [start, end] out of a recording. Browsers can't edit video files directly, so the segment is
 * played back silently and re-recorded: this takes as long as the clip itself.
 */
export async function trim(rec: Recording, start: number, end: number, onProgress: (p: number) => void, signal: AbortSignal): Promise<Blob> {
  const v = await loadVideo(rec.url);
  await seek(v, start);
  const ctx = new AudioContext();
  const dest = ctx.createMediaStreamDestination();
  // Route the element's audio into the recording only, not the speakers.
  ctx.createMediaElementSource(v).connect(dest);
  const vs = (v as HTMLVideoElement & { captureStream(): MediaStream }).captureStream();
  const stream = new MediaStream([...vs.getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const mr = new MediaRecorder(stream, { mimeType: rec.mime || undefined, videoBitsPerSecond: 4_000_000 });
  const chunks: Blob[] = [];
  mr.ondataavailable = e => e.data.size && chunks.push(e.data);
  const done = new Promise<void>(r => (mr.onstop = () => r()));
  mr.start(500);
  await v.play();
  await new Promise<void>(resolve => {
    const tick = () => {
      if (signal.aborted || v.currentTime >= end || v.ended) { resolve(); return; }
      onProgress((v.currentTime - start) / (end - start));
      // Not requestAnimationFrame: that stops when the tab is in the background, and the clip would run on past its end.
      setTimeout(tick, 16);
    };
    tick();
  });
  v.pause();
  mr.stop();
  await done;
  vs.getTracks().forEach(t => t.stop());
  void ctx.close();
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  return finalise(new Blob(chunks, { type: rec.mime || 'video/webm' }), (end - start) * 1000, rec.mime);
}

/** Render [start, end] as an animated GIF by stepping through frames (no audio). */
export async function toGif(rec: Recording, start: number, end: number, width: number, fps: number,
  onProgress: (p: number) => void, signal: AbortSignal): Promise<Blob> {
  const v = await loadVideo(rec.url);
  const scale = Math.min(1, width / (v.videoWidth || width));
  const w = Math.max(2, Math.round((v.videoWidth || width) * scale)), h = Math.max(2, Math.round((v.videoHeight || width * 0.5625) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  const gif = GIFEncoder();
  const frames = Math.max(1, Math.floor((end - start) * fps));
  const delay = Math.round(1000 / fps);
  for (let i = 0; i < frames; i++) {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    await seek(v, Math.min(end, start + i / fps));
    g.drawImage(v, 0, 0, w, h);
    const { data } = g.getImageData(0, 0, w, h);
    const palette = quantize(data, 256, { format: 'rgb444' });
    gif.writeFrame(applyPalette(data, palette, 'rgb444'), w, h, { palette, delay });
    onProgress((i + 1) / frames);
    if (i % 4 === 3) await pause(); // keep the page responsive
  }
  gif.finish();
  return new Blob([gif.bytes()], { type: 'image/gif' });
}

/** The frame at `t` as a PNG. */
export async function snapshot(rec: Recording, t: number): Promise<Blob> {
  const v = await loadVideo(rec.url);
  await seek(v, t);
  const c = document.createElement('canvas');
  c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d')!.drawImage(v, 0, 0);
  return new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('Snapshot failed'))), 'image/png'));
}

export const fmtTime = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  const m = Math.floor(t / 60), sec = t % 60, h = Math.floor(m / 60);
  return h ? `${h}:${pad2(m % 60)}:${pad2(sec)}` : `${m}:${pad2(sec)}`;
};
export const fmtPrecise = (s: number) => `${fmtTime(s)}.${Math.floor((s % 1) * 10)}`;
