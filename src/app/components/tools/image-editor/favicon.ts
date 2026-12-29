/** Website icons: one .ico file for browsers, and PNGs for phones. */

/** An .ico file holding PNG pictures, which every current browser reads. */
export function ico(images: { size: number; png: Uint8Array }[]): Uint8Array {
  const head = 6 + 16 * images.length, out = new Uint8Array(head + images.reduce((n, i) => n + i.png.length, 0)), v = new DataView(out.buffer);
  v.setUint16(2, 1, true); v.setUint16(4, images.length, true);
  let at = head;
  images.forEach(({ size, png }, i) => {
    const e = 6 + 16 * i;
    v.setUint8(e, size % 256); v.setUint8(e + 1, size % 256); v.setUint16(e + 4, 1, true); v.setUint16(e + 6, 32, true);   // 256 is written as 0
    v.setUint32(e + 8, png.length, true); v.setUint32(e + 12, at, true);
    out.set(png, at); at += png.length;
  });
  return out;
}

const HTML = `<!-- Put these files in the top folder of your website, and these lines inside <head>. -->
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" type="image/png" href="/icon-192.png" sizes="192x192">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
`;

/** Everything a website needs, by file name. A picture that isn't square is centered on a see-through square. */
export async function iconFiles(from: HTMLCanvasElement): Promise<Record<string, Uint8Array>> {
  const at = async (size: number, back = '') => {
    // Halving step by step keeps small icons smooth.
    let src: HTMLCanvasElement = from;
    const target = size / Math.max(from.width, from.height);
    for (let k = 1; k / 2 > target; k /= 2) { const c = make(Math.max(1, src.width / 2), Math.max(1, src.height / 2)); draw(c, src, 0, 0, c.width, c.height); src = c; }
    const c = make(size, size), w = from.width * target, h = from.height * target;
    if (back) { const g = c.getContext('2d')!; g.fillStyle = back; g.fillRect(0, 0, size, size); }
    draw(c, src, (size - w) / 2, (size - h) / 2, w, h);
    const blob = await new Promise<Blob>((ok, bad) => c.toBlob(b => (b ? ok(b) : bad(new Error('No picture'))), 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  };
  const small = await Promise.all([16, 32, 48].map(async size => ({ size, png: await at(size) })));
  return {
    // iPhones show see-through parts as black, so that one gets a white back.
    'favicon.ico': ico(small), 'apple-touch-icon.png': await at(180, '#ffffff'), 'icon-192.png': await at(192), 'icon-512.png': await at(512),
    'how-to-add.html': new TextEncoder().encode(HTML),
  };
}
const make = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = Math.round(w); c.height = Math.round(h); return c; };
const draw = (c: HTMLCanvasElement, src: HTMLCanvasElement, x: number, y: number, w: number, h: number) => { const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(src, x, y, w, h); };
