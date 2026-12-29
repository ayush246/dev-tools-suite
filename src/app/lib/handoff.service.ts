import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';

/** Something handed to a tool from elsewhere (the Home page's smart box). Memory-only. */
export interface Handoff {
  path: string;
  text?: string;
  file?: File;
  /** Several files at once (e.g. a recording and a frame from it). */
  files?: File[];
  /** Tool-specific hint, e.g. 'decode' for Base64. */
  mode?: string;
}

/**
 * Hands pasted text or a dropped file to a tool and opens it.
 * Tools opt in with `receive()` in their constructor; nothing is persisted.
 */
@Injectable({ providedIn: 'root' })
export class HandoffService {
  private router = inject(Router);
  private readonly pending = signal<Handoff | null>(null);

  send(h: Handoff) {
    this.pending.set(h);
    this.router.navigateByUrl(h.path);
  }

  /**
   * Call from a tool's constructor. `apply` runs once per handoff addressed to `path`,
   * including one sent before the tool's (lazy) chunk had loaded.
   */
  receive(path: string, apply: (h: Handoff) => void) {
    effect(() => {
      const h = this.pending();
      if (h?.path !== path) return;
      untracked(() => {
        this.pending.set(null);
        apply(h);
      });
    });
  }
}
