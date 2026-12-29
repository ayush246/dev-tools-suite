/** Explain aggregation pipelines and find() queries in plain language, and flag common slow patterns. */
import { type BVal, type Call, ParseError, getKey, parseCalls, parseShell, write, writeInline } from './bson';

export interface Step {
  /** "$match", "find", "sort", … */
  name: string;
  text: string;
  /** Plain-language explanation. */
  says: string;
  warnings: string[];
}

export interface Explained {
  kind: 'aggregate' | 'find' | 'filter';
  collection?: string;
  steps: Step[];
  /** Whole-query notes. */
  notes: string[];
  /** Re-printed, formatted query. */
  formatted: string;
}

const KNOWN = new Set([
  '$addFields', '$bucket', '$bucketAuto', '$changeStream', '$collStats', '$count', '$densify', '$documents', '$facet', '$fill',
  '$geoNear', '$graphLookup', '$group', '$indexStats', '$limit', '$lookup', '$match', '$merge', '$out', '$project', '$redact',
  '$replaceRoot', '$replaceWith', '$sample', '$search', '$searchMeta', '$set', '$setWindowFields', '$skip', '$sort', '$sortByCount',
  '$unionWith', '$unset', '$unwind', '$vectorSearch', '$listSessions', '$currentOp',
]);

// ── Values in plain words ──────────────────────────────────────────────────

function lit(v: BVal): string {
  const s = writeInline(v);
  return s.length > 60 ? s.slice(0, 57) + '…' : s;
}

const field = (v: BVal | undefined) => v?.k === 'str' ? (v.v.startsWith('$') ? v.v.slice(1) : v.v) : v ? lit(v) : '?';

const OPS: Record<string, string> = {
  $eq: 'is', $ne: 'is not', $gt: '>', $gte: '≥', $lt: '<', $lte: '≤', $in: 'is one of', $nin: 'is none of',
  $exists: 'exists', $type: 'has type', $size: 'has length', $all: 'contains all of', $elemMatch: 'has an item where', $mod: 'mod',
};

/** "status is 'CONFIRMED' and total ≥ 5000". */
export function describeFilter(f: BVal | undefined): string {
  if (!f || f.k !== 'obj') return f ? lit(f) : 'everything';
  if (!f.entries.length) return 'every document';
  const parts = f.entries.map(([k, v]) => {
    if (k === '$and' && v.k === 'arr') return v.items.map(describeFilter).join(' and ');
    if (k === '$or' && v.k === 'arr') return `(${v.items.map(describeFilter).join(' or ')})`;
    if (k === '$nor' && v.k === 'arr') return `none of (${v.items.map(describeFilter).join(', ')})`;
    if (k === '$expr') return `the expression ${lit(v)} is true`;
    if (k === '$text') return `text search for ${lit(getKey(v, '$search') ?? v)}`;
    if (k === '$where') return 'a JavaScript condition is true';
    return describeField(k, v);
  });
  return parts.join(' and ');
}

function describeField(k: string, v: BVal): string {
  if (v.k === 'regex') return `${k} matches ${lit(v)}`;
  if (v.k !== 'obj' || !v.entries.length || !v.entries[0][0].startsWith('$')) return v.k === 'null' ? `${k} is null or missing` : `${k} is ${lit(v)}`;
  return v.entries.map(([op, x]) => {
    if (op === '$regex') return `${k} matches /${x.k === 'str' ? x.v : lit(x)}/${optionsOf(v)}`;
    if (op === '$options') return '';
    if (op === '$not') return `not (${describeField(k, x)})`;
    if (op === '$exists') return `${k} ${x.k === 'bool' && !x.v ? 'is missing' : 'exists'}`;
    if (op === '$elemMatch') return `${k} has an item where ${describeFilter(x)}`;
    return `${k} ${OPS[op] ?? op} ${lit(x)}`;
  }).filter(Boolean).join(' and ');
}

const optionsOf = (v: BVal) => { const o = getKey(v, '$options'); return o?.k === 'str' ? o.v : ''; };

function describeSort(v: BVal | undefined): string {
  if (!v || v.k !== 'obj') return '?';
  return v.entries.map(([k, d]) => {
    const n = d.k === 'num' || d.k === 'int' ? Number(d.raw) : 1;
    if (d.k === 'obj') return `${k} (text score)`;
    return `${k} ${n < 0 ? '(highest / newest first)' : '(lowest / oldest first)'}`;
  }).join(', then ');
}

