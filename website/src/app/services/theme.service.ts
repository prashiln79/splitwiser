import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';

export type SiteTheme = 'light' | 'dark';
const THEME_STORAGE_KEY = 'splitwiser_site_theme';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  private readonly platformId = inject(PLATFORM_ID);
  readonly theme = signal<SiteTheme>('light');

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      let initial: SiteTheme = 'light';
      try {
        const saved = localStorage.getItem(THEME_STORAGE_KEY);
        if (saved === 'dark' || saved === 'light') {
          initial = saved;
        }
      } catch {
        // Storage disabled in private browsing contexts
      }
      this.applyTheme(initial);
    } else {
      this.document.documentElement.setAttribute('data-theme', 'light');
    }
  }

  toggle(): void {
    const next: SiteTheme = this.theme() === 'dark' ? 'light' : 'dark';
    this.applyTheme(next);
    if (isPlatformBrowser(this.platformId)) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage write errors
      }
    }
  }

  private applyTheme(next: SiteTheme): void {
    this.theme.set(next);
    this.document.documentElement.setAttribute('data-theme', next);
  }
}
