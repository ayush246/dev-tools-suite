/** Helpers shared by the sound and video tools. */
import { canEncodeAudio } from 'mediabunny';

/** Browsers can't write MP3 themselves, so the encoder is loaded the first time it's needed. */
export async function readyMp3(): Promise<void> {
  if (!(await canEncodeAudio('mp3'))) (await import('@mediabunny/mp3-encoder')).registerMp3Encoder();
}

/** "1:23.5" or "83.5" → 83.5 */
export function readTime(s: string): number | null {
  const m = /^\s*(?:(\d+):)?(?:(\d+):)?(\d+(?:[.,]\d+)?)\s*$/.exec(s);
  if (!m) return null;
  const last = +m[3].replace(',', '.'), [a, b] = m[2] === undefined ? [0, +(m[1] ?? 0)] : [+m[1], +m[2]];
  return a * 3600 + b * 60 + last;
}
