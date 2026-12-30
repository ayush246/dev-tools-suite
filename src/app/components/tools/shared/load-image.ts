/** Opening pictures, shared by every tool that takes one. */

/** The right way up, iPhone photos (HEIC) and SVG included. Throws when it can't be read. */
export async function loadImage(f: Blob): Promise<ImageBitmap> {
  try { return await createImageBitmap(f, { imageOrientation: 'from-image' }); } catch { /* not a kind the browser opens directly */ }
  if (/hei[cf]/i.test(f.type) || (f instanceof File && /\.hei[cf]$/i.test(f.name))) {
    const { heicTo } = await import('heic-to/csp');
    return heicTo({ blob: f, type: 'bitmap' });
  }
  // SVG only opens through <img>. One without a size of its own gets a sensible one.
  const url = URL.createObjectURL(f);
  try {
    const img = new Image(), c = document.createElement('canvas');
    img.src = url;
    await img.decode();
    c.width = img.naturalWidth || 1024;
    c.height = img.naturalHeight || 1024;
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return await createImageBitmap(c);
  } finally { URL.revokeObjectURL(url); }
}

function draw(bmp: ImageBitmap): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); // see-through parts would turn black
  g.drawImage(bmp, 0, 0);
  return c;
}
export const toJpeg = (bmp: ImageBitmap, quality = 0.95) => new Promise<Blob>((ok, bad) =>
  draw(bmp).toBlob(b => (b ? ok(b) : bad(new Error('This picture is too big.'))), 'image/jpeg', quality));

/** How a JPEG says it should be turned: 1 is as it is. */
export function jpegOrientation(b: Uint8Array): number {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  try {
    for (let p = 2; v.getUint8(p) === 0xff && v.getUint8(p + 1) !== 0xda; p += 2 + v.getUint16(p + 2)) {
      if (v.getUint8(p + 1) !== 0xe1 || v.getUint32(p + 4) !== 0x45786966) continue; // "Exif"
      const t = p + 10, le = v.getUint16(t) === 0x4949, dir = t + v.getUint32(t + 4, le);
      for (let i = 0, n = v.getUint16(dir, le); i < n; i++) if (v.getUint16(dir + 2 + i * 12, le) === 0x0112) return v.getUint16(dir + 10 + i * 12, le) || 1;
      return 1;
    }
  } catch { /* damaged or cut short */ }
  return 1;
}
