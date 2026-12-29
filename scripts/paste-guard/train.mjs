#!/usr/bin/env node
/**
 * Trains the Paste Guard "does this token look machine-random?" network with brain.js and writes
 * src/app/components/tools/notepad/guard/secret-net.generated.ts (weights compiled to a plain JS
 * function via brain.js toFunction(), so the app needs neither brain.js nor gpu.js at runtime).
 *
 *   cd scripts/paste-guard && npm install && npm run train      (Node ≥ 22.18 — imports .ts directly)
 *
 * Training data is synthetic and generated here: random keys/tokens/passwords vs. human-made
 * identifiers, paths, hashes, UUIDs, versions and dates. Nothing real is used. The seed is fixed,
 * so a re-run gives the same samples.
 */
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import brain from 'brain.js';
import { tokenFeatures, FEATURE_COUNT } from '../../src/app/components/tools/notepad/guard/features.ts';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, '../../src/app/components/tools/notepad/guard/secret-net.generated.ts');

// ── Seeded RNG (mulberry32) ────────────────────────────────────────────────
let seed = 0x5eed1e;
const rand = () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (a, b) => a + Math.floor(rand() * (b - a + 1));
const pick = arr => arr[Math.floor(rand() * arr.length)];
const randStr = (chars, len) => Array.from({ length: len }, () => pick(chars)).join('');

const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const UPPER = LOWER.toUpperCase();
const DIGITS = '0123456789';
const B62 = LOWER + UPPER + DIGITS;
const B64 = B62 + '+/';
const B64URL = B62 + '-_';
const HEX = '0123456789abcdef';
const PW_SYMBOLS = '!@#$%^&*?-_+=';

const WORDS = (
  'order customer product price store delivery ship return payment refund invoice amount total tax gst user account ' +
  'profile service api client server request response handler controller manager config settings default value ' +
  'error message status code result data list item index count size length name first last email phone address ' +
  'city state country zip date time start end created updated deleted active enabled visible hidden loading ' +
  'button input form field label title header footer sidebar panel modal dialog table row column cell page view ' +
  'component module provider factory builder helper util test spec mock fixture sample example demo report export ' +
  'import upload download file path folder image photo video audio text json xml csv yaml cache session token ' +
  'auth login logout password reset verify confirm cancel submit save load fetch update delete create read write ' +
  'property loyalty points member tier offer coupon discount promo channel partner inventory availability night ' +
  'adult child extra bed breakfast meal plan policy terms night audit folio ledger cashier shift desk front office ' +
  'housekeeping maintenance task ticket issue bug feature release deploy build pipeline stage prod staging local ' +
  'debug trace info warn log event queue topic consumer producer worker job schedule cron retry timeout limit ' +
  'notification email template sms push webhook callback redirect route path query param body header cookie ' +
  'browser mobile desktop tablet android ios web app version major minor patch beta alpha snapshot legacy new old'
).split(/\s+/).filter(Boolean);

const cap = w => w[0].toUpperCase() + w.slice(1);
const words = n => Array.from({ length: n }, () => pick(WORDS));

// ── Positives: machine-random strings ─────────────────────────────────────
function secret() {
  switch (int(0, 8)) {
    case 0: return randStr(B62, int(16, 64));
    case 1: { const s = randStr(B64, int(20, 84)); return s + '='.repeat(int(0, 2)); }
    case 2: return randStr(B64URL, int(20, 64));
    case 3: return randStr(UPPER + DIGITS, int(16, 40));
    case 4: return pick(['sk_', 'pk_', 'rk_', 'key-', 'tok_', 'live_', 'prod_', 'api_', 'sec_']) + randStr(B62, int(16, 48));
    case 5: { // human-chosen-but-strong passwords
      const len = int(12, 28);
      let s = randStr(B62 + PW_SYMBOLS, len);
      if (!/[^A-Za-z0-9]/.test(s)) s += pick(PW_SYMBOLS.split(''));
      return s;
    }
    case 6: return randStr(LOWER + DIGITS, int(20, 48));
    case 7: return randStr(B62, int(8, 20)) + '.' + randStr(B64URL, int(10, 40));
    default: return randStr(B62 + '-_', int(24, 72));
  }
}

