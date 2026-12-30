/** SVG Animator: cleans an SVG, splits it into parts and writes the CSS that moves them. */
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { pause } from '../../../lib/platform';

export type Effect = 'none' | 'fade' | 'up' | 'down' | 'left' | 'right' | 'pop' | 'turn' | 'draw' | 'spin' | 'pulse' | 'float' | 'wiggle' | 'blink';
export const EFFECTS: { id: Effect; label: string; icon: string; loop: boolean }[] = [
  { id: 'none', label: 'Stay still', icon: 'block', loop: false },
  { id: 'fade', label: 'Fade in', icon: 'gradient', loop: false }, { id: 'pop', label: 'Pop in', icon: 'zoom_out_map', loop: false }, { id: 'draw', label: 'Draw itself', icon: 'draw', loop: false },
  { id: 'up', label: 'Slide up', icon: 'arrow_upward', loop: false }, { id: 'down', label: 'Slide down', icon: 'arrow_downward', loop: false },
  { id: 'right', label: 'Slide right', icon: 'arrow_forward', loop: false }, { id: 'left', label: 'Slide left', icon: 'arrow_back', loop: false }, { id: 'turn', label: 'Spin in', icon: 'rotate_right', loop: false },
  { id: 'spin', label: 'Keep spinning', icon: 'autorenew', loop: true }, { id: 'pulse', label: 'Pulse', icon: 'favorite', loop: true }, { id: 'float', label: 'Float', icon: 'swap_vert', loop: true },
  { id: 'wiggle', label: 'Wiggle', icon: 'earthquake', loop: true }, { id: 'blink', label: 'Blink', icon: 'visibility', loop: true },
];
/** outline = has shapes that can draw themselves (text and photos can't). */
export interface Part { id: number; name: string; outline: boolean; effect: Effect; delay: number; length: number }
export interface Clean { root: SVGSVGElement; parts: Part[]; removed: boolean; w: number; h: number }

const SHAPES = 'path,rect,circle,ellipse,line,polyline,polygon';
const HIDDEN = new Set(['defs', 'style', 'title', 'desc', 'metadata', 'clipPath', 'mask', 'symbol', 'linearGradient', 'radialGradient', 'pattern', 'filter', 'marker']);
const NAMES: Record<string, string> = { g: 'Group', path: 'Shape', rect: 'Rectangle', circle: 'Circle', ellipse: 'Oval', line: 'Line', polyline: 'Line', polygon: 'Shape', text: 'Text', image: 'Picture', use: 'Symbol' };

