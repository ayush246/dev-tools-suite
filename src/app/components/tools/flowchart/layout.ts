/** "Tidy up": automatic arrangement with dagre. Pure. */
import { Graph, layout } from '@dagrejs/dagre';
import { Chart, Dir, FNode, centre, measure, snap } from './model';

export function tidy(chart: Chart, dir: Dir = chart.dir): Chart {
  const linked = new Set(chart.edges.flatMap(e => [e.from, e.to]));
  const main = linked.size ? chart.nodes.filter(n => linked.has(n.id)) : chart.nodes;
  if (!main.length) return { ...chart, dir };
  const tree = chart.tree ? treeLayout(chart, main, dir) : null;
  if (tree) return { ...chart, dir, nodes: chart.nodes.map(n => tree.get(n.id) ?? n) };
  const g = new Graph({ multigraph: true });
  g.setGraph({ rankdir: dir, nodesep: 50, ranksep: dir === 'TB' ? 50 : 70, edgesep: 30, marginx: 40, marginy: 40 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of main) g.setNode(n.id, { width: n.w, height: n.h });
  // In a loop, the line that goes back to an earlier shape is the "go back" one. Tell dagre so the order stays as written.
  const order = new Map(chart.nodes.map((n, i) => [n.id, i]));
  const next = new Map<string, string[]>();
  for (const e of chart.edges) next.set(e.from, [...(next.get(e.from) ?? []), e.to]);
  const reaches = (a: string, b: string) => {
    const seen = new Set([a]), todo = [a];
    while (todo.length) { const x = todo.pop()!; if (x === b) return true; for (const y of next.get(x) ?? []) if (!seen.has(y)) { seen.add(y); todo.push(y); } }
    return false;
  };
  for (const e of chart.edges) {
    const back = order.get(e.from)! > order.get(e.to)! && reaches(e.to, e.from);
    // Plain "this, then that" lines are kept straight.
    const weight = !back && next.get(e.from)!.length === 1 && chart.edges.filter(x => x.to === e.to).length === 1 ? 10 : back ? 1 : 2;
    g.setEdge(back ? e.to : e.from, back ? e.from : e.to, e.label ? { weight, width: measure(e.label) + 10, height: 14, labelpos: 'c' } : { weight }, e.id);
  }
  layout(g);
  const at = new Map<string, FNode>();
  for (const n of main) { const p = g.node(n.id) as { x: number; y: number }; at.set(n.id, { ...n, x: snap(p.x) - n.w / 2, y: snap(p.y) - n.h / 2 }); }
  // Loose notes keep their place next to the shape they were closest to.
  for (const n of chart.nodes) if (!at.has(n.id)) {
    const c = centre(n);
    const near = main.reduce((a, b) => (dist(centre(a), c) <= dist(centre(b), c) ? a : b)), moved = at.get(near.id)!;
    let spot = { ...n, x: n.x + moved.x - near.x, y: n.y + moved.y - near.y };
    for (let i = 0; i < 40 && [...at.values()].some(o => overlap(o, spot)); i++) spot = { ...spot, x: spot.x + 60 };
    at.set(n.id, spot);
  }
  return { ...chart, dir, nodes: chart.nodes.map(n => at.get(n.id)!) };
}
/** Organisation charts: children in the order given, parents centred above them. Null when someone has two managers. */
function treeLayout(chart: Chart, main: FNode[], dir: Dir): Map<string, FNode> | null {
  const kids = new Map<string, string[]>(), parent = new Map<string, string>(), by = new Map(main.map(n => [n.id, n])), out = new Map<string, FNode>();
  for (const e of chart.edges) { if (parent.has(e.to)) return null; parent.set(e.to, e.from); kids.set(e.from, [...(kids.get(e.from) ?? []), e.to]); }
  const roots = main.filter(n => !parent.has(n.id)), down = dir === 'TB';
  const size = Math.max(...main.map(n => (down ? n.h : n.w))) + 60;
  let cursor = 0;
  const walk = (id: string, level: number): number => {
    const n = by.get(id)!, across = down ? n.w : n.h, ks = kids.get(id) ?? [];
    let mid: number;
    if (ks.length) { const c = ks.map(k => walk(k, level + 1)); mid = snap((c[0] + c[c.length - 1]) / 2); }
    else { mid = cursor + across / 2; cursor += across + (down ? 40 : 30); }
    out.set(id, down ? { ...n, x: mid - n.w / 2, y: level * size } : { ...n, x: level * size, y: mid - n.h / 2 });
    return mid;
  };
  for (const r of roots) walk(r.id, 0);
  return out.size === main.length ? out : null;
}
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
export const overlap = (a: FNode, b: FNode, gap = 20) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
