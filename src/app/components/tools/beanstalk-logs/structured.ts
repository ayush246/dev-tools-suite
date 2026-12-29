/**
 * App logs that carry structure: JSON lines (Serilog, Pino, Winston, .NET), NLog and the .NET console.
 * Pure functions, no DOM.
 */
import type { Entry, Level } from './parse';

type Json = Record<string, unknown>;

export function toLevel(w: string): Level {
  return /^(fatal|ftl|crit|critical|alert|emerg|emergency|severe|error|err!?|fail)$/i.test(w) ? 'error' : /^(warn|warning|wrn)$/i.test(w) ? 'warn'
    : /^(debug|dbug|dbg|trace|trce|verbose|vrb|silly|fine|finer|finest)$/i.test(w) ? 'debug' : 'info';
}

/** 2026-12-27 10:00:00.1234|ERROR|Shop.Orders|message (ASP.NET layouts put an event id before the level). */
const NLOG = /^\d{4}-\d\d-\d\d[T ][\d:.,]+Z?\|(?:\d*\|)?(TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\|([^|]*)\|([\s\S]*)$/i;
/** "fail: Shop.Orders[0]", with the message on the next line. */
export const DOTNET = /^(trce|dbug|info|warn|fail|crit): ([\w.`+]+)\[\d+\]/;

const LEVEL_KEYS = ['@l', 'level', 'lvl', 'severity', 'Level', 'LogLevel', 'log.level', 'levelname', 'loglevel'];
const TIME_KEYS = ['@t', 'time', 'timestamp', '@timestamp', 'Timestamp', 'ts', 'datetime'];
const TEXT_KEYS = ['@m', 'msg', 'message', 'Message', 'RenderedMessage'];
const TEMPLATE_KEYS = ['@mt', 'MessageTemplate'];
const ERROR_KEYS = ['@x', 'err', 'error', 'exception', 'Exception', 'stack', 'stack_trace'];

export function jsonOf(msg: string): Json | null {
  if (msg[0] !== '{') return null;
  try { return JSON.parse(msg) as Json; } catch { return null; }
}
function pick(o: Json, keys: string[]): unknown {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k];
  return undefined;
}
const str = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v));

export function jsonLevel(o: Json): Level {
  const v = pick(o, LEVEL_KEYS);
  // Pino and Bunyan use numbers: 50 = error, 40 = warn, 30 = info.
  if (typeof v === 'number') return v >= 50 ? 'error' : v >= 40 ? 'warn' : v >= 30 ? 'info' : 'debug';
  return typeof v === 'string' ? toLevel(v) : 'info';
}

export function jsonTime(o: Json): number | null {
  const v = pick(o, TIME_KEYS);
  if (typeof v === 'number') return v > 1e11 ? v : v > 1e9 ? v * 1000 : null;
  if (typeof v !== 'string') return null;
  // No time zone means the server's clock, which is UTC.
  const t = Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/.test(v) ? v : v.replace(' ', 'T') + 'Z');
  return Number.isNaN(t) ? null : t;
}

/** The level of a structured line, or null for plain text. */
export function structuredLevel(msg: string): Level | null {
  if (msg[0] === '{') {
    const o = jsonOf(msg);
    if (o) return jsonLevel(o);
    // Cut off in the log: read what is there.
    const m = msg.match(/"(?:@l|level|lvl|severity|LogLevel)"\s*:\s*"(\w+)"/i);
    return m ? toLevel(m[1]) : null;
  }
  const n = msg.match(NLOG) ?? msg.match(DOTNET);
  return n ? toLevel(n[1]) : null;
}

export interface Field { key: string; value: string }
export interface Structured {
  message: string;
  /** Serilog's message before the values are filled in: the same for every repeat. */
  template: string;
  /** Error message and stack trace. */
  error: string;
  fields: Field[];
}

const cache = new WeakMap<Entry, { s: Structured | null }>();
/** The parts of a structured app line, or null for plain text. */
export function structured(e: Entry): Structured | null {
  if (e.kind !== 'app' && e.kind !== 'other') return null;
  let c = cache.get(e);
  if (!c) cache.set(e, (c = { s: read(e.msg) }));
  return c.s;
}

function read(msg: string): Structured | null {
  let m = msg.match(NLOG);
  if (m) {
    const [first, ...rest] = m[3].split('\n');
    return { message: first.trim(), template: '', error: rest.join('\n'), fields: [{ key: 'logger', value: m[2] }] };
  }
  m = msg.match(DOTNET);
  if (m) {
    const [, first = '', ...rest] = msg.split('\n');
    return { message: first.trim() || m[2], template: '', error: rest.join('\n'), fields: [{ key: 'category', value: m[2] }] };
  }
  const o = jsonOf(msg);
  if (!o) return null;
  const props = (o['Properties'] && typeof o['Properties'] === 'object' ? o['Properties'] : {}) as Json;
  const template = str(pick(o, TEMPLATE_KEYS) ?? '');
  const text = pick(o, TEXT_KEYS);
  const err = pick(o, ERROR_KEYS);
  const eo = err && typeof err === 'object' ? (err as Json) : null;
  const errMsg = eo ? str(eo['message'] ?? '') : '';
  const error = eo ? str(eo['stack'] ?? eo['message'] ?? eo) : err === undefined ? '' : str(err);
  const message = text !== undefined ? str(text)
    : template.replace(/\{[@$]?(\w+)(?:[,:][^}]*)?\}/g, (all, k: string) => { const v = o[k] ?? props[k]; return v === undefined ? all : str(v); });

  const skip = new Set([...LEVEL_KEYS, ...TIME_KEYS, ...TEXT_KEYS, ...TEMPLATE_KEYS, ...(error ? ERROR_KEYS : []), 'v', 'Properties']);
  const fields: Field[] = [];
  const add = (prefix: string, x: Json, depth: number) => {
    for (const [k, v] of Object.entries(x)) {
      if (fields.length >= 60 || v === null || v === '' || (!depth && skip.has(k))) continue;
      if (typeof v === 'object' && !Array.isArray(v) && depth < 2) add(`${prefix}${k}.`, v as Json, depth + 1);
      else fields.push({ key: prefix + k, value: str(v).slice(0, 2000) });
    }
  };
  add('', o, 0);
  add('', props, 1);
  const parts = [message, errMsg || (error && !message ? error.split('\n', 1)[0] : '')].filter(Boolean);
  return { message: [...new Set(parts)].join(': '), template, error, fields };
}

const ID_NAME = /(?:^|[._-])(?:x-)?(?:request|req|correlation|trace|transaction|operation)[-_.]?id$|^@tr$/i;
const ID_TEXT = /\b(?:x-)?(?:request|correlation|trace|transaction)[-_ ]?id["']?\s*[=:]\s*["']?([\w:.-]{6,})/i;
/** The id that ties together everything the app wrote for one request, or ''. */
export function requestId(e: Entry): string {
  return structured(e)?.fields.find(f => ID_NAME.test(f.key) && f.value.length >= 6)?.value ?? e.raw.match(ID_TEXT)?.[1] ?? '';
}
