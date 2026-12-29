import { Injectable, NgZone, OnDestroy, inject, signal } from '@angular/core';
import { DIM, MlRequest, MlResponse, ModelName, ModelState } from './ml-protocol';

export interface ModelStatus { state: ModelState; progress: number; backend: string; message?: string }

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

/**
 * Promise wrapper around the Notepad ML worker. Provided by NotepadComponent, so the worker
 * (and TensorFlow.js) is only created once Notepad actually asks for a model.
 */
@Injectable()
export class MlClient implements OnDestroy {
  private zone = inject(NgZone);
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();

  readonly status = signal<Record<ModelName, ModelStatus>>({
    use: { state: 'idle', progress: 0, backend: '' },
    lang: { state: 'idle', progress: 0, backend: '' },
  });

  private get w(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./ml.worker', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }: MessageEvent<MlResponse>) => this.zone.run(() => this.onMessage(data));
    w.onerror = e => this.zone.run(() => {
      const message = e.message || 'The ML worker failed to start';
      console.warn('Notepad ML worker:', message, e.filename ? `${e.filename}:${e.lineno}` : '');
      for (const p of this.pending.values()) p.reject(new Error(message));
      this.pending.clear();
      this.status.update(s => ({
        use: { ...s.use, state: 'error', message },
        lang: { ...s.lang, state: 'error', message },
      }));
    });
    const init: MlRequest = { type: 'init', base: new URL('models/', document.baseURI).href };
    w.postMessage(init);
    return this.worker = w;
  }

  private request<T>(msg: MlRequest & { id: number }): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.pending.set(msg.id, { resolve, reject });
      this.w.postMessage(msg);
    });
  }

  private onMessage(msg: MlResponse) {
    if (msg.type === 'status') {
      const { model, type: _t, ...rest } = msg;
      this.status.update(s => ({ ...s, [model]: rest }));
      return;
    }
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    if (msg.type === 'error') p.reject(new Error(msg.message));
    else if (msg.type === 'embed') {
      const out: Float32Array[] = [];
      for (let i = 0; i < msg.vectors.length; i += DIM) out.push(msg.vectors.slice(i, i + DIM));
      p.resolve(out);
    } else p.resolve(msg.results);
  }

  /** Unit-length USE vectors, one per text. */
  embed(texts: string[]): Promise<Float32Array[]> {
    if (!texts.length) return Promise.resolve([]);
    return this.request({ type: 'embed', id: ++this.seq, texts });
  }

  /** guesslang scores, best first (top 6). */
  detect(text: string): Promise<Array<{ id: string; confidence: number }>> {
    return this.request({ type: 'detect', id: ++this.seq, text });
  }

  ngOnDestroy() {
    this.worker?.terminate();
    this.worker = null;
  }
}
