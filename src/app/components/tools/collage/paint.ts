/** Drawing the collage, for the screen and for the saved picture. */
import { Cell, crop } from './layout';

export interface Photo { id: number; name: string; bmp: ImageBitmap; thumb: string; zoom: number; dx: number; dy: number }

/** A photo drawn much smaller than it is gets jagged, so it is halved first. Kept per photo. */
const halves = new WeakMap<ImageBitmap, HTMLCanvasElement[]>();
function near(bmp: ImageBitmap, scale: number): { img: CanvasImageSource; k: number } {
  let list = halves.get(bmp), img: ImageBitmap | HTMLCanvasElement = bmp, k = 1;
  if (!list) halves.set(bmp, (list = []));
  for (let i = 0; scale < k / 2 && img.width > 2 && img.height > 2; i++) {
    if (!list[i]) {
      const c = document.createElement('canvas'), g = c.getContext('2d')!;
      c.width = Math.ceil(img.width / 2); c.height = Math.ceil(img.height / 2);
      g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
      list[i] = c;
    }
    img = list[i]; k = img.width / bmp.width;
  }
  return { img, k };
}

export function paint(g: CanvasRenderingContext2D, w: number, h: number, cells: readonly Cell[], photos: readonly Photo[], back: string, radius: number) {
  g.fillStyle = back; g.fillRect(0, 0, w, h);
  g.imageSmoothingQuality = 'high';
  cells.forEach((c, i) => {
    const p = photos[i];
    if (!p) return;
    const s = crop(p.bmp.width, p.bmp.height, c.w, c.h, p.zoom, p.dx, p.dy), { img, k } = near(p.bmp, c.w / s.w);
    g.save();
    g.beginPath(); g.roundRect(c.x, c.y, c.w, c.h, Math.min(radius, c.w / 2, c.h / 2)); g.clip();
    g.drawImage(img, s.x * k, s.y * k, s.w * k, s.h * k, c.x, c.y, c.w, c.h);
    g.restore();
  });
}

/** Four made-up pictures, so people can try the tool without their own. */
export async function samples(): Promise<File[]> {
  const draw = (name: string, w: number, h: number, sky: [string, string], f: (g: CanvasRenderingContext2D) => void) => new Promise<File>((ok, bad) => {
    const c = document.createElement('canvas'), g = c.getContext('2d')!;
    c.width = w; c.height = h;
    const s = g.createLinearGradient(0, 0, 0, h); s.addColorStop(0, sky[0]); s.addColorStop(1, sky[1]);
    g.fillStyle = s; g.fillRect(0, 0, w, h); f(g);
    c.toBlob(b => (b ? ok(new File([b], name, { type: 'image/png' })) : bad(new Error('No picture'))));
  });
  const hill = (g: CanvasRenderingContext2D, color: string, pts: number[]) => { g.fillStyle = color; g.beginPath(); g.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); g.fill(); };
  const dot = (g: CanvasRenderingContext2D, color: string, x: number, y: number, r: number) => { g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
  return Promise.all([
    draw('mountains.png', 1200, 900, ['#f7b267', '#f4845f'], g => { dot(g, '#fff1d0', 860, 300, 90); hill(g, '#7b4b94', [0, 620, 320, 250, 620, 560, 860, 380, 1200, 640, 1200, 900, 0, 900]); hill(g, '#2d2a4a', [0, 700, 1200, 640, 1200, 900, 0, 900]); }),
    draw('sea.png', 900, 1200, ['#bfe3ff', '#eaf6ff'], g => { dot(g, '#fff6c9', 250, 260, 100); g.fillStyle = '#1e88c7'; g.fillRect(0, 640, 900, 560); hill(g, '#ffffff', [560, 360, 560, 700, 300, 700]); hill(g, '#f25f5c', [590, 420, 590, 700, 760, 700]); hill(g, '#7a4a2b', [260, 720, 800, 720, 720, 800, 340, 800]); }),
    draw('forest.png', 1200, 800, ['#d8f3dc', '#b7e4c7'], g => { for (let i = 0; i < 9; i++) { const x = 40 + i * 140, t = 180 + (i % 3) * 70; hill(g, i % 2 ? '#2d6a4f' : '#40916c', [x, 700, x + 90, t, x + 180, 700]); } g.fillStyle = '#1b4332'; g.fillRect(0, 690, 1200, 110); }),
    draw('night.png', 1000, 1000, ['#1b1f4b', '#4b3b8f'], g => { dot(g, '#fdf6d8', 690, 290, 110); dot(g, '#272a63', 640, 260, 100); for (let i = 0; i < 40; i++) dot(g, '#ffffff', (i * 283) % 1000, (i * 167) % 620, 2 + (i % 3)); for (let i = 0; i < 7; i++) { const t = 560 + ((i * 97) % 200); g.fillStyle = '#0d1033'; g.fillRect(i * 150, t, 130, 1000 - t); g.fillStyle = '#ffd166'; for (let k = 0; k < 6; k++) g.fillRect(i * 150 + 22 + (k % 2) * 50, t + 30 + Math.floor(k / 2) * 60, 24, 30); } }),
  ]);
}
