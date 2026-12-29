import { ErrorHandler, Injectable, inject } from '@angular/core';
import { ToastService } from './toast.service';

/** How each browser words "a part of the app could not be downloaded". */
const MISSING_PART = /dynamically imported module|importing a module script failed|error loading dynamically/i;

/**
 * Every error nobody caught ends up here. Most are only logged. The exception is a part of the app that
 * can't be downloaded, which happens to people who had the page open while a new version was put online.
 */
@Injectable()
export class AppErrorHandler implements ErrorHandler {
  private readonly toast = inject(ToastService);

  handleError(error: unknown): void {
    console.error(error);
    const text = String((error as { rejection?: unknown })?.rejection ?? error);
    if (MISSING_PART.test(text)) this.toast.show('Part of the app couldn\'t load. Check your connection, then reload the page.', undefined, 10_000);
  }
}
