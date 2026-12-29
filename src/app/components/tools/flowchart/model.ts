/** Flowchart data, shape geometry and text wrapping. Pure (text is measured with a canvas when there is one). */
export type Shape = 'start' | 'step' | 'decision' | 'io' | 'doc' | 'db' | 'note';
export type Colour = 'white' | 'green' | 'amber' | 'red' | 'blue' | 'purple' | 'grey';
export type Side = 'n' | 'e' | 's' | 'w';
export type Dir = 'TB' | 'LR';
export interface Pt { x: number; y: number }
/** x, y is the top-left corner. `sized`: the person resized it, so text changes only ever make it taller. */
export interface FNode { id: string; shape: Shape; x: number; y: number; w: number; h: number; text: string; colour: Colour; sized?: boolean }
export interface FEdge { id: string; from: string; to: string; label: string; dashed?: boolean; /** No arrowhead (organisation charts). */ plain?: boolean }
export interface Chart { id: string; name: string; dir: Dir; nodes: FNode[]; edges: FEdge[]; updated: number; /** The list it was written from. */ src?: string; tree?: boolean }

export const GRID = 10;
export const FONT = 'Arial, Helvetica, "Liberation Sans", sans-serif';
export const FONT_SIZE = 14;
export const LINE = 18;
export const INK = '#1f2328';
export const WIRE = '#4b5563';
const SKEW = 18, WAVE = 7;

export const SHAPES: { id: Shape; label: string; icon: string; hint: string; w: number; h: number; colour: Colour; text: string }[] = [
  { id: 'start', label: 'Start / End', icon: 'start', hint: 'Where the process begins or ends', w: 160, h: 50, colour: 'green', text: 'Start' },
  { id: 'step', label: 'Step', icon: 'rectangle', hint: 'Something a person or system does', w: 180, h: 60, colour: 'white', text: 'New step' },
  { id: 'decision', label: 'Question', icon: 'diamond', hint: 'A choice, such as Yes or No', w: 200, h: 110, colour: 'amber', text: 'Question?' },
  { id: 'io', label: 'Input / Output', icon: 'swap_horiz', hint: 'Something received or sent', w: 180, h: 60, colour: 'blue', text: 'Input or output' },
  { id: 'doc', label: 'Document', icon: 'description', hint: 'A form, bill or report', w: 180, h: 70, colour: 'white', text: 'Document' },
  { id: 'db', label: 'System', icon: 'database', hint: 'A system or place where records are kept', w: 140, h: 90, colour: 'purple', text: 'System' },
  { id: 'note', label: 'Note', icon: 'stylus_note', hint: 'A remark that is not part of the flow', w: 180, h: 70, colour: 'grey', text: 'Note' },
];
export const shapeOf = (s: Shape) => SHAPES.find(x => x.id === s)!;

export const COLOURS: { id: Colour; label: string; fill: string; line: string }[] = [
  { id: 'white', label: 'White', fill: '#ffffff', line: '#6b7280' },
  { id: 'green', label: 'Green', fill: '#dcf5e3', line: '#2e8b57' },
  { id: 'amber', label: 'Yellow', fill: '#fff1c2', line: '#b7820a' },
  { id: 'red', label: 'Red', fill: '#fde0de', line: '#c2473d' },
  { id: 'blue', label: 'Blue', fill: '#dcebfd', line: '#3a74c4' },
  { id: 'purple', label: 'Purple', fill: '#ebe3fb', line: '#7a55c7' },
  { id: 'grey', label: 'Grey', fill: '#eceef1', line: '#8a919c' },
];
export const colourOf = (c: Colour) => COLOURS.find(x => x.id === c) ?? COLOURS[0];

let n = 0;
export const uid = () => Date.now().toString(36) + (n++).toString(36) + Math.random().toString(36).slice(2, 6);
export const snap = (v: number) => Math.round(v / GRID) * GRID;