/** Keeps drawing elements only: anything that could run code or load something from elsewhere goes. */
export function clean(text: string): Clean {
  const doc = new DOMParser().parseFromString(text.trim().replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?[^>]*>/i, ''), 'image/svg+xml'), src = doc.documentElement;
  if (src.nodeName !== 'svg' || doc.querySelector('parsererror')) throw new Error('This isn\'t a valid SVG file.');
  const root = document.importNode(src, true) as unknown as SVGSVGElement;
  let removed = false;
  for (const el of [...root.querySelectorAll('script,foreignObject,iframe,object,embed,audio,video,a,handler,listener')]) {
    removed = true;
    if (el.nodeName === 'a') { const g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); g.append(...el.childNodes); el.replaceWith(g); } else el.remove();
  }
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase(), v = a.value.replace(/\s/g, '');
      if (n.startsWith('on') || /(^|:)href$/.test(n) && !/^(#|data:image\/(png|jpe?g|webp|gif);)/i.test(v) || /url\((?!['"]?(#|data:image\/))/i.test(v) || /javascript:/i.test(v)) { el.removeAttribute(a.name); removed = true; }
    }
    if (el.nodeName === 'style') { const t = el.textContent ?? '', safe = t.replace(/@import[^;]*;?/gi, '').replace(/url\((?!['"]?(#|data:))[^)]*\)/gi, 'none'); if (safe !== t) { el.textContent = safe; removed = true; } }
  }
  const box = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  let w = box[2], h = box[3];
  if (box.length !== 4 || !(w > 0 && h > 0)) { w = parseFloat(root.getAttribute('width') ?? '') || 300; h = parseFloat(root.getAttribute('height') ?? '') || 300; root.setAttribute('viewBox', `0 0 ${w} ${h}`); }
  root.setAttribute('width', String(w)); root.setAttribute('height', String(h));
  if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

  // Step inside wrappers until there is something to choose between.
  let at: Element = root;
  const kids = (e: Element) => [...e.children].filter(c => !HIDDEN.has(c.nodeName));
  for (let k = kids(at); k.length === 1 && k[0].nodeName === 'g' && kids(k[0]).length; k = kids(at)) at = k[0];
  const count: Record<string, number> = {};
  const parts = kids(at).slice(0, 200).map((el, i): Part => {
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.setAttribute('data-a', String(i)); el.replaceWith(g); g.append(el);
    const kind = NAMES[el.nodeName] ?? 'Shape', id = el.getAttribute('inkscape:label') || el.getAttribute('data-name') || el.id;
    count[kind] = (count[kind] ?? 0) + 1;
    const words = el.nodeName === 'text' ? el.textContent!.trim().slice(0, 24) : '';
    return { id: i, name: words || (id && !/^(path|rect|g|layer|svg|vector|circle|ellipse|polygon|_)?[-_]?\d+[-_\d]*$/i.test(id) ? id.replace(/[-_]+/g, ' ') : `${kind} ${count[kind]}`), outline: !!g.querySelector(SHAPES), effect: 'none', delay: 0, length: 0.8 };
  });
  if (!parts.length) throw new Error('This SVG has nothing to animate in it.');
  return { root, parts, removed, w, h };
}

export interface Settings { repeat: boolean; pause: number }
const isLoop = (e: Effect) => EFFECTS.find(x => x.id === e)!.loop;
export function cycle(parts: Part[], s: Settings): number {
  const end = Math.max(0, ...parts.filter(p => p.effect !== 'none').map(p => (isLoop(p.effect) ? p.length : p.delay + p.length)));
  return Math.max(0.2, Math.round((end + (s.repeat && parts.some(p => p.effect !== 'none' && !isLoop(p.effect)) ? s.pause : 0)) * 100) / 100);
}

/**
 * Every entrance runs on one shared clock, with its delay written into the keyframes. That keeps
 * parts in step when repeating, and lets a single frame be drawn for the GIF.
 */
export function css(parts: Part[], s: Settings, w: number, h: number): string {
  const total = cycle(parts, s), n = (v: number) => String(Math.round(v * 1000) / 1000), pc = (t: number) => n(Math.min(100, (t / total) * 100)) + '%';
  const out: string[] = ['[data-a]{transform-box:fill-box;transform-origin:center}'], count = s.repeat ? 'infinite' : '1';
  for (const p of parts) {
    if (p.effect === 'none') continue;
    const k = `m${p.id}`, sel = `[data-a="${p.id}"]`, dx = n(w * 0.15), dy = n(h * 0.15);
    if (isLoop(p.effect)) {
      const len = s.repeat ? total / Math.max(1, Math.round(total / p.length)) : p.length, f = n(h * 0.03);
      const body = { spin: 'to{transform:rotate(360deg)}', pulse: '50%{transform:scale(1.1)}', float: `50%{transform:translateY(-${f}px)}`, wiggle: '25%{transform:rotate(-6deg)}75%{transform:rotate(6deg)}', blink: '50%{opacity:.15}' }[p.effect as 'spin'];
      out.push(`@keyframes ${k}{${body}}`, `${sel}{animation:${k} ${n(len)}s ${p.effect === 'spin' ? 'linear' : 'ease-in-out'} infinite}`);
      continue;
    }
    const a = pc(p.delay), b = pc(p.delay + p.length);
    if (p.effect === 'draw') {
      const mid = pc(p.delay + p.length * 0.7), go = pc(p.delay + p.length * 0.01);
      out.push(`@keyframes ${k}{0%,${a}{stroke-dashoffset:1;stroke-opacity:0;fill-opacity:0;animation-timing-function:step-end}${go}{stroke-dashoffset:1;stroke-opacity:1;fill-opacity:0;animation-timing-function:ease-in-out}${mid}{stroke-dashoffset:0;stroke-opacity:1;fill-opacity:0}${b},100%{stroke-dashoffset:0;stroke-opacity:var(--so);fill-opacity:var(--fo)}}`, `${sel} .draw{stroke-dasharray:1;animation:${k} ${n(total)}s linear ${count} both}`);
      continue;
    }
    const from = { fade: '', up: `transform:translateY(${dy}px)`, down: `transform:translateY(-${dy}px)`, right: `transform:translateX(-${dx}px)`, left: `transform:translateX(${dx}px)`, pop: 'transform:scale(0)', turn: 'transform:rotate(-180deg) scale(.2)' }[p.effect as 'fade'];
    const ease = p.effect === 'pop' ? 'cubic-bezier(.34,1.56,.64,1)' : 'cubic-bezier(.22,1,.36,1)';
    out.push(`@keyframes ${k}{0%,${a}{opacity:0;${from};animation-timing-function:${ease}}${b},100%{opacity:1;transform:none}}`.replace(';;', ';'), `${sel}{animation:${k} ${n(total)}s linear ${count} both}`);
  }
  return out.join('\n') + '\n@media (prefers-reduced-motion:reduce){[data-a],.draw{animation:none!important;stroke-dasharray:none}}';
}

/** Shapes that draw themselves need an outline; ones without get a temporary one in their own colour. */
export function prepareDraw(root: SVGSVGElement, parts: Part[], w: number, h: number) {
  for (const p of parts) if (p.effect === 'draw') for (const el of root.querySelectorAll<SVGElement>(SHAPES.split(',').map(s => `[data-a="${p.id}"] ${s}`).join(','))) {
    const c = getComputedStyle(el), none = c.stroke === 'none' || parseFloat(c.strokeWidth) === 0;
    el.classList.add('draw'); el.setAttribute('pathLength', '1');
    el.style.setProperty('--fo', c.fillOpacity || '1'); el.style.setProperty('--so', none ? '0' : c.strokeOpacity || '1');
    if (none && c.fill !== 'none') { el.style.stroke = c.fill; el.style.strokeWidth = String(Math.max(w, h) / 150); }
  }
}

export function serialize(root: SVGSVGElement, style: string, still?: number): string {
  const c = root.cloneNode(true) as SVGSVGElement, st = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  st.textContent = style.replace(/@media \(prefers-reduced-motion[\s\S]*$/, m => (still == null ? m : '')) + (still == null ? '' : `\n*{animation-play-state:paused!important;animation-delay:-${still}s!important}`);
  c.prepend(st);
  return new XMLSerializer().serializeToString(c);
}

export async function gif(root: SVGSVGElement, style: string, w: number, h: number, seconds: number, width: number, back: string, repeat: boolean, progress: (p: number) => void): Promise<Blob> {
  const W = Math.round(width), H = Math.max(1, Math.round((width * h) / w)), c = document.createElement('canvas'), fps = 20, frames = Math.max(2, Math.min(240, Math.round(seconds * fps)));
  c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true })!, out = GIFEncoder();
  const big = root.cloneNode(true) as SVGSVGElement;
  big.setAttribute('width', String(W)); big.setAttribute('height', String(H));
  for (let i = 0; i < frames; i++) {
    // A repeating GIF opens on the finished picture, because some email apps only show the first frame.
    const at = repeat ? ((i + frames - 1) % frames) / frames : i / (frames - 1), img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(serialize(big, style, Math.round(at * seconds * 1000) / 1000));
    await img.decode();
    g.fillStyle = back; g.fillRect(0, 0, W, H); g.drawImage(img, 0, 0, W, H);
    const { data } = g.getImageData(0, 0, W, H), palette = quantize(data, 256, { format: 'rgb565' });
    out.writeFrame(applyPalette(data, palette, 'rgb565'), W, H, { palette, delay: Math.round((seconds * 1000) / frames), ...(i ? {} : { repeat: repeat ? 0 : -1 }) });
    progress((i + 1) / frames);
    if (i % 4 === 3) await pause();
  }
  out.finish();
  return new Blob([out.bytes() as BlobPart], { type: 'image/gif' });
}

export const EXAMPLE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect id="background" width="320" height="200" rx="16" fill="#fef9e7"/><circle id="sun" cx="250" cy="54" r="24" fill="#ffcc09"/><path id="hill" d="M0 170 Q80 110 170 160 T320 150 V184 Q320 200 304 200 H16 Q0 200 0 184Z" fill="#7fc98a"/><g id="house"><rect x="96" y="70" width="88" height="96" rx="4" fill="#3a3d45"/><g fill="#ffcc09"><rect x="110" y="84" width="16" height="16"/><rect x="154" y="84" width="16" height="16"/><rect x="110" y="110" width="16" height="16"/><rect x="154" y="110" width="16" height="16"/></g><rect x="130" y="138" width="20" height="28" fill="#fff"/></g><path id="path-line" d="M20 40 Q60 10 100 40" fill="none" stroke="#f47230" stroke-width="5" stroke-linecap="round"/><text id="words" x="24" y="190" font-family="Arial" font-size="18" font-weight="700" fill="#1f1f1f">Welcome</text></svg>`;
