/** Changes to a chart. Each returns a new chart. Pure. */
import { Chart, FEdge, FNode, Pt, Shape, Side, centre, fit, make, minHeight, shapeOf, snap, uid } from './model';
import { overlap } from './layout';
import { Route, middle } from './route';

const GAP = 60;

export function connect(c: Chart, from: string, to: string): Chart {
  if (from === to || c.edges.some(e => e.from === from && e.to === to)) return c;
  return { ...c, edges: [...c.edges, { id: uid(), from, to, label: nextLabel(c, from), ...(c.tree && { plain: true }) }] };
}
/** The first line out of a question is "Yes", the second is "No". */
export function nextLabel(c: Chart, from: string): string {
  if (c.nodes.find(n => n.id === from)?.shape !== 'decision') return '';
  const used = c.edges.filter(e => e.from === from).map(e => e.label);
  return !used.includes('Yes') ? 'Yes' : !used.includes('No') ? 'No' : '';
}
/** Nearest free place, moving across the flow. */
export function free(c: Chart, n: FNode, across: 'x' | 'y' = 'x'): FNode {
  const step = across === 'x' ? n.w + 40 : n.h + 40;
  for (let i = 0; i < 40; i++) {
    const k = Math.ceil(i / 2) * (i % 2 ? 1 : -1), t = across === 'x' ? { ...n, x: snap(n.x + k * step) } : { ...n, y: snap(n.y + k * step) };
    if (!c.nodes.some(o => o.id !== n.id && overlap(o, t, 10))) return t;
  }
  return n;
}
/** Add a connected shape next to another one. */
export function addNext(c: Chart, from: FNode, side: Side, shape: Shape = 'step', at?: Pt): { chart: Chart; id: string } {
  const s = shapeOf(shape), m = centre(from);
  const p = at ?? (side === 's' ? { x: m.x, y: from.y + from.h + GAP + s.h / 2 } : side === 'n' ? { x: m.x, y: from.y - GAP - s.h / 2 } : side === 'e' ? { x: from.x + from.w + GAP + s.w / 2, y: m.y } : { x: from.x - GAP - s.w / 2, y: m.y });
  let n = make(shape, p.x, p.y, '', c.tree ? from.colour : s.colour);
  if (!at) n = free(c, n, side === 'n' || side === 's' ? 'x' : 'y');
  return { chart: connect({ ...c, nodes: [...c.nodes, n] }, from.id, n.id), id: n.id };
}
/** Put a new step in the middle of a line and move what comes after it out of the way. */
export function insertOn(c: Chart, e: FEdge, route: Route): { chart: Chart; id: string } {
  const m = middle(route.pts), n = make('step', m.x, m.y, ''), a = c.nodes.find(x => x.id === e.from)!, b = c.nodes.find(x => x.id === e.to)!;
  const down = c.dir === 'TB', later = down ? b.y >= a.y + a.h : b.x >= a.x + a.w;
  const size = (down ? n.h : n.w) + GAP;
  let nodes = c.nodes;
  if (later) {
    const from = down ? b.y : b.x;
    if (down) { n.x = snap(b.x + b.w / 2 - n.w / 2); n.y = b.y; } else { n.y = snap(b.y + b.h / 2 - n.h / 2); n.x = b.x; }
    nodes = nodes.map(x => ((down ? x.y : x.x) >= from ? (down ? { ...x, y: x.y + size } : { ...x, x: x.x + size }) : x));
  }
  const next = { ...c, nodes: [...nodes, n], edges: c.edges.flatMap(x => (x.id === e.id ? [{ ...x, to: n.id }, { id: uid(), from: n.id, to: e.to, label: '', ...(e.plain && { plain: true }) }] : [x])) };
  return { chart: next, id: n.id };
}
/** Delete shapes; if one sat between two others, those two are joined up again. */
export function remove(c: Chart, ids: Set<string>, edgeId?: string | null): Chart {
  let edges = c.edges.filter(e => e.id !== edgeId);
  for (const id of ids) {
    const ins = edges.filter(e => e.to === id), outs = edges.filter(e => e.from === id);
    edges = edges.filter(e => e.from !== id && e.to !== id);
    if (outs.length === 1) for (const i of ins) if (i.from !== outs[0].to && !edges.some(e => e.from === i.from && e.to === outs[0].to)) edges.push({ ...i, to: outs[0].to });
  }
  return { ...c, nodes: c.nodes.filter(n => !ids.has(n.id)), edges };
}
export const patchNodes = (c: Chart, ids: Set<string>, f: (n: FNode) => FNode): Chart => ({ ...c, nodes: c.nodes.map(n => (ids.has(n.id) ? f(n) : n)) });
export const patchEdge = (c: Chart, id: string, p: Partial<FEdge>): Chart => ({ ...c, edges: c.edges.map(e => (e.id === id ? { ...e, ...p } : e)) });

