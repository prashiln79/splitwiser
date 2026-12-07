import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BreadcrumbsComponent } from '../components/breadcrumbs.component';
import { PlayCtaComponent } from '../components/play-cta.component';
import { SeoService, type BreadcrumbItem } from '../services/seo.service';

interface FeatureGroup {
  badge: string;
  title: string;
  summary: string;
  items: { name: string; detail: string }[];
}

const FEATURE_GROUPS: readonly FeatureGroup[] = [
  {
    badge: 'Splitting & Math',
    title: 'Precision financial engine for every bill scenario',
    summary:
      'Every calculation converts amounts into integer minor units (such as paise) with deterministic largest-remainder distribution so totals reconcile down to the single coin.',
    items: [
      {
        name: '6 Native Split Modes',
        detail: 'Equal, Exact / Unequal amounts, Percentage, Weighted Shares, Adjustments (base equal + personal add-ons), and Itemized receipts with proportional tax & tip.',
      },
      {
        name: 'Multi-Payer Support',
        detail: 'Record expenses paid by two or more friends together (for instance, ₹2,000 cash + ₹1,400 UPI) and net balances cleanly automatically.',
      },
      {
        name: 'Simplify Debts',
        detail: 'Consolidate circular group IOUs into the shortest list of repayment transfers, cutting trip payouts sharply.',
      },
      {
        name: 'Activity Feed & Settlement History',
        detail: 'Review full audit logs across expenses, edits, settlements, and member activity—never lose context months later.',
      },
    ],
  },
  {
    badge: 'Groups, Friends & Onboarding',
    title: 'Structured spaces for flats, trips, families, and solo life',
    summary:
      'Keep household rent separate from weekend vacations while connecting friends quickly on Android.',
    items: [
      {
        name: 'Dedicated Group Types',
        detail: 'Organize spaces for Home, Trip, Couple, Family, Friends, Work / Team, and Other—with instant net status cards (`You are owed` / `You owe`).',
      },
      {
        name: '6-Character Codes & QR Invites',
        detail: 'Share a clean invite code or scannable QR card so roommates and fellow travelers join your ledger in seconds.',
      },
      {
        name: '1-on-1 Direct Friend Balances',
        detail: 'Track one-to-one IOUs outside formal groups alongside overall friend settlement summaries.',
      },
      {
        name: 'Frictionless Guest Mode',
        detail: 'Try adding local groups and expenses immediately as a Guest and link a Google or Email account later without losing your data.',
      },
    ],
  },
  {
    badge: 'Personal Finance & Analytics',
    title: 'Private personal tracking paired with clear group budgets',
    summary:
      'Separate solo finances cleanly from group debts without running two disconnected finance apps.',
    items: [
      {
        name: 'Isolated Personal Expense Mode',
        detail: 'Every solo entry stays inside your Personal ledger—never leaking into shared group totals or inflating friend debts.',
      },
      {
        name: 'Monthly Statistics (`All` / `Shared` / `Personal`)',
        detail: 'Compare 6-month spending bars and drill into interactive Category and Subcategory donut charts.',
      },
      {
        name: 'Group Budgets with Local Alerts',
        detail: 'Configure Weekly, Monthly, or One-Time / Trip budgets with calm progress threshold notifications at 75%, 90%, and 100%.',
      },
      {
        name: 'Custom Categories Inline',
        detail: 'Toggle group-specific categories and create custom categories with icons directly inside the Add Expense flow.',
      },
    ],
  },
  {
    badge: 'Offline Sync, Security & Productivity',
    title: 'Reliable in mountains, basements, and multi-currency trips',
    summary:
      'Engineered offline-first from the ground up with SQLite + Cloud Firestore synchronization.',
    items: [
      {
        name: 'Offline SQLite + Auto-Sync Queue',
        detail: 'Create and edit expenses, settlements, and comments completely offline—queued changes push smoothly once internet returns.',
      },
      {
        name: 'Shared Expense Comments',
        detail: 'Hold contextual conversations directly inside specific bills (with offline sync) instead of burying clarifications in WhatsApp.',
      },
      {
        name: 'Multi-Currency Isolation + Conversions',
        detail: 'Track INR alongside USD, EUR, GBP, THB, AED, and more cleanly separated, plus log manual currency conversions.',
      },
      {
        name: 'Private Receipts, Smart Hints & Exports',
        detail: 'Attach receipt photos securely via the Android system photo picker (no broad storage scan), get on-device category & duplicate hints, lock with PIN/Biometrics, switch Light/Dark theme across 8 languages, and export CSV anytime.',
      },
    ],
  },
];

