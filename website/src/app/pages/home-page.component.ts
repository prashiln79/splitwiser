import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BlogCardComponent } from '../components/blog-card.component';
import { FaqAccordionComponent } from '../components/faq-accordion.component';
import { MountainHorizonComponent } from '../components/mountain-horizon.component';
import { ZigzagArtComponent, type ZigzagArtKind } from '../components/zigzag-art.component';
import { SITE_CONFIG } from '../data/site.config';
import type { BlogFaq } from '../models/blog.model';
import { BlogService } from '../services/blog.service';
import { SeoService } from '../services/seo.service';

type WorkflowMode = 'personal' | 'trips' | 'home';

interface WorkflowOption {
  summary: string;
  ctaText: string;
  solidCta: boolean;
}

interface ZigzagRow {
  id: string;
  kind: ZigzagArtKind;
  reversed: boolean;
  title: string;
  body: string;
}

const WORKFLOW_DETAILS: Record<WorkflowMode, WorkflowOption> = {
  personal: {
    summary:
      'Includes dedicated Personal expense tracking with smart on-device categories, budgets, and offline SQLite sync.',
    ctaText: 'Get Tapit on Google Play',
    solidCta: false,
  },
  trips: {
    summary:
      'Great for travel groups & friends: isolate multi-currency balances, toggle Simplify Debts, and split 6 ways.',
    ctaText: 'Get Tapit on Google Play',
    solidCta: false,
  },
  home: {
    summary:
      'Built for roommates, couples & families: custom templates, shared budgets with alerts, receipts & CSV exports.',
    ctaText: 'Download Free on Google Play',
    solidCta: true,
  },
};

const ZIGZAG_ROWS: readonly ZigzagRow[] = [
  {
    id: 'personal',
    kind: 'personal',
    reversed: false,
    title: 'Unlimited personal & shared expenses',
    body: 'Log daily purchases in a dedicated Personal ledger or split bills across shared groups with zero limits, cooldown timers, or paywalls.',
  },
  {
    id: 'splits',
    kind: 'splits',
    reversed: true,
    title: 'Six verified bill-splitting modes',
    body: 'Divide any expense equally, by exact amounts, percentages, weighted shares, custom adjustments, or itemized receipt lines—even with multiple payers.',
  },
  {
    id: 'friends',
    kind: 'friends',
    reversed: false,
    title: 'Friends & tailored group templates',
    body: 'Track direct 1-on-1 friend balances or launch Trip, Home, Couple, Family, Friends, and Work groups with 6-character code or QR invites.',
  },
  {
    id: 'currency',
    kind: 'currency',
    reversed: true,
    title: 'Multi-currency isolation & precision',
    body: 'Record expenses across global currencies including 2- and 3-decimal codes like INR, USD, EUR, GBP, and KWD—kept strictly separated per currency with minor-unit accuracy.',
  },
  {
    id: 'charts',
    kind: 'charts',
    reversed: false,
    title: 'Charts, breakdowns & group budgets',
    body: 'Switch between All, Shared, and Personal spending over Daily, Weekly, and 6-Month charts with category donuts and monthly, weekly, or trip budgets (75%/90%/100% alerts).',
  },
  {
    id: 'categories',
    kind: 'categories',
    reversed: true,
    title: 'Smart on-device categorization',
    body: 'Get automatic category and subcategory predictions directly from your title and notes—and let the engine learn from your edits locally without cloud AI APIs.',
  },
  {
    id: 'settlements',
    kind: 'settlements',
    reversed: false,
    title: 'Simplify debts & record settlements',
    body: 'See instant "You owe" and "You are owed" totals, enable Simplify Debts per group to reduce transfer count, and log settled repayments manually.',
  },
  {
    id: 'offline',
    kind: 'offline',
    reversed: true,
    title: 'Offline SQLite & fast expense search',
    body: 'Keep logging, editing, and searching transactions with zero internet signal. Local SQLite persistence automatically syncs queued changes via Cloud Firestore once back online.',
  },
  {
    id: 'security',
    kind: 'security',
    reversed: false,
    title: 'CSV export, biometric lock & 8 languages',
    body: 'Export clean CSV reports anytime, protect access with a PIN passcode or biometrics, and switch effortlessly across Light/Dark themes and 8 supported languages.',
  },
];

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
    question: 'Can friends join quickly or start in Guest mode?',
    answer:
      'Groups use quick 6-character codes or QR invites on Android. You can also start immediately in Guest Mode locally and link a Google or Email account later without losing existing local data.',
  },
  {
    question: 'Is Tapit available on iPhone (iOS)?',
    answer:
      'Tapit is currently built for Android and available free on the Google Play Store. An iOS app is not released yet.',
  },
];

