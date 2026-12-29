/** Background removal for the Image Editor: talks to the worker, and paints the result. */
import type { CutReply, CutRequest } from './cutout.worker';
import { canvas, resized } from './image-model';

const SIZE = 320;
/** The mask is kept at a moderate size; it is scaled up when painting. */
const MASK_MAX = 2048;

/** What a cut-out picture is made of. The original stays here so parts can be brought back. */
export interface Cut { src: HTMLCanvasElement; mask: HTMLCanvasElement; bg: string | null }

export class CutoutClient {
  private worker?: Worker;
  private seq = 0;
  private pending?: { id: number; ok: (a: Uint8ClampedArray) => void; bad: (e: Error) => void; progress: (pct: number) => void };

  /** Null when no clear subject was found. */
  async run(src: HTMLCanvasElement, progress: (pct: number) => void): Promise<Cut | null> {
    const small = canvas(SIZE, SIZE), sx = small.getContext('2d')!;
    sx.fillStyle = '#ffffff'; sx.fillRect(0, 0, SIZE, SIZE);
    const k = Math.max(1, Math.min(src.width, src.height) / SIZE);
    sx.imageSmoothingQuality = 'high';
    sx.drawImage(resized(src, Math.max(1, Math.round(src.width / k)), Math.max(1, Math.round(src.height / k))), 0, 0, SIZE, SIZE);
    const alpha = await this.ask(sx.getImageData(0, 0, SIZE, SIZE).data, progress);
    let sum = 0;
    for (const a of alpha) sum += a;
    if (sum / 255 / alpha.length < 0.005) return null;
    const im = new ImageData(SIZE, SIZE);
    alpha.forEach((a, i) => { im.data[i * 4 + 3] = a; });
    sx.putImageData(im, 0, 0);
    const z = Math.min(1, MASK_MAX / Math.max(src.width, src.height));
    const mask = canvas(src.width * z, src.height * z), mx = mask.getContext('2d')!;
    mx.imageSmoothingQuality = 'high';
    mx.drawImage(small, 0, 0, mask.width, mask.height);
    return { src, mask, bg: null };
  }

  private ask(px: Uint8ClampedArray, progress: (pct: number) => void): Promise<Uint8ClampedArray> {
    this.pending?.bad(new Error('replaced'));
    const w = this.worker ??= this.start(), id = ++this.seq;
    return new Promise((ok, bad) => {
      this.pending = { id, ok, bad, progress };
      w.postMessage({ id, px } satisfies CutRequest);
    });
  }

  private start(): Worker {
    const w = new Worker(new URL('./cutout.worker', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }: MessageEvent<CutReply>) => {
      const p = this.pending;
      if ('pct' in data) { p?.progress(data.pct); return; }
      if (!p || p.id !== data.id) return;
      this.pending = undefined;
      if ('error' in data) p.bad(new Error(data.error)); else p.ok(data.alpha);
    };
    w.onerror = e => { this.pending?.bad(new Error(e.message)); this.pending = undefined; this.stop(); };
    return w;
  }

  stop() { this.worker?.terminate(); this.worker = undefined; }
}

export const copyOf = (c: HTMLCanvasElement) => { const n = canvas(c.width, c.height); n.getContext('2d')!.drawImage(c, 0, 0); return n; };

/** Repaint (part of) the finished picture from the original, the mask and the new background. */
export function paintCut(to: HTMLCanvasElement, c: Cut, area?: [number, number, number, number]) {
  const x0 = Math.max(0, Math.floor(area?.[0] ?? 0)), y0 = Math.max(0, Math.floor(area?.[1] ?? 0));
  const w = Math.min(to.width, Math.ceil(area?.[2] ?? to.width)) - x0, h = Math.min(to.height, Math.ceil(area?.[3] ?? to.height)) - y0;
  if (w < 1 || h < 1) return;
  const t = canvas(w, h), x = t.getContext('2d')!, kx = c.mask.width / to.width, ky = c.mask.height / to.height;
  x.imageSmoothingQuality = 'high';
  x.drawImage(c.mask, -x0, -y0, c.mask.width / kx, c.mask.height / ky);
  x.globalCompositeOperation = 'source-in';
  x.drawImage(c.src, -x0, -y0);
  const g = to.getContext('2d')!;
  g.clearRect(x0, y0, w, h);
  if (c.bg) { g.fillStyle = c.bg; g.fillRect(x0, y0, w, h); }
  g.drawImage(t, x0, y0);
}

/** One brush movement on the mask, in picture pixels. Returns the area to repaint. */
export function brush(c: Cut, keep: boolean, size: number, x1: number, y1: number, x2: number, y2: number): [number, number, number, number] {
  const k = c.mask.width / c.src.width, g = c.mask.getContext('2d')!;
  g.save();
  g.globalCompositeOperation = keep ? 'source-over' : 'destination-out';
  g.strokeStyle = '#000'; g.lineCap = 'round'; g.lineWidth = Math.max(1, size * k);
  g.beginPath(); g.moveTo(x1 * k, y1 * k); g.lineTo(x2 * k + 0.01, y2 * k); g.stroke();
  g.restore();
  const p = size / 2 + 3 / k;
  return [Math.min(x1, x2) - p, Math.min(y1, y2) - p, Math.max(x1, x2) + p, Math.max(y1, y2) + p];
}
