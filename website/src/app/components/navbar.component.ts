import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { SITE_CONFIG } from '../data/site.config';

@Component({
  selector: 'app-navbar',
  imports: [RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="sticky top-0 z-50 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
      <div class="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <a
          routerLink="/"
          (click)="closeMenu()"
          class="inline-flex items-center gap-2.5 rounded-lg py-1 pr-2 transition-opacity hover:opacity-90"
        >
          <img
            src="images/tapit-icon.png"
            alt="Tapit – Split Expenses logo"
            width="36"
            height="36"
            class="h-9 w-9 rounded-xl border border-slate-200 object-cover shadow-xs"
          />
          <div class="flex flex-col leading-none">
            <span class="text-lg font-extrabold tracking-tight text-slate-900">Tapit</span>
            <span class="text-[11px] font-medium text-slate-500">Split Expenses</span>
          </div>
        </a>

        <nav aria-label="Main navigation" class="hidden items-center gap-1 md:flex">
          <a
            routerLink="/"
            routerLinkActive="bg-blue-50 text-blue-700 font-bold"
            [routerLinkActiveOptions]="{ exact: true }"
            class="rounded-lg px-3.5 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            Home
          </a>
          <a
            routerLink="/features"
            routerLinkActive="bg-blue-50 text-blue-700 font-bold"
            class="rounded-lg px-3.5 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            Features
          </a>
          <a
            routerLink="/blog"
            routerLinkActive="bg-blue-50 text-blue-700 font-bold"
            class="rounded-lg px-3.5 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            Blog
          </a>
          <a
            routerLink="/about"
            routerLinkActive="bg-blue-50 text-blue-700 font-bold"
            class="rounded-lg px-3.5 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            About
          </a>
          <a
            routerLink="/contact"
            routerLinkActive="bg-blue-50 text-blue-700 font-bold"
            class="rounded-lg px-3.5 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            Contact
          </a>
        </nav>

        <div class="flex items-center gap-2.5">
          <a
            [href]="playStoreUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="hidden items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-xs transition-colors hover:bg-blue-700 sm:inline-flex"
          >
            <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path
                d="M3.609 1.814L13.792 12 3.61 22.186a1.57 1.57 0 0 1-.61-1.242V3.056c0-.49.224-.953.609-1.242zm11.243 11.245l2.585 2.585-10.97 6.329 8.385-8.914zm3.516-2.03l2.97 1.714c.882.509.882 1.784 0 2.293l-2.97 1.714-2.852-2.853 2.852-2.868zM6.467 2.027l10.97 6.329-2.585 2.585-8.385-8.914z"
              />
            </svg>
            <span>Get Android App</span>
          </a>

          <button
            type="button"
            (click)="toggleMenu()"
            [attr.aria-expanded]="mobileOpen()"
            aria-controls="mobile-nav-drawer"
            aria-label="Toggle navigation menu"
            class="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 md:hidden"
          >
            @if (mobileOpen()) {
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            } @else {
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            }
          </button>
        </div>
      </div>

      @if (mobileOpen()) {
        <div id="mobile-nav-drawer" class="border-t border-slate-200 bg-white px-4 pb-5 pt-3 md:hidden">
          <nav aria-label="Mobile navigation" class="flex flex-col gap-1">
            <a
              routerLink="/"
              (click)="closeMenu()"
              routerLinkActive="bg-blue-50 text-blue-700 font-bold"
              [routerLinkActiveOptions]="{ exact: true }"
              class="rounded-xl px-3.5 py-2.5 text-base font-medium text-slate-700 hover:bg-slate-50"
            >
              Home
            </a>
            <a
              routerLink="/features"
              (click)="closeMenu()"
              routerLinkActive="bg-blue-50 text-blue-700 font-bold"
              class="rounded-xl px-3.5 py-2.5 text-base font-medium text-slate-700 hover:bg-slate-50"
            >
              Features
            </a>
            <a
              routerLink="/blog"
              (click)="closeMenu()"
              routerLinkActive="bg-blue-50 text-blue-700 font-bold"
              class="rounded-xl px-3.5 py-2.5 text-base font-medium text-slate-700 hover:bg-slate-50"
            >
              Blog &amp; Guides
            </a>
            <a
              routerLink="/about"
              (click)="closeMenu()"
              routerLinkActive="bg-blue-50 text-blue-700 font-bold"
              class="rounded-xl px-3.5 py-2.5 text-base font-medium text-slate-700 hover:bg-slate-50"
            >
              About Tapit
            </a>
            <a
              routerLink="/contact"
              (click)="closeMenu()"
              routerLinkActive="bg-blue-50 text-blue-700 font-bold"
              class="rounded-xl px-3.5 py-2.5 text-base font-medium text-slate-700 hover:bg-slate-50"
            >
              Contact
            </a>
            <a
              [href]="playStoreUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white hover:bg-blue-700"
            >
              Download Tapit on Google Play (Free)
            </a>
          </nav>
        </div>
      }
    </header>
  `,
})
export class NavbarComponent {
  readonly playStoreUrl = SITE_CONFIG.playStoreUrl;
  readonly mobileOpen = signal(false);

  toggleMenu(): void {
    this.mobileOpen.update((v) => !v);
  }

  closeMenu(): void {
    this.mobileOpen.set(false);
  }
}
