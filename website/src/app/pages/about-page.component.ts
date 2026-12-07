import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BreadcrumbsComponent } from '../components/breadcrumbs.component';
import { PlayCtaComponent } from '../components/play-cta.component';
import { SITE_CONFIG } from '../data/site.config';
import { SeoService, type BreadcrumbItem } from '../services/seo.service';

@Component({
  selector: 'app-about-page',
  imports: [RouterLink, BreadcrumbsComponent, PlayCtaComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="relative overflow-hidden border-b border-[var(--border)] py-12 sm:py-16">
      <div class="hero-facets-pattern" aria-hidden="true"></div>
      <div class="relative z-10 mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <app-breadcrumbs [items]="breadcrumbs" />
        <span class="text-xs font-bold tracking-wider text-[var(--accent)] uppercase">About Tapit</span>
        <h1 class="mt-2 max-w-4xl text-3xl font-black tracking-tight text-[var(--text-strong)] sm:text-5xl">
          Calm, honest expense sharing built for everyday life in India
        </h1>
        <p class="mt-5 max-w-3xl text-lg leading-relaxed text-[var(--text)]">
          Tapit – Split Expenses started with a straightforward goal: build a clean, fast Android tool for splitting bills with friends, roommates, families, and travel groups—without daily entry limits, ad popups, or invasive phone permissions.
        </p>
      </div>
    </section>

    <section class="py-12 sm:py-16">
      <div class="mx-auto max-w-7xl space-y-12 px-4 sm:px-6 lg:px-8">
        <div class="grid gap-6 sm:grid-cols-3">
          <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <p class="text-xs font-bold tracking-wider text-[var(--accent)] uppercase">Principle 01</p>
            <h2 class="mt-2 text-lg font-extrabold text-[var(--text-strong)]">100% Free Core Utility</h2>
            <p class="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
              Logging four travel meals or monthly apartment utilities shouldn't hit a cooldown timer or lock useful split modes behind a paywall.
            </p>
          </div>
          <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <p class="text-xs font-bold tracking-wider text-[var(--accent)] uppercase">Principle 02</p>
            <h2 class="mt-2 text-lg font-extrabold text-[var(--text-strong)]">Exact Integer Math</h2>
            <p class="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
              All financial splitting computes in integer minor units (paise/cents) so shared groups reconcile cleanly without floating-point drift.
            </p>
          </div>
          <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <p class="text-xs font-bold tracking-wider text-[var(--accent)] uppercase">Principle 03</p>
            <h2 class="mt-2 text-lg font-extrabold text-[var(--text-strong)]">Privacy Without Snooping</h2>
            <p class="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
              No SMS reading permissions, no intrusive ad SDKs, and strict separation between your Personal ledger and shared groups.
            </p>
          </div>
        </div>

        <div class="grid items-center gap-8 rounded-3xl border border-[var(--border)] bg-[var(--surface-subtle)] p-6 sm:p-10 md:grid-cols-12">
          <div class="md:col-span-5">
            <img
              src="images/tapit-friends-sharing.png"
              alt="Illustration of friends sharing expenses cleanly on Tapit"
              width="520"
              height="520"
              loading="lazy"
              decoding="async"
              class="mx-auto w-full max-w-[260px] rounded-2xl"
            />
          </div>
          <div class="space-y-4 md:col-span-7">
            <h2 class="text-2xl font-extrabold text-[var(--text-strong)]">Built independently in {{ location }}</h2>
            <p class="text-sm leading-relaxed text-[var(--text)] sm:text-base">
              Tapit (<code class="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-xs text-[var(--text-strong)]">{{ packageId }}</code>) is developed and maintained by <strong>{{ developerName }}</strong> in {{ location }}. Using an offline-first SQLite core paired with Cloud Firestore synchronization, it is engineered to stay reliable across Indian highways, mountain trips, metro commutes, and low-connectivity hostel basements.
            </p>
            <div class="flex flex-wrap items-center gap-3 pt-2">
              <app-play-cta variant="primary" />
              <a
                routerLink="/contact"
                class="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-sm font-bold text-[var(--text-strong)] hover:border-[var(--accent)]"
              >
                Get in touch
              </a>
            </div>
          </div>
        </div>

        <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8">
          <h2 class="text-xl font-extrabold text-[var(--text-strong)]">Continue exploring</h2>
          <div class="mt-4 grid gap-4 sm:grid-cols-3">
            <a routerLink="/features" class="rounded-xl border border-[var(--border)] p-4 hover:border-[var(--accent)]">
              <p class="text-sm font-bold text-[var(--text-strong)]">Explore Features →</p>
              <p class="mt-1 text-xs text-[var(--text-muted)]">See every verified split, sync, and analytics capability.</p>
            </a>
            <a routerLink="/blog" class="rounded-xl border border-[var(--border)] p-4 hover:border-[var(--accent)]">
              <p class="text-sm font-bold text-[var(--text-strong)]">Read Our Guides →</p>
              <p class="mt-1 text-xs text-[var(--text-muted)]">Practical playbooks for trips, roommates, and households.</p>
            </a>
            <a routerLink="/privacy-policy" class="rounded-xl border border-[var(--border)] p-4 hover:border-[var(--accent)]">
              <p class="text-sm font-bold text-[var(--text-strong)]">Privacy Policy →</p>
              <p class="mt-1 text-xs text-[var(--text-muted)]">Clear details on data safety and account deletion.</p>
            </a>
          </div>
        </div>
      </div>
    </section>
  `,
})
export class AboutPageComponent {
  private readonly seo = inject(SeoService);

  readonly developerName = SITE_CONFIG.developerName;
  readonly location = SITE_CONFIG.location;
  readonly packageId = SITE_CONFIG.packageId;

  readonly breadcrumbs: readonly BreadcrumbItem[] = [
    { name: 'Home', path: '/' },
    { name: 'About', path: '/about' },
  ];

  constructor() {
    this.seo.update({
      title: 'About Tapit – Split Expenses | Free Expense App Built in India',
      description:
        'Learn about Tapit – Split Expenses, an independent Android app built by Prashil Wadkar in India for stress-free group bill splitting and personal budgeting.',
      path: '/about',
      ogType: 'website',
      schemas: [this.seo.organizationSchema(), this.seo.breadcrumbSchema(this.breadcrumbs)],
    });
  }
}
