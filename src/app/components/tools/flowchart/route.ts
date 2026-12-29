/** Right-angled connectors: pick the sides and the path that is short, has few turns and stays clear of shapes. Pure. */
import { Dir, FEdge, FNode, Pt, Side, centre, measure, port } from './model';

export interface Route { pts: Pt[]; from: Side; to: Side }
const V: Record<Side, Pt> = { n: { x: 0, y: -1 }, s: { x: 0, y: 1 }, e: { x: 1, y: 0 }, w: { x: -1, y: 0 } };
const SIDES: Side[] = ['s', 'e', 'w', 'n'];
export const LABEL_SIZE = 13;
const STUB = 20, CLEAR = 9;

/** Drop repeated points and joints on a straight line. Null when the path doubles back on itself. */
function clean(p: Pt[]): Pt[] | null {
  const out: Pt[] = [];
  for (const q of p) {
    const a = out[out.length - 1], b = out[out.length - 2];
    if (a && a.x === q.x && a.y === q.y) continue;
    if (a && b && ((b.x === a.x && a.x === q.x) || (b.y === a.y && a.y === q.y))) {
      if ((a.x - b.x) * (q.x - a.x) + (a.y - b.y) * (q.y - a.y) < 0) return null;
      out[out.length - 1] = q;
    } else out.push(q);
  }
  return out;
}
const len = (p: Pt[]) => { let t = 0; for (let i = 1; i < p.length; i++) t += Math.abs(p[i].x - p[i - 1].x) + Math.abs(p[i].y - p[i - 1].y); return t; };

function hits(p: Pt[], n: FNode, m: number): number {
  let c = 0;
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1], b = p[i];
    if (Math.max(a.x, b.x) > n.x - m && Math.min(a.x, b.x) < n.x + n.w + m && Math.max(a.y, b.y) > n.y - m && Math.min(a.y, b.y) < n.y + n.h + m) c++;
  }
  return c;
}
/** Running along another line is confusing; crossing it is only a little untidy. */
function clash(p: Pt[], q: Pt[]): number {
  let c = 0;
  for (let i = 1; i < p.length; i++) for (let j = 1; j < q.length; j++) {
    const a = p[i - 1], b = p[i], d = q[j - 1], e = q[j], v1 = a.x === b.x, v2 = d.x === e.x;
    if (v1 === v2) {
      const near = v1 ? Math.abs(a.x - d.x) < 6 : Math.abs(a.y - d.y) < 6;
      if (!near) continue;
      const o = v1 ? Math.min(Math.max(a.y, b.y), Math.max(d.y, e.y)) - Math.max(Math.min(a.y, b.y), Math.min(d.y, e.y)) : Math.min(Math.max(a.x, b.x), Math.max(d.x, e.x)) - Math.max(Math.min(a.x, b.x), Math.min(d.x, e.x));
      if (o > 0) c += 60 + o * 2;
    } else {
      const [h1, h2, u1, u2] = v1 ? [d, e, a, b] : [a, b, d, e];
      if (u1.x > Math.min(h1.x, h2.x) && u1.x < Math.max(h1.x, h2.x) && h1.y > Math.min(u1.y, u2.y) && h1.y < Math.max(u1.y, u2.y)) c += 40;
    }
  }
  return c;
}

function best(e: FEdge, a: FNode, b: FNode, nodes: FNode[], others: { e: FEdge; r: Route }[], dir: Dir): Route {
  const cands: { r: Route; base: number }[] = [];
  const outs = others.filter(o => o.e.from === a.id), aIn = others.filter(o => o.e.to === a.id), bOut = others.filter(o => o.e.from === b.id);
  const [exit, entry, back]: Side[] = dir === 'TB' ? ['s', 'n', 'n'] : ['e', 'w', 'w'];
  const xs0: number[] = [], ys0: number[] = [];
  for (const n of nodes) { xs0.push(n.x - STUB, n.x + n.w + STUB); ys0.push(n.y - STUB, n.y + n.h + STUB); }

  for (const f of SIDES) for (const t of SIDES) {
    let side = (f === exit ? 0 : f === back ? 90 : 30) + (t === entry ? 0 : 30);
    if (a.shape === 'decision' && outs.some(o => o.r.from === f)) side += 400;
    if (aIn.some(o => o.r.to === f)) side += 150;
    if (bOut.some(o => o.r.from === t)) side += 150;
    if (e.plain && (f !== exit || t !== entry)) side += 300;
    const P = port(a, f), Q = port(b, t), vf = V[f], vt = V[t];
    const gap = vf.x ? (Q.x - P.x) * vf.x : (Q.y - P.y) * vf.y;
    const facing = vf.x === -vt.x && vf.y === -vt.y && gap > 0;
    const s = facing ? Math.min(STUB, gap / 2) : STUB;
    // Leave room for the label before the first turn.
    const room = !e.label ? STUB : vf.x ? measure(e.label, LABEL_SIZE) + 24 : 32;
    const s1 = facing ? Math.max(s, Math.min(room, gap - 12)) : room;
    const p = { x: P.x + vf.x * s1, y: P.y + vf.y * s1 }, q = { x: Q.x + vt.x * s, y: Q.y + vt.y * s };
    const add = (mid: Pt[]) => {
      const pts = clean([P, p, ...mid, q, Q]);
      if (pts && pts.length > 1) cands.push({ r: { pts, from: f, to: t }, base: len(pts) + (pts.length - 2) * 40 + side });
    };
    for (const x of new Set([(p.x + q.x) / 2, p.x, q.x, ...xs0])) add([{ x, y: p.y }, { x, y: q.y }]);
    for (const y of new Set([(p.y + q.y) / 2, p.y, q.y, ...ys0])) add([{ x: p.x, y }, { x: q.x, y }]);
  }
  cands.sort((x, y) => x.base - y.base);
  let win = cands[0], cost = Infinity;
  for (const c of cands) {
    if (c.base >= cost) break;
    let k = c.base;
    for (const n of nodes) { k += hits(c.r.pts, n, n === a || n === b ? -1 : CLEAR) * 2000; if (k >= cost) break; }
    if (k < cost) for (const o of others) {
      // Lines that leave the same place, or arrive at the same place, may share a stretch.
      const shared = (o.e.from === e.from && o.r.from === c.r.from) || (o.e.to === e.to && o.r.to === c.r.to);
      if (!shared) k += clash(c.r.pts, o.r.pts);
      if (k >= cost) break;
    }
    if (k < cost) { cost = k; win = c; }
  }
  return win.r;
}

