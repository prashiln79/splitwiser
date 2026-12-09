import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
  ReactNode,
} from 'react';
import { AppState, AppStateStatus } from 'react-native';
import { AppUser } from '../types';
import { syncService } from '../sync/syncService';
import { setDefaultCurrency } from '../utils/currency';
import { recordThrottledUserActivity } from '../utils/activityTracker';
import {
  subscribeToAuthState,
  loadUserProfile,
  syncGoogleProfileOnAuth,
  signInAndCreateProfile,
  signInAsGuest as serviceSignInAsGuest,
  signUpWithEmail as serviceSignUpWithEmail,
  signInWithEmail as serviceSignInWithEmail,
  completeProfileSetup as serviceCompleteProfileSetup,
  markOnboardingCompleted as serviceMarkOnboardingCompleted,
  updateUserProfile,
  linkGoogleCredential,
  signInWithGoogleCredential,
  migrateAnonymousDataToExistingGoogleAccount,
  signOutUser,
  deleteUserAccount as serviceDeleteUserAccount,
  DeleteAccountReauthOptions,
  clearAllUserData,
  getCachedUserProfile,
  saveCachedUserProfile,
  clearCachedUserProfile,
  isOnboardingCompleted,
} from '../services/auth';

// ─── Context shape ────────────────────────────────────────────────────────────

interface AuthContextValue {
  user: AppUser | null;
  isLoading: boolean;
  /** Sign in anonymously as a guest */
  signInAsGuest: () => Promise<AppUser>;
  /** Register with email and password */
  signUpWithEmail: (email: string, pass: string, name?: string) => Promise<AppUser>;
  /** Sign in with email and password */
  signInWithEmail: (email: string, pass: string) => Promise<AppUser>;
  /** Complete profile setup during onboarding */
  completeProfile: (name: string, avatarUrl?: string, currency?: string) => Promise<void>;
  /** Finalize onboarding flow (Screen 7 skip or Screen 10/11) */
  finishOnboarding: () => Promise<void>;
  /** Call during onboarding to create a session with the given display name (legacy helper) */
  completeOnboarding: (name: string) => Promise<void>;
  /** Update the user's profile (name, imageUrl, preferences) */
  updateProfile: (updates: Partial<AppUser>) => Promise<void>;
  /** Link Google Account to the current anonymous user preserving UID */
  linkGoogleAccount: (
    idToken: string,
    accessToken?: string,
    photoUrl?: string | null,
    displayName?: string | null,
    email?: string | null
  ) => Promise<{ user: AppUser; isSameUid: boolean }>;
  /** Sign in with existing Google account (login on a second device) */
  signInWithGoogle: (
    idToken: string,
    accessToken?: string,
    photoUrl?: string | null,
    displayName?: string | null,
    email?: string | null
  ) => Promise<AppUser>;
  /** Migrate anonymous data to an existing Google account in case of conflict */
  migrateAnonymousDataToGoogle: (
    idToken: string,
    accessToken?: string,
    photoUrl?: string | null,
    displayName?: string | null,
    email?: string | null
  ) => Promise<AppUser>;
  /** Sign out */
  signOut: () => Promise<void>;
  /** Permanently delete user account & personal data */
  deleteAccount: (reauth?: DeleteAccountReauthOptions) => Promise<void>;
  /** Reload profile */
  refreshUser: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

// ─── Provider ─────────────────────────────────────────────────────────────────

function areAppUsersEqual(a: AppUser | null, b: AppUser | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.uid === b.uid &&
    a.name === b.name &&
    a.email === b.email &&
    a.imageUrl === b.imageUrl &&
    a.customPhotoUrl === b.customPhotoUrl &&
    a.googlePhotoUrl === b.googlePhotoUrl &&
    a.photoSource === b.photoSource &&
    a.photoURL === b.photoURL &&
    a.authProvider === b.authProvider &&
    a.phone === b.phone &&
    a.currency === b.currency &&
    a.timezone === b.timezone &&
    a.language === b.language &&
    Boolean(a.onboardingCompleted) === Boolean(b.onboardingCompleted) &&
    Boolean(a.hasCompletedProfile) === Boolean(b.hasCompletedProfile) &&
    Boolean(a.isAnonymous) === Boolean(b.isAnonymous)
  );
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const userRef = useRef<AppUser | null>(null);
  const initializedUidRef = useRef<string | null>(null);

  const setUserIfChanged = useCallback((next: AppUser | null) => {
    setUser((prev) => {
      if (areAppUsersEqual(prev, next)) {
        return prev;
      }
      userRef.current = next;
      return next;
    });
  }, []);

