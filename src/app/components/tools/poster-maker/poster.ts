/**
 * Poster & Post Maker: the page model, ready-made designs and drawing. Everything is drawn on a
 * canvas, so the preview and the saved file are the same picture.
 */
import { create as qrCreate } from 'qrcode';

interface Base { id: number; x: number; y: number; w: number; h: number; /** Which wording of the design this is, so it survives a change of size. */ key?: string }
export interface TextEl extends Base { k: 'text'; text: string; size: number; weight: 400 | 500 | 700; color: string; align: 'left' | 'center' | 'right'; label: string }
export interface BoxEl extends Base { k: 'box'; fill: string; radius: number }
/** src is a key into the picture store; empty shows a "your photo" space. */
export interface ImageEl extends Base { k: 'image'; src: string; fit: 'cover' | 'contain'; radius: number }
export interface QrEl extends Base { k: 'qr'; text: string; color: string }
export type El = TextEl | BoxEl | ImageEl | QrEl;
export interface Page { design: string; size: string; look: string; bg: string; els: El[] }
export type Pictures = Map<string, HTMLImageElement>;

export const SIZES = [
  { id: 'square', label: 'Square post', hint: 'Instagram, WhatsApp', w: 1080, h: 1080, icon: 'crop_square', mm: null },
  { id: 'story', label: 'Story or status', hint: 'Tall phone screen', w: 1080, h: 1920, icon: 'mobile', mm: null },
  { id: 'a4', label: 'A4 poster', hint: 'To print', w: 1240, h: 1754, icon: 'description', mm: [210, 297] },
  { id: 'a4l', label: 'A4 sideways', hint: 'To print', w: 1754, h: 1240, icon: 'panorama', mm: [297, 210] },
  { id: 'screen', label: 'TV or slide', hint: 'Screens and slides', w: 1920, h: 1080, icon: 'tv', mm: null },
] as const;
export const sizeOf = (id: string) => SIZES.find(s => s.id === id) ?? SIZES[0];

/** deco = the big quiet shapes behind the words. */
export interface Look { id: string; label: string; bg: string; ink: string; soft: string; accent: string; on: string; deco: string }
export const LOOKS: Look[] = [
  { id: 'blue', label: 'Blue', bg: '#3d5af1', ink: '#ffffff', soft: '#dfe5ff', accent: '#ffffff', on: '#2438b5', deco: '#5a74f6' },
  { id: 'white', label: 'White', bg: '#ffffff', ink: '#171a23', soft: '#5d6474', accent: '#3d5af1', on: '#ffffff', deco: '#e8ecff' },
  { id: 'dark', label: 'Dark', bg: '#171a23', ink: '#ffffff', soft: '#c3c8d6', accent: '#8fa2ff', on: '#171a23', deco: '#262b3a' },
  { id: 'cream', label: 'Warm', bg: '#fff6ec', ink: '#2b2320', soft: '#6f625b', accent: '#d9532c', on: '#ffffff', deco: '#ffe3c8' },
  { id: 'mint', label: 'Mint', bg: '#e8f7f1', ink: '#10312a', soft: '#4a6a61', accent: '#0c7a5f', on: '#ffffff', deco: '#c8ecdf' },
  { id: 'yellow', label: 'Yellow', bg: '#ffcc09', ink: '#1f1f1f', soft: '#4a3f10', accent: '#1f1f1f', on: '#ffffff', deco: '#ffdb4d' },
];

export const FONT = '"Inter Variable", Arial, sans-serif';
export const LINE = 1.2;
let ids = 1;
export const nextId = () => ids++;
export const seenIds = (els: El[]) => { ids = Math.max(ids, ...els.map(e => e.id + 1)); };
let ctx: CanvasRenderingContext2D | null = null;
const fontOf = (t: Pick<TextEl, 'weight' | 'size'>) => `${t.weight} ${t.size}px ${FONT}`;

