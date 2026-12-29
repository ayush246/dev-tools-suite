import { Injectable } from '@angular/core';

const APP = 'DevTools Suite';

/** The browser tab's title: the open tool, or something running in the background such as a timer. */
@Injectable({ providedIn: 'root' })
export class PageTitleService {
  private page = APP;
  private readonly running = new Map<string, string>();

  setPage(tool?: string) { this.page = tool ? `${tool} · ${APP}` : APP; this.show(); }

  /** Show `text` in front while `who` is busy; '' when it stops. */
  setStatus(who: string, text: string) {
    if ((this.running.get(who) ?? '') === text) return;
    if (text) this.running.set(who, text); else this.running.delete(who);
    this.show();
  }

  private show() { document.title = [...this.running.values(), this.page].join(' · '); }
}