@Component({
  selector: 'app-features-page',
  imports: [RouterLink, BreadcrumbsComponent, PlayCtaComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="border-b border-slate-100 bg-gradient-to-b from-blue-50/60 to-white py-12 sm:py-16">
      <div class="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
        <app-breadcrumbs [items]="breadcrumbs" />
        <div class="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div class="max-w-2xl">
            <span class="text-xs font-bold tracking-wider text-blue-600 uppercase">Features</span>
            <h1 class="mt-2 text-3xl font-black tracking-tight text-slate-900 sm:text-5xl">
              Every capability inside Tapit, free with zero ads
            </h1>
            <p class="mt-4 text-lg leading-relaxed text-slate-600">
              Built for roommates, friends, couples, families, and travelers on Android who value exact math, offline speed, and privacy.
            </p>
          </div>
          <div class="shrink-0">
            <app-play-cta variant="primary" />
          </div>
        </div>
      </div>
    </section>

    <section class="py-12 sm:py-16">
      <div class="mx-auto max-w-5xl space-y-14 px-4 sm:px-6 lg:px-8">
        @for (group of featureGroups; track group.badge) {
          <div class="rounded-3xl border border-slate-200 bg-white p-6 sm:p-8">
            <div class="max-w-2xl">
              <span class="inline-block rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700">
                {{ group.badge }}
              </span>
              <h2 class="mt-3 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                {{ group.title }}
              </h2>
              <p class="mt-2.5 text-sm leading-relaxed text-slate-600 sm:text-base">
                {{ group.summary }}
              </p>
            </div>

            <div class="mt-7 grid gap-5 sm:grid-cols-2">
              @for (item of group.items; track item.name) {
                <div class="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-5">
                  <h3 class="text-base font-bold text-slate-900">{{ item.name }}</h3>
                  <p class="mt-1.5 text-sm leading-relaxed text-slate-600">{{ item.detail }}</p>
                </div>
              }
            </div>
          </div>
        }

        <!-- Honest Scope Transparency Note -->
        <div class="rounded-3xl border border-blue-200 bg-blue-50/60 p-6 sm:p-8">
          <h2 class="text-xl font-extrabold text-slate-900">What Tapit intentionally does not do</h2>
          <p class="mt-2 text-sm leading-relaxed text-slate-700 sm:text-base">
            We believe clarity builds trust. Tapit does <strong>not</strong> scrape your bank SMS inbox, does <strong>not</strong> collect ad identifiers or show promotional popups, and does <strong>not</strong> execute money transfers directly inside the app (you settle cleanly via your preferred UPI/cash method and tap Settle Up to record it). Currently Tapit is Android-only on Google Play.
          </p>
          <div class="mt-5 flex flex-wrap items-center gap-4">
            <a routerLink="/blog/best-free-splitwise-alternatives-india" class="text-sm font-bold text-blue-700 hover:underline">
              Read Splitwise Alternatives Comparison →
            </a>
            <a routerLink="/privacy-policy" class="text-sm font-bold text-slate-700 hover:text-blue-700 hover:underline">
              Review Data Safety &amp; Privacy →
            </a>
          </div>
        </div>
      </div>
    </section>
  `,
})
export class FeaturesPageComponent {
  private readonly seo = inject(SeoService);

  readonly featureGroups = FEATURE_GROUPS;
  readonly breadcrumbs: readonly BreadcrumbItem[] = [
    { name: 'Home', path: '/' },
    { name: 'Features', path: '/features' },
  ];

  constructor() {
    this.seo.update({
      title: 'Features | Tapit – 6 Split Modes, Offline Sync, Budgets & Personal Tracker',
      description:
        'Explore Tapit features on Android: 6 split modes, multi-payer bills, simplify debts, isolated personal expense tracking, group budgets, comments, offline SQLite sync, and CSV export.',
      path: '/features',
      ogType: 'website',
      schemas: [
        this.seo.softwareApplicationSchema(),
        this.seo.breadcrumbSchema(this.breadcrumbs),
      ],
    });
  }
}