/** Lines after wrapping. "Soup | 4.50" keeps the price on the right edge. */
export function wrap(t: Pick<TextEl, 'text' | 'weight' | 'size' | 'w'>): { left: string; right: string }[] {
  ctx ??= document.createElement('canvas').getContext('2d')!;
  ctx.font = fontOf(t);
  const out: { left: string; right: string }[] = [];
  for (const raw of t.text.split('\n')) {
    const m = /^(.*\S)\s*\|\s*(\S.*)$/.exec(raw), right = m ? m[2].trim() : '', max = t.w - (right ? ctx.measureText(right).width + t.size : 0);
    let cur = '';
    const push = () => { out.push({ left: cur, right: '' }); cur = ''; };
    for (let word of (m ? m[1] : raw).split(/\s+/)) {
      if (cur && ctx.measureText(cur + ' ' + word).width > max) push();
      while (!cur && word.length > 1 && ctx.measureText(word).width > max) { let n = word.length - 1; while (n > 1 && ctx.measureText(word.slice(0, n)).width > max) n--; cur = word.slice(0, n); push(); word = word.slice(n); }
      cur += (cur ? ' ' : '') + word;
    }
    out.push({ left: cur, right });
  }
  return out;
}
export const textHeight = (t: Pick<TextEl, 'text' | 'weight' | 'size' | 'w'>) => wrap(t).length * t.size * LINE;

// ── Designs ────────────────────────────────────────────────────────────────

type Words = Record<string, string>;
interface Row { key: string; label: string; size: number; weight?: TextEl['weight']; soft?: boolean; gap?: number; tag?: boolean }
export interface Design { id: string; label: string; about: string; icon: string; words: Words; rows: Row[]; layout: 'photo' | 'center' | 'list' | 'wifi' }
export const DESIGNS: Design[] = [
  { id: 'offer', label: 'Offer', about: 'A deal or discount', icon: 'sell', layout: 'photo', words: { tag: 'Limited time', title: 'Buy 2, get 1 free', body: 'On everything in store until 31 January', foot: 'Terms apply. Ask us for details.' }, rows: [{ key: 'tag', label: 'Small label', size: 30, weight: 500, tag: true }, { key: 'title', label: 'Main line', size: 84, weight: 700, gap: 30 }, { key: 'body', label: 'Details', size: 38, gap: 26 }, { key: 'foot', label: 'Small print', size: 24, soft: true, gap: 30 }] },
  { id: 'event', label: 'Event', about: 'Date, time and place', icon: 'celebration', layout: 'photo', words: { tag: 'You\'re invited', title: 'Live music night', body: 'Saturday 17 January, 8 pm', foot: 'The Garden Café · Free entry' }, rows: [{ key: 'tag', label: 'Small label', size: 30, weight: 500, tag: true }, { key: 'title', label: 'Main line', size: 88, weight: 700, gap: 30 }, { key: 'body', label: 'When', size: 42, weight: 500, gap: 26 }, { key: 'foot', label: 'Where', size: 30, soft: true, gap: 16 }] },
  { id: 'notice', label: 'Notice', about: 'Closures, timings, rules', icon: 'campaign', layout: 'center', words: { title: 'Closed today', body: 'We\'re making a few improvements. We open again tomorrow at 9 am.', foot: 'Sorry for the trouble. Call or message us if you need anything.' }, rows: [{ key: 'title', label: 'Main line', size: 96, weight: 700 }, { key: 'body', label: 'Details', size: 44, gap: 40 }, { key: 'foot', label: 'Small print', size: 30, soft: true, gap: 48 }] },
  { id: 'welcome', label: 'Welcome', about: 'Greet a visitor or group', icon: 'waving_hand', layout: 'center', words: { top: 'A warm welcome to', title: 'Sample Company team', body: 'Your meeting is at 10 am on the first floor.' }, rows: [{ key: 'top', label: 'First line', size: 42 }, { key: 'title', label: 'Who', size: 100, weight: 700, gap: 18 }, { key: 'body', label: 'Details', size: 36, soft: true, gap: 48 }] },
  { id: 'greeting', label: 'Greeting', about: 'Festivals and special days', icon: 'stars', layout: 'center', words: { title: 'Happy New Year', body: 'May your year be full of good health and good news.', foot: 'From all of us' }, rows: [{ key: 'title', label: 'Main line', size: 124, weight: 700 }, { key: 'body', label: 'Message', size: 42, gap: 40 }, { key: 'foot', label: 'Sign-off', size: 32, weight: 500, gap: 48 }] },
  { id: 'menu', label: 'Menu', about: 'Dishes and prices', icon: 'menu_book', layout: 'list', words: { title: 'Today\'s menu', body: 'Tomato soup | 4.50\nGarden salad | 6.00\nMushroom pasta | 9.50\nVeggie burger | 8.50\nFruit bowl | 5.00\nFilter coffee | 2.50', foot: 'Taxes extra. Tell us about any allergies.' }, rows: [{ key: 'title', label: 'Heading', size: 92, weight: 700 }, { key: 'body', label: 'Dishes (use | before the price)', size: 44, gap: 56 }, { key: 'foot', label: 'Small print', size: 26, soft: true, gap: 56 }] },
  { id: 'wifi', label: 'Wi-Fi card', about: 'Visitors scan to connect', icon: 'wifi', layout: 'wifi', words: { title: 'Free Wi-Fi', body: 'Scan with your phone camera', net: 'Guest Network', pass: 'welcome123' }, rows: [{ key: 'title', label: 'Heading', size: 92, weight: 700 }, { key: 'body', label: 'What to do', size: 36, soft: true, gap: 16 }, { key: 'net', label: 'Network name', size: 46, weight: 700, gap: 12 }, { key: 'pass', label: 'Password', size: 46, weight: 700, gap: 12 }] },
  { id: 'blank', label: 'Blank page', about: 'Start from nothing', icon: 'note_add', layout: 'center', words: {}, rows: [] },
];

