/**
 * Translate simple SQL (SELECT / UPDATE / DELETE on one table) into MongoDB shell queries
 * and Java driver code. Unsupported SQL is reported, never guessed.
 */
import { B, type BVal, getKey, write } from './bson';

export class SqlError extends Error {}

// ── Tokeniser ──────────────────────────────────────────────────────────────

interface T { t: 'word' | 'id' | 'str' | 'num' | 'op' | 'eof'; v: string; up: string }

function lex(sql: string): T[] {
  const out: T[] = [];
  let i = 0;
  const push = (t: T['t'], v: string) => out.push({ t, v, up: v.toUpperCase() });
  while (i < sql.length) {
    const c = sql[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '-' && sql[i + 1] === '-') { while (i < sql.length && sql[i] !== '\n') i++; continue; }
    if (c === '/' && sql[i + 1] === '*') { const e = sql.indexOf('*/', i + 2); i = e < 0 ? sql.length : e + 2; continue; }
    if (c === "'") {
      let s = ''; i++;
      while (true) {
        if (i >= sql.length) throw new SqlError('A text value has an opening quote but no closing quote');
        if (sql[i] === "'" && sql[i + 1] === "'") { s += "'"; i += 2; continue; }
        if (sql[i] === '\\' && sql[i + 1] === "'") { s += "'"; i += 2; continue; }
        if (sql[i] === "'") { i++; break; }
        s += sql[i++];
      }
      push('str', s);
      continue;
    }
    if (c === '"' || c === '`' || c === '[') {
      const close = c === '[' ? ']' : c;
      const e = sql.indexOf(close, i + 1);
      if (e < 0) throw new SqlError(`A quoted name starting with ${c} is never closed`);
      push('id', sql.slice(i + 1, e));
      i = e + 1;
      continue;
    }
    const num = /^\d+(\.\d+)?([eE][-+]?\d+)?/.exec(sql.slice(i));
    if (num) { push('num', num[0]); i += num[0].length; continue; }
    const op = /^(<>|!=|<=|>=|=|<|>|\(|\)|,|\.|\*|;|-)/.exec(sql.slice(i));
    if (op) { push('op', op[0]); i += op[0].length; continue; }
    const w = /^[A-Za-z_][A-Za-z0-9_$]*/.exec(sql.slice(i));
    if (w) { push('word', w[0]); i += w[0].length; continue; }
    if (c === '?' || c === ':' || c === '@' || c === '$') throw new SqlError('Query parameters (?, :name, @name) aren\'t supported — put real values in.');
    throw new SqlError(`Unexpected character “${c}”`);
  }
  push('eof', '');
  return out;
}

// ── AST ────────────────────────────────────────────────────────────────────

type Agg = { fn: 'COUNT' | 'SUM' | 'AVG' | 'MIN' | 'MAX'; arg: string | '*'; distinct: boolean };
type Operand = { col: string } | { agg: Agg } | { val: BVal };
type Expr =
  | { t: 'cmp'; a: Operand; op: string; b: Operand }
  | { t: 'in'; a: Operand; vals: BVal[]; not: boolean }
  | { t: 'like'; a: Operand; pattern: string; not: boolean; ci: boolean }
  | { t: 'null'; a: Operand; not: boolean }
  | { t: 'between'; a: Operand; lo: BVal; hi: BVal; not: boolean }
  | { t: 'and' | 'or'; items: Expr[] }
  | { t: 'not'; e: Expr };

type Item = { kind: 'star' } | { kind: 'col'; col: string; alias?: string } | { kind: 'agg'; agg: Agg; alias?: string };

interface Select {
  type: 'select'; distinct: boolean; items: Item[]; table: string; where?: Expr; groupBy: string[]; having?: Expr;
  orderBy: { ref: Operand; dir: 1 | -1 }[]; limit?: number; offset?: number;
}
interface Update { type: 'update'; table: string; set: [string, BVal][]; where?: Expr }
interface Delete { type: 'delete'; table: string; where?: Expr }

