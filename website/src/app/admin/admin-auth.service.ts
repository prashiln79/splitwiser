import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import {
  ADMIN_ALLOWED_EMAILS,
  ADMIN_FIREBASE_WEB_CONFIG,
  ADMIN_THRESHOLDS_STORAGE_KEY,
  DEFAULT_ACTIVITY_THRESHOLDS,
  type ActivityThresholdsConfig,
} from './admin.config';
import type { AdminIdentity } from './admin.models';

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

  readonly status = signal<AdminAuthStatus>('signed_out');
  readonly checkingSession = signal<boolean>(false);
  readonly currentEmail = signal<string | null>(null);
  readonly currentUid = signal<string | null>(null);
  readonly adminIdentity = signal<AdminIdentity | null>(null);
  readonly adminCount = signal<number>(ADMIN_ALLOWED_EMAILS.length);
  readonly adminSource = signal<AdminAuthSource>(null);
  readonly authError = signal<string | null>(null);
  readonly thresholds = signal<ActivityThresholdsConfig>({ ...DEFAULT_ACTIVITY_THRESHOLDS });

  readonly isAuthenticated = computed(() => this.status() === 'authenticated');

  constructor() {
    if (this.isBrowser) {
      this.loadStoredSettings();
    }
  }

  private loadStoredSettings(): void {
    try {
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
      this.checkingSession.set(true);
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

        let idTokenSettled = false;
        const fallbackTimer = setTimeout(() => {
          if (!idTokenSettled) {
            this.checkingSession.set(false);
          }
        }, 2500);

        // Subscribe to auth state immediately so cross-origin redirect checks never block login UI.
        authMod.onIdTokenChanged(this.authInstance, (firebaseUser: any) => {
          idTokenSettled = true;
          clearTimeout(fallbackTimer);
          this.checkingSession.set(false);
          void this.verifyFirebaseUserSession(firebaseUser);
        });

        void authMod.getRedirectResult(this.authInstance).catch((redirectErr: any) => {
          this.authError.set(this.formatFirebaseAuthError(redirectErr));
        });
      } catch (err: any) {
        this.checkingSession.set(false);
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

      // Direct Firestore Mode (Firebase Basic / Spark Plan — no Cloud Functions)
      this.adminSource.set(source);
      this.adminIdentity.set({
        uid: firebaseUser.uid,
        email: firebaseUser.email || null,
        displayName: firebaseUser.displayName || null,
        authTime: null,
      });
      this.adminCount.set(await this.countConfiguredAdmins());
      this.status.set('authenticated');

      // Record audit login entry once per session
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

  private async countConfiguredAdmins(): Promise<number> {
    const emails = new Set<string>(ADMIN_ALLOWED_EMAILS.map((e) => e.trim().toLowerCase()));
    try {
      const { db, fs } = await this.getFirestoreRuntime();
      const regSnap = await fs.getDocs(fs.collection(db, 'splitwiser', 'admin', 'admins'));
      for (const d of regSnap.docs) {
        const data = d.data() || {};
        if (data['active'] === false) continue;
        const email = String(data['email'] || d.id || '').trim().toLowerCase();
        if (email) emails.add(email);
      }
    } catch {
      // Ignore if Firestore registry cannot be read in offline tests
    }
    return Math.max(1, emails.size);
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
        reason: `Administrator authenticated via Direct Firestore (${source})`,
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