function describeProjection(v: BVal | undefined): string {
  if (!v || v.k !== 'obj') return '?';
  const inc: string[] = [], exc: string[] = [], calc: string[] = [];
  for (const [k, x] of v.entries) {
    if ((x.k === 'num' || x.k === 'int') && Number(x.raw) === 0 || x.k === 'bool' && !x.v) exc.push(k);
    else if ((x.k === 'num' || x.k === 'int') || x.k === 'bool') inc.push(k);
    else calc.push(k);
  }
  const out: string[] = [];
  if (inc.length) out.push(`keep only ${inc.join(', ')}`);
  if (calc.length) out.push(`compute ${calc.join(', ')}`);
  if (exc.length) out.push(`drop ${exc.join(', ')}`);
  return out.join('; ') || 'reshape documents';
}

const ACC: Record<string, string> = {
  $sum: 'sum of', $avg: 'average of', $min: 'smallest', $max: 'largest', $first: 'first', $last: 'last', $push: 'list of',
  $addToSet: 'distinct list of', $count: 'count', $stdDevPop: 'std dev of', $mergeObjects: 'merged',
};

function describeGroup(v: BVal): string {
  const id = getKey(v, '_id');
  let by: string;
  if (!id || id.k === 'null') by = 'Combine all documents into one result';
  else if (id.k === 'obj') by = `Group by ${id.entries.map(([k, x]) => k === field(x) ? k : `${k} (${field(x)})`).join(', ')}`;
  else by = `Group by ${field(id)}`;
  const accs = v.k === 'obj' ? v.entries.filter(e => e[0] !== '_id').map(([name, x]) => {
    if (x.k !== 'obj' || !x.entries.length) return name;
    const [op, arg] = x.entries[0];
    if (op === '$sum' && (arg.k === 'num' || arg.k === 'int') && Number(arg.raw) === 1) return `${name} = count`;
    return `${name} = ${ACC[op] ?? op} ${field(arg)}`;
  }) : [];
  return by + (accs.length ? `; compute ${accs.join(', ')}` : '');
}

function describeStage(name: string, v: BVal): string {
  switch (name) {
    case '$match': return `Keep only documents where ${describeFilter(v)}.`;
    case '$project': return `Reshape: ${describeProjection(v)}.`;
    case '$addFields': case '$set': return `Add or replace fields: ${v.k === 'obj' ? v.entries.map(e => e[0]).join(', ') : lit(v)}.`;
    case '$unset': return `Remove fields: ${v.k === 'arr' ? v.items.map(field).join(', ') : field(v)}.`;
    case '$group': return describeGroup(v) + '.';
    case '$sort': return `Sort by ${describeSort(v)}.`;
    case '$limit': return `Keep only the first ${lit(v)} documents.`;
    case '$skip': return `Skip the first ${lit(v)} documents.`;
    case '$count': return `Count the documents into a field called ${field(v)}.`;
    case '$sample': return `Pick ${lit(getKey(v, 'size') ?? v)} random documents.`;
    case '$unwind': {
      const p = v.k === 'str' ? v.v : getKey(v, 'path');
      const keep = getKey(v, 'preserveNullAndEmptyArrays');
      return `Make one document per item in ${field(typeof p === 'string' ? { k: 'str', v: p } : p)}` +
        (keep?.k === 'bool' && keep.v ? ' (documents with no items are kept).' : ' (documents with an empty or missing list are dropped).');
    }
    case '$lookup': {
      const from = field(getKey(v, 'from')), as = field(getKey(v, 'as'));
      const lf = getKey(v, 'localField'), ff = getKey(v, 'foreignField');
      if (lf && ff) return `Join ${from}: attach the ${from} documents whose ${field(ff)} equals this document's ${field(lf)}, as a list in ${as}.`;
      return `Join ${from} using a sub-pipeline, as a list in ${as}.`;
    }
    case '$graphLookup': return `Recursively follow links in ${field(getKey(v, 'from'))} into ${field(getKey(v, 'as'))}.`;
    case '$facet': return `Run ${v.k === 'obj' ? v.entries.length : '?'} sub-pipelines on the same input: ${v.k === 'obj' ? v.entries.map(e => e[0]).join(', ') : ''}.`;
    case '$replaceRoot': return `Replace each document with ${field(getKey(v, 'newRoot'))}.`;
    case '$replaceWith': return `Replace each document with ${field(v)}.`;
    case '$sortByCount': return `Group by ${field(v)}, count each group, biggest first.`;
    case '$bucket': case '$bucketAuto': return `Put documents into ranges of ${field(getKey(v, 'groupBy'))}.`;
    case '$out': return `Write the results into the collection ${field(v.k === 'obj' ? getKey(v, 'coll') : v)} (replacing it).`;
    case '$merge': return `Merge the results into the collection ${field(v.k === 'obj' ? getKey(v, 'into') : v)}.`;
    case '$unionWith': return `Append documents from ${field(v.k === 'obj' ? getKey(v, 'coll') : v)}.`;
    case '$geoNear': return 'Find documents near a point, nearest first.';
    case '$search': case '$searchMeta': case '$vectorSearch': return 'Atlas Search query.';
    case '$setWindowFields': return 'Compute running totals / rankings over a window of documents.';
    case '$densify': return 'Fill in missing values in a sequence.';
    case '$fill': return 'Fill null or missing field values.';
    case '$redact': return 'Hide parts of documents based on a condition.';
    default: return KNOWN.has(name) ? `${name} stage.` : `Unknown stage ${name} — check the spelling.`;
  }
}

