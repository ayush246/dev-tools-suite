/** Formulas such as "2x^2 - sin(x)". They are read by this parser and never run as code. */

export type Fn = (x: number) => number;
const FUNCS: Record<string, (a: number) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, ln: Math.log, log: Math.log10, log2: Math.log2, exp: Math.exp, floor: Math.floor, ceil: Math.ceil, round: Math.round, sign: Math.sign,
};
export const NAMES = Object.keys(FUNCS);
const SIGNS: Record<string, string> = { '×': '*', '·': '*', '÷': '/', '−': '-', '–': '-', '²': '^2', '³': '^3', 'π': 'pi', '√': 'sqrt' };

type Token = { t: 'num'; v: number } | { t: 'name' | 'op'; v: string };
function tokens(s: string): Token[] {
  const text = s.replace(/[×·÷−–²³π√]/g, c => SIGNS[c]).toLowerCase(), out: Token[] = [], re = /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)|([a-z]+\d?)|([-+*/^()|]))/y;
  for (let i = 0; i < text.trimEnd().length;) {
    re.lastIndex = i;
    const m = re.exec(text);
    if (!m) throw new Error(`"${text.slice(i).trim()[0]}" isn't understood here.`);
    if (m[1]) out.push({ t: 'num', v: Number(m[1]) });
    else if (m[2]) names(m[2]).forEach(v => out.push({ t: 'name', v }));
    else out.push({ t: 'op', v: m[3] });
    i = re.lastIndex;
  }
  return out;
}
/** "xsin" is x times sin; "pix" is pi times x. */
function names(word: string): string[] {
  const out: string[] = [];
  for (let rest = word; rest;) {
    const hit = [...NAMES, 'pi', 'x', 'e'].filter(n => rest.startsWith(n)).sort((a, b) => b.length - a.length)[0];
    if (!hit) throw new Error(`"${rest}" isn't known. Use x, numbers and functions such as sin or sqrt.`);
    out.push(hit); rest = rest.slice(hit.length);
  }
  return out;
}

/** Throws an Error with a message fit to show. */
export function parse(source: string): Fn {
  const list = tokens(source.replace(/^\s*(?:y|f\s*\(\s*x\s*\))\s*=/i, ''));
  if (!list.length) throw new Error('Type a formula.');
  let i = 0, depth = 0, bars = 0;
  const is = (v: string) => list[i]?.t === 'op' && list[i].v === v;
  const need = (v: string) => { if (!is(v)) throw new Error(v === ')' ? 'A closing bracket is missing.' : `"${v}" is missing.`); i++; };
  const add = (): Fn => {
    let a = mul();
    while (is('+') || is('-')) { const plus = is('+'), l = a; i++; const r = mul(); a = plus ? x => l(x) + r(x) : x => l(x) - r(x); }
    return a;
  };
  const starts = () => { const k = list[i]; return !!k && (k.t !== 'op' || k.v === '(' || (k.v === '|' && !bars)); };
  const mul = (): Fn => {
    let a = unary();
    for (;;) {
      const l = a;
      if (is('*')) { i++; const r = unary(); a = x => l(x) * r(x); }
      else if (is('/')) { i++; const r = unary(); a = x => l(x) / r(x); }
      else if (starts()) { const r = power(); a = x => l(x) * r(x); } // 2x
      else return a;
    }
  };
  const unary = (): Fn => { if (is('-')) { i++; const a = unary(); return x => -a(x); } if (is('+')) { i++; return unary(); } return power(); };
  // 2^3^2 is 2^(3^2), and -x^2 is -(x^2).
  const power = (): Fn => { const a = atom(); if (!is('^')) return a; i++; const b = unary(); return x => pow(a(x), b(x)); };
  const atom = (): Fn => {
    if (++depth > 200) throw new Error('This formula is too deeply nested.');
    try {
      const k = list[i++];
      if (!k) throw new Error('The formula stops too early.');
      if (k.t === 'num') { const v = k.v; return () => v; }
      if (k.v === 'x') return x => x;
      if (k.v === 'pi') return () => Math.PI;
      if (k.v === 'e') return () => Math.E;
      if (k.v === '(') { const keep = bars; bars = 0; const a = add(); need(')'); bars = keep; return a; }
      if (k.v === '|') { bars++; const a = add(); need('|'); bars--; return x => Math.abs(a(x)); }
      if (k.t === 'name') {
        const f = FUNCS[k.v];
        // sin^2(x) and sin x are written like that in books.
        let to: Fn | null = null;
        if (is('^')) { i++; to = atom(); }
        const a = is('(') ? atom() : unary();
        return to ? x => pow(f(a(x)), to(x)) : x => f(a(x));
      }
      throw new Error(k.v === ')' ? 'There is a closing bracket too many.' : `"${k.v}" is in an unexpected place.`);
    } finally { depth--; }
  };
  const f = add();
  if (i < list.length) throw new Error(is(')') ? 'There is a closing bracket too many.' : `"${list[i].v}" is in an unexpected place.`);
  return f;
}
/** Odd roots of negative numbers are real: (-8)^(1/3) is -2. */
function pow(a: number, b: number): number {
  if (a < 0 && !Number.isInteger(b)) { const n = 1 / b; if (Math.abs(n - Math.round(n)) < 1e-9 && Math.round(n) % 2) return -((-a) ** b); }
  return a ** b;
}