// ── Negatives: human-made strings that are also long ──────────────────────
function benign() {
  switch (int(0, 15)) {
    case 0: { const w = words(int(2, 5)); return w[0] + w.slice(1).map(cap).join(''); }           // camelCase
    case 1: return words(int(2, 5)).join('_');                                                    // snake_case
    case 2: return words(int(2, 5)).join('-');                                                    // kebab-case
    case 3: return words(int(2, 5)).map(cap).join('');                                            // PascalCase
    case 4: return words(int(2, 5)).join('_').toUpperCase();                                      // CONSTANT_CASE
    case 5: return ['com', 'example', ...words(int(1, 3))].join('.');                               // dotted names
    case 6: return words(int(2, 4)).join('/') + pick(['', '/' + int(1, 99999), '.ts', '.json', '.html']); // paths
    case 7: return randStr(HEX, pick([7, 12, 32, 40, 64]));                                       // SHAs, hashes, trace ids
    case 8: { const h = () => randStr(HEX, 4); return `${h()}${h()}-${h()}-4${randStr(HEX, 3)}-${h()}-${h()}${h()}${h()}`; } // UUID
    case 9: return `20${int(20, 29)}-${String(int(1, 12)).padStart(2, '0')}-${String(int(1, 28)).padStart(2, '0')}T${String(int(0, 23)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}:00${pick(['Z', '+05:30', '.000Z'])}`;
    case 10: return `${int(0, 20)}.${int(0, 40)}.${int(0, 99)}${pick(['', '-beta.' + int(1, 9), '-rc.' + int(1, 5), '-SNAPSHOT'])}`;
    case 11: return String(int(1_600_000_000, 1_900_000_000)) + pick(['', String(int(100, 999))]);  // epoch
    case 12: { const w = words(int(2, 4)); return w.join(pick(['_', '-', ''])) + pick(['_v', '', '-', '_']) + int(1, 2030) + pick(['.xlsx', '.pdf', '.csv', '']); }
    case 13: return words(int(1, 3)).join('.') + '.' + pick(['shop.example.com', 'corp.internal', 'example.org']);
    default: return words(int(2, 5)).join('') + pick(['', String(int(1, 9999)), '.xlsx', '.pdf', '_v' + int(1, 9)]); // runtogetherwords
  }
}

// ── Build, train, evaluate ─────────────────────────────────────────────────
const N = 6000;
const data = [];
for (let i = 0; i < N; i++) {
  const pos = i % 2 === 0;
  let s = pos ? secret() : benign();
  if (s.length < 12) s = pos ? s + randStr(B62, 12 - s.length) : s + '_' + pick(WORDS);
  data.push({ s, input: tokenFeatures(s), output: [pos ? 1 : 0] });
}
for (let i = data.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [data[i], data[j]] = [data[j], data[i]]; }
const split = Math.floor(data.length * 0.8);
const train = data.slice(0, split), test = data.slice(split);

const net = new brain.NeuralNetwork({ hiddenLayers: [16, 8], activation: 'sigmoid' });
const stats = net.train(train.map(({ input, output }) => ({ input, output })), {
  iterations: 20000, errorThresh: 0.002, learningRate: 0.2, momentum: 0.1, log: false,
});

let tp = 0, fp = 0, tn = 0, fn = 0;
const misses = [];
for (const d of test) {
  const p = net.run(d.input)[0] >= 0.5;
  const y = d.output[0] === 1;
  if (p && y) tp++; else if (p && !y) { fp++; misses.push('FP ' + d.s); } else if (!p && !y) tn++; else { fn++; misses.push('FN ' + d.s); }
}
const r3 = x => Math.round(x * 1000) / 1000;
const metrics = {
  samples: data.length,
  accuracy: r3((tp + tn) / test.length),
  precision: r3(tp / Math.max(1, tp + fp)),
  recall: r3(tp / Math.max(1, tp + fn)),
};
console.log('training', stats, '\nheld-out', metrics);
console.log('sample misses:\n  ' + misses.slice(0, 12).join('\n  '));

const fn_ = net.toFunction().toString();
writeFileSync(OUT, `// GENERATED by scripts/paste-guard/train.mjs with brain.js — do not edit by hand.
// Re-train: cd scripts/paste-guard && npm install && npm run train
// @ts-nocheck
/* eslint-disable */

/** Held-out metrics on synthetic data at training time. */
export const SECRET_NET_INFO = ${JSON.stringify({ ...metrics, features: FEATURE_COUNT, hiddenLayers: [16, 8] })};

const net = ${fn_};

/** Probability (0–1) that a token's features look machine-random. */
export function secretNet(features: number[]): number {
  return net(features)[0];
}
`);
console.log('wrote', OUT);
