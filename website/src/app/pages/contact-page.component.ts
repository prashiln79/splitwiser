import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { BreadcrumbsComponent } from '../components/breadcrumbs.component';
import { SITE_CONFIG } from '../data/site.config';
import { SeoService, type BreadcrumbItem } from '../services/seo.service';

@Component({
  selector: 'app-contact-page',
  imports: [FormsModule, RouterLink, BreadcrumbsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="relative overflow-hidden border-b border-[var(--border)] py-12 sm:py-16">
      <div class="hero-facets-pattern" aria-hidden="true"></div>
      <div class="relative z-10 mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <app-breadcrumbs [items]="breadcrumbs" />
        <span class="text-xs font-bold tracking-wider text-[var(--accent)] uppercase">Contact &amp; Support</span>
        <h1 class="mt-2 text-3xl font-black tracking-tight text-[var(--text-strong)] sm:text-5xl">
          Get in touch with Tapit support
        </h1>
        <p class="mt-4 max-w-3xl text-lg leading-relaxed text-[var(--text)]">
          Have a bug report, feature idea, Play Store inquiry, or account deletion question? Reach out directly below.
        </p>
      </div>
    </section>

    <section class="py-12 sm:py-16">
      <div class="mx-auto grid max-w-7xl gap-8 px-4 sm:px-6 lg:grid-cols-12 lg:px-8">
        <div class="space-y-5 lg:col-span-5">
          <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <p class="text-xs font-bold tracking-wider text-[var(--accent)] uppercase">Email Support</p>
            <h2 class="mt-1.5 text-lg font-extrabold text-[var(--text-strong)]">Direct Developer Email</h2>
            <p class="mt-2 text-sm text-[var(--text-muted)]">
              For user support, data requests, or partnership questions. Managed directly by {{ developer }} ({{ location }}).
            </p>
            <p class="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2.5 font-mono text-sm font-semibold text-[var(--text-strong)]">
              {{ email }}
            </p>
            <div class="mt-4 flex flex-wrap gap-2.5">
              <a [href]="'mailto:' + email" class="btn-tactile">
                Open Mail App
              </a>
              <button
                type="button"
                (click)="copyEmail()"
                class="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold text-[var(--text-strong)] hover:border-[var(--accent)]"
              >
                {{ copied() ? 'Copied!' : 'Copy Email' }}
              </button>
            </div>
          </div>

          <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <p class="text-xs font-bold tracking-wider text-[var(--accent-warm)] uppercase">Bug Tracker</p>
            <h2 class="mt-1.5 text-lg font-extrabold text-[var(--text-strong)]">GitHub Issues</h2>
            <p class="mt-2 text-sm text-[var(--text-muted)]">
              Report reproducible defects or track technical enhancements cleanly on GitHub.
            </p>
            <a
              [href]="githubIssuesUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="mt-4 inline-flex items-center gap-1.5 text-sm font-bold text-[var(--accent)] hover:underline"
            >
              <span>Open GitHub Issues →</span>
            </a>
          </div>

          <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-6">
            <h2 class="text-base font-extrabold text-[var(--text-strong)]">Looking for data deletion?</h2>
            <p class="mt-1.5 text-sm text-[var(--text-muted)]">
              Follow the self-serve or email deletion instructions on our <a routerLink="/delete-account" class="font-bold text-[var(--accent)] hover:underline">Account Deletion page</a>.
            </p>
          </div>
        </div>

        <div class="lg:col-span-7">
          <div class="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm sm:p-8">
            <h2 class="text-xl font-extrabold text-[var(--text-strong)]">Prepare a structured support message</h2>
            <p class="mt-1.5 text-sm text-[var(--text-muted)]">
              Since this website runs on static GitHub Pages with no hidden tracking scripts, clicking send opens your email client pre-filled cleanly.
            </p>

            <form (ngSubmit)="openDraft()" class="mt-6 space-y-4">
              <div>
                <label for="contact-topic" class="block text-sm font-bold text-[var(--text-strong)]">Topic</label>
                <select
                  id="contact-topic"
                  name="topic"
                  [ngModel]="topic()"
                  (ngModelChange)="topic.set($event)"
                  class="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-sm text-[var(--text-strong)] focus:border-[var(--accent)] focus:bg-[var(--surface)] focus:outline-none"
                >
                  <option value="General Support">General App Question / Support</option>
                  <option value="Bug Report">Bug Report / Sync Issue</option>
                  <option value="Feature Feedback">Feature Suggestion</option>
                  <option value="Privacy / Account Deletion">Privacy or Account Deletion Request</option>
                </select>
              </div>

              <div>
                <label for="contact-name" class="block text-sm font-bold text-[var(--text-strong)]">Your Name</label>
                <input
                  id="contact-name"
                  name="name"
                  type="text"
                  [ngModel]="senderName()"
                  (ngModelChange)="senderName.set($event)"
                  placeholder="e.g. Rohan Sharma"
                  class="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-sm text-[var(--text-strong)] focus:border-[var(--accent)] focus:bg-[var(--surface)] focus:outline-none"
                />
              </div>

              <div>
                <label for="contact-message" class="block text-sm font-bold text-[var(--text-strong)]">Message</label>
                <textarea
                  id="contact-message"
                  name="message"
                  rows="5"
                  [ngModel]="message()"
                  (ngModelChange)="message.set($event)"
                  placeholder="Include your Android version or screenshot notes if reporting a bug..."
                  class="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-sm text-[var(--text-strong)] focus:border-[var(--accent)] focus:bg-[var(--surface)] focus:outline-none"
                ></textarea>
              </div>

              <div class="pt-2">
                <a [href]="mailtoHref()" class="btn-tactile">
                  Compose Email in Mail App →
                </a>
              </div>
            </form>
          </div>
        </div>
      </div>
    </section>
  `,
})
export class ContactPageComponent {
  private readonly seo = inject(SeoService);

  readonly email = SITE_CONFIG.contactEmail;
  readonly developer = SITE_CONFIG.developerName;
  readonly location = SITE_CONFIG.location;
  readonly githubIssuesUrl = SITE_CONFIG.githubIssuesUrl;

  readonly copied = signal(false);
  readonly topic = signal('General Support');
  readonly senderName = signal('');
  readonly message = signal('');

  readonly breadcrumbs: readonly BreadcrumbItem[] = [
    { name: 'Home', path: '/' },
    { name: 'Contact', path: '/contact' },
  ];

  readonly mailtoHref = computed(() => {
    const subject = encodeURIComponent(`[Tapit] ${this.topic()}`);
    const bodyLines = [
      this.senderName().trim() ? `Name: ${this.senderName().trim()}` : '',
      this.message().trim() || 'Hi Prashil, I wanted to reach out regarding Tapit – Split Expenses.',
    ]
      .filter(Boolean)
      .join('\n\n');
    return `mailto:${this.email}?subject=${subject}&body=${encodeURIComponent(bodyLines)}`;
  });

  constructor() {
    this.seo.update({
      title: 'Contact Support | Tapit – Split Expenses',
      description:
        'Contact Tapit – Split Expenses support via email or GitHub Issues for Android help, bug reports, feedback, or privacy inquiries.',
      path: '/contact',
      ogType: 'website',
      schemas: [this.seo.organizationSchema(), this.seo.breadcrumbSchema(this.breadcrumbs)],
    });
  }

  copyEmail(): void {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(this.email).then(() => {
        this.copied.set(true);
        setTimeout(() => this.copied.set(false), 2500);
      });
    }
  }

  openDraft(): void {
    if (typeof window !== 'undefined') {
      window.location.href = this.mailtoHref();
    }
  }
}
