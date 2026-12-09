import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import {
  ADMIN_API_URL_STORAGE_KEY,
  ADMIN_FIREBASE_WEB_CONFIG,
  ADMIN_THRESHOLDS_STORAGE_KEY,
  DEFAULT_ACTIVITY_THRESHOLDS,
  DEFAULT_ADMIN_API_BASE_URL,
  type ActivityThresholdsConfig,
} from './admin.config';
import type { AdminIdentity, AdminMeResponse } from './admin.models';

export type AdminAuthStatus =
  | 'initializing'
  | 'signed_out'
  | 'verifying'
  | 'unauthorized'
  | 'session_expired'
  | 'authenticated';

@Injectable({ providedIn: 'root' })
export class AdminAuthService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  private firebaseApp: any = null;
  private authInstance: any = null;
  private authModule: any = null;
  private initPromise: Promise<void> | null = null;
  private loginAuditRecordedForUid: string | null = null;

  readonly status = signal<AdminAuthStatus>(this.isBrowser ? 'initializing' : 'signed_out');
  readonly currentEmail = signal<string | null>(null);
  readonly currentUid = signal<string | null>(null);
  readonly adminIdentity = signal<AdminIdentity | null>(null);
  readonly adminCount = signal<number>(1);
  readonly authError = signal<string | null>(null);
  readonly apiBaseUrl = signal<string>(DEFAULT_ADMIN_API_BASE_URL);
  readonly thresholds = signal<ActivityThresholdsConfig>({ ...DEFAULT_ACTIVITY_THRESHOLDS });

  readonly isAuthenticated = computed(() => this.status() === 'authenticated');

  constructor() {
    if (this.isBrowser) {
      this.loadStoredSettings();
    }
  }

  private loadStoredSettings(): void {
    try {
      const savedUrl = window.localStorage.getItem(ADMIN_API_URL_STORAGE_KEY);
      if (savedUrl && savedUrl.trim().startsWith('http')) {
        this.apiBaseUrl.set(savedUrl.trim().replace(/\/+$/, ''));
      }
      const savedThresholds = window.localStorage.getItem(ADMIN_THRESHOLDS_STORAGE_KEY);
      if (savedThresholds) {
        const parsed = JSON.parse(savedThresholds);
        this.thresholds.set({
          activeMaxDays: Number(parsed.activeMaxDays) || DEFAULT_ACTIVITY_THRESHOLDS.activeMaxDays,
          recentInactiveMaxDays:
            Number(parsed.recentInactiveMaxDays) || DEFAULT_ACTIVITY_THRESHOLDS.recentInactiveMaxDays,
          inactiveMaxDays: Number(parsed.inactiveMaxDays) || DEFAULT_ACTIVITY_THRESHOLDS.inactiveMaxDays,
          deletionCandidateDays:
            Number(parsed.deletionCandidateDays) || DEFAULT_ACTIVITY_THRESHOLDS.deletionCandidateDays,
          recentlyCreatedGraceDays:
            Number(parsed.recentlyCreatedGraceDays) ||
            DEFAULT_ACTIVITY_THRESHOLDS.recentlyCreatedGraceDays,
        });
      }
    } catch {
      // Ignore storage access errors
    }
  }

  saveApiBaseUrl(url: string): void {
    const clean = url.trim().replace(/\/+$/, '');
    if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
      throw new Error('Backend API URL must start with http:// or https://');
    }
    this.apiBaseUrl.set(clean);
    if (this.isBrowser) {
      try {
        window.localStorage.setItem(ADMIN_API_URL_STORAGE_KEY, clean);
      } catch {}
    }
  }

  resetApiBaseUrl(): void {
    this.apiBaseUrl.set(DEFAULT_ADMIN_API_BASE_URL);
    if (this.isBrowser) {
      try {
        window.localStorage.removeItem(ADMIN_API_URL_STORAGE_KEY);
      } catch {}
    }
  }

  saveThresholds(next: ActivityThresholdsConfig): void {
    const activeMaxDays = Math.max(1, Math.round(next.activeMaxDays));
    const recentInactiveMaxDays = Math.max(activeMaxDays + 1, Math.round(next.recentInactiveMaxDays));
    const inactiveMaxDays = Math.max(recentInactiveMaxDays + 1, Math.round(next.inactiveMaxDays));
    const deletionCandidateDays = Math.max(1, Math.round(next.deletionCandidateDays));
    const recentlyCreatedGraceDays = Math.max(1, Math.round(next.recentlyCreatedGraceDays));

    const normalized: ActivityThresholdsConfig = {
      activeMaxDays,
      recentInactiveMaxDays,
      inactiveMaxDays,
      deletionCandidateDays,
      recentlyCreatedGraceDays,
    };
    this.thresholds.set(normalized);
    if (this.isBrowser) {
      try {
        window.localStorage.setItem(ADMIN_THRESHOLDS_STORAGE_KEY, JSON.stringify(normalized));
      } catch {}
    }
  }

  async ensureInitialized(): Promise<void> {
    if (!this.isBrowser) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const [{ initializeApp, getApps, getApp }, authMod] = await Promise.all([
          import('firebase/app'),
          import('firebase/auth'),
        ]);
        this.authModule = authMod;

        this.firebaseApp =
          getApps().length > 0 ? getApp() : initializeApp(ADMIN_FIREBASE_WEB_CONFIG);
        this.authInstance = authMod.getAuth(this.firebaseApp);

        // Process redirect result if Google signInWithRedirect fallback ran
        try {
          await authMod.getRedirectResult(this.authInstance);
        } catch (redirectErr: any) {
          this.authError.set(this.formatFirebaseAuthError(redirectErr));
        }

        authMod.onIdTokenChanged(this.authInstance, (firebaseUser: any) => {
          void this.verifyFirebaseUserSession(firebaseUser);
        });
      } catch (err: any) {
        this.status.set('signed_out');
        this.authError.set(err?.message || 'Failed to initialize Firebase Authentication.');
      }
    })();

    return this.initPromise;
  }

  private async verifyFirebaseUserSession(firebaseUser: any): Promise<void> {
    if (!firebaseUser) {
      this.loginAuditRecordedForUid = null;
      this.currentEmail.set(null);
      this.currentUid.set(null);
      this.adminIdentity.set(null);
      if (this.status() !== 'session_expired') {
        this.status.set('signed_out');
      }
      return;
    }

    this.status.set('verifying');
    this.authError.set(null);
    this.currentEmail.set(firebaseUser.email || null);
    this.currentUid.set(firebaseUser.uid || null);

    try {
      // Force-refresh ID token claims cleanly so newly granted or revoked admin claims are respected
      const tokenResult = await firebaseUser.getIdTokenResult(true);
      const hasAdminClaim = tokenResult?.claims?.['admin'] === true;

      if (!hasAdminClaim) {
        this.adminIdentity.set(null);
        this.status.set('unauthorized');
        this.authError.set(
          'Your account does not carry the server-provisioned `admin: true` Firebase Auth custom claim.'
        );
        return;
      }

      // Server-side verification on backend (rejects non-admin or disabled actors cleanly)
      const meRes = await fetch(`${this.apiBaseUrl()}/me`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${tokenResult.token}`,
        },
      });

      if (!meRes.ok) {
        const errPayload = await meRes.json().catch(() => ({}));
        const code = errPayload?.error?.code;
        const msg =
          errPayload?.error?.message ||
          `Backend administrator verification failed (HTTP ${meRes.status}).`;

        if (meRes.status === 401) {
          this.status.set('session_expired');
        } else if (meRes.status === 403 || code === 'auth/admin-claim-required') {
          this.status.set('unauthorized');
        } else {
          this.status.set('unauthorized');
        }
        this.adminIdentity.set(null);
        this.authError.set(msg);
        return;
      }

      const meData = (await meRes.json()) as AdminMeResponse;
      this.adminIdentity.set(meData.admin);
      this.adminCount.set(meData.adminCount || 1);
      this.status.set('authenticated');

      // Record admin_login audit event once per authenticated UID session
      if (this.loginAuditRecordedForUid !== firebaseUser.uid) {
        this.loginAuditRecordedForUid = firebaseUser.uid;
        fetch(`${this.apiBaseUrl()}/session/login-audit`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokenResult.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({}),
        }).catch(() => {});
      }
    } catch (err: any) {
      this.adminIdentity.set(null);
      const msg =
        err?.message ||
        'Unable to reach the Firebase Admin API backend. Confirm Cloud Functions deployment or API URL in Settings.';
      this.authError.set(msg);
      this.status.set('unauthorized');
    }
  }

  async revalidateSession(): Promise<void> {
    await this.ensureInitialized();
    const current = this.authInstance?.currentUser ?? null;
    await this.verifyFirebaseUserSession(current);
  }

  async signInWithGoogle(): Promise<void> {
    if (!this.isBrowser) return;
    await this.ensureInitialized();
    if (!this.authInstance || !this.authModule) return;

    this.authError.set(null);
    const provider = new this.authModule.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    try {
      await this.authModule.signInWithPopup(this.authInstance, provider);
    } catch (err: any) {
      if (err?.code === 'auth/popup-blocked') {
        await this.authModule.signInWithRedirect(this.authInstance, provider);
        return;
      }
      this.authError.set(this.formatFirebaseAuthError(err));
    }
  }

  async signInWithEmail(email: string, password: string): Promise<void> {
    if (!this.isBrowser) return;
    await this.ensureInitialized();
    if (!this.authInstance || !this.authModule) return;

    this.authError.set(null);
    try {
      await this.authModule.signInWithEmailAndPassword(
        this.authInstance,
        email.trim(),
        password
      );
    } catch (err: any) {
      this.authError.set(this.formatFirebaseAuthError(err));
    }
  }

  async signOut(markExpired = false): Promise<void> {
    this.loginAuditRecordedForUid = null;
    this.adminIdentity.set(null);
    this.currentEmail.set(null);
    this.currentUid.set(null);

    if (markExpired) {
      this.status.set('session_expired');
    } else {
      this.authError.set(null);
      this.status.set('signed_out');
    }

    if (this.isBrowser && this.authInstance && this.authModule) {
      try {
        await this.authModule.signOut(this.authInstance);
      } catch {}
    }
  }

  async getFreshIdToken(forceRefresh = false): Promise<string> {
    if (!this.isBrowser || !this.authInstance) {
      throw new Error('Authentication requires a browser session.');
    }
    const current = this.authInstance.currentUser;
    if (!current) {
      this.status.set('session_expired');
      throw new Error('Your administrator session has ended. Please sign in again.');
    }
    try {
      const tokenResult = await current.getIdTokenResult(forceRefresh);
      if (tokenResult?.claims?.['admin'] !== true) {
        this.status.set('unauthorized');
        throw new Error('Administrator claim missing or revoked.');
      }
      return tokenResult.token;
    } catch (err: any) {
      await this.signOut(true);
      this.authError.set(this.formatFirebaseAuthError(err));
      throw err;
    }
  }

  async handleBackendAuthFailure(status: number, code: string, message: string): Promise<void> {
    if (status === 401 || code === 'auth/id-token-expired' || code === 'auth/id-token-revoked') {
      this.authError.set(message || 'Administrator session expired or revoked. Sign in again.');
      await this.signOut(true);
    } else if (status === 403 && (code === 'auth/admin-claim-required' || code === 'auth/admin-claim-revoked')) {
      this.authError.set(message || 'Administrator privileges revoked.');
      this.adminIdentity.set(null);
      this.status.set('unauthorized');
    }
  }

  private formatFirebaseAuthError(err: any): string {
    const code = err?.code || '';
    if (code === 'auth/unauthorized-domain') {
      return 'Unauthorized domain: add this hostname (e.g. prashiln79.github.io or localhost) in Firebase Console -> Authentication -> Settings -> Authorized domains.';
    }
    if (code === 'auth/popup-closed-by-user') {
      return 'Sign-in popup was closed before finishing authentication.';
    }
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
      return 'Invalid email or password credentials.';
    }
    if (code === 'auth/user-disabled') {
      return 'This account has been disabled in Firebase Authentication.';
    }
    if (code === 'auth/id-token-expired' || code === 'auth/user-token-expired') {
      return 'Your session has expired. Please sign in again.';
    }
    return err?.message || 'Authentication failed.';
  }
}
