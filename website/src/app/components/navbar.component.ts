import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, PLATFORM_ID, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { SITE_CONFIG } from '../data/site.config';
import { ThemeService } from '../services/theme.service';

@Component({
  selector: 'app-navbar',
  imports: [RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="skip-link" routerLink="." fragment="main-content" (click)="skipToContent($event)">
      Skip to content
    </a>

    <header class="site-header" id="top">
      <div class="nav-inner">
        <a routerLink="/" (click)="closeMenu()" class="brand" aria-label="Tapit Home">
          <img src="images/tapit-icon.png" alt="Tapit icon" width="42" height="42" />
          <span class="wordmark">Tapit</span>
        </a>

        <div class="nav-actions">
          <nav aria-label="Main navigation" class="nav-desktop-links hidden items-center gap-4 sm:flex">
            <a routerLink="/features" routerLinkActive="is-active" class="nav-text-link">Features</a>
            <a routerLink="/blog" routerLinkActive="is-active" class="nav-text-link">Blog</a>
            <a routerLink="/about" routerLinkActive="is-active" class="nav-text-link">About</a>
            <a routerLink="/contact" routerLinkActive="is-active" class="nav-text-link">Contact</a>
            <a routerLink="/privacy-policy" routerLinkActive="is-active" class="nav-text-link">Privacy</a>
          </nav>

          <button
            id="theme-toggle"
            type="button"
            class="icon-btn"
            (click)="themeService.toggle()"
            aria-label="Toggle light or dark theme"
            title="Toggle theme"
          >
            @if (themeService.theme() === 'dark') {
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
            } @else {
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
              </svg>
            }
          </button>

          <a
            class="btn-tactile"
            [href]="playStoreUrl"
            target="_blank"
            rel="noopener noreferrer"
          >
            Get Tapit
          </a>

          <button
            type="button"
            (click)="toggleMenu()"
            [attr.aria-expanded]="mobileOpen()"
            aria-controls="mobile-nav-drawer"
            aria-label="Toggle navigation menu"
            class="icon-btn sm:hidden"
          >
            @if (mobileOpen()) {
              <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            } @else {
              <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            }
          </button>
        </div>
      </div>

      @if (mobileOpen()) {
        <nav
          id="mobile-nav-drawer"
          aria-label="Mobile navigation"
          class="mx-4 mb-3 flex flex-col gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 shadow-md sm:hidden"
        >
          <a routerLink="/" (click)="closeMenu()" class="rounded-lg px-3 py-2 text-sm font-semibold text-[var(--text-strong)] hover:bg-[var(--surface-subtle)]">Home</a>
          <a routerLink="/features" (click)="closeMenu()" class="rounded-lg px-3 py-2 text-sm font-semibold text-[var(--text-strong)] hover:bg-[var(--surface-subtle)]">Features</a>
          <a routerLink="/blog" (click)="closeMenu()" class="rounded-lg px-3 py-2 text-sm font-semibold text-[var(--text-strong)] hover:bg-[var(--surface-subtle)]">Blog &amp; Guides</a>
          <a routerLink="/about" (click)="closeMenu()" class="rounded-lg px-3 py-2 text-sm font-semibold text-[var(--text-strong)] hover:bg-[var(--surface-subtle)]">About</a>
          <a routerLink="/contact" (click)="closeMenu()" class="rounded-lg px-3 py-2 text-sm font-semibold text-[var(--text-strong)] hover:bg-[var(--surface-subtle)]">Contact</a>
          <a routerLink="/privacy-policy" (click)="closeMenu()" class="rounded-lg px-3 py-2 text-sm font-semibold text-[var(--text-strong)] hover:bg-[var(--surface-subtle)]">Privacy Policy</a>
        </nav>
      }
    </header>
  `,
})
export class NavbarComponent {
  readonly themeService = inject(ThemeService);
  private readonly document = inject(DOCUMENT);
  private readonly platformId = inject(PLATFORM_ID);

  readonly playStoreUrl = SITE_CONFIG.playStoreUrl;
  readonly mobileOpen = signal(false);

  toggleMenu(): void {
    this.mobileOpen.update((v) => !v);
  }

  closeMenu(): void {
    this.mobileOpen.set(false);
  }

  skipToContent(event: Event): void {
    event.preventDefault();
    if (!isPlatformBrowser(this.platformId)) return;
    const target = this.document.getElementById('main-content');
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}
