/**
 * Image Editor model: marks live in image pixels on top of a base canvas. Everything stays
 * editable until export, where it is all drawn into one flat image.
 */

export type Tool = 'select' | 'crop' | 'cutout' | 'redact' | 'arrow' | 'rect' | 'ellipse' | 'highlight' | 'pen' | 'text' | 'step';
export type RedactStyle = 'box' | 'pixelate' | 'blur';
export type Box = [number, number, number, number];

interface Base { id: string }
export interface BoxMark extends Base { kind: 'rect' | 'ellipse' | 'highlight' | 'redact'; x: number; y: number; w: number; h: number; color: string; width: number; style?: RedactStyle }
export interface ArrowMark extends Base { kind: 'arrow'; x1: number; y1: number; x2: number; y2: number; color: string; width: number }
export interface PenMark extends Base { kind: 'pen'; pts: number[]; color: string; width: number }
/** x, y is the top-left of the first line. */
export interface TextMark extends Base { kind: 'text'; x: number; y: number; text: string; size: number; color: string; bold: boolean; bg: boolean }
/** A numbered marker: x, y is the centre, size the radius. */
export interface StepMark extends Base { kind: 'step'; x: number; y: number; n: number; size: number; color: string }
export type Mark = BoxMark | ArrowMark | PenMark | TextMark | StepMark;

export interface Adjust { brightness: number; contrast: number; saturation: number; grayscale: boolean }
export const NO_ADJUST: Adjust = { brightness: 100, contrast: 100, saturation: 100, grayscale: false };
export const isAdjusted = (a: Adjust) => a.brightness !== 100 || a.contrast !== 100 || a.saturation !== 100 || a.grayscale;
export const adjustFilter = (a: Adjust) =>
  `brightness(${a.brightness}%) contrast(${a.contrast}%) saturate(${a.saturation}%)${a.grayscale ? ' grayscale(1)' : ''}`;

export const FONT = '"Inter Variable", "Helvetica Neue", Arial, sans-serif';
export const LINE = 1.25;
export const uid = () => Math.random().toString(36).slice(2, 10);
export const clone = <T extends Mark>(m: T): T => (m.kind === 'pen' ? { ...m, pts: [...m.pts] } : { ...m }) as T;

export function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

// ── Text metrics ───────────────────────────────────────────────────────────

let mctx: CanvasRenderingContext2D | null = null;
export const textFont = (m: TextMark) => `${m.bold ? '700' : '400'} ${m.size}px ${FONT}`;
export function textSize(m: TextMark): { w: number; h: number; pad: number } {
  mctx ??= document.createElement('canvas').getContext('2d');
  const lines = m.text.split('\n');
  let w = m.size * 0.5;
  if (mctx) { mctx.font = textFont(m); w = Math.max(w, ...lines.map(l => mctx!.measureText(l).width)); }
  return { w, h: lines.length * m.size * LINE, pad: m.bg ? Math.round(m.size * 0.35) : 0 };
}

// ── Geometry ───────────────────────────────────────────────────────────────

export function bbox(m: Mark): Box {
  switch (m.kind) {
    case 'arrow': { const p = m.width * 2.5; return [Math.min(m.x1, m.x2) - p, Math.min(m.y1, m.y2) - p, Math.max(m.x1, m.x2) + p, Math.max(m.y1, m.y2) + p]; }
    case 'pen': {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < m.pts.length; i += 2) { x0 = Math.min(x0, m.pts[i]); x1 = Math.max(x1, m.pts[i]); y0 = Math.min(y0, m.pts[i + 1]); y1 = Math.max(y1, m.pts[i + 1]); }
      const p = m.width / 2;
      return [x0 - p, y0 - p, x1 + p, y1 + p];
    }
    case 'text': { const { w, h, pad } = textSize(m); return [m.x - pad, m.y - pad, m.x + w + pad, m.y + h + pad]; }
    case 'step': return [m.x - m.size, m.y - m.size, m.x + m.size, m.y + m.size];
    default: return [m.x, m.y, m.x + m.w, m.y + m.h];
  }
}