const AGGS = new Set(['COUNT', 'SUM', 'AVG', 'MIN', 'MAX']);
const RESERVED = new Set(['FROM', 'WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'OFFSET', 'AND', 'OR', 'NOT', 'AS', 'ON', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'UNION', 'FETCH', 'SET', 'IN', 'IS', 'LIKE', 'ILIKE', 'BETWEEN', 'ASC', 'DESC']);

class P {
  i = 0;
  alias = '';
  dateStrings: string[] = [];
  constructor(private ts: T[], private opts: Options) {}
  get c() { return this.ts[this.i]; }
  is(...w: string[]) { return (this.c.t === 'word' || this.c.t === 'op') && w.includes(this.c.up); }
  take(...w: string[]) { if (this.is(...w)) { this.i++; return true; } return false; }
  need(w: string, what = w) { if (!this.take(w)) throw new SqlError(`Expected ${what} ${this.c.t === 'eof' ? 'but the query ended' : `but found “${this.c.v}”`}`); }

  name(): string {
    const c = this.c;
    if (c.t !== 'word' && c.t !== 'id') throw new SqlError(`Expected a column or table name, found “${c.v || 'end of query'}”`);
    this.i++;
    let n = c.v;
    while (this.is('.')) { this.i++; const p = this.c; if (p.t !== 'word' && p.t !== 'id') throw new SqlError('Expected a name after “.”'); n += '.' + p.v; this.i++; }
    return n;
  }

  /** A plain whole number, as after LIMIT. */
  count(what: string): number {
    const c = this.c;
    if (c.t !== 'num' || !/^\d+$/.test(c.v)) throw new SqlError(`${what} needs a whole number${c.t === 'eof' ? '' : `, found “${c.v}”`}`);
    this.i++;
    return Number(c.v);
  }

  /** Strip the table alias / name prefix from b.status → status. */
  col(n: string, table: string) {
    const [head, ...rest] = n.split('.');
    return rest.length && (head === this.alias || head === table) ? rest.join('.') : n;
  }

  statement(): Select | Update | Delete {
    if (this.take('SELECT')) return this.select();
    if (this.take('UPDATE')) return this.update();
    if (this.take('DELETE')) { this.need('FROM'); const table = this.name(); const where = this.take('WHERE') ? this.expr(table) : undefined; this.end(); return { type: 'delete', table, where }; }
    if (this.is('INSERT')) throw new SqlError('INSERT isn\'t supported here — use db.collection.insertMany([…]) with your documents.');
    if (this.is('WITH')) throw new SqlError('WITH (common table expressions) isn\'t supported.');
    throw new SqlError('Start with SELECT, UPDATE or DELETE.');
  }

  end() { this.take(';'); if (this.c.t !== 'eof') throw new SqlError(`I don't understand “${this.c.v}” here${this.is('UNION') ? ' — UNION isn\'t supported; use $unionWith' : ''}.`); }

  select(): Select {
    const s: Select = { type: 'select', distinct: false, items: [], table: '', groupBy: [], orderBy: [] };
    const top = () => { if (this.take('TOP')) { const par = this.take('('); s.limit = this.count('TOP'); if (par) this.need(')', '“)”'); } };
    top();
    s.distinct = this.take('DISTINCT');
    top();
    const rawItems: { item: Item; rawCol?: string }[] = [];
    do {
      if (this.take('*')) { rawItems.push({ item: { kind: 'star' } }); continue; }
      const a = this.operand('');
      let alias: string | undefined;
      if (this.take('AS')) alias = this.name();
      else if ((this.c.t === 'word' && !RESERVED.has(this.c.up)) || this.c.t === 'id') alias = this.name();
      if ('agg' in a) rawItems.push({ item: { kind: 'agg', agg: a.agg, alias } });
      else if ('col' in a) rawItems.push({ item: { kind: 'col', col: a.col, alias }, rawCol: a.col });
      else throw new SqlError('Constant values in SELECT aren\'t supported.');
    } while (this.take(','));
    this.need('FROM');
    if (this.is('(')) throw new SqlError('Sub-queries aren\'t supported.');
    s.table = this.name();
    if (this.take('AS') || (this.c.t === 'word' && !RESERVED.has(this.c.up))) this.alias = this.name();
    if (this.is('JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS') || this.is(',')) throw new JoinError(s.table);
    // Now that the table alias is known, strip it from columns.
    s.items = rawItems.map(({ item }) => item.kind === 'col' ? { ...item, col: this.col(item.col, s.table) }
      : item.kind === 'agg' && item.agg.arg !== '*' ? { ...item, agg: { ...item.agg, arg: this.col(item.agg.arg, s.table) } } : item);
    if (this.take('WHERE')) s.where = this.expr(s.table);
    if (this.take('GROUP')) { this.need('BY'); do s.groupBy.push(this.col(this.name(), s.table)); while (this.take(',')); }
    if (this.take('HAVING')) s.having = this.expr(s.table);
    if (this.take('ORDER')) {
      this.need('BY');
      do {
        let ref: Operand;
        if (this.c.t === 'num') { const n = Number(this.c.v); this.i++; const it = s.items[n - 1]; if (!it || it.kind === 'star') throw new SqlError(`ORDER BY ${n} doesn't match a column`); ref = it.kind === 'col' ? { col: it.alias ?? it.col } : { agg: it.agg }; }
        else ref = this.operand(s.table);
        const dir = this.take('DESC') ? -1 : (this.take('ASC'), 1);
        if (this.take('NULLS')) { this.i++; }
        s.orderBy.push({ ref, dir });
      } while (this.take(','));
    }
    while (this.is('LIMIT', 'OFFSET', 'FETCH')) {
      if (this.take('LIMIT')) {
        const a = this.count('LIMIT');
        if (this.take(',')) { s.offset = a; s.limit = this.count('LIMIT'); } else s.limit = a;
      } else if (this.take('OFFSET')) { s.offset = this.count('OFFSET'); this.take('ROWS', 'ROW'); }
      else if (this.take('FETCH')) { this.take('FIRST', 'NEXT'); s.limit = this.count('FETCH'); this.take('ROWS', 'ROW'); this.take('ONLY'); }
    }
    this.end();
    return s;
  }

  update(): Update {
    const table = this.name();
    this.need('SET');
    const set: [string, BVal][] = [];
    do {
      const n = this.col(this.name(), table);
      this.need('=');
      const v = this.operand(table);
      if (!('val' in v)) throw new SqlError('UPDATE … SET only supports constant values (not other columns or expressions).');
      set.push([n, v.val]);
    } while (this.take(','));
    const where = this.take('WHERE') ? this.expr(table) : undefined;
    this.end();
    return { type: 'update', table, set, where };
  }

  // Expressions: OR > AND > NOT > predicate
  expr(table: string): Expr {
    const items = [this.andExpr(table)];
    while (this.take('OR')) items.push(this.andExpr(table));
    return items.length === 1 ? items[0] : { t: 'or', items };
  }
  andExpr(table: string): Expr {
    const items = [this.notExpr(table)];
    while (this.take('AND')) items.push(this.notExpr(table));
    return items.length === 1 ? items[0] : { t: 'and', items };
  }
  notExpr(table: string): Expr {
    if (this.take('NOT')) return { t: 'not', e: this.notExpr(table) };
    if (this.is('(')) {
      // Parenthesised expression (not a value list: those only follow IN).
      this.i++;
      if (this.is('SELECT')) throw new SqlError('Sub-queries aren\'t supported.');
      const e = this.expr(table);
      this.need(')', '“)”');
      return e;
    }
    return this.predicate(table);
  }
  predicate(table: string): Expr {
    const a = this.operand(table);
    const not = this.take('NOT');
    if (this.take('IN')) {
      this.need('(', '“(” after IN');
      if (this.is('SELECT')) throw new SqlError('IN (SELECT …) sub-queries aren\'t supported.');
      const vals: BVal[] = [];
      do { const v = this.operand(table); if (!('val' in v)) throw new SqlError('IN (…) needs constant values.'); vals.push(v.val); } while (this.take(','));
      this.need(')', '“)”');
      return { t: 'in', a, vals, not };
    }
    if (this.is('LIKE', 'ILIKE')) {
      const ci = this.c.up === 'ILIKE'; this.i++;
      const p = this.c; if (p.t !== 'str') throw new SqlError('LIKE needs a text pattern in single quotes.'); this.i++;
      if (this.take('ESCAPE')) this.i++;
      return { t: 'like', a, pattern: p.v, not, ci };
    }
    if (this.take('BETWEEN')) {
      const lo = this.operand(table); this.need('AND', 'AND in BETWEEN … AND …'); const hi = this.operand(table);
      if (!('val' in lo) || !('val' in hi)) throw new SqlError('BETWEEN needs constant values.');
      return { t: 'between', a, lo: lo.val, hi: hi.val, not };
    }
    if (not) throw new SqlError('Expected IN, LIKE or BETWEEN after NOT.');
    if (this.take('IS')) { const n = this.take('NOT'); this.need('NULL', 'NULL after IS'); return { t: 'null', a, not: n }; }
    if (this.c.t === 'op' && ['=', '<>', '!=', '<', '>', '<=', '>='].includes(this.c.v)) {
      const op = this.c.v; this.i++;
      const b = this.operand(table);
      return { t: 'cmp', a, op, b };
    }
    throw new SqlError(`Expected a comparison (=, <, IN, LIKE, IS NULL…) ${this.c.t === 'eof' ? 'but the query ended' : `but found “${this.c.v}”`}`);
  }

  operand(table: string): Operand {
    const c = this.c;
    if (c.t === 'str') { this.i++; return { val: this.literal(c.v) }; }
    if (c.t === 'num') { this.i++; return { val: B.num(c.v) }; }
    if (c.t === 'op' && c.v === '-' ) { this.i++; const n = this.c; if (n.t !== 'num') throw new SqlError('“-” only works in front of a number.'); this.i++; return { val: B.num('-' + n.v) }; }
    if (c.t === 'word') {
      if (c.up === 'NULL') { this.i++; return { val: B.nul() }; }
      if (c.up === 'TRUE' || c.up === 'FALSE') { this.i++; return { val: B.bool(c.up === 'TRUE') }; }
      if ((c.up === 'DATE' || c.up === 'TIMESTAMP') && this.ts[this.i + 1]?.t === 'str') { this.i++; const s = this.c.v; this.i++; return { val: this.date(s) }; }
      if (this.ts[this.i + 1]?.v === '(') {
        if (!AGGS.has(c.up)) throw new SqlError(`The function ${c.v}() isn't supported — only COUNT, SUM, AVG, MIN and MAX.`);
        this.i += 2;
        const distinct = this.take('DISTINCT');
        const arg = this.take('*') ? '*' : this.col(this.name(), table);
        this.need(')', '“)”');
        return { agg: { fn: c.up as Agg['fn'], arg, distinct } };
      }
    }
    if (c.t === 'word' || c.t === 'id') return { col: this.col(this.name(), table) };
    throw new SqlError(`Expected a column or value, found “${c.v || 'end of query'}”`);
  }

  literal(s: string): BVal {
    if (this.opts.dates && /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(s)) return this.date(s);
    return B.str(s);
  }

  date(s: string): BVal {
    const t = s.trim();
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(t) ? t + 'T00:00:00Z' : /[Z+-]\d{0,2}:?\d{0,2}$/.test(t.slice(10)) ? t.replace(' ', 'T') : t.replace(' ', 'T') + 'Z';
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) throw new SqlError(`“${s}” isn't a date I can read.`);
    this.dateStrings.push(s);
    return { k: 'date', ms };
  }
}

class JoinError extends SqlError {
  constructor(readonly table: string) { super('JOIN'); }
}

// ── SQL AST → Mongo ────────────────────────────────────────────────────────

const OPMAP: Record<string, string> = { '<>': '$ne', '!=': '$ne', '<': '$lt', '>': '$gt', '<=': '$lte', '>=': '$gte', '=': '$eq' };
const NEG: Record<string, string> = { '=': '<>', '<>': '=', '!=': '=', '<': '>=', '>=': '<', '>': '<=', '<=': '>' };
const FLIP: Record<string, string> = { '<': '>', '>': '<', '<=': '>=', '>=': '<=', '=': '=', '<>': '<>', '!=': '!=' };

function likeToRegex(p: string, ci: boolean): BVal {
  let re = '';
  for (const ch of p) re += ch === '%' ? '.*' : ch === '_' ? '.' : ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  if (re.startsWith('.*')) re = re.slice(2); else re = '^' + re;
  if (re.endsWith('.*')) re = re.slice(0, -2); else re += '$';
  return B.regex(re, ci ? 'i' : '');
}

const isOpObj = (v: BVal) => v.k === 'obj' && v.entries.length > 0 && v.entries.every(e => e[0].startsWith('$'));

/** names: how operands map to field names (HAVING uses accumulator names). */
function toFilter(e: Expr, name: (o: Operand) => string): BVal {
  const f = (k: string, v: BVal): BVal => B.obj([[k, v]]);
  switch (e.t) {
    case 'cmp': {
      let { a, b, op } = e;
      if ('val' in a && !('val' in b)) { [a, b] = [b, a]; op = FLIP[op]; }
      if ('val' in a) throw new SqlError('Comparing two constants isn\'t useful here.');
      if (!('val' in b)) return f('$expr', f(OPMAP[op], B.arr([B.str('$' + name(a)), B.str('$' + name(b))])));
      return op === '=' ? f(name(a), b.val) : f(name(a), f(OPMAP[op], b.val));
    }
    case 'in': return f(name(e.a), f(e.not ? '$nin' : '$in', B.arr(e.vals)));
    case 'like': { const re = likeToRegex(e.pattern, e.ci); return f(name(e.a), e.not ? f('$not', re) : re); }
    case 'null': return f(name(e.a), e.not ? f('$ne', B.nul()) : B.nul());
    case 'between': { const r = B.obj([['$gte', e.lo], ['$lte', e.hi]]); return f(name(e.a), e.not ? f('$not', r) : r); }
    case 'not': {
      const x = e.e;
      if (x.t === 'cmp' && NEG[x.op]) return toFilter({ ...x, op: NEG[x.op] }, name);
      if (x.t === 'in' || x.t === 'like' || x.t === 'null' || x.t === 'between') return toFilter({ ...x, not: !x.not }, name);
      if (x.t === 'not') return toFilter(x.e, name);
      return f('$nor', B.arr([toFilter(x, name)]));
    }
    case 'or': return f('$or', B.arr(e.items.flatMap(i => { const r = toFilter(i, name); const or = getKey(r, '$or'); return or?.k === 'arr' && r.k === 'obj' && r.entries.length === 1 ? or.items : [r]; })));
    case 'and': {
      const parts = e.items.map(i => toFilter(i, name));
      const merged: [string, BVal][] = [];
      for (const p of parts) {
        if (p.k !== 'obj') return f('$and', B.arr(parts));
        for (const [k, v] of p.entries) {
          const ex = merged.find(m => m[0] === k);
          if (!ex) { merged.push([k, v]); continue; }
          // Merge { total: {$gte} } and { total: {$lte} } when the operators don't clash.
          if (!k.startsWith('$') && isOpObj(ex[1]) && isOpObj(v) && ex[1].k === 'obj' && v.k === 'obj' && !v.entries.some(x => getKey(ex[1], x[0]))) {
            ex[1] = B.obj([...ex[1].entries, ...v.entries]);
            continue;
          }
          return f('$and', B.arr(parts));
        }
      }
      return B.obj(merged);
    }
  }
}

const safe = (s: string) => s.replace(/\./g, '_');
const aggName = (a: Agg) => a.fn === 'COUNT' && a.arg === '*' ? 'count' : `${a.fn.toLowerCase()}${a.distinct ? '_distinct' : ''}_${safe(a.arg)}`;
const aggKey = (a: Agg) => `${a.fn}|${a.distinct}|${a.arg}`;

function accumulator(a: Agg): BVal {
  const fld = B.str('$' + a.arg);
  if (a.distinct) {
    if (a.fn !== 'COUNT') throw new SqlError(`${a.fn}(DISTINCT …) isn't supported — only COUNT(DISTINCT …).`);
    return B.obj([['$addToSet', fld]]);
  }
  switch (a.fn) {
    case 'COUNT':
      return a.arg === '*' ? B.obj([['$sum', B.num(1)]])
        : B.obj([['$sum', B.obj([['$cond', B.arr([B.obj([['$ne', B.arr([fld, B.nul()])]]), B.num(1), B.num(0)])]])]]);
    case 'SUM': return B.obj([['$sum', fld]]);
    case 'AVG': return B.obj([['$avg', fld]]);
    case 'MIN': return B.obj([['$min', fld]]);
    case 'MAX': return B.obj([['$max', fld]]);
  }
}

export type Plan =
  | { kind: 'find'; coll: string; filter: BVal; projection?: BVal; sort?: BVal; skip?: number; limit?: number }
  | { kind: 'count'; coll: string; filter: BVal }
  | { kind: 'distinct'; coll: string; field: string; filter: BVal }
  | { kind: 'aggregate'; coll: string; stages: BVal[] }
  | { kind: 'update'; coll: string; filter: BVal; set: BVal }
  | { kind: 'delete'; coll: string; filter: BVal };

export interface Options { dates: boolean }

export interface Translation { plan: Plan; shell: string; java: string; notes: string[] }

const whereFilter = (e?: Expr) => e ? toFilter(e, o => {
  if ('col' in o) return o.col;
  throw new SqlError('Aggregates (COUNT, SUM…) can\'t be used in WHERE — use HAVING.');
}) : B.obj([]);

function planSelect(s: Select, notes: string[]): Plan {
  const filter = whereFilter(s.where);
  const aggs = s.items.filter((i): i is Item & { kind: 'agg' } => i.kind === 'agg');
  const cols = s.items.filter((i): i is Item & { kind: 'col' } => i.kind === 'col');
  const star = s.items.some(i => i.kind === 'star');
  if (s.distinct && star) throw new SqlError('SELECT DISTINCT * isn\'t supported — name the columns.');
  // distinct() can't sort or limit, so those need a group.
  const grouped = s.groupBy.length > 0 || aggs.length > 0 || (s.distinct && (cols.length > 1 || s.orderBy.length > 0 || s.limit !== undefined || !!s.offset));

  if (!grouped) {
    if (s.distinct) {
      notes.push('distinct() returns a plain list of values.');
      return { kind: 'distinct', coll: s.table, field: cols[0].col, filter };
    }
    const renamed = cols.some(c => c.alias && c.alias !== c.col);
    const sort = s.orderBy.length ? B.obj(s.orderBy.map(o => {
      if (!('col' in o.ref)) throw new SqlError('ORDER BY must name a column here.');
      const col = o.ref.col;
      const byAlias = cols.find(c => c.alias === col);
      return [byAlias ? byAlias.col : col, B.num(o.dir)] as [string, BVal];
    })) : undefined;
    if (!renamed) {
      const projection = star || !cols.length ? undefined : B.obj([
        ...cols.map(c => [c.col, B.num(1)] as [string, BVal]),
        ...(cols.some(c => c.col === '_id') ? [] : [['_id', B.num(0)] as [string, BVal]]),
      ]);
      return { kind: 'find', coll: s.table, filter, projection, sort, skip: s.offset, limit: s.limit };
    }
    const stages: BVal[] = [];
    if (s.where) stages.push(B.obj([['$match', filter]]));
    if (sort) stages.push(B.obj([['$sort', sort]]));
    if (s.offset) stages.push(B.obj([['$skip', B.num(s.offset)]]));
    if (s.limit !== undefined) stages.push(B.obj([['$limit', B.num(s.limit)]]));
    stages.push(B.obj([['$project', B.obj([
      ...(cols.some(c => c.col === '_id') ? [] : [['_id', B.num(0)] as [string, BVal]]),
      ...cols.map(c => [safe(c.alias ?? c.col), c.alias ? B.str('$' + c.col) : B.num(1)] as [string, BVal]),
    ])]]));
    notes.push('Column aliases need aggregate() with $project, because find() can\'t rename fields.');
    return { kind: 'aggregate', coll: s.table, stages };
  }

  if (star) throw new SqlError('SELECT * can\'t be combined with GROUP BY or aggregates.');
  const groupCols = s.groupBy.length ? s.groupBy : s.distinct ? cols.map(c => c.col) : [];
  for (const c of cols) if (!groupCols.includes(c.col)) throw new SqlError(`${c.col} is selected but isn't in GROUP BY (or inside COUNT/SUM/…).`);
  // Only COUNT(*), no grouping, no HAVING → countDocuments.
  if (!groupCols.length && aggs.length === 1 && aggs[0].agg.fn === 'COUNT' && aggs[0].agg.arg === '*' && !s.having && !cols.length) {
    return { kind: 'count', coll: s.table, filter };
  }
  const accs = new Map<string, { name: string; agg: Agg }>();
  for (const a of aggs) if (!accs.has(aggKey(a.agg))) accs.set(aggKey(a.agg), { name: safe(a.alias ?? aggName(a.agg)), agg: a.agg });
  const addAgg = (a: Agg) => { const k = aggKey(a); if (!accs.has(k)) accs.set(k, { name: aggName(a), agg: a }); return accs.get(k)!.name; };
  const single = groupCols.length === 1;
  const colOut = (c: string) => safe(cols.find(x => x.col === c)?.alias ?? c);
  // Field names after the $group stage (before $project).
  const nameAfterGroup = (o: Operand): string => {
    if ('agg' in o) return addAgg(o.agg);
    if ('col' in o) {
      const al = [...accs.values()].find(x => x.name === o.col);
      if (al) return al.name;
      if (groupCols.includes(o.col)) return single ? '_id' : `_id.${safe(o.col)}`;
      const ac = cols.find(x => x.alias === o.col);
      if (ac) return single ? '_id' : `_id.${safe(ac.col)}`;
      throw new SqlError(`${o.col} isn't a grouped column or an aggregate.`);
    }
    return '?';
  };
  const having = s.having ? toFilter(s.having, nameAfterGroup) : undefined;
  // A total that is only sorted by isn't in the result, so that sort has to come before $project.
  const early = s.orderBy.some(o => 'agg' in o.ref && !aggs.some(x => aggKey(x.agg) === aggKey((o.ref as { agg: Agg }).agg)));
  const sortAfter = s.orderBy.map(o => {
    if (early) return [nameAfterGroup(o.ref), o.dir] as const;
    if ('agg' in o.ref) return [accs.get(aggKey(o.ref.agg))?.name ?? addAgg(o.ref.agg), o.dir] as const;
    if ('col' in o.ref) {
      const c = o.ref.col;
      const al = [...accs.values()].find(x => x.name === safe(c));
      if (al) return [al.name, o.dir] as const;
      const byAlias = cols.find(x => x.alias === c);
      const gc = byAlias ? byAlias.col : c;
      if (!groupCols.includes(gc)) throw new SqlError(`ORDER BY ${c}: only grouped columns or aggregates can be sorted after GROUP BY.`);
      return [colOut(gc), o.dir] as const;
    }
    return ['?', o.dir] as const;
  });
  const groupId: BVal = !groupCols.length ? B.nul() : single ? B.str('$' + groupCols[0]) : B.obj(groupCols.map(c => [safe(c), B.str('$' + c)]));
  const stages: BVal[] = [];
  if (s.where) stages.push(B.obj([['$match', filter]]));
  stages.push(B.obj([['$group', B.obj([['_id', groupId], ...[...accs.values()].map(a => [a.name, accumulator(a.agg)] as [string, BVal])])]]));
  // COUNT(DISTINCT) is a list until it is counted, and that must happen before it is compared or sorted.
  const sets = [...accs.values()].filter(a => a.agg.distinct);
  const size = (n: string) => B.obj([['$size', B.obj([['$setDifference', B.arr([B.str('$' + n), B.arr([B.nul()])])]])]]);
  const counted = sets.length > 0 && (!!having || early);
  if (counted) stages.push(B.obj([['$set', B.obj(sets.map(a => [a.name, size(a.name)]))]]));
  if (having) stages.push(B.obj([['$match', having]]));
  const order = () => {
    if (sortAfter.length) stages.push(B.obj([['$sort', B.obj(sortAfter.map(([k, d]) => [k, B.num(d)]))]]));
    if (s.offset) stages.push(B.obj([['$skip', B.num(s.offset)]]));
    if (s.limit !== undefined) stages.push(B.obj([['$limit', B.num(s.limit)]]));
  };
  if (early) order();
  const proj: [string, BVal][] = [['_id', B.num(0)]];
  for (const c of groupCols) proj.push([colOut(c), B.str(single ? '$_id' : `$_id.${safe(c)}`)]);
  // Only what was selected: totals used just in HAVING or ORDER BY are left out.
  for (const x of aggs) {
    const from = accs.get(aggKey(x.agg))!.name, as = safe(x.alias ?? aggName(x.agg));
    proj.push([as, x.agg.distinct && !counted ? size(from) : as === from ? B.num(1) : B.str('$' + from)]);
  }
  stages.push(B.obj([['$project', B.obj(proj)]]));
  if (!early) order();
  if (aggs.some(a => a.agg.fn === 'AVG')) notes.push('$avg ignores missing and non-numeric values, like SQL AVG ignores NULL.');
  return { kind: 'aggregate', coll: s.table, stages };
}

// ── Printing ───────────────────────────────────────────────────────────────

const collRef = (c: string) => /^[A-Za-z_$][\w$]*$/.test(c) ? `db.${c}` : `db.getCollection(${JSON.stringify(c)})`;
const sh = (v: BVal) => write(v, 'shell');
const empty = (v: BVal) => v.k === 'obj' && !v.entries.length;

export function printShell(p: Plan): string {
  const c = collRef(p.coll);
  switch (p.kind) {
    case 'find': {
      const args = [sh(p.filter), ...(p.projection ? [sh(p.projection)] : [])];
      return `${c}.find(${args.join(', ')})` + (p.sort ? `.sort(${sh(p.sort)})` : '') + (p.skip ? `.skip(${p.skip})` : '') + (p.limit !== undefined ? `.limit(${p.limit})` : '');
    }
    case 'count': return `${c}.countDocuments(${sh(p.filter)})`;
    case 'distinct': return `${c}.distinct(${JSON.stringify(p.field)}${empty(p.filter) ? '' : ', ' + sh(p.filter)})`;
    case 'aggregate': return `${c}.aggregate(${sh(B.arr(p.stages))})`;
    case 'update': return `${c}.updateMany(${sh(p.filter)}, ${sh(p.set)})`;
    case 'delete': return `${c}.deleteMany(${sh(p.filter)})`;
  }
}

// Java driver (com.mongodb.client.model.*)

const jstr = (s: string) => JSON.stringify(s);
function jval(v: BVal): string {
  switch (v.k) {
    case 'str': return jstr(v.v);
    case 'num': case 'int': case 'double': case 'long': {
      if (/^-?\d+$/.test(v.raw)) return Math.abs(Number(v.raw)) > 2147483647 ? v.raw + 'L' : v.raw;
      return String(Number(v.raw));
    }
    case 'bool': return String(v.v);
    case 'null': return 'null';
    case 'date': return `Date.from(Instant.parse(${jstr(new Date(v.ms).toISOString())}))`;
    case 'oid': return `new ObjectId(${jstr(v.hex)})`;
    case 'regex': return `Pattern.compile(${jstr(v.pattern)}${v.flags.includes('i') ? ', Pattern.CASE_INSENSITIVE' : ''})`;
    default: return `Document.parse(${jstr(write(v, 'relaxed', 2, 100000))})`;
  }
}

const JOPS: Record<string, string> = { $eq: 'eq', $ne: 'ne', $gt: 'gt', $gte: 'gte', $lt: 'lt', $lte: 'lte' };

function jfilter(f: BVal, pad = ''): string {
  if (f.k !== 'obj') return jval(f);
  if (!f.entries.length) return 'new Document()';
  const parts = f.entries.flatMap(([k, v]) => jfield(k, v));
  return parts.length === 1 ? parts[0] : wrapCall('Filters.and', parts, pad);
}

/** name(a, b, c) — one argument per line when it gets long and a pad is given. */
function wrapCall(name: string, parts: string[], pad: string): string {
  const one = `${name}(${parts.join(', ')})`;
  return !pad || one.length <= 90 ? one : `${name}(\n${parts.map(p => pad + '    ' + p).join(',\n')}\n${pad})`;
}

/** One field's conditions; several operators on a field come back as separate parts. */
function jfield(k: string, v: BVal): string[] {
  if ((k === '$and' || k === '$or' || k === '$nor') && v.k === 'arr') return [`Filters.${k.slice(1)}(${v.items.map(x => jfilter(x)).join(', ')})`];
  if (k === '$expr') return [`Filters.expr(${jval(v)})`];
  if (v.k === 'regex') return [`Filters.regex(${jstr(k)}, ${jstr(v.pattern)}${v.flags ? `, ${jstr(v.flags)}` : ''})`];
  if (!isOpObj(v) || v.k !== 'obj') return [`Filters.eq(${jstr(k)}, ${jval(v)})`];
  return v.entries.map(([op, x]) => {
    if (JOPS[op]) return `Filters.${JOPS[op]}(${jstr(k)}, ${jval(x)})`;
    if ((op === '$in' || op === '$nin') && x.k === 'arr') return `Filters.${op.slice(1)}(${jstr(k)}, ${x.items.map(jval).join(', ')})`;
    if (op === '$not') { const inner = jfield(k, x); return `Filters.not(${inner.length === 1 ? inner[0] : `Filters.and(${inner.join(', ')})`})`; }
    return `Filters.eq(${jstr(k)}, Document.parse(${jstr(write(B.obj([[op, x]]), 'relaxed', 2, 100000))}))`;
  });
}

function jsort(s: BVal): string {
  if (s.k !== 'obj') return '';
  const parts = s.entries.map(([k, d]) => `Sorts.${d.k === 'num' && Number(d.raw) < 0 ? 'descending' : 'ascending'}(${jstr(k)})`);
  return parts.length === 1 ? parts[0] : `Sorts.orderBy(${parts.join(', ')})`;
}

function jproject(p: BVal, pad = ''): string {
  if (p.k !== 'obj') return '';
  const inc = p.entries.filter(([k, v]) => k !== '_id' && v.k === 'num' && v.raw === '1').map(e => jstr(e[0]));
  const calc = p.entries.filter(([, v]) => v.k !== 'num').map(([k, v]) => `Projections.computed(${jstr(k)}, ${jval(v)})`);
  const parts = [...(getKey(p, '_id')?.k === 'num' && (getKey(p, '_id') as { raw: string }).raw === '0' ? ['Projections.excludeId()'] : []), ...(inc.length ? [`Projections.include(${inc.join(', ')})`] : []), ...calc];
  return parts.length === 1 ? parts[0] : wrapCall('Projections.fields', parts, pad);
}

const JACC: Record<string, string> = { $sum: 'sum', $avg: 'avg', $min: 'min', $max: 'max', $addToSet: 'addToSet', $push: 'push', $first: 'first', $last: 'last' };

function jstage(st: BVal): string {
  if (st.k !== 'obj' || st.entries.length !== 1) return jval(st);
  const [name, v] = st.entries[0];
  switch (name) {
    case '$match': return `Aggregates.match(${jfilter(v, '    ')})`;
    case '$sort': return `Aggregates.sort(${jsort(v)})`;
    case '$skip': return `Aggregates.skip(${jval(v)})`;
    case '$limit': return `Aggregates.limit(${jval(v)})`;
    case '$project': return `Aggregates.project(${jproject(v, '    ')})`;
    case '$group': {
      if (v.k !== 'obj') break;
      const id = getKey(v, '_id')!;
      const idJ = id.k === 'null' ? 'null' : id.k === 'str' ? jstr(id.v) : `new Document()${id.k === 'obj' ? id.entries.map(([k, x]) => `.append(${jstr(k)}, ${jval(x)})`).join('') : ''}`;
      const accs = v.entries.filter(e => e[0] !== '_id').map(([n, a]) => {
        const [op, arg] = a.k === 'obj' ? a.entries[0] : ['', a];
        return JACC[op] ? `Accumulators.${JACC[op]}(${jstr(n)}, ${jval(arg)})` : `new BsonField(${jstr(n)}, ${jval(a)})`;
      });
      return `Aggregates.group(${[idJ, ...accs].join(',\n        ')})`;
    }
  }
  return `Document.parse(${jstr(write(st, 'relaxed', 2, 100000))})`;
}

export function printJava(p: Plan): string {
  const head = `// import com.mongodb.client.model.*; import org.bson.Document;\nMongoCollection<Document> ${safeJava(p.coll)} = database.getCollection(${jstr(p.coll)});\n\n`;
  const c = safeJava(p.coll);
  switch (p.kind) {
    case 'find': {
      let s = `${c}.find(${jfilter(p.filter, '')})`;
      if (p.projection) s += `\n    .projection(${jproject(p.projection)})`;
      if (p.sort) s += `\n    .sort(${jsort(p.sort)})`;
      if (p.skip) s += `\n    .skip(${p.skip})`;
      if (p.limit !== undefined) s += `\n    .limit(${p.limit})`;
      return head + s + ';';
    }
    case 'count': return head + `long count = ${c}.countDocuments(${jfilter(p.filter)});`;
    case 'distinct': return head + `${c}.distinct(${jstr(p.field)}, ${jfilter(p.filter)}, Object.class);`;
    case 'aggregate': return head + `${c}.aggregate(List.of(\n    ${p.stages.map(jstage).join(',\n    ')}\n));`;
    case 'update': {
      const set = p.set.k === 'obj' ? getKey(p.set, '$set') : undefined;
      const ups = set?.k === 'obj' ? set.entries.map(([k, v]) => `Updates.set(${jstr(k)}, ${jval(v)})`) : [];
      return head + `${c}.updateMany(${jfilter(p.filter)}, ${ups.length === 1 ? ups[0] : `Updates.combine(${ups.join(', ')})`});`;
    }
    case 'delete': return head + `${c}.deleteMany(${jfilter(p.filter)});`;
  }
}

function safeJava(name: string) {
  const n = name.replace(/[^A-Za-z0-9_$]/g, '_').replace(/^(\d)/, '_$1');
  return n ? n[0].toLowerCase() + n.slice(1) : 'collection';
}

// ── Entry point ────────────────────────────────────────────────────────────

export function translate(sql: string, opts: Options = { dates: true }): Translation {
  if (!sql.trim()) throw new SqlError('Type or paste a SQL query.');
  const p = new P(lex(sql), opts);
  const notes: string[] = [];
  let stmt;
  try {
    stmt = p.statement();
  } catch (e) {
    if (e instanceof JoinError) {
      throw new SqlError(`JOINs don't translate directly. In MongoDB, use $lookup inside aggregate(), for example:\n\ndb.${e.table}.aggregate([\n  { $lookup: { from: "<other collection>", localField: "<field in ${e.table}>", foreignField: "_id", as: "joined" } },\n  { $unwind: "$joined" }\n])\n\nOften the better fix is to embed the related data in the document instead.`);
    }
    throw e;
  }
  let plan: Plan;
  if (stmt.type === 'select') plan = planSelect(stmt, notes);
  else {
    const filter = whereFilter(stmt.where);
    if (!stmt.where) notes.push(`No WHERE: this ${stmt.type === 'delete' ? 'deletes' : 'updates'} EVERY document in ${stmt.table}.`);
    plan = stmt.type === 'delete' ? { kind: 'delete', coll: stmt.table, filter } : { kind: 'update', coll: stmt.table, filter, set: B.obj([['$set', B.obj(stmt.set)]]) };
  }
  if (p.dateStrings.length) notes.push(`Date-like text (${[...new Set(p.dateStrings)].slice(0, 3).map(s => `'${s}'`).join(', ')}) became ISODate(…), in UTC. Switch off “Dates as ISODate” if those fields are stored as strings.`);
  if (/\bLIKE\b/i.test(sql)) notes.push('LIKE became a regex. It is case-sensitive; use ILIKE for case-insensitive. Patterns starting with % can\'t use an index.');
  if (/"[^"]*"/.test(sql)) notes.push('"double-quoted" words are read as column names (standard SQL). Use single quotes for text.');
  if (/\bNULL\b/i.test(sql)) notes.push('In MongoDB, { field: null } also matches documents where the field is missing.');
  return { plan, shell: printShell(plan), java: printJava(plan), notes };
}

export const SQL_SAMPLE = `SELECT store, COUNT(*) AS orders, SUM(total) AS revenue
FROM orders
WHERE status IN ('CONFIRMED', 'SHIPPED')
  AND orderDate >= '2026-12-01'
  AND customer_email LIKE '%@example.com'
GROUP BY store
HAVING COUNT(*) > 2
ORDER BY revenue DESC
LIMIT 10`;
