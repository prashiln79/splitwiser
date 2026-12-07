import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BlogCardComponent } from '../components/blog-card.component';
import { FaqAccordionComponent } from '../components/faq-accordion.component';
import { PlayCtaComponent } from '../components/play-cta.component';
import { SITE_CONFIG } from '../data/site.config';
import type { BlogFaq } from '../models/blog.model';
import { BlogService } from '../services/blog.service';
import { SeoService } from '../services/seo.service';

interface AppScreenItem {
  id: string;
  label: string;
  title: string;
  description: string;
  src: string;
  alt: string;
}

const HOME_FAQS: readonly BlogFaq[] = [
  {
    question: 'Is Tapit – Split Expenses really free with no daily limits?',
    answer:
      'Yes. Tapit is 100% free on Android with zero daily expense caps, zero subscription paywalls, and zero ads. Features like 6 split modes, multi-payer bills, simplify debts, group budgets, and monthly statistics are included for everyone.',
  },
  {
    question: 'Does Tapit work offline during group trips or low-signal commutes?',
    answer:
      'Yes. Tapit uses an offline-first SQLite database on your phone so you can record, edit, comment on, and settle expenses without internet connectivity. Changes sync automatically to Cloud Firestore when you reconnect.',
  },
  {
    question: 'Does Tapit read my bank SMS messages or access my UPI account?',
    answer:
      'No. Tapit never asks for SMS reading permissions and never accesses your bank or UPI accounts automatically. You add expenses intentionally in seconds and log manual settlements after completing UPI or cash repayments.',
  },
  {
    question: 'How does Personal mode stay separate from Group expenses?',
    answer:
      'Your Personal tracker lives in its own isolated Personal group. Solo coffee, commute, and salary spends never mix into roommate or trip balances, while your Statistics screen lets you inspect All, Shared, or Personal totals clearly.',
  },
  {
    question: 'Can friends join without downloading everything twice or losing guest data?',
    answer:
      'Groups use quick 6-character codes or QR invites on Android. You can even start immediately in Guest Mode locally and link a Google or Email account later without losing existing local data.',
  },
  {
    question: 'Is Tapit available on iPhone (iOS)?',
    answer:
      'Tapit is currently built for Android and available free on the Google Play Store. An iOS app is not released yet.',
  },
];

const APP_SCREENS: readonly AppScreenItem[] = [
  {
    id: 'home',
    label: 'Home Balances',
    title: 'Clear net balances at a glance',
    description: 'See what you are owed, what you owe, active groups, and group budgets on one calm screen.',
    src: 'images/screens/tapit-home-overview.svg',
    alt: 'Tapit Android home screen preview showing net balance cards, active groups, and budget progress',
  },
  {
    id: 'splits',
    label: '6 Split Modes',
    title: 'Split any bill the way you actually share it',
    description: 'Choose Equal, Exact, Percentage, Shares, Adjustments, or Itemized tax & tip splits with multi-payer support.',
    src: 'images/screens/tapit-split-modes.svg',
    alt: 'Tapit add expense preview displaying all six split modes and multi-payer entry',
  },
  {
    id: 'trip',
    label: 'Simplify Debts',
    title: 'Collapse chaotic trip tabs into minimal payouts',
    description: 'Turn a tangle of holiday expenses into a short list of clean UPI-ready settlement transfers.',
    src: 'images/screens/tapit-trip-balances.svg',
    alt: 'Tapit trip balance preview highlighting simplified settlement transfers and offline sync queue',
  },
  {
    id: 'stats',
    label: 'Statistics',
    title: 'Understand Shared vs Personal monthly trends',
    description: 'Compare 6-month trend bars and category/subcategory breakdowns across All, Shared, or Personal spending.',
    src: 'images/screens/tapit-monthly-statistics.svg',
    alt: 'Tapit monthly statistics preview showing category donut breakdown and 6-month bars',
  },
  {
    id: 'comments',
    label: 'Bill Comments',
    title: 'Discuss specific expenses right on the bill',
    description: 'Leave item notes and receipt questions under an expense with offline queue sync—not lost in group chat.',
    src: 'images/screens/tapit-expense-comments.svg',
    alt: 'Tapit expense detail preview showing shared expense comments thread and split list',
  },
];

