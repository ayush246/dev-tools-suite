/** Saved charts (this browser only) and reading chart files safely. */
import { Chart, COLOURS, Colour, FEdge, FNode, SHAPES, Shape, uid } from './model';
import { readJson, writeJson } from '../../../lib/storage';

const KEY = 'app.flowcharts';
const MAX_NODES = 500;

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const str = (v: unknown, max: number, d = '') => (typeof v === 'string' ? v.slice(0, max) : d);

/** Never trust a file or old storage: keep only what we understand. */
export function readChart(v: unknown): Chart | null {
  const c = v as Partial<Chart> | null;
  if (!c || typeof c !== 'object' || !Array.isArray(c.nodes) || !Array.isArray(c.edges)) return null;
  const nodes: FNode[] = [], seen = new Set<string>();
  for (const n of c.nodes.slice(0, MAX_NODES) as Partial<FNode>[]) {
    const id = str(n?.id, 60);
    if (!id || seen.has(id) || !SHAPES.some(s => s.id === n.shape)) continue;
    seen.add(id);
    nodes.push({ id, shape: n.shape as Shape, x: num(n.x, -1e5, 1e5, 0), y: num(n.y, -1e5, 1e5, 0), w: num(n.w, 60, 800, 180), h: num(n.h, 30, 2000, 60), text: str(n.text, 1000), colour: COLOURS.some(x => x.id === n.colour) ? n.colour as Colour : 'white', ...(n.sized === true && { sized: true }) });
  }
  const edges = (c.edges.slice(0, MAX_NODES * 3) as Partial<FEdge>[]).flatMap(e => {
    const from = str(e?.from, 60), to = str(e?.to, 60);
    return seen.has(from) && seen.has(to) && from !== to ? [{ id: str(e.id, 60) || uid(), from, to, label: str(e.label, 60), ...(e.dashed === true && { dashed: true }), ...(e.plain === true && { plain: true }) }] : [];
  });
  return { id: str(c.id, 60) || uid(), name: str(c.name, 80, 'Untitled chart') || 'Untitled chart', dir: c.dir === 'LR' ? 'LR' : 'TB', nodes, edges, updated: num(c.updated, 0, 1e14, Date.now()), ...(typeof c.src === 'string' && { src: c.src.slice(0, 20000) }), ...(c.tree === true && { tree: true }) };
}

export function loadCharts(): { charts: Chart[]; open: string } {
  try {
    const s = readJson(KEY, {});
    return { charts: (Array.isArray(s.charts) ? s.charts : []).map(readChart).filter((c: Chart | null): c is Chart => !!c), open: str(s.open, 60) };
  } catch { return { charts: [], open: '' }; }
}
/** Writes one chart (or removes it), leaving charts changed in another tab alone. Returns false when storage is full. */
export function saveChart(chart: Chart | null, remove?: string): boolean {
  const { charts } = loadCharts();
  let list = charts.filter(c => c.id !== remove && c.id !== chart?.id);
  if (chart?.nodes.length) list = [chart, ...list];
  list.sort((a, b) => b.updated - a.updated);
  return writeJson(KEY, { charts: list, open: chart?.id ?? '' });
}
