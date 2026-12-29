import { Injectable, signal } from '@angular/core';

export interface Toast { text: string; undo?: () => void }

/** One short message at the bottom of the window. A new one replaces the old one. */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly current = signal<Toast | null>(null);
  readonly toast = this.current.asReadonly();
  private timer?: ReturnType<typeof setTimeout>;

  /** With `undo` the message stays longer and gets an Undo button. */
  show(text: string, undo?: () => void, ms = undo ? 6000 : 3000): void {
    clearTimeout(this.timer);
    this.current.set({ text, undo });
    this.timer = setTimeout(() => this.current.set(null), ms);
  }

  dismiss(): void {
    clearTimeout(this.timer);
    this.current.set(null);
  }

  undo(): void {
    const undo = this.current()?.undo;
    this.dismiss();
    undo?.();
  }
}
