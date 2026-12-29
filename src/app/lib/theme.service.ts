import { Injectable, signal } from '@angular/core';
import { readText, writeText } from './storage';

export type Theme = 'light' | 'dark';

const KEY = 'app.theme';

/** Light or dark. Follows the device until the user picks one. public/theme.js applies it before the app starts. */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly theme = signal<Theme>(document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');

  constructor() {
    this.paintBrowserBar();
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', e => { if (!readText(KEY)) this.apply(e.matches ? 'light' : 'dark'); });
  }

  toggle() {
    const next: Theme = this.theme() === 'dark' ? 'light' : 'dark';
    this.apply(next);
    writeText(KEY, next);
  }

  private apply(theme: Theme) {
    this.theme.set(theme);
    document.documentElement.setAttribute('data-theme', theme);
    this.paintBrowserBar();
  }

  /** Phones colour their address bar with this. */
  private paintBrowserBar() {
    const page = getComputedStyle(document.documentElement).getPropertyValue('--app-page-bg').trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', page);
  }
}