/** Route every connector. With `moved`, only those touching the moved shapes change (used while dragging). */
export function routeAll(nodes: FNode[], edges: FEdge[], dir: Dir, prev?: Map<string, Route>, moved?: Set<string>): Map<string, Route> {
  const by = new Map(nodes.map(n => [n.id, n])), out = new Map<string, Route>();
  const list = edges.filter(e => by.has(e.from) && by.has(e.to) && e.from !== e.to);
  const partial = !!moved && !!prev;
  if (partial) for (const e of list) { const r = prev!.get(e.id); if (r && !moved!.has(e.from) && !moved!.has(e.to)) out.set(e.id, r); }
  const todo = list.filter(e => !out.has(e.id));
  // The second pass knows which sides every other line uses. Big charts settle for one.
  for (let pass = 0; pass < (partial || list.length > 60 ? 1 : 2); pass++) for (const e of todo) {
    const others = list.flatMap(o => (o.id !== e.id && out.has(o.id) ? [{ e: o, r: out.get(o.id)! }] : []));
    out.set(e.id, best(e, by.get(e.from)!, by.get(e.to)!, nodes, others, dir));
  }
  return out;
}

/** Path with softly rounded corners. */
export function pathOf(pts: Pt[]): string {
  let d = `M${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const l1 = Math.abs(b.x - a.x) + Math.abs(b.y - a.y), l2 = Math.abs(c.x - b.x) + Math.abs(c.y - b.y), r = Math.min(6, l1 / 2, l2 / 2);
    const s = { x: b.x - Math.sign(b.x - a.x) * r, y: b.y - Math.sign(b.y - a.y) * r }, t = { x: b.x + Math.sign(c.x - b.x) * r, y: b.y + Math.sign(c.y - b.y) * r };
    d += `L${s.x} ${s.y}Q${b.x} ${b.y} ${t.x} ${t.y}`;
  }
  const z = pts[pts.length - 1];
  return `${d}L${z.x} ${z.y}`;
}
export function arrowOf(r: Route): string {
  const z = r.pts[r.pts.length - 1], v = V[r.to], n = { x: -v.y, y: v.x };
  return `M${z.x} ${z.y}L${z.x + v.x * 10 + n.x * 5} ${z.y + v.y * 10 + n.y * 5}L${z.x + v.x * 10 - n.x * 5} ${z.y + v.y * 10 - n.y * 5}Z`;
}
/** Label box, close to where the line starts so it is clear which answer it belongs to. */
export function labelBox(r: Route, label: string): { x: number; y: number; w: number; h: number } {
  const w = measure(label, LABEL_SIZE) + 10, h = 20, a = r.pts[0], v = V[r.from];
  const c = v.x ? { x: a.x + v.x * (w / 2 + 6), y: a.y } : { x: a.x, y: a.y + v.y * 18 };
  return { x: c.x - w / 2, y: c.y - h / 2, w, h };
}
/** The point half way along. */
export function middle(pts: Pt[]): Pt {
  let left = len(pts) / 2;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], l = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (l >= left) return { x: a.x + Math.sign(b.x - a.x) * left, y: a.y + Math.sign(b.y - a.y) * left };
    left -= l;
  }
  return pts[pts.length - 1];
}
/** The side of a shape that faces a point. */
export function sideTowards(n: FNode, p: Pt): Side {
  const c = centre(n), dx = (p.x - c.x) / n.w, dy = (p.y - c.y) / n.h;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'e' : 'w') : dy > 0 ? 's' : 'n';
}