/** Where f crosses zero between lo and hi. */
export function zeros(f: Fn, lo: number, hi: number, steps = 2000): number[] {
  const out: number[] = [], span = hi - lo, keep = (x: number) => { const v = Math.abs(x) < span * 1e-9 ? 0 : +x.toPrecision(10); if (!out.some(o => Math.abs(o - v) < span * 1e-4)) out.push(v); };
  let px = lo, py = f(lo);
  for (let i = 1; i <= steps && out.length < 40; i++) {
    const x = lo + (span * i) / steps, y = f(x);
    if (py === 0) keep(px);
    else if (py * y < 0 && Number.isFinite(py) && Number.isFinite(y)) {
      let a = px, b = x, fa = py;
      for (let k = 0; k < 60; k++) { const m = (a + b) / 2, v = f(m); if (fa * v <= 0) b = m; else { a = m; fa = v; } }
      // A jump, such as in tan x or 1/x, isn't a zero.
      if (Math.abs(f((a + b) / 2)) < Math.max(Math.abs(py), Math.abs(y)) + 1e-9) keep((a + b) / 2);
    }
    px = x; py = y;
  }
  if (py === 0) keep(px);
  // All zero, as in y = 0: no single point is special.
  return out.length >= 40 ? [] : out;
}

export interface View { x0: number; x1: number; y0: number; y1: number }
/** An SVG path of the curve inside a w × h picture. The line is lifted at gaps and jumps. */
export function curve(f: Fn, v: View, w: number, h: number): string {
  const n = Math.ceil(w), tall = v.y1 - v.y0;
  let d = '', up = true, last = 0;
  for (let i = 0; i <= n * 2; i++) {
    const px = (i / 2 / n) * w, y = f(v.x0 + (px / w) * (v.x1 - v.x0));
    if (!Number.isFinite(y)) { up = true; continue; }
    const py = Math.min(h * 3, Math.max(-h * 2, ((v.y1 - y) / tall) * h));
    if (!up && ((last < 0 && py > h) || (last > h && py < 0))) up = true;
    d += `${up ? 'M' : 'L'}${px.toFixed(1)} ${py.toFixed(1)}`;
    up = false; last = py;
  }
  return d;
}
/** A height that shows most of the curves without letting steep parts squash the rest. */
export function fitHeight(fs: readonly Fn[], x0: number, x1: number): [number, number] {
  const ys = fs.flatMap(f => Array.from({ length: 301 }, (_, i) => f(x0 + ((x1 - x0) * i) / 300))).filter(Number.isFinite).sort((a, b) => a - b);
  if (!ys.length) return [-10, 10];
  const at = (p: number) => ys[Math.round((ys.length - 1) * p)], full = ys[ys.length - 1] - ys[0], mid = at(0.9) - at(0.1);
  let lo = full > mid * 4 ? at(0.1) : ys[0], hi = full > mid * 4 ? at(0.9) : ys[ys.length - 1];
  if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.12;
  lo -= pad; hi += pad;
  return [Math.min(lo, -pad), Math.max(hi, pad)];
}