  const initializeSyncOnce = useCallback((uid: string) => {
    if (!uid || initializedUidRef.current === uid) return;
    initializedUidRef.current = uid;
    syncService.initialize(uid);
    recordThrottledUserActivity(uid, 'session_start').catch(() => {});
  }, []);

  const refreshUser = useCallback(async () => {
    const uid = userRef.current?.uid;
    if (uid) {
      const profile = await loadUserProfile(uid);
      if (profile && !areAppUsersEqual(userRef.current, profile)) {
        setUserIfChanged(profile);
        saveCachedUserProfile(profile).catch(() => {});
      }
    }
  }, [setUserIfChanged]);

  useEffect(() => {
    if (user?.currency) {
      setDefaultCurrency(user.currency);
    }
  }, [user?.currency]);

  // Fast path: load cached user profile immediately from AsyncStorage (<50ms startup)
  useEffect(() => {
    let isMounted = true;
    getCachedUserProfile()
      .then((cached) => {
        if (!isMounted) return;
        if (cached && cached.uid) {
          if (cached.currency) setDefaultCurrency(cached.currency);
          setUserIfChanged(cached);
          setIsLoading(false);
          initializeSyncOnce(cached.uid);
        }
      })
      .catch(() => {});

    // Safety fallback: ensure splash screen NEVER hangs beyond 2.5s under any network condition
    const safetyTimer = setTimeout(() => {
      if (isMounted) {
        setIsLoading(false);
      }
    }, 2500);

    return () => {
      isMounted = false;
      clearTimeout(safetyTimer);
    };
  }, [initializeSyncOnce, setUserIfChanged]);