// ── Warnings ───────────────────────────────────────────────────────────────

function filterWarnings(f: BVal | undefined): string[] {
  const w = new Set<string>();
  const walk = (v: BVal | undefined, key = '') => {
    if (!v) return;
    if (v.k === 'regex') {
      if (!v.pattern.startsWith('^')) w.add(`${key || 'A'} regex without ^ at the start can't use an index well — it scans every value.`);
      else if (v.flags.includes('i')) w.add(`Case-insensitive regex on ${key || 'a field'} can't use a normal index efficiently; consider a collation index or a lower-cased copy of the field.`);
    }
    if (v.k === 'obj') {
      const re = getKey(v, '$regex');
      if (re) walk(re.k === 'str' ? { k: 'regex', pattern: re.v, flags: optionsOf(v) } : re, key);
      for (const [k, x] of v.entries) {
        if (k === '$regex' || k === '$options') continue;
        if (k === '$where' || k === '$function') w.add(`${k} runs JavaScript for every document — very slow; rewrite with query operators or $expr.`);
        if (k === '$ne' || k === '$nin' || k === '$not') w.add(`${k} on ${key} matches most of the index, so it rarely speeds anything up.`);
        if (k === '$exists' && x.k === 'bool' && !x.v) w.add(`$exists: false on ${key} can't use an index efficiently (sparse indexes skip missing fields).`);
        if (k === '$expr') w.add('$expr can only use indexes for simple equality / range comparisons.');
        walk(x, k.startsWith('$') ? key : k);
      }
    }
    if (v.k === 'arr') v.items.forEach(i => walk(i, key));
  };
  walk(f);
  return [...w];
}

const num = (v: BVal | undefined) => v && 'raw' in v ? Number(v.raw) : NaN;

