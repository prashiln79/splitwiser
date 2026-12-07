import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SITE_CONFIG } from '../data/site.config';
import { PlayCtaComponent } from './play-cta.component';

@Component({
  selector: 'app-footer',
  imports: [RouterLink, PlayCtaComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <footer class="border-t border-slate-200 bg-slate-50">
      <div class="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
        <div class="grid gap-10 md:grid-cols-2 lg:grid-cols-4">
          <div class="space-y-4">
            <a routerLink="/" class="inline-flex items-center gap-2.5">
              <img
                src="images/tapit-icon.png"
                alt="Tapit – Split Expenses logo"
                width="36"
                height="36"
                class="h-9 w-9 rounded-xl border border-slate-200 object-cover"
              />
              <span class="text-lg font-extrabold tracking-tight text-slate-900">Tapit</span>
            </a>
            <p class="text-sm leading-relaxed text-slate-600">
              Free group bill splitting and personal expense tracking on Android. Offline-first, zero ads, built in Goa, India.
            </p>
            <app-play-cta variant="dark" />
          </div>

          <div>
            <h2 class="text-xs font-bold tracking-wider text-slate-900 uppercase">Product</h2>
            <ul class="mt-4 space-y-2.5 text-sm text-slate-600">
              <li><a routerLink="/" class="hover:text-blue-600">Home</a></li>
              <li><a routerLink="/features" class="hover:text-blue-600">All Features</a></li>
              <li><a routerLink="/about" class="hover:text-blue-600">About Tapit</a></li>
              <li><a routerLink="/blog" class="hover:text-blue-600">Expense Guides Blog</a></li>
              <li>
                <a [href]="playStoreUrl" target="_blank" rel="noopener noreferrer" class="hover:text-blue-600">
                  Google Play Store
                </a>
              </li>
            </ul>
          </div>

          <div>
            <h2 class="text-xs font-bold tracking-wider text-slate-900 uppercase">Popular Guides</h2>
            <ul class="mt-4 space-y-2.5 text-sm text-slate-600">
              <li>
                <a routerLink="/blog/best-free-splitwise-alternatives-india" class="hover:text-blue-600">
                  Best Free Splitwise Alternatives
                </a>
              </li>
              <li>
                <a routerLink="/blog/how-to-manage-shared-expenses-between-roommates" class="hover:text-blue-600">
                  Roommate Expense System
                </a>
              </li>
              <li>
                <a routerLink="/blog/best-apps-to-split-bills-during-group-trips" class="hover:text-blue-600">
                  Group Trip Bill Splitting Apps
                </a>
              </li>
              <li>
                <a routerLink="/blog/how-to-calculate-shared-expenses-between-friends" class="hover:text-blue-600">
                  6 Bill Splitting Formulas
                </a>
              </li>
            </ul>
          </div>

          <div>
            <h2 class="text-xs font-bold tracking-wider text-slate-900 uppercase">Legal &amp; Support</h2>
            <ul class="mt-4 space-y-2.5 text-sm text-slate-600">
              <li><a routerLink="/privacy-policy" class="hover:text-blue-600">Privacy Policy</a></li>
              <li><a routerLink="/delete-account" class="hover:text-blue-600">Delete Account &amp; Data</a></li>
              <li><a routerLink="/contact" class="hover:text-blue-600">Contact Support</a></li>
              <li>
                <a [href]="githubRepoUrl" target="_blank" rel="noopener noreferrer" class="hover:text-blue-600">
                  GitHub Repository
                </a>
              </li>
              <li>
                <a [href]="'mailto:' + contactEmail" class="hover:text-blue-600">
                  {{ contactEmail }}
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div class="mt-12 flex flex-col gap-3 border-t border-slate-200 pt-8 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {{ currentYear }} Tapit – Split Expenses ({{ packageId }}). Built by {{ developerName }}.
          </p>
          <p>Google Play and the Google Play logo are trademarks of Google LLC.</p>
        </div>
      </div>
    </footer>
  `,
})
export class FooterComponent {
  readonly currentYear = new Date().getFullYear();
  readonly playStoreUrl = SITE_CONFIG.playStoreUrl;
  readonly githubRepoUrl = SITE_CONFIG.githubRepoUrl;
  readonly contactEmail = SITE_CONFIG.contactEmail;
  readonly packageId = SITE_CONFIG.packageId;
  readonly developerName = SITE_CONFIG.developerName;
}
