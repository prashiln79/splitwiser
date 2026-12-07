import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BreadcrumbsComponent } from '../components/breadcrumbs.component';
import { SITE_CONFIG } from '../data/site.config';
import { SeoService, type BreadcrumbItem } from '../services/seo.service';

@Component({
  selector: 'app-delete-account-page',
  imports: [RouterLink, BreadcrumbsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="relative overflow-hidden border-b border-[var(--border)] py-12 sm:py-16">
      <div class="hero-facets-pattern" aria-hidden="true"></div>
      <div class="relative z-10 mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <app-breadcrumbs [items]="breadcrumbs" />
        <span class="text-xs font-bold tracking-wider text-[var(--accent)] uppercase">Account &amp; Data Control</span>
        <h1 class="mt-2 text-3xl font-black tracking-tight text-[var(--text-strong)] sm:text-5xl">
          Delete Your Tapit Account &amp; Data
        </h1>
        <p class="mt-4 max-w-3xl text-base leading-relaxed text-[var(--text)] sm:text-lg">
          Account and associated cloud data deletion options for <strong>Tapit – Split Expenses</strong> ({{ packageId }}).
        </p>
      </div>
    </section>

    <section class="py-12 sm:py-16">
      <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div class="article-prose max-w-4xl">
        <h2>Option 1: Delete Immediately Inside the Android App</h2>
        <ol>
          <li>Open <strong>Tapit – Split Expenses</strong> on your Android phone.</li>
          <li>Navigate to the <strong>Profile / Settings</strong> tab.</li>
          <li>Select <strong>Delete Account</strong> and confirm the prompt.</li>
        </ol>

        <h2>Option 2: Request Deletion via Email (Uninstalled App)</h2>
        <p>
          If you have already uninstalled Tapit and want your Firebase Authentication account and associated cloud records removed, email <a [href]="'mailto:' + email + '?subject=Tapit%20Account%20Deletion%20Request'">{{ email }}</a> from your registered email address with the subject <strong>"Tapit Account Deletion Request"</strong>. Verified requests are completed within 7 business days.
        </p>

        <h2>What Gets Deleted vs What Stays Shared</h2>
        <ul>
          <li><strong>Deleted permanently:</strong> Your authentication profile, email/display linkage, local app SQLite cache (when deleted from device or uninstalled), personal ledger records, and uploaded profile avatars.</li>
          <li><strong>Shared group integrity:</strong> Historical shared expenses inside multi-member groups are anonymized or retained structurally so other roommates/trip members do not lose their accounting balance history.</li>
        </ul>

        <p>
          For full data handling terms, review our <a routerLink="/privacy-policy">Privacy Policy</a>.
        </p>
        </div>
      </div>
    </section>
  `,
})
export class DeleteAccountPageComponent {
  private readonly seo = inject(SeoService);
  readonly email = SITE_CONFIG.contactEmail;
  readonly packageId = SITE_CONFIG.packageId;

  readonly breadcrumbs: readonly BreadcrumbItem[] = [
    { name: 'Home', path: '/' },
    { name: 'Privacy Policy', path: '/privacy-policy' },
    { name: 'Delete Account', path: '/delete-account' },
  ];

  constructor() {
    this.seo.update({
      title: 'Delete Account & Data | Tapit – Split Expenses',
      description:
        'Instructions to delete your Tapit – Split Expenses account and associated data directly in-app or by email request.',
      path: '/delete-account',
      robots: 'noindex, follow',
      schemas: [this.seo.breadcrumbSchema(this.breadcrumbs)],
    });
  }
}
