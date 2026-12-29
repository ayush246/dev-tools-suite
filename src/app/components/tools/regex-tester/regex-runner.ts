import { RunRequest, RunResult } from './regex-protocol';

const TIMEOUT_MS = 1500;

/**
 * Runs one regex job at a time in a worker. A newer job replaces an older one; a job that
 * takes too long kills the worker (catastrophic backtracking) and reports a timeout.
 */
export class RegexRunner {
  private worker: Worker | null = null;
  private id = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private busy = false;

  run(req: Omit<RunRequest, 'id'>, done: (r: RunResult | 'timeout') => void) {
    const id = ++this.id;
    // A job is still running: it may be stuck, so start over with a fresh worker.
    if (this.busy) this.kill();
    const w = this.ensure();
    this.busy = true;
    w.onmessage = (e: MessageEvent<RunResult>) => {
      if (e.data.id !== this.id) return;
      clearTimeout(this.timer);
      this.busy = false;
      done(e.data);
    };
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (id !== this.id) return;
      this.kill();
      done('timeout');
    }, TIMEOUT_MS);
    w.postMessage({ ...req, id });
  }

  private ensure(): Worker {
    if (!this.worker) this.worker = new Worker(new URL('./regex.worker', import.meta.url), { type: 'module' });
    return this.worker;
  }

  private kill() {
    this.worker?.terminate();
    this.worker = null;
    this.busy = false;
  }

  destroy() { clearTimeout(this.timer); this.kill(); }
}