export function explainPipeline(stages: BVal[], collection?: string): Explained {
  const steps: Step[] = [];
  const notes: string[] = [];
  const names = stages.map(s => s.k === 'obj' && s.entries.length ? s.entries[0][0] : '?');
  stages.forEach((s, i) => {
    const warnings: string[] = [];
    if (s.k !== 'obj' || s.entries.length !== 1) {
      steps.push({ name: '?', text: lit(s), says: 'Each stage must be an object with exactly one key, like { $match: { … } }.', warnings: ['Invalid stage'] });
      return;
    }
    const [name, v] = s.entries[0];
    if (!KNOWN.has(name)) warnings.push(`“${name}” is not a stage MongoDB knows.`);
    if (name === '$match') {
      warnings.push(...filterWarnings(v));
      const before = names.slice(0, i);
      if (i > 0 && !before.every(n => n === '$match') && before.some(n => ['$group', '$unwind', '$project', '$addFields', '$set', '$lookup'].includes(n)))
        warnings.push('This $match comes after stages that change documents, so it can\'t use an index. If it filters on original fields, move it to the start.');
      if (i > 0 && names[i - 1] === '$match') warnings.push('Two $match stages in a row — they can be combined into one.');
    }
    if (name === '$lookup') {
      const ff = getKey(v, 'foreignField');
      warnings.push(ff ? `Make sure ${field(getKey(v, 'from'))}.${field(ff)} has an index, or every document triggers a collection scan.` : 'Sub-pipeline lookups run once per document; keep the inner $match index-friendly.');
    }
    if (name === '$unwind' && names.slice(i + 1).includes('$match') && !names.slice(0, i).includes('$match'))
      warnings.push('Filter before $unwind where you can — it multiplies the number of documents.');
    if (name === '$group' && !names.slice(0, i).some(n => n === '$match' || n === '$limit' || n === '$sample'))
      warnings.push('Groups the whole collection. Add a $match first if you only need part of it; large groups can hit the 100 MB memory limit (allowDiskUse).');
    if (name === '$sort') {
      const later = names.slice(i + 1);
      if (i > 0 && names.slice(0, i).some(n => n !== '$match')) warnings.push('A $sort after reshaping stages can\'t use an index and sorts in memory (100 MB limit).');
      if (!later.includes('$limit') && later[0] !== '$group') notes.push('Tip: a $sort followed immediately by $limit lets MongoDB keep only the top N in memory.');
    }
    if (name === '$skip' && num(v) > 10000) warnings.push(`Skipping ${num(v).toLocaleString()} documents still reads them all. Use range paging instead (e.g. _id > last seen _id).`);
    if (name === '$limit' && !names.slice(0, i).includes('$sort')) warnings.push('No $sort before $limit — which documents you get is not guaranteed.');
    if (name === '$facet') warnings.push('Each facet\'s output must fit in one 16 MB document, and facets can\'t use indexes.');
    if (name === '$out') warnings.push('$out replaces the whole target collection.');
    if (name === '$sample' && i > 0) notes.push('$sample is fastest as the first stage on a large collection.');
    if (name === '$project' && i < stages.length - 1 && names.slice(i + 1).length) {
      // nothing — common, but fine
    }
    steps.push({ name, text: lit(v), says: describeStage(name, v), warnings });
  });
  if (stages.length && names[0] !== '$match' && !['$geoNear', '$search', '$searchMeta', '$vectorSearch', '$sample', '$documents', '$collStats', '$indexStats', '$changeStream', '$currentOp', '$listSessions'].includes(names[0]) && !names.includes('$match'))
    notes.push('No $match: this reads every document in the collection.');
  return { kind: 'aggregate', collection, steps, notes: [...new Set(notes)], formatted: '' };
}

export function explainFind(filter: BVal | undefined, projection: BVal | undefined, chain: Call[], collection?: string): Explained {
  const steps: Step[] = [{ name: 'find', text: filter ? lit(filter) : '{}', says: `Find documents where ${describeFilter(filter)}.`, warnings: filterWarnings(filter) }];
  if (projection && projection.k === 'obj' && projection.entries.length)
    steps.push({ name: 'projection', text: lit(projection), says: `Return: ${describeProjection(projection)}.`, warnings: [] });
  const notes: string[] = [];
  for (const c of chain) {
    const a = c.args[0];
    switch (c.name) {
      case 'sort': steps.push({ name: 'sort', text: a ? lit(a) : '', says: `Sort by ${describeSort(a)}.`, warnings: [] }); break;
      case 'limit': steps.push({ name: 'limit', text: a ? lit(a) : '', says: `Return at most ${a ? lit(a) : '?'} documents.`, warnings: chain.some(x => x.name === 'sort') ? [] : ['No sort — which documents you get is not guaranteed.'] }); break;
      case 'skip': steps.push({ name: 'skip', text: a ? lit(a) : '', says: `Skip the first ${a ? lit(a) : '?'}.`, warnings: num(a) > 10000 ? ['Large skips read every skipped document; use range paging instead.'] : [] }); break;
      case 'count': case 'countDocuments': steps.push({ name: c.name, text: '', says: 'Count the matching documents.', warnings: [] }); break;
      case 'explain': notes.push('explain() shows the plan: look for IXSCAN (index used) vs COLLSCAN (full scan).'); break;
      case 'pretty': case 'toArray': break;
      default: steps.push({ name: c.name, text: c.args.map(lit).join(', '), says: `${c.name}(…)`, warnings: [] });
    }
  }
  if (!filter || filter.k === 'obj' && !filter.entries.length) notes.push('Empty filter: this reads every document in the collection.');
  return { kind: 'find', collection, steps, notes, formatted: '' };
}

