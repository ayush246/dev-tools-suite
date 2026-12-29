/// <reference lib="webworker" />
/**
 * Finds the main subject of a picture (a person, product, dish…) so its background can be removed.
 * Runs the silueta model on ONNX Runtime (WebAssembly) off the UI thread. Both are served by this
 * app from /models, so the picture never leaves the browser.
 */
import * as ort from 'onnxruntime-web/wasm';

export const SIZE = 320;
export type CutRequest = { id: number; px: Uint8ClampedArray };
export type CutReply = { id: number; pct: number } | { id: number; alpha: Uint8ClampedArray } | { id: number; error: string };

const MODEL = '/models/silueta-1/silueta.onnx', MODEL_BYTES = 44_173_029;
// The page isn't cross-origin isolated, so WebAssembly threads aren't available.
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = { wasm: '/models/onnxruntime-1.31.1/ort-wasm-simd-threaded.wasm' };

const post = (m: CutReply) => (self as DedicatedWorkerGlobalScope).postMessage(m);
let session: Promise<ort.InferenceSession> | null = null;

async function load(id: number): Promise<ort.InferenceSession> {
  const res = await fetch(MODEL);
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const buf = new Uint8Array(MODEL_BYTES);
  let n = 0, last = -1;
  for (const r = res.body.getReader(); ;) {
    const { done, value } = await r.read();
    if (done) break;
    buf.set(value, n);
    n += value.length;
    const pct = Math.floor((n / MODEL_BYTES) * 100);
    if (pct !== last) post({ id, pct: last = pct });
  }
  return ort.InferenceSession.create(buf.subarray(0, n), { executionProviders: ['wasm'] });
}

addEventListener('message', async ({ data: { id, px } }: MessageEvent<CutRequest>) => {
  try {
    const s = await (session ??= load(id));
    post({ id, pct: 100 });
    const n = SIZE * SIZE, f = new Float32Array(3 * n);
    let max = 1;
    for (let i = 0; i < px.length; i++) if (i % 4 < 3 && px[i] > max) max = px[i];
    const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) f[c * n + i] = (px[i * 4 + c] / max - mean[c]) / std[c];
    const out = (await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', f, [1, 3, SIZE, SIZE]) }))[s.outputNames[0]].data as Float32Array;
    let lo = Infinity, hi = -Infinity;
    for (const v of out) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const alpha = new Uint8ClampedArray(n);
    // Trim the faint haze at both ends so the background goes fully and the subject stays solid.
    if (hi > 0.3) for (let i = 0; i < n; i++) alpha[i] = (((out[i] - lo) / (hi - lo) - 0.08) / 0.84) * 255;
    post({ id, alpha });
  } catch (e) {
    session = null;
    post({ id, error: String(e) });
  }
});
