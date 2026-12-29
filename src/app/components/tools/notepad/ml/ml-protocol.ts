/** Messages between Notepad and its ML worker. */

export type ModelName = 'use' | 'lang';
export type ModelState = 'idle' | 'loading' | 'ready' | 'error';

export type MlRequest =
  | { type: 'init'; base: string }
  | { type: 'embed'; id: number; texts: string[] }
  | { type: 'detect'; id: number; text: string };

export type MlResponse =
  | { type: 'status'; model: ModelName; state: ModelState; progress: number; backend: string; message?: string }
  | { type: 'embed'; id: number; vectors: Float32Array }
  | { type: 'detect'; id: number; results: Array<{ id: string; confidence: number }> }
  | { type: 'error'; id: number; message: string };

/** USE lite output width. */
export const DIM = 512;
