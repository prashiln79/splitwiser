import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SITE_CONFIG } from '../data/site.config';
import { MountainHorizonComponent } from './mountain-horizon.component';

@Component({
  selector: 'app-footer',
  imports: [RouterLink, MountainHorizonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <footer class="site-footer">
      <div class="footer-inner">
        <div class="footer-columns">
          <div class="footer-col is-teal">
            <h4>Tapit</h4>
            <ul>
              <li><a routerLink="/">Overview</a></li>
              <li><a routerLink="/features">All Features</a></li>
              <li><a routerLink="/blog">Expense Guides Blog</a></li>
              <li><a routerLink="/about">About Tapit</a></li>
              <li><a routerLink="/download">Download Redirect</a></li>
            </ul>
          </div>

          <div class="footer-col is-warm">
            <h4>Popular Guides</h4>
            <ul>
              <li><a routerLink="/blog/best-free-splitwise-alternatives-india">Splitwise Alternatives</a></li>
              <li><a routerLink="/blog/how-to-manage-shared-expenses-between-roommates">Roommate Expenses</a></li>
              <li><a routerLink="/blog/best-apps-to-split-bills-during-group-trips">Group Trip Splitting</a></li>
              <li><a routerLink="/blog/how-to-calculate-shared-expenses-between-friends">6 Split Formulas</a></li>
              <li><a routerLink="/blog/how-to-manage-monthly-household-expenses">Household Budgets</a></li>
            </ul>
          </div>

          <div class="footer-col is-neutral">
            <h4>More</h4>
            <ul>
              <li><a routerLink="/privacy-policy">Privacy Policy</a></li>
              <li><a routerLink="/delete-account">Delete Account</a></li>
              <li><a routerLink="/contact">Contact Support</a></li>
              <li>
                <a [href]="githubRepoUrl" target="_blank" rel="noopener noreferrer">GitHub Repo</a>
              </li>
              <li>
                <a [href]="githubIssuesUrl" target="_blank" rel="noopener noreferrer">Report an Issue</a>
              </li>
            </ul>
          </div>
        </div>

        <div class="footer-store">
          <a
            class="google-play-badge"
            [href]="playStoreUrl"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Get Tapit on Google Play"
          >
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M3.6 2.3a1.4 1.4 0 0 0-.6 1.16v17.08c0 .5.23.93.6 1.16l.1.06 9.57-9.57v-.22L3.7 2.24l-.1.06z" fill="#32BBFF" />
              <path d="M16.37 15.07l-3.19-3.19v-.22l3.19-3.19.07.04 3.78 2.15c1.08.61 1.08 1.61 0 2.22l-3.78 2.15-.07.04z" fill="#FFCE00" />
              <path d="M13.1 11.99L4.16 20.93c.33.19.77.17 1.25-.1l8.78-4.99-1.09-3.85z" fill="#F04A49" />
              <path d="M13.1 11.56l1.09-3.85L5.41 2.72c-.48-.27-.92-.29-1.25-.1l8.94 8.94z" fill="#32DE84" />
            </svg>
            <span>
              <span class="google-play-badge-kicker">Get it on</span>
              <span class="google-play-badge-name">Google Play</span>
            </span>
          </a>

          <p class="footer-credit">
            Built by {{ developerName }} &bull; Android package <code>{{ packageId }}</code>
          </p>
        </div>
      </div>

      <app-mountain-horizon variant="footer" />
    </footer>
  `,
})
export class FooterComponent {
  readonly playStoreUrl = SITE_CONFIG.playStoreUrl;
  readonly githubRepoUrl = SITE_CONFIG.githubRepoUrl;
  readonly githubIssuesUrl = SITE_CONFIG.githubIssuesUrl;
  readonly developerName = SITE_CONFIG.developerName;
  readonly packageId = SITE_CONFIG.packageId;
}