@Component({
  selector: 'app-home-page',
  imports: [RouterLink, PlayCtaComponent, BlogCardComponent, FaqAccordionComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- Hero -->
    <section class="relative overflow-hidden border-b border-slate-100 bg-gradient-to-b from-blue-50/70 via-white to-white">
      <div class="mx-auto max-w-6xl px-4 pb-16 pt-12 sm:px-6 sm:pb-24 sm:pt-16 lg:px-8">
        <div class="grid items-center gap-12 lg:grid-cols-12">
          <div class="lg:col-span-7">
            <div class="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3.5 py-1.5 text-xs font-bold tracking-wide text-blue-700">
              <span>100% Free on Android</span>
              <span aria-hidden="true">·</span>
              <span>Zero Ads &amp; Unlimited Entries</span>
            </div>

            <h1 class="mt-5 text-4xl font-black tracking-tight text-slate-900 sm:text-5xl lg:text-6xl">
              {{ heroHeadline }}
            </h1>

            <p class="mt-5 max-w-xl text-lg leading-relaxed text-slate-600 sm:text-xl">
              Track shared roommate rent, group trips, cafe tabs, and private personal spending in one calm Android app built for India—even without mobile internet.
            </p>

            <div class="mt-8 flex flex-col gap-3.5 sm:flex-row sm:items-center">
              <app-play-cta variant="primary" />
              <a
                routerLink="/features"
                class="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3.5 text-sm font-bold text-slate-700 shadow-2xs transition-colors hover:border-blue-300 hover:text-blue-700"
              >
                <span>Explore all features</span>
                <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
                </svg>
              </a>
            </div>

            <dl class="mt-10 grid grid-cols-2 gap-4 border-t border-slate-200/80 pt-7 sm:grid-cols-4">
              <div>
                <dt class="text-xs font-medium text-slate-500">Pricing</dt>
                <dd class="mt-0.5 text-base font-extrabold text-slate-900">₹0 Forever</dd>
              </div>
              <div>
                <dt class="text-xs font-medium text-slate-500">Split Modes</dt>
                <dd class="mt-0.5 text-base font-extrabold text-slate-900">6 Exact Modes</dd>
              </div>
              <div>
                <dt class="text-xs font-medium text-slate-500">Offline Sync</dt>
                <dd class="mt-0.5 text-base font-extrabold text-slate-900">SQLite First</dd>
              </div>
              <div>
                <dt class="text-xs font-medium text-slate-500">Privacy</dt>
                <dd class="mt-0.5 text-base font-extrabold text-slate-900">No SMS Access</dd>
              </div>
            </dl>
          </div>

          <div class="lg:col-span-5">
            <div class="relative mx-auto max-w-sm rounded-3xl border border-slate-200 bg-white p-3 shadow-xl shadow-blue-950/5">
              <img
                src="images/screens/tapit-home-overview.svg"
                alt="Tapit Android app dashboard showing net balance, active groups, and group budgets"
                width="360"
                height="640"
                loading="eager"
                fetchpriority="high"
                class="w-full rounded-2xl bg-slate-50"
              />
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- App Screenshots Showcase -->
    <section class="border-b border-slate-100 bg-white py-16 sm:py-20">
      <div class="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div class="mx-auto max-w-2xl text-center">
          <span class="text-xs font-bold tracking-wider text-blue-600 uppercase">Inside the App</span>
          <h2 class="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
            Designed to keep every rupee crystal clear
          </h2>
          <p class="mt-3 text-base text-slate-600">
            Switch between screens below to preview how Tapit handles balances, splitting, trips, statistics, and bill discussions.
          </p>
        </div>

        <!-- Screen Tabs -->
        <div class="mt-8 flex flex-wrap justify-center gap-2" role="tablist" aria-label="App screen previews">
          @for (screen of screens; track screen.id) {
            <button
              type="button"
              role="tab"
              [attr.aria-selected]="activeScreen().id === screen.id"
              (click)="selectScreen(screen)"
              class="rounded-full px-4 py-2 text-sm font-bold transition-colors"
              [class.bg-blue-600]="activeScreen().id === screen.id"
              [class.text-white]="activeScreen().id === screen.id"
              [class.bg-slate-100]="activeScreen().id !== screen.id"
              [class.text-slate-700]="activeScreen().id !== screen.id"
              [class.hover:bg-slate-200]="activeScreen().id !== screen.id"
            >
              {{ screen.label }}
            </button>
          }
        </div>

        <!-- Highlighted Preview Panel -->
        <div class="mt-8 grid items-center gap-8 rounded-3xl border border-slate-200 bg-slate-50/70 p-6 sm:p-10 lg:grid-cols-12">
          <div class="lg:col-span-5">
            <div class="mx-auto max-w-[300px] overflow-hidden rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
              <img
                [src]="activeScreen().src"
                [alt]="activeScreen().alt"
                width="360"
                height="640"
                loading="lazy"
                decoding="async"
                class="w-full rounded-xl"
              />
            </div>
          </div>
          <div class="space-y-6 lg:col-span-7">
            <div>
              <span class="inline-block rounded-full bg-blue-100 px-3 py-1 text-xs font-bold text-blue-700">
                {{ activeScreen().label }}
              </span>
              <h3 class="mt-3 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                {{ activeScreen().title }}
              </h3>
              <p class="mt-3 text-base leading-relaxed text-slate-600">
                {{ activeScreen().description }}
              </p>
            </div>

            <div class="grid gap-4 sm:grid-cols-2">
              <div class="rounded-2xl border border-slate-200 bg-white p-4">
                <p class="text-sm font-bold text-slate-900">No daily entry cap</p>
                <p class="mt-1 text-sm text-slate-600">
                  Log 2 bills or 20 bills in a travel day without seeing upgrade timers.
                </p>
              </div>
              <div class="rounded-2xl border border-slate-200 bg-white p-4">
                <p class="text-sm font-bold text-slate-900">Paise-exact accuracy</p>
                <p class="mt-1 text-sm text-slate-600">
                  Integer minor-unit calculations ensure debits and credits always sum to exact zero.
                </p>
              </div>
            </div>

            <div>
              <a routerLink="/features" class="inline-flex items-center gap-1.5 text-sm font-bold text-blue-600 hover:text-blue-700">
                <span>See complete feature breakdown</span>
                <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
                </svg>
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Core Feature Highlights -->
    <section class="bg-slate-50/60 py-16 sm:py-20">
      <div class="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div class="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div class="max-w-2xl">
            <span class="text-xs font-bold tracking-wider text-blue-600 uppercase">Core Capabilities</span>
            <h2 class="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
              Everything required for trips, flats, and solo money
            </h2>
          </div>
          <a routerLink="/features" class="text-sm font-bold text-blue-600 hover:text-blue-700">
            View all 15+ capabilities →
          </a>
        </div>

        <div class="mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          <div class="rounded-2xl border border-slate-200 bg-white p-6">
            <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 font-extrabold">6x</div>
            <h3 class="mt-4 text-lg font-bold text-slate-900">6 Split Modes + Multi-Payer</h3>
            <p class="mt-2 text-sm leading-relaxed text-slate-600">
              Divide costs by Equal, Exact, Percentage, Shares, Adjustments, or Itemized dishes with proportional GST &amp; tip—even when two people paid.
            </p>
          </div>

          <div class="rounded-2xl border border-slate-200 bg-white p-6">
            <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 font-extrabold">⇄</div>
            <h3 class="mt-4 text-lg font-bold text-slate-900">Simplify Group Debts</h3>
            <p class="mt-2 text-sm leading-relaxed text-slate-600">
              Cut messy chains of roommate or holiday IOUs down to the minimum number of clean UPI repayments.
            </p>
          </div>

          <div class="rounded-2xl border border-slate-200 bg-white p-6">
            <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 font-extrabold">⚡</div>
            <h3 class="mt-4 text-lg font-bold text-slate-900">Offline-First SQLite + Sync</h3>
            <p class="mt-2 text-sm leading-relaxed text-slate-600">
              Record bills and comments in hills, metros, or flights with zero data; changes sync automatically to Cloud Firestore back online.
            </p>
          </div>

          <div class="rounded-2xl border border-slate-200 bg-white p-6">
            <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 font-extrabold">₹</div>
            <h3 class="mt-4 text-lg font-bold text-slate-900">Isolated Personal Tracker</h3>
            <p class="mt-2 text-sm leading-relaxed text-slate-600">
              Track solo spending in a private Personal space separated from shared tabs, complete with 6-month charts and category donuts.
            </p>
          </div>

          <div class="rounded-2xl border border-slate-200 bg-white p-6">
            <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 font-extrabold">%</div>
            <h3 class="mt-4 text-lg font-bold text-slate-900">Group Budgets &amp; Alerts</h3>
            <p class="mt-2 text-sm leading-relaxed text-slate-600">
              Set weekly, monthly, or whole-trip spending limits with early alert milestones at 75%, 90%, and 100%.
            </p>
          </div>

          <div class="rounded-2xl border border-slate-200 bg-white p-6">
            <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 font-extrabold">💬</div>
            <h3 class="mt-4 text-lg font-bold text-slate-900">Comments, CSV &amp; App Lock</h3>
            <p class="mt-2 text-sm leading-relaxed text-slate-600">
              Discuss individual expenses cleanly, attach receipts securely via Android photo picker, export CSV files, and lock with PIN/biometrics.
            </p>
          </div>
        </div>
      </div>
    </section>

    <!-- How Tapit Works + Benefits -->
    <section class="border-y border-slate-100 bg-white py-16 sm:py-20">
      <div class="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div class="grid gap-12 lg:grid-cols-12 lg:items-center">
          <div class="lg:col-span-6">
            <span class="text-xs font-bold tracking-wider text-blue-600 uppercase">How Tapit Works</span>
            <h2 class="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
              From chaotic receipts to settled balances in three steps
            </h2>

            <ol class="mt-8 space-y-6">
              <li class="flex gap-4">
                <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-600 text-sm font-extrabold text-white">1</span>
                <div>
                  <h3 class="text-base font-bold text-slate-900">Create a group or start in Guest Mode</h3>
                  <p class="mt-1 text-sm leading-relaxed text-slate-600">
                    Open Home, Trip, Couple, Family, Friends, or Personal tracking right away—invite roommates or travel buddies with a 6-character code or QR.
                  </p>
                </div>
              </li>
              <li class="flex gap-4">
                <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-600 text-sm font-extrabold text-white">2</span>
                <div>
                  <h3 class="text-base font-bold text-slate-900">Log expenses in 10 seconds, even offline</h3>
                  <p class="mt-1 text-sm leading-relaxed text-slate-600">
                    Pick any split rule, record multiple payers, attach a photo, or chat inside expense comments without waiting for network signal.
                  </p>
                </div>
              </li>
              <li class="flex gap-4">
                <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-600 text-sm font-extrabold text-white">3</span>
                <div>
                  <h3 class="text-base font-bold text-slate-900">Simplify debts, pay via UPI &amp; mark settled</h3>
                  <p class="mt-1 text-sm leading-relaxed text-slate-600">
                    Share simplified transfer amounts, settle cleanly using your preferred payment app, log the repayment, and export CSV archives anytime.
                  </p>
                </div>
              </li>
            </ol>
          </div>

          <div class="space-y-6 lg:col-span-6">
            <div class="overflow-hidden rounded-3xl border border-slate-200 bg-slate-50 p-6">
              <img
                src="images/tapit-feature-banner.jpg"
                alt="Tapit – Split Expenses promotional graphic highlighting free Android expense sharing"
                width="1024"
                height="500"
                loading="lazy"
                decoding="async"
                class="w-full rounded-2xl border border-slate-200/70 object-cover"
              />
              <div class="mt-6 grid gap-4 sm:grid-cols-2">
                <div class="rounded-xl bg-white p-4 border border-slate-200/80">
                  <p class="text-sm font-bold text-slate-900">Respects your privacy</p>
                  <p class="mt-1 text-xs leading-relaxed text-slate-600">
                    Zero ad trackers, no broad storage permissions, and zero SMS inbox scraping.
                  </p>
                </div>
                <div class="rounded-xl bg-white p-4 border border-slate-200/80">
                  <p class="text-sm font-bold text-slate-900">Built for multi-currency travel</p>
                  <p class="mt-1 text-xs leading-relaxed text-slate-600">
                    Keep INR, USD, EUR, GBP, and foreign trip currencies cleanly separated without surprise distortion.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Latest Blog Articles -->
    <section class="bg-slate-50/70 py-16 sm:py-20">
      <div class="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div class="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <span class="text-xs font-bold tracking-wider text-blue-600 uppercase">Practical Guides</span>
            <h2 class="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
              Latest from the Tapit Blog
            </h2>
            <p class="mt-2 text-base text-slate-600">
              Honest app comparisons, trip settlement playbooks, and household budgeting guides for India.
            </p>
          </div>
          <a
            routerLink="/blog"
            class="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:border-blue-300 hover:text-blue-700"
          >
            <span>Browse all articles</span>
            <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
            </svg>
          </a>
        </div>

        <div class="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          @for (post of latestPosts; track post.slug) {
            <app-blog-card [post]="post" />
          }
        </div>
      </div>
    </section>

    <!-- FAQ -->
    <section class="bg-white py-16 sm:py-20">
      <div class="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
        <div class="text-center">
          <span class="text-xs font-bold tracking-wider text-blue-600 uppercase">Questions &amp; Answers</span>
          <h2 class="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
            Frequently asked questions
          </h2>
          <p class="mt-3 text-base text-slate-600">
            Clear, upfront answers on pricing, offline sync, privacy, and supported platforms.
          </p>
        </div>

        <div class="mt-10">
          <app-faq-accordion [faqs]="faqs" />
        </div>
      </div>
    </section>

    <!-- Bottom CTA -->
    <section class="border-t border-slate-100 bg-blue-600 py-14 text-white sm:py-16">
      <div class="mx-auto flex max-w-5xl flex-col items-center justify-between gap-8 px-4 text-center sm:px-6 lg:flex-row lg:px-8 lg:text-left">
        <div class="max-w-xl">
          <h2 class="text-3xl font-extrabold tracking-tight sm:text-4xl">
            Ready for zero-drama shared expenses?
          </h2>
          <p class="mt-3 text-base leading-relaxed text-blue-100 sm:text-lg">
            Download Tapit free on Android and start splitting with roommates, travel groups, or tracking personal spending in under a minute.
          </p>
        </div>
        <div class="shrink-0">
          <app-play-cta variant="white" />
        </div>
      </div>
    </section>
  `,
})
export class HomePageComponent {
  private readonly blogService = inject(BlogService);
  private readonly seo = inject(SeoService);

  readonly heroHeadline = SITE_CONFIG.heroHeadline;
  readonly screens = APP_SCREENS;
  readonly activeScreen = signal<AppScreenItem>(APP_SCREENS[0]);
  readonly latestPosts = this.blogService.getLatestSummaries(6);
  readonly faqs = HOME_FAQS;

  constructor() {
    this.seo.update({
      title: 'Tapit – Split Expenses | Free Group & Personal Expense App (Android)',
      description:
        'Split expenses, not friendships. Tapit is a free Android app for splitting bills with friends, roommates, trips, and personal tracking—offline-first with zero ads.',
      path: '/',
      ogType: 'website',
      keywords: [
        'split expenses app india',
        'free splitwise alternative android',
        'group expense tracker',
        'roommate bill splitter',
        'tapit split expenses',
      ],
      schemas: [
        this.seo.organizationSchema(),
        this.seo.websiteSchema(),
        this.seo.softwareApplicationSchema(),
        this.seo.faqSchema(HOME_FAQS),
      ],
    });
  }

  selectScreen(screen: AppScreenItem): void {
    this.activeScreen.set(screen);
  }
}