/** Changing the text keeps the shape centred when it grows. */
export function setText(c: Chart, id: string, text: string): Chart {
  return patchNodes(c, new Set([id]), n => { const m = fit({ ...n, text }); return { ...m, y: c.dir === 'LR' ? snap(n.y + n.h / 2 - m.h / 2) : m.y }; });
}
export function setShape(c: Chart, ids: Set<string>, shape: Shape): Chart {
  return patchNodes(c, ids, n => {
    const old = shapeOf(n.shape), s = shapeOf(shape), m = fit({ ...n, shape, w: s.w, sized: false, colour: n.colour === old.colour ? s.colour : n.colour });
    return { ...m, x: snap(n.x + n.w / 2 - m.w / 2), y: n.y };
  });
}
export function resize(n: FNode, w: number, h: number): FNode {
  const W = Math.max(80, Math.min(800, snap(w)));
  return { ...n, w: W, h: Math.max(minHeight(n.shape, W, n.text), snap(h)), sized: true };
}
/** Copies of some shapes with the lines between them. */
export function clone(nodes: FNode[], edges: FEdge[], dx: number, dy: number): { nodes: FNode[]; edges: FEdge[] } {
  const ids = new Map(nodes.map(n => [n.id, uid()]));
  return { nodes: nodes.map(n => ({ ...n, id: ids.get(n.id)!, x: n.x + dx, y: n.y + dy })), edges: edges.filter(e => ids.has(e.from) && ids.has(e.to)).map(e => ({ ...e, id: uid(), from: ids.get(e.from)!, to: ids.get(e.to)! })) };
}

export interface Guide { x?: number; y?: number; a: number; b: number }
/** Line up with nearby shapes (centres first, then edges) while dragging. */
export function align(box: { x: number; y: number; w: number; h: number }, others: FNode[], tol: number): { dx: number; dy: number; guides: Guide[] } {
  let bx = { d: tol, at: 0, o: null as FNode | null }, by = { d: tol, at: 0, o: null as FNode | null };
  for (const o of others) {
    for (const k of [0.5, 0, 1]) {
      const ex = o.x + o.w * k - (box.x + box.w * k), ey = o.y + o.h * k - (box.y + box.h * k);
      if (Math.abs(ex) < Math.abs(bx.d) || (bx.o === null && Math.abs(ex) <= tol)) bx = { d: ex, at: o.x + o.w * k, o };
      if (Math.abs(ey) < Math.abs(by.d) || (by.o === null && Math.abs(ey) <= tol)) by = { d: ey, at: o.y + o.h * k, o };
    }
  }
  const guides: Guide[] = [];
  if (bx.o) guides.push({ x: bx.at, a: Math.min(bx.o.y, box.y) - 10, b: Math.max(bx.o.y + bx.o.h, box.y + box.h) + 10 });
  if (by.o) guides.push({ y: by.at, a: Math.min(by.o.x, box.x) - 10, b: Math.max(by.o.x + by.o.w, box.x + box.w) + 10 });
  return { dx: bx.o ? bx.d : 0, dy: by.o ? by.d : 0, guides };
}
