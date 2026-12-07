import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BreadcrumbsComponent } from '../components/breadcrumbs.component';
import { SITE_CONFIG } from '../data/site.config';
import { SeoService, type BreadcrumbItem } from '../services/seo.service';

@Component({
  selector: 'app-privacy-policy-page',
  imports: [RouterLink, BreadcrumbsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="relative overflow-hidden border-b border-[var(--border)] py-12 sm:py-16">
      <div class="hero-facets-pattern" aria-hidden="true"></div>
      <div class="relative z-10 mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <app-breadcrumbs [items]="breadcrumbs" />
        <span class="text-xs font-bold tracking-wider text-[var(--accent)] uppercase">Legal &amp; Data Safety</span>
        <h1 class="mt-2 text-3xl font-black tracking-tight text-[var(--text-strong)] sm:text-5xl">
          Privacy Policy
        </h1>
        <p class="mt-3 text-sm font-medium text-[var(--text-muted)] sm:text-base">
          Applies to <strong>Tapit – Split Expenses</strong> (package <code class="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-xs">{{ packageId }}</code>) · Effective Date: February 20, 2026
        </p>
      </div>
    </section>

    <section class="py-12 sm:py-16">
      <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div class="article-prose max-w-4xl">
        <p>
          <strong>Prashil Wadkar</strong> built <strong>Tapit – Split Expenses</strong> ({{ packageId }}) as a free Android application with no third-party advertising networks. This Privacy Policy describes how information is collected, stored, protected, and deleted when you use the Tapit app and companion website.
        </p>

        <h2>1. Information We Collect</h2>
        <ul>
          <li>
            <strong>Account &amp; Profile Details:</strong> When signing in with Email/Password or Google Sign-In, Firebase Authentication processes basic profile details (name, email address, and profile avatar if provided). You can also use <strong>Guest Mode</strong> locally on your device before creating a full account.
          </li>
          <li>
            <strong>Expense, Group &amp; Budget Records:</strong> Expenses, split shares, settlements, comments, custom categories, group budgets, and invites you create are stored locally in SQLite on your device and synchronized with Google Cloud Firestore when cloud sync is enabled on a signed-in account.
          </li>
          <li>
            <strong>Receipt Photos (Optional):</strong> When you choose to attach an image to an expense, Tapit uses the Android system photo picker (<code>PickVisualMedia</code>). Tapit does <strong>not</strong> ask for broad photo library or external storage scanning permissions.
          </li>
          <li>
            <strong>Crash Diagnostics:</strong> Crash logs and non-personal stability telemetry may be recorded via Firebase Crashlytics to resolve app errors reliably.
          </li>
        </ul>

        <h2>2. Permissions &amp; Data We Explicitly Do Not Access</h2>
        <ul>
          <li><strong>Zero SMS Inbox Access:</strong> Tapit does not request Android SMS permissions and never reads bank, OTP, or personal text messages.</li>
          <li><strong>Zero Advertising SDKs or Trackers:</strong> Tapit shows zero ads and does not sell, rent, or share personal or financial data with ad networks or data brokers.</li>
          <li><strong>Isolated Personal Mode:</strong> Expenses added under your Personal tracker remain isolated from shared groups and friend balances.</li>
        </ul>

        <h2>3. Security &amp; Local Protection</h2>
        <p>
          Network synchronization with Firebase services runs over encrypted HTTPS/TLS channels. On your Android device, you can additionally enable Tapit's built-in <strong>PIN Passcode</strong> and <strong>Biometric Lock</strong> to protect local access to your ledger.
        </p>

        <h2>4. Account &amp; Data Deletion</h2>
        <p>
          You remain in full control of your records. You can delete your account directly from inside the Tapit mobile app settings or request complete account and cloud record deletion using our dedicated <a routerLink="/delete-account">Account Deletion page</a> or by emailing <a [href]="'mailto:' + email">{{ email }}</a>. Verified email requests are processed within 7 business days.
        </p>

        <h2>5. Children's Privacy</h2>
        <p>
          Tapit is intended for general financial coordination among adults and students and is not directed toward children under 13 years of age. We do not knowingly collect personal information from children under 13.
        </p>

        <h2>6. Changes &amp; Contact</h2>
        <p>
          Any updates to this Privacy Policy will appear on this page with an updated effective date. Questions or privacy requests can be sent anytime to <strong>{{ developer }}</strong> ({{ location }}) at <a [href]="'mailto:' + email">{{ email }}</a> or via the <a routerLink="/contact">Contact page</a>.
        </p>
        </div>
      </div>
    </section>
  `,
})
export class PrivacyPolicyPageComponent {
  private readonly seo = inject(SeoService);

  readonly email = SITE_CONFIG.contactEmail;
  readonly developer = SITE_CONFIG.developerName;
  readonly location = SITE_CONFIG.location;
  readonly packageId = SITE_CONFIG.packageId;

  readonly breadcrumbs: readonly BreadcrumbItem[] = [
    { name: 'Home', path: '/' },
    { name: 'Privacy Policy', path: '/privacy-policy' },
  ];

  constructor() {
    this.seo.update({
      title: 'Privacy Policy | Tapit – Split Expenses',
      description:
        'Read the Privacy Policy for Tapit – Split Expenses (com.prashiln79.splitwiser): zero ads, no SMS scraping, local SQLite storage, Firebase sync, and data deletion rights.',
      path: '/privacy-policy',
      ogType: 'website',
      schemas: [this.seo.breadcrumbSchema(this.breadcrumbs)],
    });
  }
}
