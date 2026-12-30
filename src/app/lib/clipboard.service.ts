import { Injectable, Signal, inject, signal } from '@angular/core';
import { MOD } from './platform';
import { ToastService } from './toast.service';

/** Copying and pasting, with one plain message when the browser refuses. */
@Injectable({ providedIn: 'root' })
export class ClipboardService {
  private readonly toast = inject(ToastService);

  copy(text: string): Promise<boolean> {
    return this.attempt(() => navigator.clipboard.writeText(text));
  }

  /** A PNG, or a promise of one (Safari only allows copying when it is asked for right away). */
  copyImage(png: Blob | Promise<Blob>): Promise<boolean> {
    return this.attempt(() => navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]));
  }

  /** Text on the clipboard, '' when there is none. When the browser refuses, `box` gets the cursor so the shortcut works. */
  async paste(box?: HTMLElement | null): Promise<string> {
    try { return await navigator.clipboard.readText(); } catch {
      box?.focus();
      this.toast.show(`Your browser blocked pasting. Press ${MOD}+V instead.`);
      return '';
    }
  }

  private async attempt(run: () => Promise<void>): Promise<boolean> {
    try { await run(); return true; } catch {
      this.toast.show(`Your browser blocked copying. Select it and press ${MOD}+C instead.`);
      return false;
    }
  }
}

export interface CopyFlash {
  /** Key of what was just copied, '' after a moment. For showing a tick on the right button. */
  readonly what: Signal<string>;
  copy(text: string, key?: string): Promise<boolean>;
  copyImage(png: Blob | Promise<Blob>, key?: string): Promise<boolean>;
  paste(box?: HTMLElement | null): Promise<string>;
}

/** Copy with a short "Copied" state. Call it while a component is being created. */
export function injectCopy(ms = 1500): CopyFlash {
  const clipboard = inject(ClipboardService);
  const what = signal('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flash = (ok: boolean, key: string) => {
    if (!ok) return false;
    clearTimeout(timer);
    what.set(key);
    timer = setTimeout(() => what.set(''), ms);
    return true;
  };
  return {
    what: what.asReadonly(),
    copy: async (text, key = 'text') => flash(await clipboard.copy(text), key),
    copyImage: async (png, key = 'image') => flash(await clipboard.copyImage(png), key),
    paste: box => clipboard.paste(box),
  };
}