function segDist(px: number, py: number, x1: number, y1: number, x2: number, y2: number) {
  const dx = x2 - x1, dy = y2 - y1, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l)) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** Topmost mark under a point; tol is in image pixels. */
export function hitTest(marks: Mark[], x: number, y: number, tol: number): Mark | null {
  for (let i = marks.length - 1; i >= 0; i--) {
    const m = marks[i];
    if (m.kind === 'arrow') { if (segDist(x, y, m.x1, m.y1, m.x2, m.y2) <= m.width / 2 + tol) return m; continue; }
    if (m.kind === 'pen') {
      const p = m.pts;
      if (p.length === 2 && Math.hypot(x - p[0], y - p[1]) <= m.width / 2 + tol) return m;
      for (let j = 2; j < p.length; j += 2) if (segDist(x, y, p[j - 2], p[j - 1], p[j], p[j + 1]) <= m.width / 2 + tol) return m;
      continue;
    }
    if (m.kind === 'step') { if (Math.hypot(x - m.x, y - m.y) <= m.size + tol) return m; continue; }
    const b = bbox(m);
    if (x >= b[0] - tol && x <= b[2] + tol && y >= b[1] - tol && y <= b[3] + tol) return m;
  }
  return null;
}

export function moveMark(m: Mark, dx: number, dy: number) {
  if (m.kind === 'arrow') { m.x1 += dx; m.y1 += dy; m.x2 += dx; m.y2 += dy; }
  else if (m.kind === 'pen') m.pts = m.pts.map((v, i) => v + (i % 2 ? dy : dx));
  else { m.x += dx; m.y += dy; }
}

/**
 * Carry marks through a change to the image's geometry (rotate, flip, crop, resize): points go
 * through f, sizes are multiplied by k. Text and steps stay upright.
 */
export function mapMarks(marks: Mark[], f: (x: number, y: number) => [number, number], k = 1): Mark[] {
  return marks.map(o => {
    const m = clone(o);
    switch (m.kind) {
      case 'arrow': { [m.x1, m.y1] = f(m.x1, m.y1); [m.x2, m.y2] = f(m.x2, m.y2); m.width *= k; break; }
      case 'pen': { const p: number[] = []; for (let i = 0; i < m.pts.length; i += 2) p.push(...f(m.pts[i], m.pts[i + 1])); m.pts = p; m.width *= k; break; }
      case 'step': { [m.x, m.y] = f(m.x, m.y); m.size *= k; break; }
      case 'text': {
        const { w, h } = textSize(m);
        const a = f(m.x, m.y), b = f(m.x + w, m.y + h);
        m.size *= k;
        m.x = Math.min(a[0], b[0]); m.y = Math.min(a[1], b[1]);
        break;
      }
      default: {
        const a = f(m.x, m.y), b = f(m.x + m.w, m.y + m.h);
        m.x = Math.min(a[0], b[0]); m.y = Math.min(a[1], b[1]); m.w = Math.abs(b[0] - a[0]); m.h = Math.abs(b[1] - a[1]);
        m.width *= k;
      }
    }
    return m;
  });
}

// ── Drawing ────────────────────────────────────────────────────────────────

const lum = (hex: string) => {
  const n = parseInt(hex.slice(1, 7), 16);
  return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114;
};
export const onColor = (hex: string) => (lum(hex) > 150 ? '#1a1a1a' : '#ffffff');

/** Block size / blur radius big enough that text underneath can't be read back. */
export const pixelBlock = (w: number, h: number) => Math.max(8, Math.min(w, h) / 4, Math.max(w, h) / 24);
export const blurRadius = (w: number, h: number) => Math.max(8, Math.min(w, h) / 3);