export const wifiCode = (net: string, pass: string) => { const e = (s: string) => s.trim().replace(/([\\;,:"])/g, '\\$1'); return `WIFI:T:${pass.trim() ? 'WPA' : 'nopass'};S:${e(net)};${pass.trim() ? `P:${e(pass)};` : ''};`; };

export function build(designId: string, sizeId: string, lookId: string, words: Words = {}, photo = ''): Page {
  const d = DESIGNS.find(x => x.id === designId) ?? DESIGNS[0], s = sizeOf(sizeId), L = LOOKS.find(x => x.id === lookId) ?? LOOKS[0], { w: W, h: H } = s;
  const u = Math.min(W, H) / 1080, wide = W > H, m = 84 * u, els: El[] = [], say = (k: string) => words[k] ?? d.words[k] ?? '';
  const page: Page = { design: d.id, size: s.id, look: L.id, bg: L.bg, els };
  if (d.id === 'blank') return page;

  let x = m, w = W - 2 * m, y0 = m, y1 = H - m, align: TextEl['align'] = 'left';
  if (d.layout === 'photo') {
    if (wide) { els.push({ id: nextId(), k: 'image', key: 'photo', x: W * 0.5, y: 0, w: W * 0.5, h: H, src: photo, fit: 'cover', radius: 0 }); w = W * 0.5 - 2 * m; }
    else { const h = H * (H > W * 1.5 ? 0.52 : 0.46); els.push({ id: nextId(), k: 'image', key: 'photo', x: 0, y: 0, w: W, h, src: photo, fit: 'cover', radius: 0 }); y0 = h + 56 * u; }
  } else if (d.layout === 'center') { align = 'center'; if (wide) { x = W * 0.14; w = W * 0.72; } }
  else if (d.layout === 'list' && wide) { x = W * 0.2; w = W * 0.6; }

  // Decoration first, so it stays behind the words.
  const ball = (cx: number, cy: number, r: number, fill: string, n: number) => els.push({ id: nextId(), k: 'box', key: 'deco' + n, x: cx - r, y: cy - r, w: 2 * r, h: 2 * r, fill, radius: r });
  if (d.layout !== 'photo') { ball(W, 0, 300 * u, L.deco, 1); ball(0, H, 220 * u, L.deco, 2); }
  if (d.id === 'greeting') {
    const bits: [number, number, number, string][] = [[0.09, 0.1, 13, '#f47230'], [0.2, 0.17, 8, '#00b894'], [0.33, 0.08, 10, '#f5b01a'], [0.5, 0.13, 7, '#ec4647'], [0.67, 0.07, 9, '#257de0'], [0.86, 0.19, 12, '#f47230'], [0.95, 0.27, 8, '#00b894'], [0.05, 0.24, 9, '#257de0'], [0.94, 0.68, 11, '#ec4647'], [0.05, 0.62, 8, '#f47230'], [0.8, 0.9, 10, '#00b894'], [0.24, 0.92, 9, '#257de0'], [0.92, 0.86, 7, '#f5b01a'], [0.66, 0.94, 8, '#f47230']];
    bits.forEach(([x, y, r, c], i) => ball(x * W, y * H, r * 1.4 * u, L.bg === c ? '#ffffff' : c, 3 + i));
  }

  if (d.layout === 'wifi') {
    align = 'center';
    const q = Math.min(H * 0.4, W * 0.5), small = (t: string, yy: number, xx: number, ww: number, al: TextEl['align']) => els.push({ id: nextId(), k: 'text', key: 'l-' + t, x: xx, y: yy, w: ww, h: 0, text: t, size: 28 * u, weight: 400, color: L.soft, align: al, label: t });
    const put = (key: string, xx: number, yy: number, ww: number, al: TextEl['align']) => { const r = d.rows.find(v => v.key === key)!, t: TextEl = { id: nextId(), k: 'text', key, x: xx, y: yy, w: ww, h: 0, text: say(key), size: r.size * u, weight: r.weight ?? 400, color: r.soft ? L.soft : L.ink, align: al, label: r.label }; fit(t, 220 * u); els.push(t); return yy + t.h; };
    if (wide) {
      const qx = W * 0.58, tw = W * 0.58 - 2 * m;
      els.push({ id: nextId(), k: 'box', key: 'qrbox', x: qx, y: (H - q * 1.5) / 2, w: q * 1.5, h: q * 1.5, fill: '#ffffff', radius: 32 * u }, { id: nextId(), k: 'qr', key: 'qr', x: qx + q * 0.12, y: (H - q * 1.26) / 2, w: q * 1.26, h: q * 1.26, text: wifiCode(say('net'), say('pass')), color: '#1f1f1f' });
      let y = put('title', m, H * 0.2, tw, 'left'); y = put('body', m, y + 16 * u, tw, 'left') + 64 * u;
      small('Network', y, m, tw, 'left'); y = put('net', m, y + 40 * u, tw, 'left') + 28 * u; small('Password', y, m, tw, 'left'); put('pass', m, y + 40 * u, tw, 'left');
    } else {
      let y = put('title', m, Math.max(m, H * 0.07), w, 'center'); y = put('body', m, y + 16 * u, w, 'center') + 44 * u;
      els.push({ id: nextId(), k: 'box', key: 'qrbox', x: (W - q * 1.12) / 2, y, w: q * 1.12, h: q * 1.12, fill: '#ffffff', radius: 32 * u }, { id: nextId(), k: 'qr', key: 'qr', x: (W - q) / 2, y: y + q * 0.06, w: q, h: q, text: wifiCode(say('net'), say('pass')), color: '#1f1f1f' });
      y += q * 1.12 + 40 * u;
      const half = w / 2; small('Network', y, m, half, 'center'); small('Password', y, m + half, half, 'center'); put('net', m, y + 40 * u, half - 16 * u, 'center'); put('pass', m + half, y + 40 * u, half - 16 * u, 'center');
    }
  } else {
    // Stack the wording, shrinking it all together if there is too much to fit.
    let z = 1, made: El[] = [], end = 0;
    for (; z > 0.35; z *= 0.94) {
      made = []; let y = 0;
      for (const [i, r] of d.rows.entries()) {
        const t: TextEl = { id: 0, k: 'text', key: r.key, x, y: 0, w, h: 0, text: say(r.key), size: r.size * u * z * (d.layout !== 'photo' && H > W * 1.3 ? 1.15 : 1), weight: r.weight ?? 400, color: r.soft ? L.soft : L.ink, align, label: r.label };
        if (i) y += (r.gap ?? 0) * u * z;
        if (r.tag) {
          ctx ??= document.createElement('canvas').getContext('2d')!; ctx.font = fontOf(t);
          const tw = Math.min(w, ctx.measureText(t.text).width + 44 * u * z), th = t.size * 1.9;
          made.push({ id: 0, k: 'box', key: 'tagbox', x, y, w: tw, h: th, fill: L.accent, radius: th / 2 });
          Object.assign(t, { y: y + (th - t.size * LINE) / 2, w: tw, align: 'center', color: L.on, h: t.size * LINE }); made.push(t); y += th; continue;
        }
        t.y = y; t.h = textHeight(t); y += t.h; made.push(t);
      }
      end = y;
      if (end <= y1 - y0) break;
    }
    const off = d.layout === 'photo' && !wide || d.layout === 'list' ? y0 + (d.layout === 'list' ? Math.max(0, (y1 - y0 - end) * 0.3) : 0) : y0 + Math.max(0, (y1 - y0 - end) / 2);
    for (const e of made) { e.id = nextId(); e.y += off; }
    if (d.layout !== 'photo') { const bw = 120 * u; els.push({ id: nextId(), k: 'box', key: 'bar', x: align === 'center' ? (W - bw) / 2 : x, y: Math.max(m * 0.5, made[0].y - 56 * u), w: bw, h: 10 * u, fill: L.accent, radius: 5 * u }); }
    els.push(...made);
  }
  return page;
}
/** Shrink one text until it is no taller than allowed. */
function fit(t: TextEl, max: number) { while ((t.h = textHeight(t)) > max && t.size > 10) t.size *= 0.94; }

/** Move to another size or look: untouched parts are laid out afresh, added ones keep their relative place. */
export function rebuild(p: Page, size: string, look: string): Page {
  const words: Words = {};
  for (const e of p.els) if (e.k === 'text' && e.key && !e.key.startsWith('l-')) words[e.key] = e.text;
  const photo = p.els.find((e): e is ImageEl => e.k === 'image' && e.key === 'photo')?.src ?? '';
  const next = build(p.design, size, look, words, photo), a = sizeOf(p.size), b = sizeOf(size), kept = new Set(p.els.map(e => e.key)), z = Math.min(b.w, b.h) / Math.min(a.w, a.h);
  // Parts the person deleted stay deleted.
  next.els = next.els.filter(e => !e.key || kept.has(e.key));
  for (const e of p.els) if (!e.key) next.els.push({ ...e, w: e.w * z, h: e.h * z, x: ((e.x + e.w / 2) / a.w) * b.w - (e.w * z) / 2, y: ((e.y + e.h / 2) / a.h) * b.h - (e.h * z) / 2, ...(e.k === 'text' ? { size: e.size * z } : {}) } as El);
  return next;
}

// ── Drawing ────────────────────────────────────────────────────────────────

/** A friendly stand-in until a photo is added. */
function scene(c: CanvasRenderingContext2D, e: ImageEl) {
  const { x, y, w, h } = e, sky = c.createLinearGradient(0, y, 0, y + h), blob = (cx: number, cy: number, rx: number, ry: number, f: string) => { c.fillStyle = f; c.beginPath(); c.ellipse(x + cx * w, y + cy * h, rx * w, ry * h, 0, 0, 7); c.fill(); };
  sky.addColorStop(0, '#bfe3f5'); sky.addColorStop(1, '#fdf3d8'); c.fillStyle = sky; c.fillRect(x, y, w, h);
  const s = Math.min(w, h); c.fillStyle = '#ffd84d'; c.beginPath(); c.arc(x + w * 0.76, y + h * 0.38, s * 0.12, 0, 7); c.fill();
  blob(0.2, 1.05, 0.5, 0.42, '#a8d5b0'); blob(0.85, 1.1, 0.55, 0.42, '#7fc28d'); blob(0.45, 1.22, 0.7, 0.42, '#5fae72');
}

export function paint(c: CanvasRenderingContext2D, p: Page, pics: Pictures, scale: number, final: boolean) {
  const s = sizeOf(p.size);
  c.save(); c.setTransform(scale, 0, 0, scale, 0, 0);
  c.fillStyle = p.bg; c.fillRect(0, 0, s.w, s.h);
  for (const e of p.els) {
    c.save();
    if (e.k === 'box') { c.fillStyle = e.fill; c.beginPath(); c.roundRect(e.x, e.y, e.w, e.h, Math.min(e.radius, e.w / 2, e.h / 2)); c.fill(); }
    else if (e.k === 'text') {
      c.font = fontOf(e); c.fillStyle = e.color; c.textBaseline = 'middle';
      wrap(e).forEach((l, i) => {
        const y = e.y + (i + 0.5) * e.size * LINE;
        if (l.right) { c.textAlign = 'left'; c.fillText(l.left, e.x, y); c.textAlign = 'right'; c.fillText(l.right, e.x + e.w, y); return; }
        c.textAlign = e.align; c.fillText(l.left, e.align === 'left' ? e.x : e.align === 'right' ? e.x + e.w : e.x + e.w / 2, y);
      });
    } else if (e.k === 'image') {
      const im = pics.get(e.src);
      c.beginPath(); c.roundRect(e.x, e.y, e.w, e.h, Math.min(e.radius, e.w / 2, e.h / 2)); c.clip();
      if (im) {
        const z = (e.fit === 'cover' ? Math.max : Math.min)(e.w / im.naturalWidth, e.h / im.naturalHeight), w = im.naturalWidth * z, h = im.naturalHeight * z;
        c.imageSmoothingQuality = 'high'; c.drawImage(im, e.x + (e.w - w) / 2, e.y + (e.h - h) / 2, w, h);
      } else {
        scene(c, e);
        if (!final) { c.fillStyle = '#1f1f1f'; c.font = `500 ${Math.min(e.w, e.h) * 0.07}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('Double-click to add a photo', e.x + e.w / 2, e.y + e.h * 0.2, e.w * 0.9); }
      }
    } else if (e.k === 'qr') {
      try {
        const q = qrCreate(e.text || ' ', { errorCorrectionLevel: 'M' }).modules, n = q.size, k = e.w / (n + 4);
        // A white edge keeps the code readable on photos and colours.
        c.fillStyle = '#ffffff'; c.beginPath(); c.roundRect(e.x, e.y, e.w, e.h, e.w * 0.04); c.fill();
        c.fillStyle = e.color;
        for (let r = 0; r < n; r++) for (let i = 0; i < n; i++) if (q.get(r, i)) c.fillRect(e.x + (i + 2) * k, e.y + (r + 2) * k, k + 0.4, k + 0.4);
      } catch { c.fillStyle = '#d9dce1'; c.fillRect(e.x, e.y, e.w, e.w); }
    }
    c.restore();
  }
  c.restore();
}
