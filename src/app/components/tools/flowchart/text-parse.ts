/** Turns a written list of steps into a chart. Pure. */
import { Chart, FEdge, FNode, make, newChart, uid } from './model';
import { tidy } from './layout';

interface Line { d: number; t: string }
interface End { id: string; label: string }
const OPPOSITE: Record<string, string> = { yes: 'No', no: 'Yes', ok: 'Not OK', 'not ok': 'OK', approved: 'Rejected', rejected: 'Approved', true: 'False', false: 'True', available: 'Not available', 'not available': 'Available' };
const KNOWN = new Set([...Object.keys(OPPOSITE), 'else', 'otherwise', 'maybe', 'not sure']);
const START = /^(?:start|begin)(?:\s*:\s*(.+))?$/i, STOP = /^(?:end|stop|finish|done)(?:\s*[:(-]\s*(.+?)\)?)?$/i;
const GOTO = /^(?:go ?to|go back to|back to|return to|repeat from)\s*:?\s*["“]?(.+?)["”]?\.?$/i;

function read(text: string): Line[] {
  return text.replace(/\t/g, '    ').split(/\r?\n/).flatMap(raw => {
    const d = raw.length - raw.trimStart().length;
    const t = raw.trim().replace(/^(?:[-*•–]|\(?\d{1,2}[.)]|step\s*\d+\s*[:.)-])\s+/i, '').trim();
    if (!t) return [];
    return t.split(/\s*(?:->|→|=>)\s*/).filter(Boolean).map(x => ({ d, t: x }));
  });
}
const isQuestion = (t: string) => /\?["”)]*$/.test(t) || /^if\s/i.test(t);
/** "Yes: do this". Other labels ("Over $500: ask the manager") count only when indented under the question. */
function branch(l: Line, q: Line): { label: string; rest: string } | null {
  const m = /^([^:]{1,28}):\s*(.*)$/.exec(l.t) ?? (KNOWN.has(l.t.toLowerCase()) ? [l.t, l.t, ''] : /^(yes|no)\s*[,–-]\s*(.+)$/i.exec(l.t));
  if (!m) return null;
  const label = m[1].trim();
  if (!KNOWN.has(label.toLowerCase()) && (l.d <= q.d || label.split(/\s+/).length > 4)) return null;
  return { label: label[0].toUpperCase() + label.slice(1), rest: m[2].trim() };
}

export function stepsToChart(text: string, name?: string): Chart {
  const nodes: FNode[] = [], edges: FEdge[] = [], jumps: { ends: End[]; to: string }[] = [];
  const add = (n: FNode, ends: End[]) => { nodes.push(n); for (const e of ends) edges.push({ id: uid(), from: e.id, to: n.id, label: e.label }); return n; };

  const run = (lines: Line[], ends: End[]): End[] => {
    let i = 0;
    while (i < lines.length) {
      const l = lines[i++];
      const go = GOTO.exec(l.t), stop = STOP.exec(l.t), start = START.exec(l.t);
      if (go) { jumps.push({ ends, to: go[1] }); ends = []; continue; }
      if (stop) { add(make('start', 0, 0, stop[1] ?? l.t, 'red'), ends); ends = []; continue; }
      if (start) { ends = [{ id: add(make('start', 0, 0, start[1] ?? l.t), ends).id, label: '' }]; continue; }
      if (!isQuestion(l.t)) { ends = [{ id: add(make(...shapeFor(l.t)), ends).id, label: '' }]; continue; }

      const q = add(make('decision', 0, 0, l.t), ends);
      const open: End[] = [], used: string[] = [];
      while (i < lines.length) {
        const b = branch(lines[i], l);
        if (!b || lines[i].d < l.d) break;
        const d = lines[i++].d, body: Line[] = b.rest ? [{ d: d + 1, t: b.rest }] : [];
        while (i < lines.length && lines[i].d > d) body.push(lines[i++]);
        used.push(b.label.toLowerCase());
        open.push(...run(body, [{ id: q.id, label: b.label }]));
      }
      if (!used.length) open.push({ id: q.id, label: 'Yes' });
      // Only one answer was written: the other one carries on with the next step.
      else if (used.length === 1) open.unshift({ id: q.id, label: OPPOSITE[used[0]] ?? 'Otherwise' });
      ends = open;
    }
    return ends;
  };

  const lines = read(text);
  if (!lines.length) return newChart(name);
  let first: End[] = [];
  if (!START.test(lines[0].t)) first = [{ id: add(make('start', 0, 0, 'Start'), []).id, label: '' }];
  const left = run(lines, first);
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const loose: End[] = [];
  for (const j of jumps) {
    const want = norm(j.to);
    const n = nodes.find(x => norm(x.text) === want) ?? nodes.find(x => norm(x.text).includes(want));
    if (n) for (const e of j.ends) { if (e.id !== n.id) edges.push({ id: uid(), from: e.id, to: n.id, label: e.label }); }
    else loose.push({ id: add(make('step', 0, 0, `Go to ${j.to}`), j.ends).id, label: '' });
  }
  if (left.length + loose.length) add(make('start', 0, 0, 'End', 'red'), [...left, ...loose]);
  return tidy({ ...newChart(name), nodes, edges, src: text });
}
function shapeFor(t: string): [FNode['shape'], number, number, string] {
  const m = /^(note|document|form|report|system|input|output)\s*:\s*(.+)$/i.exec(t);
  if (!m) return ['step', 0, 0, t];
  const k = m[1].toLowerCase();
  return [k === 'system' ? 'db' : k === 'input' || k === 'output' ? 'io' : k === 'note' ? 'note' : 'doc', 0, 0, m[2]];
}

/** Indented list → organisation chart. */
export function treeToChart(text: string, name?: string): Chart {
  const nodes: FNode[] = [], edges: FEdge[] = [], stack: { d: number; id: string }[] = [];
  const palette = ['amber', 'blue', 'white'] as const;
  for (const l of read(text)) {
    while (stack.length && stack[stack.length - 1].d >= l.d) stack.pop();
    // "Anna Lee – General Manager" goes on two lines.
    const n = make('step', 0, 0, l.t.replace(/\s+[–—-]\s+/, '\n'), palette[Math.min(stack.length, 2)]);
    nodes.push(n);
    if (stack.length) edges.push({ id: uid(), from: stack[stack.length - 1].id, to: n.id, label: '', plain: true });
    stack.push({ d: l.d, id: n.id });
  }
  return tidy({ ...newChart(name), nodes, edges, src: text, tree: true });
}