export function drawMark(ctx: CanvasRenderingContext2D, m: Mark) {
  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  switch (m.kind) {
    case 'redact': {
      const x = Math.round(m.x), y = Math.round(m.y), w = Math.round(m.w), h = Math.round(m.h);
      if (w < 1 || h < 1) break;
      if (m.style === 'pixelate') {
        const b = pixelBlock(w, h);
        const t = canvas(Math.ceil(w / b), Math.ceil(h / b));
        const tc = t.getContext('2d')!;
        tc.imageSmoothingQuality = 'high';
        tc.drawImage(ctx.canvas, x, y, w, h, 0, 0, t.width, t.height);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(t, 0, 0, t.width, t.height, x, y, w, h);
      } else if (m.style === 'blur') {
        const r = blurRadius(w, h), p = Math.ceil(r * 2);
        const t = canvas(w + 2 * p, h + 2 * p);
        t.getContext('2d')!.drawImage(ctx.canvas, x - p, y - p, t.width, t.height, 0, 0, t.width, t.height);
        ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
        ctx.filter = `blur(${r}px)`;
        ctx.drawImage(t, x - p, y - p);
        ctx.drawImage(t, x - p, y - p);
      } else {
        ctx.fillStyle = m.color;
        ctx.fillRect(x, y, w, h);
      }
      break;
    }
    case 'highlight':
      ctx.globalAlpha = 0.4; ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = m.color; ctx.fillRect(m.x, m.y, m.w, m.h);
      break;
    case 'rect': {
      const i = m.width / 2;
      ctx.strokeStyle = m.color; ctx.lineWidth = m.width;
      ctx.strokeRect(m.x + i, m.y + i, Math.max(0, m.w - m.width), Math.max(0, m.h - m.width));
      break;
    }
    case 'ellipse':
      ctx.strokeStyle = m.color; ctx.lineWidth = m.width;
      ctx.beginPath();
      ctx.ellipse(m.x + m.w / 2, m.y + m.h / 2, Math.max(0.5, m.w / 2 - m.width / 2), Math.max(0.5, m.h / 2 - m.width / 2), 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case 'arrow': {
      const dx = m.x2 - m.x1, dy = m.y2 - m.y1, len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len;
      const head = Math.min(len * 0.6, m.width * 3.2 + 8), half = head * 0.55;
      const bx = m.x2 - ux * head, by = m.y2 - uy * head;
      ctx.strokeStyle = ctx.fillStyle = m.color; ctx.lineWidth = m.width;
      ctx.beginPath(); ctx.moveTo(m.x1, m.y1); ctx.lineTo(m.x2 - ux * head * 0.7, m.y2 - uy * head * 0.7); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(m.x2, m.y2);
      ctx.lineTo(bx - uy * half, by + ux * half);
      ctx.lineTo(bx + uy * half, by - ux * half);
      ctx.closePath(); ctx.fill();
      break;
    }
    case 'pen': {
      const p = m.pts;
      ctx.strokeStyle = m.color; ctx.lineWidth = m.width;
      ctx.beginPath(); ctx.moveTo(p[0], p[1]);
      if (p.length === 2) ctx.lineTo(p[0] + 0.01, p[1]);
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
      ctx.stroke();
      break;
    }
    case 'text': {
      const { w, h, pad } = textSize(m);
      if (m.bg) {
        ctx.fillStyle = onColor(m.color);
        ctx.beginPath(); ctx.roundRect(m.x - pad, m.y - pad, w + pad * 2, h + pad * 2, pad); ctx.fill();
      }
      ctx.font = textFont(m); ctx.fillStyle = m.color; ctx.textBaseline = 'top';
      m.text.split('\n').forEach((l, i) => ctx.fillText(l, m.x, m.y + i * m.size * LINE + m.size * (LINE - 1) / 2));
      break;
    }
    case 'step': {
      ctx.fillStyle = m.color;
      ctx.beginPath(); ctx.arc(m.x, m.y, m.size, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1, m.size * 0.14);
      ctx.beginPath(); ctx.arc(m.x, m.y, m.size - ctx.lineWidth / 2, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = onColor(m.color);
      ctx.font = `700 ${m.size * (m.n > 9 ? 0.95 : 1.15)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(m.n), m.x, m.y + m.size * 0.06);
      break;
    }
  }
  ctx.restore();
}

/** The base with its colour adjustments baked in, then every mark in order. */
export function compose(ctx: CanvasRenderingContext2D, base: HTMLCanvasElement, adjust: Adjust, marks: Mark[], skip?: string) {
  ctx.save();
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  if (isAdjusted(adjust)) ctx.filter = adjustFilter(adjust);
  ctx.drawImage(base, 0, 0);
  ctx.restore();
  for (const m of marks) if (m.id !== skip) drawMark(ctx, m);
}

// ── Base image operations (each returns a new canvas) ───────────────────────

export function rotated(src: HTMLCanvasElement, cw: boolean) {
  const c = canvas(src.height, src.width), x = c.getContext('2d')!;
  x.translate(cw ? c.width : 0, cw ? 0 : c.height);
  x.rotate(cw ? Math.PI / 2 : -Math.PI / 2);
  x.drawImage(src, 0, 0);
  return c;
}
export function flipped(src: HTMLCanvasElement, horizontal: boolean) {
  const c = canvas(src.width, src.height), x = c.getContext('2d')!;
  if (horizontal) { x.translate(c.width, 0); x.scale(-1, 1); } else { x.translate(0, c.height); x.scale(1, -1); }
  x.drawImage(src, 0, 0);
  return c;
}
export function cropped(src: HTMLCanvasElement, b: Box) {
  const c = canvas(b[2] - b[0], b[3] - b[1]);
  c.getContext('2d')!.drawImage(src, -Math.round(b[0]), -Math.round(b[1]));
  return c;
}
/**
 * Downscaling halves in steps so big reductions stay sharp. Enlarging doubles in steps and brings the edges
 * out again after each one, which looks clearer than one big stretch. It can't add detail that isn't there.
 */
export function resized(src: HTMLCanvasElement, w: number, h: number) {
  let cur: HTMLCanvasElement = src;
  while (cur.width / 2 >= w && cur.height / 2 >= h) {
    const half = canvas(cur.width / 2, cur.height / 2), x = half.getContext('2d')!;
    x.imageSmoothingQuality = 'high'; x.drawImage(cur, 0, 0, half.width, half.height);
    cur = half;
  }
  while (cur.width < w && cur.height < h) {
    const k = Math.min(2, Math.max(w / cur.width, h / cur.height)), c = canvas(Math.min(w, cur.width * k), Math.min(h, cur.height * k)), x = c.getContext('2d')!;
    x.imageSmoothingQuality = 'high'; x.drawImage(cur, 0, 0, c.width, c.height);
    if (k > 1.2) sharpen(c, 0.35 * (k - 1));
    cur = c;
  }
  if (cur !== src && cur.width === w && cur.height === h) return cur;
  const c = canvas(w, h), x = c.getContext('2d')!;
  x.imageSmoothingQuality = 'high'; x.drawImage(cur, 0, 0, c.width, c.height);
  return c;
}
/** Every dot moves away from the average of its neighbours. Done in strips, so a big picture needs little extra memory. */
function sharpen(c: HTMLCanvasElement, amount: number) {
  const x = c.getContext('2d')!, W = c.width, H = c.height, STRIP = 256;
  // The row above each strip as it was before it was changed.
  let above: Uint8ClampedArray | null = null;
  for (let top = 0; top < H; top += STRIP) {
    const rows = Math.min(STRIP, H - top), more = Math.min(1, H - top - rows), img = x.getImageData(0, top, W, rows + more), from = new Uint8ClampedArray(img.data), to = img.data, line = W * 4;
    for (let y = 0; y < rows; y++) for (let i = 0; i < W; i++) {
      const p = y * line + i * 4, l = i ? p - 4 : p, r = i < W - 1 ? p + 4 : p, d = y + 1 < rows + more ? p + line : p;
      for (let k = 0; k < 3; k++) {
        const up = y ? from[p - line + k] : above ? above[i * 4 + k] : from[p + k];
        to[p + k] = from[p + k] + amount * (4 * from[p + k] - from[l + k] - from[r + k] - from[d + k] - up);
      }
    }
    above = from.slice((rows - 1) * line, rows * line);
    x.putImageData(img, 0, top, 0, 0, W, rows);
  }
}

/** A made-up order screen with personal-looking (synthetic) details, for trying the tools. */
export function exampleImage(): HTMLCanvasElement {
  const c = canvas(1280, 800), x = c.getContext('2d')!;
  x.fillStyle = '#f3f4f6'; x.fillRect(0, 0, 1280, 800);
  x.fillStyle = '#1f2937'; x.fillRect(0, 0, 1280, 64);
  x.fillStyle = '#a9b8ff'; x.font = `700 24px ${FONT}`; x.textBaseline = 'middle'; x.fillText('Sample Store · Admin', 32, 32);
  x.fillStyle = '#d1d5db'; x.font = `400 16px ${FONT}`; x.fillText('Orders   Customers   Products   Reports', 820, 32);
  x.fillStyle = '#ffffff'; x.beginPath(); x.roundRect(32, 96, 760, 560, 12); x.fill();
  x.fillStyle = '#111827'; x.font = `700 28px ${FONT}`; x.fillText('Order ORD-24017', 64, 140);
  x.fillStyle = '#16a34a'; x.beginPath(); x.roundRect(340, 124, 110, 32, 16); x.fill();
  x.fillStyle = '#ffffff'; x.font = `500 16px ${FONT}`; x.fillText('Confirmed', 356, 141);
  const rows: [string, string][] = [['Customer', 'Alex Sample'], ['Email', 'alex@example.com'], ['Phone', '+1 202 555 0143'], ['Card', 'VISA •••• 4242   exp 12/29'],
    ['Ordered', '24 Dec 2026, 14:00'], ['Delivery', '27 Dec 2026, by 18:00'], ['Items', 'Wireless headphones × 3']];
  rows.forEach(([k, v], i) => {
    const y = 210 + i * 58;
    x.fillStyle = '#6b7280'; x.font = `400 18px ${FONT}`; x.fillText(k, 64, y);
    x.fillStyle = '#111827'; x.font = `500 20px ${FONT}`; x.fillText(v, 240, y);
    x.fillStyle = '#e5e7eb'; x.fillRect(64, y + 28, 696, 1);
  });
  x.fillStyle = '#ffffff'; x.beginPath(); x.roundRect(824, 96, 424, 560, 12); x.fill();
  x.fillStyle = '#111827'; x.font = `700 22px ${FONT}`; x.fillText('Payment', 856, 140);
  x.fillStyle = '#6b7280'; x.font = `400 18px ${FONT}`;
  ['Items × 3', 'Tax 12%', 'Total paid'].forEach((k, i) => x.fillText(k, 856, 200 + i * 50));
  x.fillStyle = '#111827'; x.font = `500 18px ${FONT}`; x.textAlign = 'right';
  ['$ 204.00', '$ 24.48', '$ 228.48'].forEach((v, i) => x.fillText(v, 1216, 200 + i * 50));
  x.textAlign = 'left';
  x.fillStyle = '#dc2626'; x.beginPath(); x.roundRect(856, 560, 160, 44, 8); x.fill();
  x.fillStyle = '#ffffff'; x.font = `500 16px ${FONT}`; x.fillText('Refund', 906, 582);
  x.fillStyle = '#9ca3af'; x.font = `400 14px ${FONT}`; x.fillText('This is a made-up screen for trying out the Image Editor. All details are sample data.', 32, 700);
  return c;
}
