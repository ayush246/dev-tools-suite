/// <reference lib="webworker" />
/**
 * Notepad ML worker — keeps TensorFlow.js off the UI thread.
 *
 *  - embed:  Universal Sentence Encoder (lite) → 512-d vectors for semantic search / related notes.
 *  - detect: guesslang (the model VS Code uses) → programming-language scores for code blocks.
 *
 * Both models are served by this app from /models (copied in from the TF Hub / npm releases), so
 * no text and no request ever leaves for a third party. Each model loads on first use.
 */
import './worker-shim';
import * as tf from '@tensorflow/tfjs-core';
import '@tensorflow/tfjs-backend-cpu';
import '@tensorflow/tfjs-backend-webgl';
import { GraphModel, loadGraphModel } from '@tensorflow/tfjs-converter';
import { Tokenizer, Vocabulary } from './use-tokenizer';
import type { MlRequest, MlResponse } from './ml-protocol';

const USE_DIR = 'use-lite-1/';
const LANG_DIR = 'guesslang-1.0.23/';
/** guesslang reads at most this much; longer code is cut (VS Code does the same). */
const MAX_CODE = 20_000;

let base = '/models/';
let backendReady: Promise<string> | null = null;
let use: Promise<{ model: GraphModel; tokenizer: Tokenizer }> | null = null;
let lang: Promise<GraphModel> | null = null;

const post = (msg: MlResponse, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(msg, transfer);

function backend(): Promise<string> {
  return backendReady ??= (async () => {
    tf.env().set('IS_TEST', false);
    // WebGL needs OffscreenCanvas inside a worker; fall back to plain JS (CPU) where it's missing.
    if (typeof OffscreenCanvas !== 'undefined') {
      try {
        if (await tf.setBackend('webgl')) { await tf.ready(); return 'webgl'; }
      } catch { /* fall through */ }
    }
    await tf.setBackend('cpu');
    await tf.ready();
    return 'cpu';
  })();
}

function loadUse() {
  return use ??= (async () => {
    const b = await backend();
    post({ type: 'status', model: 'use', state: 'loading', progress: 0, backend: b });
    const [model, vocab] = await Promise.all([
      loadGraphModel(base + USE_DIR + 'model.json', {
        onProgress: p => post({ type: 'status', model: 'use', state: 'loading', progress: p, backend: b }),
      }),
      fetch(base + USE_DIR + 'vocab.json').then(r => {
        if (!r.ok) throw new Error(`vocab.json: HTTP ${r.status}`);
        return r.json() as Promise<Vocabulary>;
      }),
    ]);
    post({ type: 'status', model: 'use', state: 'ready', progress: 1, backend: b });
    return { model, tokenizer: new Tokenizer(vocab) };
  })().catch(err => { use = null; throw err; });
}

function loadLang() {
  return lang ??= (async () => {
    const b = await backend();
    post({ type: 'status', model: 'lang', state: 'loading', progress: 0, backend: b });
    const model = await loadGraphModel(base + LANG_DIR + 'model.json');
    post({ type: 'status', model: 'lang', state: 'ready', progress: 1, backend: b });
    return model;
  })().catch(err => { lang = null; throw err; });
}

async function embed(texts: string[]): Promise<Float32Array> {
  const { model, tokenizer } = await loadUse();
  const encodings = texts.map(t => tokenizer.encode(t || ' '));
  const indices: number[] = [];
  encodings.forEach((ids, i) => ids.forEach((_, j) => indices.push(i, j)));
  const idx = tf.tensor2d(indices, [indices.length / 2, 2], 'int32');
  const vals = tf.tensor1d(encodings.flat(), 'int32');
  try {
    const out = await model.executeAsync({ indices: idx, values: vals }) as tf.Tensor;
    // Unit-length rows, so cosine similarity is a plain dot product on the main thread.
    const normed = tf.tidy(() => tf.div(out, tf.add(tf.norm(out, 'euclidean', 1, true), 1e-12)));
    const data = await normed.data() as Float32Array;
    out.dispose();
    normed.dispose();
    return data;
  } finally {
    idx.dispose();
    vals.dispose();
  }
}

async function detect(code: string) {
  const model = await loadLang();
  const input = tf.tensor([code.replace(/\r\n/g, '\n').slice(0, MAX_CODE)]);
  try {
    const out = await model.executeAsync(input) as tf.Tensor[];
    const [scores, classes] = await Promise.all([out[0].data(), out[1].data()]);
    out.forEach(t => t.dispose());
    return Array.from(classes as unknown as string[], (id, i) => ({ id, confidence: (scores as Float32Array)[i] }))
      .sort((a, b) => b.confidence - a.confidence)
      .slice(0, 6);
  } finally {
    input.dispose();
  }
}

addEventListener('message', async ({ data }: MessageEvent<MlRequest>) => {
  try {
    switch (data.type) {
      case 'init':
        base = data.base;
        return;
      case 'embed': {
        const vectors = await embed(data.texts);
        post({ type: 'embed', id: data.id, vectors }, [vectors.buffer]);
        return;
      }
      case 'detect':
        post({ type: 'detect', id: data.id, results: await detect(data.text) });
        return;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (data.type === 'embed' || data.type === 'detect') post({ type: 'error', id: data.id, message });
    const model = data.type === 'embed' ? 'use' : data.type === 'detect' ? 'lang' : null;
    if (model) post({ type: 'status', model, state: 'error', progress: 0, backend: '', message });
  }
});