@Component({
  selector: 'app-home-page',
  imports: [
    RouterLink,
    MountainHorizonComponent,
    ZigzagArtComponent,
    BlogCardComponent,
    FaqAccordionComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- Faceted Split Hero + Mountain Horizon (matching previous UI/UX) -->
    <section class="hero-section" aria-labelledby="hero-heading">
      <div class="hero-facets-pattern" aria-hidden="true"></div>

      <div class="hero-inner">
        <div class="hero-copy">
          <h1 id="hero-heading">{{ heroHeadline }}</h1>
          <p>
            Download <strong>Tapit – Split Expenses</strong> for free on Google Play to track personal
            expenses, split shared bills with friends and roommates, and keep every balance clear—even offline.
          </p>
          <p class="hero-secondary-note">
            Or scroll down for details on all 6 split modes, multi-currency isolation, group budgets,
            and practical India expense-sharing guides.
          </p>
        </div>

        <!-- Elevated Right Showcase Card -->
        <aside
          id="hero-widget"
          class="hero-widget"
          [class.is-expanded]="widgetExpanded()"
          aria-label="Tapit highlights selector"
        >
          <p class="eyebrow-card">
            Everything included for <strong>free with zero ads</strong>
          </p>

          <div class="card-divider-label">Personal &amp; Trips</div>

          <div class="plan-stack">
            <button
              type="button"
              class="plan-card"
              [class.is-selected]="selectedMode() === 'personal'"
              [attr.aria-pressed]="selectedMode() === 'personal'"
              (click)="selectMode('personal')"
            >
              <span class="plan-left">
                <svg class="plan-check" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" fill="currentColor" />
                  <path
                    d="M8 12.4l2.7 2.7 5.5-5.8"
                    stroke="#FFFFFF"
                    stroke-width="2.2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
                <span>
                  <span class="plan-title">Personal + Shared</span>
                  <span class="plan-sub">Unlimited bills • Offline</span>
                </span>
              </span>
              <span class="plan-right">
                <span class="plan-rate">₹0</span>
                <span class="plan-note">Forever free</span>
              </span>
            </button>

            <button
              type="button"
              class="plan-card"
              [class.is-selected]="selectedMode() === 'trips'"
              [attr.aria-pressed]="selectedMode() === 'trips'"
              (click)="selectMode('trips')"
            >
              <span class="plan-left">
                <svg class="plan-check" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" fill="currentColor" />
                  <path
                    d="M8 12.4l2.7 2.7 5.5-5.8"
                    stroke="#FFFFFF"
                    stroke-width="2.2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
                <span>
                  <span class="plan-title">Trips &amp; Friends</span>
                  <span class="plan-sub">6 splits • Multi-currency</span>
                </span>
              </span>
              <span class="plan-right">
                <span class="plan-rate">Simplify</span>
                <span class="plan-note">Group debts</span>
              </span>
            </button>
          </div>

          <div class="card-divider-label is-muted">Households &amp; Families</div>

          <div class="plan-stack">
            <button
              type="button"
              class="plan-card"
              data-style="solid"
              [class.is-selected]="selectedMode() === 'home'"
              [attr.aria-pressed]="selectedMode() === 'home'"
              (click)="selectMode('home')"
            >
              <span class="plan-left">
                <svg class="plan-check" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" fill="currentColor" />
                  <path
                    d="M8 12.4l2.7 2.7 5.5-5.8"
                    stroke="#FFFFFF"
                    stroke-width="2.2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
                <span>
                  <span class="plan-title">Home, Couple &amp; Work</span>
                  <span class="plan-sub">Templates • Group budgets</span>
                </span>
              </span>
              <span class="plan-right">
                <span class="plan-rate">CSV</span>
                <span class="plan-note">&amp; alerts</span>
              </span>
            </button>
          </div>

          <p id="card-selected-summary" class="card-selected-summary" aria-live="polite">
            {{ activeWorkflow().summary }}
          </p>

          <a
            id="hero-primary-cta"
            class="btn-tactile btn-hero-cta"
            [class.is-solid-emerald]="activeWorkflow().solidCta"
            [href]="playStoreUrl"
            target="_blank"
            rel="noopener noreferrer"
          >
            {{ activeWorkflow().ctaText }}
          </a>

          <button
            id="toggle-card-options"
            type="button"
            class="expand-options-btn"
            [attr.aria-expanded]="widgetExpanded()"
            (click)="toggleExpanded()"
          >
            {{ widgetExpanded() ? 'Show compact view' : 'View all workflows' }}
          </button>

          <p class="card-legal">
            Android package <code>{{ packageId }}</code>. Guest mode or Google sign-in.
            <br />
            <a routerLink="/download">Direct download link</a> &bull;
            <a routerLink="/privacy-policy">Privacy Policy</a> &bull;
            <a routerLink="/delete-account">Delete Account</a>
          </p>
        </aside>
      </div>

      <app-mountain-horizon variant="hero" />
    </section>

    <!-- Intro Line Directly Beneath Reflection -->
    <section id="features" class="features-intro" aria-label="Included Tapit capabilities">
      <div class="features-intro-inner">
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <polygon points="4,9 16,4 28,9 16,28" fill="#059669" />
          <polygon points="4,9 16,9 16,28" fill="#10B981" />
          <polygon points="16,4 28,9 16,9" fill="#6EE7B7" />
          <polygon points="4,9 16,4 16,9" fill="#A7F3D0" />
          <polygon points="16,9 28,9 16,28" fill="#047857" />
        </svg>
        <p>Use <strong>Tapit</strong> for every personal and shared money workflow:</p>
      </div>
    </section>

    <!-- Alternating Open-Canvas Feature Zigzag -->
    <section class="zigzag-section" aria-label="Tapit verified capabilities">
      @for (row of zigzagRows; track row.id) {
        <article [id]="row.id" class="zigzag-row" [class.is-reversed]="row.reversed">
          <div class="zigzag-art" aria-hidden="true">
            <app-zigzag-art [kind]="row.kind" />
          </div>
          <div class="zigzag-copy">
            <h2>{{ row.title }}</h2>
            <p>{{ row.body }}</p>
          </div>
        </article>
      }
    </section>

    <!-- Full-Bleed Pastel Band ("Plus...") + 2-Column Perks -->
    <section id="plus" aria-labelledby="plus-heading">
      <div class="plus-band">
        <h2 id="plus-heading">Plus...</h2>
      </div>

      <div class="perks-two-col">
        <div class="perk-item">
          <div class="perk-icon" aria-hidden="true">
            <app-zigzag-art kind="diamond" />
          </div>
          <h3>Guest mode &amp; private by default</h3>
          <p>
            Start tracking right away without creating an account, attach optional local receipt
            photos, or delete your account anytime.
          </p>
        </div>

        <div class="perk-item">
          <div class="perk-icon" aria-hidden="true">
            <app-zigzag-art kind="megaphone" />
          </div>
          <h3>A totally ad-free experience</h3>
          <p>
            No advertising SDKs, no interrupted screens, and a strict no-sale guarantee for every
            personal and group expense record.
          </p>
        </div>
      </div>
    </section>

    <!-- Latest Blog Guides (matched calmly to open-canvas theme) -->
    <section class="border-t border-[var(--border)] bg-[var(--surface-subtle)] py-16">
      <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div class="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p class="text-xs font-bold tracking-wider text-[var(--accent)] uppercase">
              Practical Guides for India
            </p>
            <h2 class="mt-1.5 text-3xl font-bold tracking-tight text-[var(--text-strong)]">
              Latest from the Tapit Blog
            </h2>
            <p class="mt-2 max-w-2xl text-base text-[var(--text-muted)]">
              Real playbooks on splitting trip bills, managing roommate rent without spreadsheets, and comparing free Splitwise alternatives.
            </p>
          </div>
          <a routerLink="/blog" class="btn-tactile shrink-0">
            Browse all 10 guides →
          </a>
        </div>

        <div class="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          @for (post of latestPosts; track post.slug) {
            <app-blog-card [post]="post" />
          }
        </div>
      </div>
    </section>

    <!-- FAQ Section -->
    <section class="py-16">
      <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div class="mx-auto max-w-5xl">
          <div class="text-center">
            <p class="text-xs font-bold tracking-wider text-[var(--accent)] uppercase">
              Questions &amp; Answers
            </p>
            <h2 class="mt-2 text-3xl font-bold tracking-tight text-[var(--text-strong)]">
              Frequently asked questions
            </h2>
            <p class="mt-2.5 text-base text-[var(--text-muted)]">
              Clear answers about pricing, offline SQLite sync, privacy, and supported platforms.
            </p>
          </div>

          <div class="mt-8">
            <app-faq-accordion [faqs]="faqs" />
          </div>
        </div>
      </div>
    </section>
  `,
})
export class HomePageComponent {
  private readonly blogService = inject(BlogService);
  private readonly seo = inject(SeoService);

  readonly heroHeadline = SITE_CONFIG.heroHeadline;
  readonly playStoreUrl = SITE_CONFIG.playStoreUrl;
  readonly packageId = SITE_CONFIG.packageId;
  readonly zigzagRows = ZIGZAG_ROWS;
  readonly latestPosts = this.blogService.getLatestSummaries(6);
  readonly faqs = HOME_FAQS;

  readonly selectedMode = signal<WorkflowMode>('personal');
  readonly widgetExpanded = signal(false);

  readonly activeWorkflow = computed(() => WORKFLOW_DETAILS[this.selectedMode()]);

  constructor() {
    this.seo.update({
      title: 'Tapit – Split Expenses | Track Expenses. Split Bills. Stay in Control.',
      description:
        'Split expenses, not friendships. Track everyday personal expenses and share bills with friends, family, roommates, couples, and travel groups in one free, ad-free Android app.',
      path: '/',
      ogType: 'website',
      keywords: [
        'tapit split expenses',
        'free splitwise alternative india',
        'group expense tracker android',
        'roommate bill splitter',
        'offline expense sharing app',
      ],
      schemas: [
        this.seo.organizationSchema(),
        this.seo.websiteSchema(),
        this.seo.softwareApplicationSchema(),
        this.seo.faqSchema(HOME_FAQS),
      ],
    });
  }

  selectMode(mode: WorkflowMode): void {
    this.selectedMode.set(mode);
  }

  toggleExpanded(): void {
    this.widgetExpanded.update((v) => !v);
  }
}
