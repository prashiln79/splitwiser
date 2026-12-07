import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SeoService } from '../services/seo.service';

@Component({
  selector: 'app-not-found-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="mx-auto max-w-2xl px-4 py-24 text-center sm:px-6">
      <p class="text-sm font-extrabold tracking-wider text-blue-600 uppercase">404 Error</p>
      <h1 class="mt-3 text-4xl font-black tracking-tight text-slate-900">Page not found</h1>
      <p class="mt-4 text-base text-slate-600">
        That page link isn't available. Jump back to the homepage, inspect Tapit features, or read our latest expense-splitting guides.
      </p>
      <div class="mt-8 flex flex-wrap justify-center gap-3">
        <a routerLink="/" class="rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white hover:bg-blue-700">
          Back to Home
        </a>
        <a routerLink="/blog" class="rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50">
          Browse Blog
        </a>
        <a routerLink="/features" class="rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50">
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
