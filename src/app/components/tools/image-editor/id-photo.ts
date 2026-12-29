/** Passport and ID photos: official sizes, and a sheet of them to print. */
export interface IdSize { id: string; label: string; where: string; w: number; h: number }
/** Millimeters. */
export const ID_SIZES: IdSize[] = [
  { id: '35x45', label: '35 × 45 mm', where: 'Most of Europe, Asia, Africa and Australia', w: 35, h: 45 },
  { id: '2x2', label: '2 × 2 in', where: 'United States', w: 50.8, h: 50.8 },
  { id: '50x70', label: '50 × 70 mm', where: 'Canada', w: 50, h: 70 },
  { id: '33x48', label: '33 × 48 mm', where: 'China', w: 33, h: 48 },
  { id: '30x40', label: '30 × 40 mm', where: 'Many ID cards and visas', w: 30, h: 40 },
  { id: '25x35', label: '25 × 35 mm', where: 'Small ID cards and forms', w: 25, h: 35 },
];
/** Print quality. */
export const px = (mm: number) => Math.round((mm / 25.4) * 300);

export interface Sheet { width: number; height: number; spots: { x: number; y: number }[] }
/** As many photos as fit on a 10 × 15 cm (4 × 6 in) print, whichever way round holds more. */
export function sheet(s: IdSize): Sheet {
  const gap = 2, edge = 3;
  const fit = (W: number, H: number): Sheet => {
    const cols = Math.floor((W - 2 * edge + gap) / (s.w + gap)), rows = Math.floor((H - 2 * edge + gap) / (s.h + gap));
    const left = (W - cols * s.w - (cols - 1) * gap) / 2, top = (H - rows * s.h - (rows - 1) * gap) / 2;
    return { width: W, height: H, spots: Array.from({ length: Math.max(0, cols * rows) }, (_, i) => ({ x: left + (i % cols) * (s.w + gap), y: top + Math.floor(i / cols) * (s.h + gap) })) };
  };
  const wide = fit(152.4, 101.6), tall = fit(101.6, 152.4);
  return wide.spots.length >= tall.spots.length ? wide : tall;
}

export function drawSheet(photo: HTMLCanvasElement, s: IdSize): HTMLCanvasElement {
  const plan = sheet(s), c = document.createElement('canvas'), g = c.getContext('2d')!;
  c.width = px(plan.width); c.height = px(plan.height);
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high'; g.strokeStyle = '#b8bcc4'; g.lineWidth = 1;
  for (const p of plan.spots) {
    g.drawImage(photo, px(p.x), px(p.y), px(s.w), px(s.h));
    g.strokeRect(px(p.x) - 0.5, px(p.y) - 0.5, px(s.w) + 1, px(s.h) + 1);   // where to cut
  }
  return c;
}
