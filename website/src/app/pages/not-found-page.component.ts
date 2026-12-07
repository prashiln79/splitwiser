import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SeoService } from '../services/seo.service';

@Component({
  selector: 'app-not-found-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="mx-auto max-w-2xl px-4 py-24 text-center sm:px-6">
      <p class="text-sm font-extrabold tracking-wider text-[var(--accent)] uppercase">404 Error</p>
      <h1 class="mt-3 text-4xl font-black tracking-tight text-[var(--text-strong)]">Page not found</h1>
      <p class="mt-4 text-base text-[var(--text-muted)]">
        That page link isn't available. Jump back to the homepage, inspect Tapit features, or read our latest expense-splitting guides.
      </p>
      <div class="mt-8 flex flex-wrap justify-center gap-3">
        <a routerLink="/" class="btn-tactile">
          Back to Home
        </a>
        <a routerLink="/blog" class="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-5 py-2.5 text-sm font-bold text-[var(--text-strong)] hover:border-[var(--accent)]">
          Browse Blog
        </a>
        <a routerLink="/features" class="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-5 py-2.5 text-sm font-bold text-[var(--text-strong)] hover:border-[var(--accent)]">
          Features
        </a>
      </div>
    </section>
  `,
})
export class NotFoundPageComponent {
  private readonly seo = inject(SeoService);

  constructor() {
    this.seo.update({
      title: 'Page Not Found | Tapit – Split Expenses',
      description: 'The requested Tapit page could not be found.',
      path: '/404',
      robots: 'noindex, nofollow',
    });
  }
}
