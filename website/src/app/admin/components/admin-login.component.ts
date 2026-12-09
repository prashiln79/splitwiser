import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AdminAuthService } from '../admin-auth.service';

@Component({
  selector: 'app-admin-login',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mx-auto max-w-xl px-4 py-12 sm:py-16">
      <div class="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm sm:p-8">
        <div class="flex items-center justify-between gap-3">
          <span class="rounded-full border border-[var(--border-card)] bg-[var(--accent-soft)] px-3 py-1 text-xs font-bold tracking-wider text-[var(--accent)] uppercase">
            Internal Admin Console
          </span>
          <span class="text-xs font-semibold text-[var(--text-muted)]">Project: money-manager-b394e</span>
        </div>

        <h1 class="mt-4 text-2xl font-black tracking-tight text-[var(--text-strong)] sm:text-3xl">
          Splitwiser Administrator Sign-In
        </h1>
        <p class="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
          Sign in with your administrator Google account or Email &amp; Password (e.g., <code>prashiln79&#64;gmail.com</code>). Automatically uses Cloud Functions when deployed on Blaze, or Direct Firestore Mode on Spark Free Tier.
        </p>

        @if (authService.status() === 'initializing' || authService.status() === 'verifying') {
          <div class="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-5">
            <p class="text-sm font-bold text-[var(--text-strong)]">
              {{ authService.status() === 'verifying' ? 'Verifying administrator custom claims & backend session...' : 'Initializing secure session...' }}
            </p>
            <div class="mt-3 h-2 w-full overflow-hidden rounded-full bg-[var(--border)]">
              <div class="h-full w-1/2 animate-pulse rounded-full bg-[var(--accent)]"></div>
            </div>
          </div>
        } @else {
          @if (authService.status() === 'unauthorized') {
            <div class="mt-5 rounded-2xl border border-rose-500/35 bg-rose-500/10 p-4 text-sm text-rose-800 dark:text-rose-200">
              <p class="font-bold">Access Rejected</p>
              <p class="mt-1">
                Signed in as <strong>{{ authService.currentEmail() || authService.currentUid() }}</strong>, which is not authorized as a Splitwiser administrator.
              </p>
              @if (authService.authError()) {
                <p class="mt-1.5 text-xs opacity-90">{{ authService.authError() }}</p>
              }
              <p class="mt-2 text-xs opacity-90">
                To grant administrator access, either add this email in Settings &rarr; Admin Registry (or <code>ADMIN_ALLOWED_EMAILS</code>), or set custom claim on Blaze:
                <code class="ml-1 rounded bg-black/10 px-1.5 py-0.5">node functions/scripts/provision-admin.js --email {{ authService.currentEmail() || 'prashiln79&#64;gmail.com' }}</code>
              </p>
              <div class="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  (click)="authService.revalidateSession()"
                  class="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[var(--text-strong)]"
                >
                  Re-check Claims
                </button>
                <button
                  type="button"
                  (click)="authService.signOut()"
                  class="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white"
                >
                  Sign Out
                </button>
              </div>
            </div>
          } @else if (authService.status() === 'session_expired') {
            <div class="mt-5 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200">
              <p class="font-bold">Administrator Session Expired</p>
              <p class="mt-1">{{ authService.authError() || 'Please authenticate again to obtain a fresh Firebase ID token.' }}</p>
            </div>
          } @else if (authService.authError()) {
            <div class="mt-5 rounded-2xl border border-rose-500/35 bg-rose-500/10 p-4 text-sm text-rose-800 dark:text-rose-200">
              {{ authService.authError() }}
            </div>
          }

          <div class="mt-6 space-y-5">
            <button
              type="button"
              (click)="authService.signInWithGoogle()"
              class="btn-tactile w-full justify-center py-3 text-sm"
            >
              <span>Continue with Google Administrator Account</span>
            </button>

            <div class="relative flex items-center py-1">
              <div class="flex-grow border-t border-[var(--border)]"></div>
              <span class="mx-3 text-xs font-semibold text-[var(--text-muted)] uppercase">Or email &amp; password</span>
              <div class="flex-grow border-t border-[var(--border)]"></div>
            </div>

            <form (ngSubmit)="submitEmailLogin()" class="space-y-3">
              <div>
                <label for="admin-email" class="block text-xs font-bold text-[var(--text-strong)]">Administrator Email</label>
                <input
                  id="admin-email"
                  name="email"
                  type="email"
                  autocomplete="email"
                  required
                  [ngModel]="email()"
                  (ngModelChange)="email.set($event)"
                  placeholder="prashiln79&#64;gmail.com"
                  class="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-sm text-[var(--text-strong)]"
                />
              </div>
              <div>
                <label for="admin-password" class="block text-xs font-bold text-[var(--text-strong)]">Password</label>
                <div class="relative mt-1">
                  <input
                    id="admin-password"
                    name="password"
                    [type]="showPassword() ? 'text' : 'password'"
                    autocomplete="current-password"
                    required
                    [ngModel]="password()"
                    (ngModelChange)="password.set($event)"
                    placeholder="••••••••"
                    class="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2.5 pr-16 text-sm text-[var(--text-strong)]"
                  />
                  <button
                    type="button"
                    (click)="showPassword.set(!showPassword())"
                    [attr.aria-label]="showPassword() ? 'Hide password' : 'Show password'"
                    class="absolute inset-y-1.5 right-1.5 rounded-lg px-2.5 text-xs font-bold text-[var(--text-muted)] hover:bg-[var(--surface)] hover:text-[var(--text-strong)]"
                  >
                    {{ showPassword() ? 'Hide' : 'Show' }}
                  </button>
                </div>
              </div>
              <button
                type="submit"
                class="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-2.5 text-sm font-bold text-[var(--text-strong)] hover:border-[var(--accent)]"
              >
                Sign In with Email
              </button>
            </form>
          </div>
        }

        <div class="mt-6 border-t border-[var(--border)] pt-4">
          <button
            type="button"
            (click)="showEndpointConfig.set(!showEndpointConfig())"
            class="text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--accent)]"
          >
            {{ showEndpointConfig() ? 'Hide' : 'Configure' }} Backend Admin API Endpoint
          </button>

          @if (showEndpointConfig()) {
            <div class="mt-3 space-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5">
              <label for="login-api-url" class="block text-xs font-bold text-[var(--text-strong)]">Cloud Functions Admin API URL</label>
              <input
                id="login-api-url"
                type="url"
                [ngModel]="endpointInput()"
                (ngModelChange)="endpointInput.set($event)"
                class="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-xs text-[var(--text-strong)]"
              />
              @if (endpointNotice()) {
                <p class="text-xs font-semibold text-[var(--accent)]">{{ endpointNotice() }}</p>
              }
              <div class="flex flex-wrap gap-2">
                <button
                  type="button"
                  (click)="saveEndpoint()"
                  class="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-bold text-[var(--accent-contrast)]"
                >
                  Save URL
                </button>
                <button
                  type="button"
                  (click)="resetEndpoint()"
                  class="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[var(--text-strong)]"
                >
                  Reset Default
                </button>
              </div>
            </div>
          }
        </div>
      </div>
    </div>
  `,
})
export class AdminLoginComponent {
  readonly authService = inject(AdminAuthService);

  readonly email = signal('');
  readonly password = signal('');
  readonly showPassword = signal(false);
  readonly showEndpointConfig = signal(false);
  readonly endpointInput = signal(this.authService.apiBaseUrl());
  readonly endpointNotice = signal<string | null>(null);

  async submitEmailLogin(): Promise<void> {
    if (!this.email().trim() || !this.password()) return;
    await this.authService.signInWithEmail(this.email(), this.password());
  }

  saveEndpoint(): void {
    try {
      this.authService.saveApiBaseUrl(this.endpointInput());
      this.endpointNotice.set('Saved backend API endpoint.');
    } catch (err: any) {
      this.endpointNotice.set(err?.message || 'Invalid URL.');
    }
  }

  resetEndpoint(): void {
    this.authService.resetApiBaseUrl();
    this.endpointInput.set(this.authService.apiBaseUrl());
    this.endpointNotice.set('Reset to production Cloud Functions endpoint.');
  }
}