// ── Text ──
let ctx: CanvasRenderingContext2D | null | undefined;
export function measure(s: string, size = FONT_SIZE): number {
  if (ctx === undefined) ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!ctx) return s.length * size * 0.53;
  ctx.font = `${size}px ${FONT}`;
  return ctx.measureText(s).width;
}
/** Width the text may use inside a shape. */
export function textWidth(shape: Shape, w: number): number {
  return shape === 'decision' ? w * 0.62 : shape === 'io' ? w - SKEW * 2 - 12 : shape === 'start' ? w - 32 : w - 24;
}
export function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (let word of para.split(/\s+/).filter(Boolean)) {
      if (measure(line ? `${line} ${word}` : word) <= width) { line = line ? `${line} ${word}` : word; continue; }
      if (line) out.push(line);
      while (word.length > 1 && measure(word) > width) {
        let k = word.length - 1;
        while (k > 1 && measure(word.slice(0, k)) > width) k--;
        out.push(word.slice(0, k)); word = word.slice(k);
      }
      line = word;
    }
    out.push(line);
  }
  return out;
}
const lineCache = new WeakMap<FNode, string[]>();
export function linesOf(node: FNode): string[] {
  let l = lineCache.get(node);
  if (!l) lineCache.set(node, l = wrap(node.text, textWidth(node.shape, node.w)));
  return l;
}
/** The least height that holds the text. */
export function minHeight(shape: Shape, w: number, text: string): number {
  const t = wrap(text, textWidth(shape, w)).length * LINE;
  const h = shape === 'decision' ? t / 0.4 : shape === 'doc' ? t + 32 : shape === 'db' ? t + 46 : t + 24;
  return Math.ceil(h / GRID) * GRID;
}
export function fit(node: FNode): FNode {
  const need = minHeight(node.shape, node.w, node.text);
  return { ...node, h: Math.max(need, node.sized ? node.h : shapeOf(node.shape).h) };
}
/** A new shape centred on a point. */
export function make(shape: Shape, cx: number, cy: number, text = shapeOf(shape).text, colour = shapeOf(shape).colour): FNode {
  const s = shapeOf(shape), node = fit({ id: uid(), shape, x: 0, y: 0, w: s.w, h: s.h, text, colour });
  return { ...node, x: snap(cx - node.w / 2), y: snap(cy - node.h / 2) };
}
export const newChart = (name = 'Untitled chart'): Chart => ({ id: uid(), name, dir: 'TB', nodes: [], edges: [], updated: Date.now() });

// ── Geometry ──
export const centre = (n: FNode): Pt => ({ x: n.x + n.w / 2, y: n.y + n.h / 2 });
/** Where the middle of the text sits. */
export const textCentre = (n: FNode): Pt => ({ x: n.x + n.w / 2, y: n.y + n.h / 2 + (n.shape === 'doc' ? -WAVE : n.shape === 'db' ? 8 : 0) });
export function port(n: FNode, side: Side): Pt {
  const c = centre(n), inset = n.shape === 'io' ? SKEW / 2 : 0;
  return side === 'n' ? { x: c.x, y: n.y } : side === 's' ? { x: c.x, y: n.y + n.h - (n.shape === 'doc' ? WAVE : 0) } : side === 'w' ? { x: n.x + inset, y: c.y } : { x: n.x + n.w - inset, y: c.y };
}
export function bounds(nodes: FNode[]): { x: number; y: number; w: number; h: number } {
  if (!nodes.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.min(...nodes.map(n => n.x)), y = Math.min(...nodes.map(n => n.y));
  return { x, y, w: Math.max(...nodes.map(n => n.x + n.w)) - x, h: Math.max(...nodes.map(n => n.y + n.h)) - y };
}
/** SVG outline; `extra` is a second line drawn without a fill. */
export function outline({ shape, x, y, w, h }: Pick<FNode, 'shape' | 'x' | 'y' | 'w' | 'h'>): { d: string; extra?: string } {
  const r = x + w, b = y + h;
  switch (shape) {
    case 'start': { const q = Math.min(h / 2, w / 2); return { d: `M${x + q} ${y}H${r - q}A${q} ${q} 0 0 1 ${r - q} ${y + 2 * q}H${x + q}A${q} ${q} 0 0 1 ${x + q} ${y}Z` }; }
    case 'decision': return { d: `M${x + w / 2} ${y}L${r} ${y + h / 2}L${x + w / 2} ${b}L${x} ${y + h / 2}Z` };
    case 'io': return { d: `M${x + SKEW} ${y}H${r}L${r - SKEW} ${b}H${x}Z` };
    case 'doc': return { d: `M${x} ${y}H${r}V${b - WAVE}C${r - w / 6} ${b - WAVE * 3} ${x + w * 2 / 3} ${b - WAVE * 3} ${x + w / 2} ${b - WAVE}S${x + w / 6} ${b + WAVE} ${x} ${b - WAVE}Z` };
    case 'db': { const e = Math.min(12, h / 5); return { d: `M${x} ${y + e}A${w / 2} ${e} 0 0 1 ${r} ${y + e}V${b - e}A${w / 2} ${e} 0 0 1 ${x} ${b - e}Z`, extra: `M${x} ${y + e}A${w / 2} ${e} 0 0 0 ${r} ${y + e}` }; }
    case 'note': return { d: `M${x} ${y}H${r - 14}L${r} ${y + 14}V${b}H${x}Z`, extra: `M${r - 14} ${y}V${y + 14}H${r}` };
    default: { const q = 6; return { d: `M${x + q} ${y}H${r - q}A${q} ${q} 0 0 1 ${r} ${y + q}V${b - q}A${q} ${q} 0 0 1 ${r - q} ${b}H${x + q}A${q} ${q} 0 0 1 ${x} ${b - q}V${y + q}A${q} ${q} 0 0 1 ${x + q} ${y}Z` }; }
  }
}