  useEffect(() => {
    let isMounted = true;
    // Subscribe to Firebase Auth state changes
    const unsubscribe = subscribeToAuthState(async (firebaseUser) => {
      if (!isMounted) return;
      if (firebaseUser) {
        // Skip duplicate AsyncStorage cache read + state churn when fast-path already hydrated this uid
        if (userRef.current?.uid === firebaseUser.uid) {
          setIsLoading(false);
          initializeSyncOnce(firebaseUser.uid);
        } else {
          // Read local profile cache and local onboarding flag in parallel
          const [cached, localOnboardingDone] = await Promise.all([
            getCachedUserProfile(),
            isOnboardingCompleted(firebaseUser.uid),
          ]);
          if (!isMounted) return;

          if (cached && cached.uid === firebaseUser.uid) {
            if (cached.currency) setDefaultCurrency(cached.currency);
            setUserIfChanged(cached);
            setIsLoading(false);
            initializeSyncOnce(firebaseUser.uid);
          } else {
            const hasCompletedProfile = Boolean(firebaseUser.displayName && !firebaseUser.isAnonymous);
            const onboardingCompleted = Boolean(localOnboardingDone);

            const initialProfile: AppUser = {
              uid: firebaseUser.uid,
              name: firebaseUser.displayName || '',
              email: firebaseUser.email || undefined,
              imageUrl: firebaseUser.photoURL || undefined,
              photoURL: firebaseUser.photoURL || undefined,
              createdAt: new Date(),
              isAnonymous: firebaseUser.isAnonymous,
              authProvider: firebaseUser.isAnonymous ? 'anonymous' : 'password',
              hasCompletedProfile,
              onboardingCompleted,
            };
            setUserIfChanged(initialProfile);
            setIsLoading(false);
            initializeSyncOnce(firebaseUser.uid);
          }
        }

        // Background sync: verify and refresh profile from cloud without holding splash screen hostage
        try {
          const profile = await syncGoogleProfileOnAuth(firebaseUser);
          if (!isMounted || !profile) return;
          if (!areAppUsersEqual(userRef.current, profile)) {
            if (profile.currency) setDefaultCurrency(profile.currency);
            setUserIfChanged(profile);
            saveCachedUserProfile(profile).catch(() => {});
          }
        } catch (err) {
          console.warn('[AuthContext] Background profile sync notice:', err);
        }
      } else {
        initializedUidRef.current = null;
        setUserIfChanged(null);
        clearAllUserData().catch(() => {});
        setIsLoading(false);
      }
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [initializeSyncOnce, setUserIfChanged]);

  // Refresh throttled `lastActiveAt` (max 1 write/day) when returning from background
  useEffect(() => {
    let prevState: AppStateStatus = (AppState.currentState || 'active') as AppStateStatus;
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (prevState.match(/inactive|background/) && nextState === 'active') {
        const uid = userRef.current?.uid;
        if (uid) {
          recordThrottledUserActivity(uid, 'foreground_resume').catch(() => {});
        }
      }
      prevState = nextState;
    });
    return () => sub.remove();
  }, []);

  const signInAsGuest = useCallback(async (): Promise<AppUser> => {
    const profile = await serviceSignInAsGuest();
    setUserIfChanged(profile);
    return profile;
  }, [setUserIfChanged]);

  const signUpWithEmail = useCallback(async (email: string, pass: string, name?: string): Promise<AppUser> => {
    const profile = await serviceSignUpWithEmail(email, pass, name);
    setUserIfChanged(profile);
    return profile;
  }, [setUserIfChanged]);

  const signInWithEmail = useCallback(async (email: string, pass: string): Promise<AppUser> => {
    const profile = await serviceSignInWithEmail(email, pass);
    setUserIfChanged(profile);
    return profile;
  }, [setUserIfChanged]);

  const completeProfile = useCallback(async (
    name: string,
    avatarUrl?: string,
    currency?: string
  ): Promise<void> => {
    const current = userRef.current;
    if (!current) throw new Error('No authenticated user');
    if (currency) setDefaultCurrency(currency);
    const updated = await serviceCompleteProfileSetup(current.uid, { name, avatarUrl, currency });
    setUserIfChanged(updated);
  }, [setUserIfChanged]);

  const finishOnboarding = useCallback(async (): Promise<void> => {
    const current = userRef.current;
    if (!current) return;
    await serviceMarkOnboardingCompleted(current.uid);
    const next = { ...current, onboardingCompleted: true };
    setUserIfChanged(next);
  }, [setUserIfChanged]);

  const completeOnboarding = useCallback(async (name: string): Promise<void> => {
    const profile = await signInAndCreateProfile(name);
    setUserIfChanged(profile);
  }, [setUserIfChanged]);

  const updateProfile = useCallback(async (
    updates: Partial<AppUser>
  ): Promise<void> => {
    const current = userRef.current;
    if (!current) throw new Error('No authenticated user');
    if (updates.currency) setDefaultCurrency(updates.currency);
    await updateUserProfile(current.uid, updates);
    setUserIfChanged({ ...current, ...updates });
  }, [setUserIfChanged]);

  const linkGoogleAccount = useCallback(async (
    idToken: string,
    accessToken?: string,
    photoUrl?: string | null,
    displayName?: string | null,
    email?: string | null
  ): Promise<{ user: AppUser; isSameUid: boolean }> => {
    const result = await linkGoogleCredential(
      idToken,
      accessToken,
      photoUrl,
      displayName,
      email
    );
    setUserIfChanged(result.user);
    return result;
  }, [setUserIfChanged]);

  const signInWithGoogle = useCallback(async (
    idToken: string,
    accessToken?: string,
    photoUrl?: string | null,
    displayName?: string | null,
    email?: string | null
  ): Promise<AppUser> => {
    const profile = await signInWithGoogleCredential(
      idToken,
      accessToken,
      photoUrl,
      displayName,
      email
    );
    setUserIfChanged(profile);
    return profile;
  }, [setUserIfChanged]);

  const migrateAnonymousDataToGoogle = useCallback(async (
    idToken: string,
    accessToken?: string,
    photoUrl?: string | null,
    displayName?: string | null,
    email?: string | null
  ): Promise<AppUser> => {
    const current = userRef.current;
    if (!current) throw new Error('No active user to migrate.');
    const profile = await migrateAnonymousDataToExistingGoogleAccount(
      current.uid,
      idToken,
      accessToken,
      photoUrl,
      displayName,
      email
    );
    setUserIfChanged(profile);
    return profile;
  }, [setUserIfChanged]);

  const signOut = useCallback(async (): Promise<void> => {
    await signOutUser();
    initializedUidRef.current = null;
    setUserIfChanged(null);
  }, [setUserIfChanged]);

  const deleteAccount = useCallback(async (reauth?: DeleteAccountReauthOptions): Promise<void> => {
    await serviceDeleteUserAccount(reauth);
    initializedUidRef.current = null;
    setUserIfChanged(null);
  }, [setUserIfChanged]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      signInAsGuest,
      signUpWithEmail,
      signInWithEmail,
      completeProfile,
      finishOnboarding,
      completeOnboarding,
      updateProfile,
      linkGoogleAccount,
      signInWithGoogle,
      migrateAnonymousDataToGoogle,
      signOut,
      deleteAccount,
      refreshUser,
    }),
    [
      user,
      isLoading,
      signInAsGuest,
      signUpWithEmail,
      signInWithEmail,
      completeProfile,
      finishOnboarding,
      completeOnboarding,
      updateProfile,
      linkGoogleAccount,
      signInWithGoogle,
      migrateAnonymousDataToGoogle,
      signOut,
      deleteAccount,
      refreshUser,
    ]
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
