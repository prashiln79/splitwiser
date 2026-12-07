import { isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, PLATFORM_ID, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PlayCtaComponent } from '../components/play-cta.component';
import { SITE_CONFIG } from '../data/site.config';
import { SeoService } from '../services/seo.service';

@Component({
  selector: 'app-download-page',
  imports: [RouterLink, PlayCtaComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="mx-auto max-w-2xl px-4 py-20 text-center sm:px-6">
      <img
        src="images/tapit-icon.png"
        alt="Tapit – Split Expenses icon"
        width="72"
        height="72"
        class="mx-auto h-18 w-18 rounded-2xl border border-[var(--border)] shadow-sm"
      />
      <h1 class="mt-6 text-3xl font-black tracking-tight text-[var(--text-strong)] sm:text-4xl">
        Download Tapit – Split Expenses
      </h1>
      <p class="mt-3 text-base text-[var(--text-muted)]">
        Redirecting you to the official Google Play Store listing for Android...
      </p>
      <div class="mt-8 flex justify-center">
        <app-play-cta variant="gradient" />
      </div>
      <p class="mt-6 text-sm text-[var(--text-muted)]">
        Or explore <a routerLink="/features" class="font-bold text-[var(--accent)] hover:underline">Tapit features</a> &amp; <a routerLink="/blog" class="font-bold text-[var(--accent)] hover:underline">expense guides</a>.
      </p>
    </section>
  `,
})
export class DownloadPageComponent implements OnInit {
  private readonly seo = inject(SeoService);
  private readonly platformId = inject(PLATFORM_ID);

  constructor() {
    this.seo.update({
      title: 'Download Tapit – Split Expenses on Google Play (Android)',
      description: 'Official Google Play Store download link for Tapit – Split Expenses on Android.',
      path: '/download',
      robots: 'noindex, follow',
    });
  }

  ngOnInit(): void {
    if (isPlatformBrowser(this.platformId)) {
      window.location.replace(SITE_CONFIG.playStoreUrl);
    }
  }
}
