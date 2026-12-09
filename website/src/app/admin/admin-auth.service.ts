import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import {
  ADMIN_ALLOWED_EMAILS,
  ADMIN_API_URL_STORAGE_KEY,
  ADMIN_FIREBASE_WEB_CONFIG,
  ADMIN_THRESHOLDS_STORAGE_KEY,
  DEFAULT_ACTIVITY_THRESHOLDS,
  DEFAULT_ADMIN_API_BASE_URL,
  type ActivityThresholdsConfig,
  type AdminBackendMode,
} from './admin.config';
import type { AdminIdentity, AdminMeResponse } from './admin.models';

export type AdminAuthStatus =
  | 'initializing'
  | 'signed_out'
  | 'verifying'
  | 'unauthorized'
  | 'session_expired'
  | 'authenticated';

export type AdminAuthSource = 'claim' | 'allowlist' | 'firestore' | null;

@Injectable({ providedIn: 'root' })
export class AdminAuthService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  private firebaseApp: any = null;
  private authInstance: any = null;
  private authModule: any = null;
  private firestoreDbInstance: any = null;
  private firestoreModule: any = null;
  private initPromise: Promise<void> | null = null;
  private loginAuditRecordedForUid: string | null = null;

  readonly status = signal<AdminAuthStatus>(this.isBrowser ? 'initializing' : 'signed_out');
  readonly currentEmail = signal<string | null>(null);
  readonly currentUid = signal<string | null>(null);
  readonly adminIdentity = signal<AdminIdentity | null>(null);
  readonly adminCount = signal<number>(1);
  readonly adminSource = signal<AdminAuthSource>(null);
  readonly backendMode = signal<AdminBackendMode>('direct_firestore');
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
      // Ignore storage errors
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
        const [{ initializeApp, getApps, getApp }, authMod, fsMod] = await Promise.all([
          import('firebase/app'),
          import('firebase/auth'),
          import('firebase/firestore'),
        ]);
        this.authModule = authMod;
        this.firestoreModule = fsMod;

        this.firebaseApp =
          getApps().length > 0 ? getApp() : initializeApp(ADMIN_FIREBASE_WEB_CONFIG);
        this.authInstance = authMod.getAuth(this.firebaseApp);
        this.firestoreDbInstance = fsMod.getFirestore(this.firebaseApp);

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

  async getFirestoreRuntime(): Promise<{ db: any; fs: any }> {
    await this.ensureInitialized();
    if (!this.firestoreDbInstance || !this.firestoreModule) {
      throw new Error('Firestore browser SDK is not initialized.');
    }
    return { db: this.firestoreDbInstance, fs: this.firestoreModule };
  }

  private async resolveAdminSource(firebaseUser: any, tokenResult: any): Promise<AdminAuthSource> {
    if (tokenResult?.claims?.['admin'] === true) {
      return 'claim';
    }

    const email = String(firebaseUser.email || '').trim().toLowerCase();
    if (email && ADMIN_ALLOWED_EMAILS.some((e) => e.toLowerCase() === email)) {
      return 'allowlist';
    }

    // Also check Firestore admin registry (splitwiser/admin/admins/{email} and legacy admins/{email})
    try {
      const { db, fs } = await this.getFirestoreRuntime();
      if (email) {
        const regSnap = await fs.getDoc(fs.doc(db, 'splitwiser', 'admin', 'admins', email));
        if (regSnap.exists() && regSnap.data()?.['active'] !== false) {
          return 'firestore';
        }
        const sharedRegSnap = await fs.getDoc(fs.doc(db, 'admins', email));
        if (sharedRegSnap.exists() && sharedRegSnap.data()?.['active'] !== false) {
          return 'firestore';
        }
      }
      const uidSnap = await fs.getDoc(fs.doc(db, 'splitwiser', 'admin', 'admins', firebaseUser.uid));
      if (uidSnap.exists() && uidSnap.data()?.['active'] !== false) {
        return 'firestore';
      }
    } catch {
      // Ignore if admin registry doc doesn't exist or rules forbid client read
    }

    return null;
  }

  private async verifyFirebaseUserSession(firebaseUser: any): Promise<void> {
    if (!firebaseUser) {
      this.loginAuditRecordedForUid = null;
      this.currentEmail.set(null);
      this.currentUid.set(null);
      this.adminIdentity.set(null);
      this.adminSource.set(null);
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
      const tokenResult = await firebaseUser.getIdTokenResult(true);
      const source = await this.resolveAdminSource(firebaseUser, tokenResult);

      if (!source) {
        this.adminIdentity.set(null);
        this.adminSource.set(null);
        this.status.set('unauthorized');
        this.authError.set(
          `Signed in as "${firebaseUser.email || firebaseUser.uid}", which is not authorized as a Splitwiser administrator.`
        );
        return;
      }

      // Attempt Cloud Functions Admin SDK verification first if deployed and user holds custom claim
      if (source === 'claim') {
        try {
          const meRes = await fetch(`${this.apiBaseUrl()}/me`, {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${tokenResult.token}`,
            },
          });

          if (meRes.ok) {
            const meData = (await meRes.json()) as AdminMeResponse;
            this.adminIdentity.set(meData.admin);
            this.adminCount.set(meData.adminCount || 1);
            this.adminSource.set('claim');
            this.backendMode.set('backend');
            this.status.set('authenticated');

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
            return;
          }

          // Only reject cleanly if Cloud Functions explicitly returned 401/403
          if (meRes.status === 401 || meRes.status === 403) {
            const errPayload = await meRes.json().catch(() => ({}));
            this.status.set(meRes.status === 401 ? 'session_expired' : 'unauthorized');
            this.authError.set(
              errPayload?.error?.message || `Backend verification failed (HTTP ${meRes.status}).`
            );
            this.adminIdentity.set(null);
            return;
          }
        } catch {
          // Network/404/CORS error means Cloud Functions adminApi is not deployed (Spark free plan) -> fall back seamlessly
        }
      }

      // Direct Firestore Mode (Spark free-tier / allowlist & client Firebase Auth, matching Goa-SolarTrack)
      this.backendMode.set('direct_firestore');
      this.adminSource.set(source);
      this.adminIdentity.set({
        uid: firebaseUser.uid,
        email: firebaseUser.email || null,
        displayName: firebaseUser.displayName || null,
        authTime: null,
      });
      this.adminCount.set(ADMIN_ALLOWED_EMAILS.length);
      this.status.set('authenticated');

      // Record direct Firestore audit login entry once per session
      if (this.loginAuditRecordedForUid !== firebaseUser.uid) {
        this.loginAuditRecordedForUid = firebaseUser.uid;
        void this.writeDirectLoginAudit(firebaseUser, source);
      }
    } catch (err: any) {
      this.adminIdentity.set(null);
      this.adminSource.set(null);
      this.authError.set(err?.message || 'Failed to verify administrator session.');
      this.status.set('unauthorized');
    }
  }

  private async writeDirectLoginAudit(firebaseUser: any, source: AdminAuthSource): Promise<void> {
    try {
      const { db, fs } = await this.getFirestoreRuntime();
      const actionId = `audit_${Date.now()}_${firebaseUser.uid.slice(0, 8)}`;
      await fs.setDoc(fs.doc(db, 'splitwiser', 'admin', 'auditLogs', actionId), {
        auditId: actionId,
        actionId,
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || null,
        targetUid: firebaseUser.uid,
        actionType: 'admin_login',
        timestamp: fs.serverTimestamp(),
        reason: `Administrator authenticated via Direct Firestore mode (${source})`,
        result: `Authenticated ${firebaseUser.email || firebaseUser.uid}`,
        status: 'success',
        metadata: { mode: 'direct_firestore', source },
      });
    } catch {
      // Non-blocking audit log attempt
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
    this.adminSource.set(null);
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
      const source = await this.resolveAdminSource(current, tokenResult);
      if (!source) {
        this.status.set('unauthorized');
        throw new Error('Administrator authorization missing or revoked.');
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
    if (code === 'auth/operation-not-allowed') {
      return 'This sign-in provider is disabled in Firebase Console (Authentication -> Sign-in method).';
    }
    if (code === 'auth/popup-closed-by-user') {
      return 'Sign-in popup was closed before finishing authentication.';
    }
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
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
