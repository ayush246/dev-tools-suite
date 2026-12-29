/** Chart → SVG text, used for every download. */
import { Chart, FONT, FONT_SIZE, INK, LINE, WIRE, bounds, colourOf, linesOf, outline, textCentre } from './model';
import { LABEL_SIZE, arrowOf, labelBox, pathOf, routeAll } from './route';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

export function toSvg(chart: Chart, pad = 24): { svg: string; w: number; h: number } {
  const routes = routeAll(chart.nodes, chart.edges, chart.dir);
  const b = bounds(chart.nodes);
  let x1 = b.x, y1 = b.y, x2 = b.x + b.w, y2 = b.y + b.h;
  const grow = (x: number, y: number) => { x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); };
  let lines = '', labels = '', shapes = '';
  for (const e of chart.edges) {
    const r = routes.get(e.id);
    if (!r) continue;
    r.pts.forEach(p => grow(p.x, p.y));
    lines += `<path d="${pathOf(r.pts)}" fill="none" stroke="${WIRE}" stroke-width="1.6"${e.dashed ? ' stroke-dasharray="6 5"' : ''}/>`;
    if (!e.plain) lines += `<path d="${arrowOf(r)}" fill="${WIRE}"/>`;
    if (e.label) {
      const l = labelBox(r, e.label);
      grow(l.x, l.y); grow(l.x + l.w, l.y + l.h);
      labels += `<rect x="${l.x}" y="${l.y}" width="${l.w}" height="${l.h}" rx="4" fill="#ffffff"/><text x="${l.x + l.w / 2}" y="${l.y + 14.5}" font-size="${LABEL_SIZE}" text-anchor="middle" fill="${INK}">${esc(e.label)}</text>`;
    }
  }
  for (const n of chart.nodes) {
    const o = outline(n), c = colourOf(n.colour), t = linesOf(n), m = textCentre(n), y0 = m.y - (t.length - 1) * LINE / 2 + 5;
    shapes += `<path d="${o.d}" fill="${c.fill}" stroke="${c.line}" stroke-width="1.5" stroke-linejoin="round"/>`;
    if (o.extra) shapes += `<path d="${o.extra}" fill="none" stroke="${c.line}" stroke-width="1.5"/>`;
    shapes += `<text font-size="${FONT_SIZE}" text-anchor="middle" fill="${INK}">${t.map((s, i) => `<tspan x="${m.x}" y="${y0 + i * LINE}">${esc(s)}</tspan>`).join('')}</text>`;
  }
  const w = Math.ceil(x2 - x1 + pad * 2), h = Math.ceil(y2 - y1 + pad * 2), x = Math.floor(x1 - pad), y = Math.floor(y1 - pad);
  return { w, h, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}" font-family="${esc(FONT)}"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#ffffff"/>${lines}${shapes}${labels}</svg>` };
}
