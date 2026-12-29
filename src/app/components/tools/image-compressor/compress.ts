/** Decode → resize → re-encode, entirely in the browser. Re-encoding drops EXIF (GPS, camera). */

export type OutFormat = 'auto' | 'jpeg' | 'webp' | 'png';

export interface Settings {
  format: OutFormat;
  /** 'quality' = fixed quality; 'size' = largest quality under targetKB. */
  mode: 'quality' | 'size';
  quality: number;          // 1–100
  targetKB: number;
  /** Longest side in px; 0 = keep. */
  maxSide: number;
  /** Fill for transparent areas when saving as JPEG. */
  background: string;
  /** Drop location/camera details (always re-encode, never hand back the original). */
  stripMeta: boolean;
}

export interface Result {
  blob: Blob;
  url: string;
  width: number;
  height: number;
  mime: string;
  /** Quality actually used (0–100), when lossy. */
  usedQuality?: number;
  /** The original was kept because re-encoding made it bigger. */
  keptOriginal: boolean;
  notes: string[];
}

const MIME: Record<Exclude<OutFormat, 'auto'>, string> = { jpeg: 'image/jpeg', webp: 'image/webp', png: 'image/png' };
export const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' };

export function isHeic(f: File): boolean {
  return /image\/hei[cf]/.test(f.type) || /\.(heic|heif)$/i.test(f.name);
}

export function looksLikeImage(f: File): boolean {
  return f.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp|gif|bmp|avif|tiff?)$/i.test(f.name);
}

/** Decode any supported file to an ImageBitmap, upright (EXIF orientation applied). */
export async function decode(f: File): Promise<ImageBitmap> {
  if (isHeic(f)) {
    try {
      // Some browsers (Safari) can decode HEIC natively; try that first, it is much faster.
      return await createImageBitmap(f);
    } catch { /* fall through to the bundled decoder */ }
    const { heicTo } = await import('heic-to/csp');
    return heicTo({ blob: f, type: 'bitmap' });
  }
  try {
    return await createImageBitmap(f, { imageOrientation: 'from-image' });
  } catch {
    // Some formats (e.g. SVG) only decode through <img>.
    const url = URL.createObjectURL(f);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return await createImageBitmap(img);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

/** Picks the output type for a file under the settings. */
export function outMime(f: File, s: Settings, hasAlpha: boolean): string {
  if (s.format !== 'auto') return MIME[s.format];
  if (f.type === 'image/png' || f.type === 'image/gif' || /\.(png|gif)$/i.test(f.name)) return hasAlpha ? 'image/png' : 'image/jpeg';
  if (f.type === 'image/webp') return 'image/webp';
  return 'image/jpeg';
}

function toBlob(c: HTMLCanvasElement, mime: string, q?: number): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('This browser could not save that format.'))), mime, q));
}

function draw(bmp: ImageBitmap, w: number, h: number, fill: string | null): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  if (fill) { ctx.fillStyle = fill; ctx.fillRect(0, 0, w, h); }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  return c;
}

/** True if any pixel is not fully opaque (sampled on a small copy, so it is fast). */
export function hasTransparency(bmp: ImageBitmap): boolean {
  const s = Math.min(1, 256 / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s));
  const c = draw(bmp, w, h, null);
  const d = c.getContext('2d')!.getImageData(0, 0, w, h).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
  return false;
}

/**
 * Does the file carry photo details (EXIF/XMP: GPS, camera, date)? Looks at the first 256 KB,
 * where JPEG, PNG and WebP keep them.
 */
export async function hasMetadata(f: File): Promise<boolean> {
  if (isHeic(f)) return true;
  const head = new Uint8Array(await f.slice(0, 256 * 1024).arrayBuffer());
  const txt = new TextDecoder('latin1').decode(head);
  return /Exif\0\0|eXIf|EXIF|ns\.adobe\.com\/xap|exif:GPS/.test(txt);
}

const tick = () => new Promise(r => setTimeout(r, 0));

export async function compress(f: File, bmp: ImageBitmap, alpha: boolean, meta: boolean, s: Settings): Promise<Result> {
  const notes: string[] = [];
  const mime = outMime(f, s, alpha);
  const lossy = mime !== 'image/png';
  let w = bmp.width, h = bmp.height;
  if (s.maxSide > 0 && Math.max(w, h) > s.maxSide) {
    const k = s.maxSide / Math.max(w, h);
    w = Math.round(w * k);
    h = Math.round(h * k);
  }
  if (alpha && mime === 'image/jpeg') notes.push('Transparent areas filled with ' + (s.background === '#ffffff' ? 'white' : s.background) + ' (JPG has no transparency)');
  const fill = mime === 'image/jpeg' ? s.background : null;

  let canvas = draw(bmp, w, h, fill);
  let blob: Blob;
  let used: number | undefined;

  if (s.mode === 'size' && s.targetKB > 0) {
    const target = s.targetKB * 1024;
    if (!lossy) notes.push('PNG has no quality setting, so only resizing can shrink it; WebP or JPG get much smaller');
    let shrunk = false;
    for (let attempt = 0; ; attempt++) {
      if (lossy) {
        // Binary search the highest quality that fits.
        let lo = 0.05, hi = 0.95, best: Blob | null = null, bestQ = lo;
        for (let i = 0; i < 7; i++) {
          const q = (lo + hi) / 2;
          const b = await toBlob(canvas, mime, q);
          await tick();
          if (b.size <= target) { best = b; bestQ = q; lo = q; } else hi = q;
        }
        if (!best) { best = await toBlob(canvas, mime, 0.05); bestQ = 0.05; }
        blob = best;
        used = Math.round(bestQ * 100);
      } else {
        blob = await toBlob(canvas, mime);
      }
      // Fits at a decent quality: done. Otherwise a smaller picture looks better than a blurry one.
      const goodEnough = blob.size <= target && (!lossy || (used ?? 100) >= 45);
      if (goodEnough || attempt >= 10 || Math.max(w, h) < 320) break;
      // Still too big even at low quality: shrink the picture and try again.
      w = Math.round(w * 0.85);
      h = Math.round(h * 0.85);
      canvas = draw(bmp, w, h, fill);
      shrunk = true;
    }
    if (shrunk) notes.push(`Resized to ${w} × ${h} px to reach the target size`);
    if (blob.size > target) notes.push(`Could not get under ${s.targetKB} KB`);
  } else {
    used = lossy ? s.quality : undefined;
    blob = await toBlob(canvas, mime, lossy ? s.quality / 100 : undefined);
  }

  // Never hand back something bigger than the original when nothing visible changed.
  const sameType = mime === f.type || (mime === 'image/jpeg' && /image\/jpe?g/.test(f.type));
  const resized = w !== bmp.width || h !== bmp.height;
  if (blob.size >= f.size && sameType && !resized && !(s.stripMeta && meta)) {
    return { blob: f, url: URL.createObjectURL(f), width: bmp.width, height: bmp.height, mime, keptOriginal: true, notes: [meta ? 'Already well compressed: the original is kept (it still has its photo details)' : 'Already well compressed: the original is kept'] };
  }
  if (blob.size >= f.size && !resized) notes.push('Not smaller than the original: try a lower quality, WebP, or a smaller size');
  return { blob, url: URL.createObjectURL(blob), width: w, height: h, mime, usedQuality: used, keptOriginal: false, notes };
}

export function outName(name: string, mime: string): string {
  const base = name.replace(/\.[^.]+$/, '') || 'image';
  return `${base}.${EXT[mime] ?? 'img'}`;
}

