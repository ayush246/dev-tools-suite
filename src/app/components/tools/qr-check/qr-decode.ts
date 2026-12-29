import jsQR from 'jsqr';

export interface Point { x: number; y: number }
export interface Decoded { text: string; corners: Point[] }

let canvas: HTMLCanvasElement | null = null;

/**
 * Find and read a QR code in an image, video frame or canvas. Tries several sizes (big photos read
 * better scaled down, tiny screenshots better scaled up) and both normal and inverted colours.
 * Corners are returned in the source's own pixel coordinates.
 */
export function decodeQr(src: CanvasImageSource, width: number, height: number, quick = false): Decoded | null {
  if (!width || !height) return null;
  canvas ??= document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const longest = Math.max(width, height);
  const targets = quick ? [Math.min(longest, 720)] : [Math.min(longest, 1600), 1100, 800, 560, 400, 260, ...(longest < 400 ? [700] : [])];
  const tried = new Set<number>();
  for (const t of targets) {
    const scale = t / longest;
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    if (tried.has(w) || (scale > 1 && longest >= 400)) continue;
    tried.add(w);
    canvas.width = w;
    canvas.height = h;
    ctx.imageSmoothingEnabled = scale < 1;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(src, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h);
    const code = jsQR(data.data, w, h, { inversionAttempts: quick ? 'dontInvert' : 'attemptBoth' });
    if (code && code.data) {
      const l = code.location;
      const corners = [l.topLeftCorner, l.topRightCorner, l.bottomRightCorner, l.bottomLeftCorner].map(p => ({ x: p.x / scale, y: p.y / scale }));
      return { text: code.data, corners };
    }
  }
  return null;
}
