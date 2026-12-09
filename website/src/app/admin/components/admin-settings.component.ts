import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AdminAuthService } from '../admin-auth.service';
import { DEFAULT_ACTIVITY_THRESHOLDS } from '../admin.config';

@Component({
  selector: 'app-admin-settings',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="grid gap-6 lg:grid-cols-2">
      <!-- Activity Classification Thresholds -->
      <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <h3 class="text-base font-extrabold text-[var(--text-strong)]">Activity Classification Thresholds</h3>
        <p class="mt-1 text-xs text-[var(--text-muted)]">
          Configure app inactivity cutoffs (evaluated against verified <code>lastActiveAt</code> app activity).
        </p>

        <div class="mt-4 grid grid-cols-2 gap-3 text-xs">
          <div>
            <label for="th-active" class="block font-bold text-[var(--text-strong)]">Active Window (max days)</label>
            <input
              id="th-active"
              type="number"
              min="1"
              [ngModel]="activeMaxDays()"
              (ngModelChange)="activeMaxDays.set(+$event || 29)"
              class="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--text-strong)]"
            />
          </div>
          <div>
            <label for="th-recent" class="block font-bold text-[var(--text-strong)]">Recently Inactive Max</label>
            <input
              id="th-recent"
              type="number"
              min="2"
              [ngModel]="recentInactiveMaxDays()"
              (ngModelChange)="recentInactiveMaxDays.set(+$event || 89)"
              class="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--text-strong)]"
            />
          </div>
          <div>
            <label for="th-inactive" class="block font-bold text-[var(--text-strong)]">Inactive Max (before 180d+)</label>
            <input
              id="th-inactive"
              type="number"
              min="3"
              [ngModel]="inactiveMaxDays()"
              (ngModelChange)="inactiveMaxDays.set(+$event || 179)"
              class="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--text-strong)]"
            />
          </div>
          <div>
            <label for="th-del" class="block font-bold text-[var(--text-strong)]">Deletion Candidate Default</label>
            <input
              id="th-del"
              type="number"
              min="1"
              [ngModel]="deletionCandidateDays()"
              (ngModelChange)="deletionCandidateDays.set(+$event || 90)"
              class="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--text-strong)]"
            />
          </div>
          <div class="col-span-2">
            <label for="th-grace" class="block font-bold text-[var(--text-strong)]">New User Protection Grace Period (days)</label>
            <input
              id="th-grace"
              type="number"
              min="1"
              [ngModel]="recentlyCreatedGraceDays()"
              (ngModelChange)="recentlyCreatedGraceDays.set(+$event || 14)"
              class="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--text-strong)]"
            />
          </div>
        </div>

        @if (thresholdNotice()) {
          <p class="mt-3 text-xs font-bold text-[var(--accent)]">{{ thresholdNotice() }}</p>
        }

        <div class="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            (click)="saveThresholds()"
            class="btn-tactile px-4 py-2 text-xs"
          >
            Save Classification Rules
          </button>
          <button
            type="button"
            (click)="resetThresholds()"
            class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-2 text-xs font-bold text-[var(--text-strong)]"
          >
            Reset Defaults
          </button>
        </div>
      </div>

      <!-- Backend API & Security Diagnostics -->
      <div class="space-y-5">
        <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <h3 class="text-base font-extrabold text-[var(--text-strong)]">Backend API Configuration</h3>
          <p class="mt-1 text-xs text-[var(--text-muted)]">
            All privileged operations verify your Firebase ID token and <code>admin: true</code> custom claim against this endpoint.
          </p>

          <label for="settings-api-url" class="mt-4 block text-xs font-bold text-[var(--text-strong)]">Admin API Base URL</label>
          <input
            id="settings-api-url"
            type="url"
            [ngModel]="apiUrlInput()"
            (ngModelChange)="apiUrlInput.set($event)"
            class="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 font-mono text-xs text-[var(--text-strong)]"
          />
          @if (apiNotice()) {
            <p class="mt-2 text-xs font-bold text-[var(--accent)]">{{ apiNotice() }}</p>
          }

          <div class="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              (click)="saveApiUrl()"
              class="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-bold text-[var(--accent-contrast)]"
            >
              Update API Endpoint
            </button>
            <button
              type="button"
              (click)="resetApiUrl()"
              class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-2 text-xs font-bold text-[var(--text-strong)]"
            >
              Use Default Production URL
            </button>
          </div>
        </div>

        <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-xs">
          <h3 class="text-sm font-extrabold text-[var(--text-strong)]">Active Security Posture</h3>
          <ul class="mt-3 space-y-2 text-[var(--text-muted)]">
            <li>&bull; Active Admin Count: <strong class="text-[var(--text-strong)]">{{ authService.adminCount() }}</strong> (last admin protected against deletion)</li>
            <li>&bull; Signed-In Admin: <strong class="text-[var(--text-strong)]">{{ authService.adminIdentity()?.email || authService.adminIdentity()?.uid }}</strong></li>
            <li>&bull; Admin backend endpoints verify Firebase ID tokens + <code>admin: true</code> custom claims (ensure <code>firestore.rules</code> locks <code>/splitwiser/admin/**</code> before production rollout)</li>
            <li>&bull; Self-deletion protection &amp; shared transaction anonymization: enforced on backend</li>
          </ul>
        </div>
      </div>
    </div>
  `,
})
export class AdminSettingsComponent {
  readonly authService = inject(AdminAuthService);

  readonly activeMaxDays = signal(this.authService.thresholds().activeMaxDays);
  readonly recentInactiveMaxDays = signal(this.authService.thresholds().recentInactiveMaxDays);
  readonly inactiveMaxDays = signal(this.authService.thresholds().inactiveMaxDays);
  readonly deletionCandidateDays = signal(this.authService.thresholds().deletionCandidateDays);
  readonly recentlyCreatedGraceDays = signal(this.authService.thresholds().recentlyCreatedGraceDays);
  readonly thresholdNotice = signal<string | null>(null);

  readonly apiUrlInput = signal(this.authService.apiBaseUrl());
  readonly apiNotice = signal<string | null>(null);

  saveThresholds(): void {
    this.authService.saveThresholds({
      activeMaxDays: this.activeMaxDays(),
      recentInactiveMaxDays: this.recentInactiveMaxDays(),
      inactiveMaxDays: this.inactiveMaxDays(),
      deletionCandidateDays: this.deletionCandidateDays(),
      recentlyCreatedGraceDays: this.recentlyCreatedGraceDays(),
    });
    this.thresholdNotice.set('Saved activity classification thresholds.');
  }

  resetThresholds(): void {
    this.authService.saveThresholds({ ...DEFAULT_ACTIVITY_THRESHOLDS });
    this.activeMaxDays.set(DEFAULT_ACTIVITY_THRESHOLDS.activeMaxDays);
    this.recentInactiveMaxDays.set(DEFAULT_ACTIVITY_THRESHOLDS.recentInactiveMaxDays);
    this.inactiveMaxDays.set(DEFAULT_ACTIVITY_THRESHOLDS.inactiveMaxDays);
    this.deletionCandidateDays.set(DEFAULT_ACTIVITY_THRESHOLDS.deletionCandidateDays);
    this.recentlyCreatedGraceDays.set(DEFAULT_ACTIVITY_THRESHOLDS.recentlyCreatedGraceDays);
    this.thresholdNotice.set('Restored default classification thresholds.');
  }

  saveApiUrl(): void {
    try {
      this.authService.saveApiBaseUrl(this.apiUrlInput());
      this.apiNotice.set('Saved Admin API endpoint.');
    } catch (err: any) {
      this.apiNotice.set(err?.message || 'Invalid URL.');
    }
  }

  resetApiUrl(): void {
    this.authService.resetApiBaseUrl();
    this.apiUrlInput.set(this.authService.apiBaseUrl());
    this.apiNotice.set('Restored production Cloud Functions endpoint.');
  }
}
