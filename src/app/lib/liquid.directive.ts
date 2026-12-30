import { DOCUMENT, Directive, ElementRef, NgZone, OnDestroy, inject } from '@angular/core';

let made = 0;

/**
 * Bends what is behind an element near its rounded edge, the way thick glass does.
 * It adds to the blur from the stylesheet (--app-blur-thin). Only browsers built on Chromium can use an
 * SVG filter as a backdrop; the others keep the plain blur.
 */
@Directive({ selector: '[appLiquid]' })
export class LiquidDirective implements OnDestroy {
  private readonly el: HTMLElement = inject(ElementRef).nativeElement;
  private readonly doc = inject(DOCUMENT);
  private readonly id = `liquid-${++made}`;
  private svg?: SVGSVGElement;
  private seen?: ResizeObserver;

  constructor() {
    if (!('userAgentData' in navigator) || matchMedia('(prefers-reduced-transparency: reduce)').matches) return;
    inject(NgZone).runOutsideAngular(() => {
      this.seen = new ResizeObserver(() => this.draw());
      this.seen.observe(this.el, { box: 'border-box' });
    });
  }

  ngOnDestroy() { this.seen?.disconnect(); this.svg?.remove(); }

  private draw() {
    const w = this.el.offsetWidth, h = this.el.offsetHeight;
    if (!w || !h) return;
    const map = lens(w, h, Math.min(h / 2, parseFloat(getComputedStyle(this.el).borderTopLeftRadius) || 0));
    if (!map) return;
    if (!this.svg) {
      this.svg = this.doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      this.svg.setAttribute('aria-hidden', 'true');
      this.svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
      this.doc.body.append(this.svg);
    }
    this.svg.innerHTML = `<filter id="${this.id}" filterUnits="userSpaceOnUse" x="0" y="0" width="${w}" height="${h}" color-interpolation-filters="sRGB">
      <feImage href="${map}" x="0" y="0" width="${w}" height="${h}" result="map" preserveAspectRatio="none"/>
      <feDisplacementMap in="SourceGraphic" in2="map" scale="${2 * BEND}" xChannelSelector="R" yChannelSelector="G"/></filter>`;
    this.el.style.backdropFilter = `var(--app-blur-thin) url(#${this.id})`;
  }
}

/** How far the edge pulls the picture, and how wide the bent edge is, in pixels. */
const BEND = 34, EDGE = 16;

/** A picture whose red and green say how far to shift each point sideways and up or down; middle grey is no shift. */
function lens(w: number, h: number, r: number): string | null {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (!g) return null;
  const img = g.createImageData(w, h), d = img.data;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      // Distance to the edge of a rounded box, and the direction that leads there.
      const px = x + .5 - w / 2, py = y + .5 - h / 2, qx = Math.abs(px) - (w / 2 - r), qy = Math.abs(py) - (h / 2 - r);
      const ox = Math.max(qx, 0), oy = Math.max(qy, 0), len = Math.hypot(ox, oy);
      const depth = r - len - Math.min(Math.max(qx, qy), 0);
      const nx = len ? ox / len : qx > qy ? 1 : 0, ny = len ? oy / len : qx > qy ? 0 : 1;
      const t = Math.max(0, 1 - Math.max(depth, 0) / EDGE), k = t * t;
      d[i] = 127.5 - Math.sign(px) * nx * k * 127;
      d[i + 1] = 127.5 - Math.sign(py) * ny * k * 127;
      d[i + 2] = 128; d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c.toDataURL();
}
