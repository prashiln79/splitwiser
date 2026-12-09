import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AdminAuthService } from '../admin-auth.service';
import { AdminDirectFirestoreService, type FirestoreAdminEntry } from '../admin-direct-firestore.service';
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
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-base font-extrabold text-[var(--text-strong)]">Firebase &amp; Mode Diagnostics</h3>
              <p class="mt-0.5 text-xs text-[var(--text-muted)]">
                Current runtime automatically selects Cloud Functions when Blaze <code>adminApi</code> is reachable, or Direct Firestore on Spark Free Tier.
              </p>
            </div>
            <button
              type="button"
              (click)="runPing()"
              [disabled]="pingRunning()"
              class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs font-bold text-[var(--text-strong)] hover:border-[var(--accent)] disabled:opacity-50"
            >
              {{ pingRunning() ? 'Testing...' : 'Test Firestore Ping' }}
            </button>
          </div>

          <div class="mt-4 grid grid-cols-2 gap-3 text-xs">
            <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
              <p class="text-[11px] font-bold text-[var(--text-muted)] uppercase">Execution Mode</p>
              <p class="mt-1 font-extrabold text-[var(--text-strong)]">
                {{ authService.backendMode() === 'backend' ? 'Cloud Functions (Admin SDK)' : 'Direct Firestore (Spark)' }}
              </p>
            </div>
            <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
              <p class="text-[11px] font-bold text-[var(--text-muted)] uppercase">Verification Source</p>
              <p class="mt-1 font-extrabold text-[var(--text-strong)]">
                {{ authService.adminSource() || 'allowlist' }}
              </p>
            </div>
          </div>

          @if (pingResult(); as ping) {
            <div
              [class]="ping.ok
                ? 'mt-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs font-semibold text-emerald-800 dark:text-emerald-200'
                : 'mt-3 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs font-semibold text-rose-800 dark:text-rose-200'"
            >
              {{ ping.message }}
            </div>
          }
        </div>

        <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-base font-extrabold text-[var(--text-strong)]">Firestore Admin Registry</h3>
              <p class="mt-0.5 text-xs text-[var(--text-muted)]">
                Manage extra admin emails in <code>splitwiser/admin/admins</code> (works on Spark Free Tier alongside hardcoded allowlist).
              </p>
            </div>
            <button
              type="button"
              (click)="loadAdminRegistry()"
              [disabled]="registryLoading()"
              class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs font-bold text-[var(--text-strong)] hover:border-[var(--accent)] disabled:opacity-50"
            >
              Refresh
            </button>
          </div>

          <form (ngSubmit)="addAdmin()" class="mt-4 flex flex-col gap-2 sm:flex-row">
            <input
              type="email"
              name="newAdminEmail"
              required
              [ngModel]="newAdminEmail()"
              (ngModelChange)="newAdminEmail.set($event)"
              placeholder="colleague&#64;example.com"
              class="flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs text-[var(--text-strong)]"
            />
            <input
              type="text"
              name="newAdminNote"
              [ngModel]="newAdminNote()"
              (ngModelChange)="newAdminNote.set($event)"
              placeholder="Role / note"
              class="sm:w-36 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs text-[var(--text-strong)]"
            />
            <button
              type="submit"
              [disabled]="registrySaving()"
              class="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-bold text-[var(--accent-contrast)] disabled:opacity-50"
            >
              {{ registrySaving() ? 'Adding...' : 'Add Admin' }}
            </button>
          </form>

          @if (registryNotice()) {
            <p class="mt-2 text-xs font-semibold text-[var(--accent)]">{{ registryNotice() }}</p>
          }

          <div class="mt-3 space-y-2">
            @for (entry of adminRegistry(); track entry.id) {
              <div class="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs">
                <div class="min-w-0">
                  <p class="truncate font-bold text-[var(--text-strong)]">{{ entry.email }}</p>
                  @if (entry.note) {
                    <p class="truncate text-[11px] text-[var(--text-muted)]">{{ entry.note }}</p>
                  }
                </div>
                <button
                  type="button"
                  (click)="removeAdmin(entry)"
                  [disabled]="entry.email.toLowerCase() === (authService.adminIdentity()?.email || '').toLowerCase()"
                  class="rounded-lg border border-rose-500/35 px-2.5 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-500/10 disabled:opacity-40 dark:text-rose-300"
                >
                  Remove
                </button>
              </div>
            } @empty {
              <p class="rounded-xl border border-dashed border-[var(--border)] p-3 text-xs text-[var(--text-muted)]">
                No extra Firestore admin registry docs yet. Primary access is active via <code>ADMIN_ALLOWED_EMAILS</code>.
              </p>
            }
          </div>
        </div>

        <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <h3 class="text-base font-extrabold text-[var(--text-strong)]">Backend API Configuration</h3>
          <p class="mt-1 text-xs text-[var(--text-muted)]">
            When Cloud Functions are deployed on Firebase Blaze, requests carrying <code>admin: true</code> custom claims authenticate against this endpoint.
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
            <li>&bull; Self-deletion protection &amp; shared transaction anonymization: enforced in both Backend Cloud Functions &amp; Direct Firestore Mode</li>
          </ul>
        </div>
      </div>
    </div>
  `,
})
export class AdminSettingsComponent implements OnInit {
  readonly authService = inject(AdminAuthService);
  private readonly directFs = inject(AdminDirectFirestoreService);

  readonly activeMaxDays = signal(this.authService.thresholds().activeMaxDays);
  readonly recentInactiveMaxDays = signal(this.authService.thresholds().recentInactiveMaxDays);
  readonly inactiveMaxDays = signal(this.authService.thresholds().inactiveMaxDays);
  readonly deletionCandidateDays = signal(this.authService.thresholds().deletionCandidateDays);
  readonly recentlyCreatedGraceDays = signal(this.authService.thresholds().recentlyCreatedGraceDays);
  readonly thresholdNotice = signal<string | null>(null);

  readonly apiUrlInput = signal(this.authService.apiBaseUrl());
  readonly apiNotice = signal<string | null>(null);

  readonly pingRunning = signal(false);
  readonly pingResult = signal<{ ok: boolean; latencyMs: number; message: string } | null>(null);
  readonly adminRegistry = signal<FirestoreAdminEntry[]>([]);
  readonly registryLoading = signal(false);
  readonly registrySaving = signal(false);
  readonly registryNotice = signal<string | null>(null);
  readonly newAdminEmail = signal('');
  readonly newAdminNote = signal('');

  ngOnInit(): void {
    void this.loadAdminRegistry();
  }

  async runPing(): Promise<void> {
    this.pingRunning.set(true);
    try {
      const res = await this.directFs.pingFirestore();
      this.pingResult.set(res);
    } finally {
      this.pingRunning.set(false);
    }
  }

  async loadAdminRegistry(): Promise<void> {
    this.registryLoading.set(true);
    try {
      const entries = await this.directFs.listAdminRegistry();
      this.adminRegistry.set(entries);
    } catch (err: any) {
      this.registryNotice.set(err?.message || 'Unable to load admin registry.');
    } finally {
      this.registryLoading.set(false);
    }
  }

  async addAdmin(): Promise<void> {
    const email = this.newAdminEmail().trim();
    if (!email) return;
    this.registrySaving.set(true);
    this.registryNotice.set(null);
    try {
      await this.directFs.addAdminRegistry(email, this.newAdminNote());
      this.newAdminEmail.set('');
      this.newAdminNote.set('');
      this.registryNotice.set(`Added ${email} to Firestore admin registry.`);
      await this.loadAdminRegistry();
    } catch (err: any) {
      this.registryNotice.set(err?.message || 'Failed to add administrator.');
    } finally {
      this.registrySaving.set(false);
    }
  }

  async removeAdmin(entry: FirestoreAdminEntry): Promise<void> {
    this.registryNotice.set(null);
    try {
      await this.directFs.removeAdminRegistry(entry.id);
      this.registryNotice.set(`Removed ${entry.email} from Firestore admin registry.`);
      await this.loadAdminRegistry();
    } catch (err: any) {
      this.registryNotice.set(err?.message || 'Failed to remove administrator.');
    }
  }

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