const coll = (t: string) => /^[A-Za-z_$][\w$]*$/.test(t) ? t : `getCollection(${JSON.stringify(t)})`;

/** Accepts `db.c.aggregate([...])`, `db.c.find({...})…`, a bare `[stages]` or a bare `{filter}`. */
export function explain(text: string): Explained {
  const t = text.trim();
  if (/^db\s*\./.test(t)) {
    const r = parseCalls(t, { ejson: false });
    const e = explainInner(t);
    if (r) e.formatted = `db.${coll(r.target)}` + r.calls.map(c => `.${c.name}(${c.args.map(a => write(a, 'shell')).join(', ')})`).join('');
    return e;
  }
  const e = explainInner(t);
  e.formatted = parseShell(t, { ejson: false }).values.map(v => write(v, 'shell')).join('\n');
  return e;
}

function explainInner(text: string): Explained {
  const t = text.trim();
  if (/^db\s*\./.test(t)) {
    const r = parseCalls(t, { ejson: false });
    if (!r || !r.calls.length) throw new ParseError('Expected db.<collection>.aggregate(…) or .find(…)', 1, 1);
    const [first, ...chain] = r.calls;
    if (first.name === 'aggregate') {
      const st = first.args[0];
      if (!st || st.k !== 'arr') throw new ParseError('aggregate() expects a list of stages: aggregate([ … ])', 1, 1);
      return explainPipeline(st.items, r.target);
    }
    if (['find', 'findOne', 'countDocuments', 'count', 'deleteMany', 'deleteOne', 'updateMany', 'updateOne', 'distinct'].includes(first.name)) {
      const filterArg = first.name === 'distinct' ? first.args[1] : first.args[0];
      const e = explainFind(filterArg, first.name.startsWith('find') ? first.args[1] : undefined, chain, r.target);
      if (first.name !== 'find') e.steps[0].says = e.steps[0].says.replace('Find documents', { findOne: 'Find the first document', countDocuments: 'Count documents', count: 'Count documents', deleteMany: 'Delete ALL documents', deleteOne: 'Delete the first document', updateMany: 'Update ALL documents', updateOne: 'Update the first document', distinct: `List distinct values of ${first.args[0] ? lit(first.args[0]) : '?'} for documents` }[first.name]!);
      if (first.name === 'updateMany' || first.name === 'updateOne') e.steps.push({ name: 'update', text: first.args[1] ? lit(first.args[1]) : '', says: `Change: ${first.args[1] ? lit(first.args[1]) : '?'}.`, warnings: [] });
      if (first.name.startsWith('delete') || first.name.startsWith('update')) e.notes.unshift('This query changes data. Run the same filter with find() first to check what it matches.');
      return e;
    }
    throw new ParseError(`I can explain aggregate() and find() — not ${first.name}()`, 1, 1);
  }
  const { values } = parseShell(t, { ejson: false });
  const v = values[0];
  if (v.k === 'arr') return explainPipeline(v.items);
  if (v.k === 'obj' && v.entries.length === 1 && v.entries[0][0].startsWith('$') && KNOWN.has(v.entries[0][0])) return explainPipeline(values);
  if (v.k === 'obj') { const e = explainFind(v, undefined, []); e.kind = 'filter'; return e; }
  throw new ParseError('Paste an aggregation pipeline [ … ], a filter { … } or a db.collection.find/aggregate(…) call', 1, 1);
}

export const PIPELINE_SAMPLE = `db.orders.aggregate([
  { $unwind: "$addons" },
  { $match: { status: "CONFIRMED", "customer.email": /example\\.com$/i, orderDate: { $gte: ISODate("2026-12-01") } } },
  { $lookup: { from: "stores", localField: "storeId", foreignField: "_id", as: "store" } },
  { $group: { _id: "$storeId", orders: { $sum: 1 }, revenue: { $sum: "$total" }, avgItems: { $avg: "$quantity" } } },
  { $sort: { revenue: -1 } },
  { $limit: 10 }
])`;
