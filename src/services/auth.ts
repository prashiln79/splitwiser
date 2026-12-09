import { auth, db } from '../config/firebase';
import { signOutNativeGoogle, getNativeGoogleUser } from './useGoogleAuth';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  signInAnonymously,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  User as FirebaseUser,
  GoogleAuthProvider,
  EmailAuthProvider,
  linkWithCredential,
  signInWithCredential,
  reauthenticateWithCredential,
  deleteUser,
  signOut,
} from 'firebase/auth';
import {
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  arrayUnion,
  arrayRemove,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { AppUser } from '../types';
import { updateLocalMemberProfile } from '../repositories/groupRepository';
import { updateUserAcrossGroups } from './groups';
import { syncQueue } from '../sync/syncQueue';
import { clearLocalData } from '../db/sqlite';
import { syncService } from '../sync/syncService';
import { globalMemberNameCache } from '../utils/notificationUtils';
import { resetNotifiedIdsCache } from './localNotificationService';
import {
  resolveProfilePicture,
  calculateGoogleSyncUpdates,
} from '../utils/profilePhotoHelper';
import { normalizeCurrencyCode, setDefaultCurrency } from '../utils/currency';
import { THEME_STORAGE_KEY } from '../theme/themeStorage';
import {
  classifyGroupForAccountDeletion,
  shouldRequireRecentLoginForDeletion,
} from '../utils/accountDeletionPolicy';

// ─── Root path ────────────────────────────────────────────────────────────────
// All Splitwiser data is nested under /splitwiser/data/...
// Users are stored at /splitwiser/data/users/{uid}
const usersPath = (uid: string) => doc(db, 'splitwiser', 'data', 'users', uid);
const groupsCol = () => collection(db, 'splitwiser', 'data', 'groups');

const ONBOARDING_COMPLETED_KEY = (uid: string) => `@splitwiser:onboarding_completed:${uid}`;
const USER_PROFILE_CACHE_KEY = '@splitwiser:cached_user_profile';

export async function getCachedUserProfile(): Promise<AppUser | null> {
  try {
    const raw = await AsyncStorage.getItem(USER_PROFILE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.uid) {
      if (parsed.createdAt) parsed.createdAt = new Date(parsed.createdAt);
      if (parsed.updatedAt) parsed.updatedAt = new Date(parsed.updatedAt);
      if (parsed.accountLinkedAt) parsed.accountLinkedAt = new Date(parsed.accountLinkedAt);
      return parsed as AppUser;
    }
  } catch (e) {
    console.warn('[auth] getCachedUserProfile notice:', e);
  }
  return null;
}

export async function saveCachedUserProfile(user: AppUser): Promise<void> {
  try {
    await AsyncStorage.setItem(USER_PROFILE_CACHE_KEY, JSON.stringify(user));
  } catch (e) {
    console.warn('[auth] saveCachedUserProfile notice:', e);
  }
}

export async function clearCachedUserProfile(): Promise<void> {
  try {
    await AsyncStorage.removeItem(USER_PROFILE_CACHE_KEY);
  } catch (e) {
    console.warn('[auth] clearCachedUserProfile notice:', e);
  }
}

export async function markOnboardingCompleted(uid: string): Promise<void> {
  try {
    await AsyncStorage.setItem(ONBOARDING_COMPLETED_KEY(uid), 'true');
    const cached = await getCachedUserProfile();
    if (cached && cached.uid === uid) {
      await saveCachedUserProfile({ ...cached, onboardingCompleted: true });
    }
    await setDoc(usersPath(uid), { onboardingCompleted: true, updatedAt: serverTimestamp() }, { merge: true });
  } catch (e) {
    console.warn('[auth] markOnboardingCompleted notice:', e);
  }
}

export async function isOnboardingCompleted(uid: string): Promise<boolean> {
  try {
    const val = await AsyncStorage.getItem(ONBOARDING_COMPLETED_KEY(uid));
    if (val === 'true') return true;
  } catch {}
  return false;
}

/**
 * Sign in as Guest using Firebase Anonymous Authentication.
 * Preserves existing anonymous session if already active.
 */
export async function signInAsGuest(): Promise<AppUser> {
  let credentialUser: FirebaseUser;

  if (auth.currentUser && auth.currentUser.isAnonymous) {
    credentialUser = auth.currentUser;
  } else {
    const credential = await signInAnonymously(auth);
    credentialUser = credential.user;
  }

  const { uid } = credentialUser;
  const existing = await loadUserProfile(uid);
  if (existing) return existing;

  const now = new Date();
  const profile: AppUser = {
    uid,
    name: '',
    createdAt: now,
    isAnonymous: true,
    authProvider: 'anonymous',
    hasCompletedProfile: false,
    onboardingCompleted: false,
  };

  await setDoc(usersPath(uid), {
    uid,
    name: '',
    createdAt: serverTimestamp(),
    lastActiveAt: serverTimestamp(),
    isAnonymous: true,
    authProvider: 'anonymous',
    hasCompletedProfile: false,
    onboardingCompleted: false,
  });

  return profile;
}

/**
 * Register with Email and Password.
 */
export async function signUpWithEmail(
  email: string,
  pass: string,
  name?: string
): Promise<AppUser> {
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), pass);
  const { uid } = credential.user;
  const now = new Date();
  const displayName = (name || '').trim();

  const profile: AppUser = {
    uid,
    name: displayName,
    email: email.trim(),
    createdAt: now,
    isAnonymous: false,
    authProvider: 'password',
    hasCompletedProfile: Boolean(displayName),
    onboardingCompleted: false,
  };

  await setDoc(usersPath(uid), {
    uid,
    name: displayName,
    email: email.trim(),
    createdAt: serverTimestamp(),
    lastActiveAt: serverTimestamp(),
    isAnonymous: false,
    authProvider: 'password',
    hasCompletedProfile: Boolean(displayName),
    onboardingCompleted: false,
  });

  return profile;
}

/**
 * Sign in with Email and Password.
 */
export async function signInWithEmail(
  email: string,
  pass: string
): Promise<AppUser> {
  const credential = await signInWithEmailAndPassword(auth, email.trim(), pass);
  const { uid } = credential.user;
  let profile = await loadUserProfile(uid);

  if (!profile) {
    profile = {
      uid,
      name: credential.user.displayName || '',
      email: credential.user.email || email.trim(),
      createdAt: new Date(),
      isAnonymous: false,
      authProvider: 'password',
      hasCompletedProfile: Boolean(credential.user.displayName),
      onboardingCompleted: true,
    };
    await setDoc(usersPath(uid), {
      uid,
      name: profile.name,
      email: profile.email,
      createdAt: serverTimestamp(),
      isAnonymous: false,
      authProvider: 'password',
      hasCompletedProfile: profile.hasCompletedProfile,
      onboardingCompleted: true,
    });
  }

  return profile;
}

/**
 * Complete profile setup (display name, avatar, currency).
 */
export async function completeProfileSetup(
  uid: string,
  data: { name: string; avatarUrl?: string; currency?: string }
): Promise<AppUser> {
  const updates: Record<string, any> = {
    name: data.name.trim(),
    hasCompletedProfile: true,
    updatedAt: serverTimestamp(),
  };

  if (data.avatarUrl) {
    updates.imageUrl = data.avatarUrl;
    updates.customPhotoUrl = data.avatarUrl;
    updates.photoSource = 'custom';
  }

  if (data.currency) {
    updates.currency = data.currency;
  }

  await setDoc(usersPath(uid), updates, { merge: true });

  await updateLocalMemberProfile(uid, data.name.trim(), data.avatarUrl);
  updateUserAcrossGroups(uid, data.name.trim(), data.avatarUrl).catch(() => {});

  const updated = await loadUserProfile(uid);
  return updated || {
    uid,
    name: data.name.trim(),
    createdAt: new Date(),
    isAnonymous: auth.currentUser?.isAnonymous ?? true,
    imageUrl: data.avatarUrl,
    currency: data.currency || 'INR',
    hasCompletedProfile: true,
  };
}

/**
 * Sign in anonymously and create a Firestore user profile.
 */
export async function signInAndCreateProfile(name: string): Promise<AppUser> {
  const credential = await signInAnonymously(auth);
  const { uid } = credential.user;
  const now = new Date();

  const profile: AppUser = {
    uid,
    name: name.trim(),
    createdAt: now,
    isAnonymous: true,
    authProvider: 'anonymous',
    hasCompletedProfile: true,
    onboardingCompleted: false,
  };

  await setDoc(usersPath(uid), {
    uid,
    name: profile.name,
    createdAt: serverTimestamp(),
    lastActiveAt: serverTimestamp(),
    isAnonymous: true,
    authProvider: 'anonymous',
    hasCompletedProfile: true,
    onboardingCompleted: false,
  });

  return profile;
}

/**
 * Load the Firestore user profile for a given Firebase UID.
 * Fast & offline-resilient: caches result locally and falls back to cache on network delay/error.
 */
export async function loadUserProfile(uid: string): Promise<AppUser | null> {
  try {
    const snap = await getDoc(usersPath(uid));
    if (!snap.exists()) {
      const cached = await getCachedUserProfile();
      if (cached && cached.uid === uid) return cached;
      return null;
    }

    const data = snap.data();
    const localOnboardingDone = await isOnboardingCompleted(uid);
    const hasCompletedProfile = data.hasCompletedProfile !== undefined
      ? Boolean(data.hasCompletedProfile)
      : Boolean(data.name && data.name.trim() !== '' && data.name !== 'Anonymous User');

    const onboardingCompleted = data.onboardingCompleted !== undefined
      ? Boolean(data.onboardingCompleted)
      : (localOnboardingDone || (hasCompletedProfile && Boolean(data.createdAt)));

    const rawUser: AppUser = {
      uid,
      name: data.name ?? 'Anonymous User',
      createdAt: data.createdAt?.toDate?.() ?? new Date(),
      isAnonymous: data.isAnonymous ?? true,
      customPhotoUrl: data.customPhotoUrl || undefined,
      googlePhotoUrl: data.googlePhotoUrl || undefined,
      photoSource: data.photoSource || undefined,
      imageUrl: data.imageUrl || data.photoURL || undefined,
      email: data.email,
      photoURL: data.photoURL,
      authProvider: data.authProvider,
      updatedAt: data.updatedAt?.toDate?.(),
      lastActiveAt: data.lastActiveAt?.toDate?.(),
      accountStatus: data.accountStatus || undefined,
      accountLinkedAt: data.accountLinkedAt?.toDate?.(),
      phone: data.phone,
      currency: data.currency,
      timezone: data.timezone,
      language: data.language,
      onboardingCompleted,
      hasCompletedProfile,
    };

    const { displayUrl, source } = resolveProfilePicture(rawUser);

    const user: AppUser = {
      ...rawUser,
      imageUrl: displayUrl || undefined,
      photoSource: rawUser.photoSource || source,
    };

    saveCachedUserProfile(user).catch(() => {});
    return user;
  } catch (err) {
    console.warn('[auth] loadUserProfile network notice, falling back to cache:', err);
    const cached = await getCachedUserProfile();
    if (cached && cached.uid === uid) return cached;
    return null;
  }
}

/**
 * Update display name / imageUrl in Firestore user profile, SQLite groups, and Firestore groups.
 */
export async function updateUserProfile(
  uid: string,
  updates: Partial<AppUser>
): Promise<void> {
  // Update local cache optimistically
  getCachedUserProfile().then((cached) => {
    if (cached && cached.uid === uid) {
      saveCachedUserProfile({ ...cached, ...updates }).catch(() => {});
    }
  }).catch(() => {});

  // 1. Update user document in Firestore
  try {
    await setDoc(
      usersPath(uid),
      {
        ...updates,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (e: any) {
    console.warn('[updateUserProfile] Firestore user doc update warning:', e?.message);
  }

  // 2. Immediately update local SQLite group memberships so all local views show the new name
  if (updates.name || updates.imageUrl !== undefined) {
    await updateLocalMemberProfile(uid, updates.name, updates.imageUrl);
  }

  // 3. Update all groups in Firestore where this user is a member
  if (updates.name || updates.imageUrl !== undefined) {
    try {
      await updateUserAcrossGroups(uid, updates.name, updates.imageUrl);
    } catch {
      // If offline, enqueue sync operation to sync when back online
      await syncQueue.enqueue('user', uid, 'UPDATE_USER_PROFILE', {
        uid,
        name: updates.name,
        imageUrl: updates.imageUrl,
      });
    }
  }
}

/**
 * Updates the user's default account currency.
 * Important: Changing the account default currency does NOT modify historical expense amounts,
 * existing payment amounts, or existing balances.
 */
export async function updateUserCurrency(uid: string, currency: string): Promise<void> {
  const normCurrency = normalizeCurrencyCode(currency);
  await setDoc(
    usersPath(uid),
    {
      currency: normCurrency,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  setDefaultCurrency(normCurrency);
}

/**
 * Link an existing anonymous account with a Google credential.
 * CRITICAL: The existing Firebase UID remains exactly the same!
 */
export async function linkGoogleCredential(
  idToken: string,
  accessToken?: string,
  nativePhotoUrl?: string | null,
  nativeDisplayName?: string | null,
  nativeEmail?: string | null
): Promise<{ user: AppUser; isSameUid: boolean }> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('No active user session to link.');
  }

  const prevUid = currentUser.uid;
  const credential = GoogleAuthProvider.credential(idToken, accessToken);

  // Link credential directly to currentUser
  const userCredential = await linkWithCredential(currentUser, credential);
  const linkedFirebaseUser = userCredential.user;

  // Strict verification: Firebase UID must remain unchanged
  const isSameUid = linkedFirebaseUser.uid === prevUid;
  if (!isSameUid) {
    console.warn(
      `[Auth Linking] Warning: UID changed from ${prevUid} to ${linkedFirebaseUser.uid}`
    );
  }

  // Retrieve provider-specific Google photo and display name
  const googleProvider = linkedFirebaseUser.providerData?.find(
    (p) => p.providerId === 'google.com'
  );
  let googlePhoto =
    googleProvider?.photoURL ||
    nativePhotoUrl ||
    linkedFirebaseUser.photoURL ||
    null;
  let googleDisplayName =
    linkedFirebaseUser.displayName ||
    nativeDisplayName ||
    googleProvider?.displayName ||
    null;
  let googleEmail =
    linkedFirebaseUser.email ||
    nativeEmail ||
    googleProvider?.email ||
    null;

  if (!googlePhoto || !googleEmail) {
    try {
      const nativeGoogle = await getNativeGoogleUser();
      if (nativeGoogle) {
        if (!googlePhoto && nativeGoogle.photo) googlePhoto = nativeGoogle.photo;
        if (!googleDisplayName && nativeGoogle.name) googleDisplayName = nativeGoogle.name;
        if (!googleEmail && nativeGoogle.email) googleEmail = nativeGoogle.email;
      }
    } catch {}
  }

  // Check existing profile to guarantee we never overwrite a manually uploaded custom picture!
  const existingProfile = await loadUserProfile(linkedFirebaseUser.uid);
  const sync = calculateGoogleSyncUpdates(
    existingProfile,
    googlePhoto,
    googleDisplayName,
    googleEmail
  );

  // Update Firestore user document with Google profile information
  const now = serverTimestamp();
  const updates: Record<string, any> = {
    uid: linkedFirebaseUser.uid,
    isAnonymous: false,
    authProvider: 'google',
    accountLinkedAt: now,
    updatedAt: now,
    ...sync.updates,
  };

  if (googlePhoto) {
    updates.googlePhotoUrl = googlePhoto;
    updates.photoURL = googlePhoto;
    const isCustomActive = existingProfile?.photoSource === 'custom' && existingProfile?.customPhotoUrl;
    if (!isCustomActive) {
      updates.imageUrl = googlePhoto;
      updates.photoSource = 'google';
    }
  }

  if (googleEmail) {
    updates.email = googleEmail;
  }

  await setDoc(usersPath(linkedFirebaseUser.uid), updates, { merge: true });

  const refreshedProfile = await loadUserProfile(linkedFirebaseUser.uid);

  // Propagate name and image across groups
  if (refreshedProfile) {
    await updateLocalMemberProfile(
      refreshedProfile.uid,
      refreshedProfile.name,
      refreshedProfile.imageUrl
    );
    await updateUserAcrossGroups(
      refreshedProfile.uid,
      refreshedProfile.name,
      refreshedProfile.imageUrl
    ).catch(() => {});
  }

  return {
    user: refreshedProfile || {
      uid: linkedFirebaseUser.uid,
      name: googleDisplayName || linkedFirebaseUser.displayName || 'Tapit User',
      email: googleEmail || linkedFirebaseUser.email || undefined,
      imageUrl: googlePhoto || linkedFirebaseUser.photoURL || undefined,
      photoURL: googlePhoto || linkedFirebaseUser.photoURL || undefined,
      isAnonymous: false,
      authProvider: 'google' as const,
      hasCompletedProfile: Boolean(googleDisplayName || linkedFirebaseUser.displayName),
      onboardingCompleted: false,
      createdAt: new Date(),
    },
    isSameUid,
  };
}

/**
 * Sign in using an existing Google account (or link if currently anonymous).
 * Preserves anonymous UID and data if the user is currently anonymous.
 */
export async function signInWithGoogleCredential(
  idToken: string,
  accessToken?: string,
  nativePhotoUrl?: string | null,
  nativeDisplayName?: string | null,
  nativeEmail?: string | null
): Promise<AppUser> {
  const currentUser = auth.currentUser;

  // If there is an active anonymous session, link the Google credentials directly to preserve the UID!
  if (currentUser && currentUser.isAnonymous) {
    try {
      const { user } = await linkGoogleCredential(
        idToken,
        accessToken,
        nativePhotoUrl,
        nativeDisplayName,
        nativeEmail
      );
      return user;
    } catch (linkError: any) {
      if (linkError?.code === 'auth/credential-already-in-use') {
        // The Google account is already registered as a separate Firebase user.
        // Migrate all groups, expenses, and splits from the anonymous account to the Google account.
        return await migrateAnonymousDataToExistingGoogleAccount(
          currentUser.uid,
          idToken,
          accessToken,
          nativePhotoUrl,
          nativeDisplayName,
          nativeEmail
        );
      }
      throw linkError;
    }
  }

  const credential = GoogleAuthProvider.credential(idToken, accessToken);
  const userCredential = await signInWithCredential(auth, credential);
  const googleUser = userCredential.user;

  // Retrieve provider-specific Google photo and display name
  const googleProvider = googleUser.providerData?.find((p) => p.providerId === 'google.com');
  let googlePhoto =
    googleProvider?.photoURL ||
    nativePhotoUrl ||
    googleUser.photoURL ||
    null;
  let googleDisplayName =
    googleUser.displayName ||
    nativeDisplayName ||
    googleProvider?.displayName ||
    null;
  let googleEmail =
    googleUser.email ||
    nativeEmail ||
    googleProvider?.email ||
    null;

  if (!googlePhoto || !googleEmail) {
    try {
      const nativeGoogle = await getNativeGoogleUser();
      if (nativeGoogle) {
        if (!googlePhoto && nativeGoogle.photo) googlePhoto = nativeGoogle.photo;
        if (!googleDisplayName && nativeGoogle.name) googleDisplayName = nativeGoogle.name;
        if (!googleEmail && nativeGoogle.email) googleEmail = nativeGoogle.email;
      }
    } catch {}
  }

  // Check if profile exists
  let profile = await loadUserProfile(googleUser.uid);
  if (!profile) {
    // Brand new Google user: initialize with Google profile picture as default
    const now = serverTimestamp();
    const newProfile = {
      uid: googleUser.uid,
      name: googleDisplayName || googleUser.displayName || 'Tapit User',
      email: googleEmail || googleUser.email || null,
      photoURL: googlePhoto,
      googlePhotoUrl: googlePhoto,
      photoSource: googlePhoto ? 'google' : 'none',
      imageUrl: googlePhoto,
      isAnonymous: false,
      authProvider: 'google',
      onboardingCompleted: false,
      createdAt: now,
      updatedAt: now,
      lastActiveAt: now,
    };
    await setDoc(usersPath(googleUser.uid), newProfile);
    profile = await loadUserProfile(googleUser.uid);
    if (profile) {
      await updateLocalMemberProfile(profile.uid, profile.name, profile.imageUrl);
      await updateUserAcrossGroups(profile.uid, profile.name, profile.imageUrl).catch(() => {});
    }
  } else {
    // Existing user: check if Google profile changed externally, while strictly preserving any custom photo!
    const sync = calculateGoogleSyncUpdates(
      profile,
      googlePhoto,
      googleDisplayName || googleUser.displayName,
      googleEmail || googleUser.email
    );

    const isCustomActive = profile.photoSource === 'custom' && profile.customPhotoUrl;
    const needsPhotoFix =
      googlePhoto &&
      !isCustomActive &&
      (!profile.imageUrl || profile.imageUrl !== googlePhoto || profile.photoSource !== 'google');

    if (sync.hasChanges || needsPhotoFix) {
      const firestoreUpdates = {
        ...sync.updates,
        ...(needsPhotoFix
          ? {
              googlePhotoUrl: googlePhoto,
              imageUrl: googlePhoto,
              photoSource: 'google' as const,
              photoURL: googlePhoto,
            }
          : {}),
        ...(googleEmail && !profile.email ? { email: googleEmail } : {}),
      };
      await setDoc(
        usersPath(googleUser.uid),
        { ...firestoreUpdates, updatedAt: serverTimestamp() },
        { merge: true }
      );
      profile = await loadUserProfile(googleUser.uid);
      if (profile) {
        await updateLocalMemberProfile(profile.uid, profile.name, profile.imageUrl);
        await updateUserAcrossGroups(profile.uid, profile.name, profile.imageUrl).catch(() => {});
      }
    }
  }

  return (
    profile || {
      uid: googleUser.uid,
      name: googleDisplayName || googleUser.displayName || 'Tapit User',
      email: googleEmail || googleUser.email || undefined,
      photoURL: googlePhoto || googleUser.photoURL || undefined,
      imageUrl: googlePhoto || googleUser.photoURL || undefined,
      isAnonymous: false,
      authProvider: 'google',
      createdAt: new Date(),
    }
  );
}

/**
 * Handle account conflict migration:
 * When an anonymous user links a Google account that already belongs to another Firebase user,
 * securely migrate groups, expenses, and memberships from the anonymous UID to the Google UID.
 */
export async function migrateAnonymousDataToExistingGoogleAccount(
  anonymousUid: string,
  idToken: string,
  accessToken?: string,
  nativePhotoUrl?: string | null,
  nativeDisplayName?: string | null,
  nativeEmail?: string | null
): Promise<AppUser> {
  // 0. Cache anonymous user preferences (currency, etc.) before sign-in
  let anonCurrency: string | undefined;
  try {
    const anonProfile = await loadUserProfile(anonymousUid);
    anonCurrency = anonProfile?.currency;
  } catch {}

  // 1. First, find all groups belonging to the anonymous user before switching accounts
  const q = query(groupsCol(), where('memberIds', 'array-contains', anonymousUid));
  const groupSnaps = await getDocs(q);

  // 2. Sign in to the existing Google account
  const credential = GoogleAuthProvider.credential(idToken, accessToken);
  const userCredential = await signInWithCredential(auth, credential);
  const googleUid = userCredential.user.uid;
  const googleUserName = userCredential.user.displayName || 'Tapit User';

  // 3. Migrate group memberships, expenses, and settlements to the Google UID
  for (const groupDocSnap of groupSnaps.docs) {
    const groupId = groupDocSnap.id;
    const groupRef = doc(db, 'splitwiser', 'data', 'groups', groupId);
    const groupData = groupDocSnap.data();

    // Update memberIds array & createdBy in group doc
    const groupUpdates: Record<string, any> = {
      memberIds: arrayUnion(googleUid),
    };
    if (groupData.createdBy === anonymousUid) {
      groupUpdates.createdBy = googleUid;
    }
    await updateDoc(groupRef, groupUpdates);
    await updateDoc(groupRef, {
      memberIds: arrayRemove(anonymousUid),
    });

    // Transfer group member subcollection doc
    const anonMemberRef = doc(db, 'splitwiser', 'data', 'groups', groupId, 'members', anonymousUid);
    const anonMemberSnap = await getDoc(anonMemberRef);

    if (anonMemberSnap.exists()) {
      const memberData = anonMemberSnap.data();
      const googleMemberRef = doc(db, 'splitwiser', 'data', 'groups', groupId, 'members', googleUid);
      await setDoc(googleMemberRef, {
        userId: googleUid,
        userName: googleUserName,
        role: memberData.role || 'member',
        joinedAt: memberData.joinedAt || serverTimestamp(),
      });
      await deleteDoc(anonMemberRef);
    }

    // Migrate expenses in group
    const expensesColRef = collection(db, 'splitwiser', 'data', 'groups', groupId, 'expenses');
    const expensesSnap = await getDocs(expensesColRef);

    for (const expDoc of expensesSnap.docs) {
      const expData = expDoc.data();
      let needsUpdate = false;
      const updates: Record<string, any> = {};

      if (expData.paidBy === anonymousUid) {
        updates.paidBy = googleUid;
        needsUpdate = true;
      }
      if (expData.createdBy === anonymousUid) {
        updates.createdBy = googleUid;
        needsUpdate = true;
      }
      if (Array.isArray(expData.splits)) {
        const updatedSplits = expData.splits.map((s: any) =>
          s.userId === anonymousUid ? { ...s, userId: googleUid } : s
        );
        updates.splits = updatedSplits;
        needsUpdate = true;
      }
      if (Array.isArray(expData.tags)) {
        let tagChanged = false;
        const prefix = `payer:${anonymousUid}:`;
        const updatedTags = expData.tags.map((t: any) => {
          if (typeof t === 'string' && t.startsWith(prefix)) {
            tagChanged = true;
            return `payer:${googleUid}:${t.slice(prefix.length)}`;
          }
          return t;
        });
        if (tagChanged) {
          updates.tags = updatedTags;
          needsUpdate = true;
        }
      }

      if (needsUpdate) {
        await updateDoc(doc(db, 'splitwiser', 'data', 'groups', groupId, 'expenses', expDoc.id), updates);
      }
    }

    // Migrate settlements in group
    const settlementsColRef = collection(db, 'splitwiser', 'data', 'groups', groupId, 'settlements');
    const settlementsSnap = await getDocs(settlementsColRef);

    for (const setDocSnap of settlementsSnap.docs) {
      const setData = setDocSnap.data();
      let needsUpdate = false;
      const updates: Record<string, any> = {};

      if (setData.fromUserId === anonymousUid) {
        updates.fromUserId = googleUid;
        updates.fromUserName = googleUserName;
        needsUpdate = true;
      }
      if (setData.toUserId === anonymousUid) {
        updates.toUserId = googleUid;
        updates.toUserName = googleUserName;
        needsUpdate = true;
      }

      if (needsUpdate) {
        await updateDoc(doc(db, 'splitwiser', 'data', 'groups', groupId, 'settlements', setDocSnap.id), updates);
      }
    }

    // Migrate budgets created/updated by guest UID
    const budgetsColRef = collection(db, 'splitwiser', 'data', 'groups', groupId, 'budgets');
    const budgetsSnap = await getDocs(budgetsColRef);
    for (const budgetSnap of budgetsSnap.docs) {
      const bData = budgetSnap.data();
      const bUpdates: Record<string, any> = {};
      if (bData.createdBy === anonymousUid) bUpdates.createdBy = googleUid;
      if (bData.updatedBy === anonymousUid) bUpdates.updatedBy = googleUid;
      if (Object.keys(bUpdates).length > 0) {
        await updateDoc(doc(db, 'splitwiser', 'data', 'groups', groupId, 'budgets', budgetSnap.id), bUpdates);
      }
    }
  }

  // Load and return the Google user profile
  let profile = await loadUserProfile(googleUid);
  const googleProvider = userCredential.user.providerData?.find((p) => p.providerId === 'google.com');
  let googlePhoto =
    googleProvider?.photoURL ||
    nativePhotoUrl ||
    userCredential.user.photoURL ||
    null;
  let resolvedDisplayName =
    nativeDisplayName ||
    googleUserName ||
    googleProvider?.displayName ||
    null;
  let resolvedEmail =
    nativeEmail ||
    userCredential.user.email ||
    googleProvider?.email ||
    null;

  if (!googlePhoto || !resolvedEmail) {
    try {
      const nativeGoogle = await getNativeGoogleUser();
      if (nativeGoogle) {
        if (!googlePhoto && nativeGoogle.photo) googlePhoto = nativeGoogle.photo;
        if (!resolvedDisplayName && nativeGoogle.name) resolvedDisplayName = nativeGoogle.name;
        if (!resolvedEmail && nativeGoogle.email) resolvedEmail = nativeGoogle.email;
      }
    } catch {}
  }

  if (!profile) {
    const now = serverTimestamp();
    const newProfile = {
      uid: googleUid,
      name: resolvedDisplayName || 'Tapit User',
      email: resolvedEmail || null,
      photoURL: googlePhoto,
      googlePhotoUrl: googlePhoto,
      photoSource: googlePhoto ? 'google' : 'none',
      imageUrl: googlePhoto,
      isAnonymous: false,
      authProvider: 'google',
      currency: anonCurrency || 'INR',
      createdAt: now,
      updatedAt: now,
      lastActiveAt: now,
    };
    await setDoc(usersPath(googleUid), newProfile);
    profile = await loadUserProfile(googleUid);
    if (profile) {
      await updateLocalMemberProfile(profile.uid, profile.name, profile.imageUrl);
      await updateUserAcrossGroups(profile.uid, profile.name, profile.imageUrl).catch(() => {});
    }
  } else {
    // If the existing profile has no currency set, preserve the anonymous currency setting
    if (!profile.currency && anonCurrency) {
      await setDoc(usersPath(googleUid), { currency: anonCurrency }, { merge: true });
      profile.currency = anonCurrency;
    }
    // Preserve customPhotoUrl if present
    const sync = calculateGoogleSyncUpdates(
      profile,
      googlePhoto,
      resolvedDisplayName || googleUserName,
      resolvedEmail || userCredential.user.email
    );

    const isCustomActive = profile.photoSource === 'custom' && profile.customPhotoUrl;
    const needsPhotoFix =
      googlePhoto &&
      !isCustomActive &&
      (!profile.imageUrl || profile.imageUrl !== googlePhoto || profile.photoSource !== 'google');

    if (sync.hasChanges || needsPhotoFix) {
      const firestoreUpdates = {
        ...sync.updates,
        ...(needsPhotoFix
          ? {
              googlePhotoUrl: googlePhoto,
              imageUrl: googlePhoto,
              photoSource: 'google' as const,
              photoURL: googlePhoto,
            }
          : {}),
        ...(resolvedEmail && !profile.email ? { email: resolvedEmail } : {}),
      };
      await setDoc(
        usersPath(googleUid),
        { ...firestoreUpdates, updatedAt: serverTimestamp() },
        { merge: true }
      );
      profile = await loadUserProfile(googleUid);
      if (profile) {
        await updateLocalMemberProfile(profile.uid, profile.name, profile.imageUrl);
        await updateUserAcrossGroups(profile.uid, profile.name, profile.imageUrl).catch(() => {});
      }
    }
  }
  return profile || {
    uid: googleUid,
    name: resolvedDisplayName || googleUserName || 'Tapit User',
    email: resolvedEmail || userCredential.user.email || undefined,
    imageUrl: googlePhoto || userCredential.user.photoURL || undefined,
    photoURL: googlePhoto || userCredential.user.photoURL || undefined,
    isAnonymous: false,
    authProvider: 'google' as const,
    hasCompletedProfile: Boolean(resolvedDisplayName || googleUserName),
    onboardingCompleted: false,
    createdAt: new Date(),
  };
}

/**
 * Completely purges all local user data, active sync listeners, and memory caches.
 * Preserves app-wide settings (language and appearance theme).
 */
export async function clearAllUserData(): Promise<void> {
  // 1. Reset SyncService and detach all active Firestore subscriptions
  try {
    syncService.reset();
  } catch (err) {
    console.warn('[clearAllUserData] syncService.reset notice:', err);
  }

  // 2. Clear in-memory caches
  try {
    globalMemberNameCache.clear();
  } catch {}
  try {
    resetNotifiedIdsCache();
  } catch {}

  // 3. Clear SQLite offline database
  try {
    await clearLocalData();
  } catch (err) {
    console.warn('[clearAllUserData] clearLocalData notice:', err);
  }

  // 4. Clear all user-specific AsyncStorage data while preserving language and theme
  try {
    const allKeys = await AsyncStorage.getAllKeys();
    const preservedKeys = new Set([
      '@splitwiser_language',
      '@splitwiser_language_mode',
      THEME_STORAGE_KEY,
    ]);
    const keysToRemove = allKeys.filter((k) => !preservedKeys.has(k));
    if (keysToRemove.length > 0) {
      await AsyncStorage.multiRemove(keysToRemove);
    }
  } catch (err) {
    console.warn('[clearAllUserData] AsyncStorage multiRemove notice:', err);
  }
}

/**
 * Sign out current user.
 */
export async function signOutUser(): Promise<void> {
  try {
    await signOutNativeGoogle();
  } catch (err) {
    console.warn('[signOutUser] Failed to sign out from native Google:', err);
  }
  await clearAllUserData();
  await signOut(auth);
}

async function deleteSubcollectionDocs(groupId: string, subcol: string): Promise<void> {
  const snap = await getDocs(collection(db, 'splitwiser', 'data', 'groups', groupId, subcol));
  if (snap.empty) return;
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = writeBatch(db);
    snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

export interface DeleteAccountReauthOptions {
  password?: string;
  googleIdToken?: string;
  googleAccessToken?: string;
}

/**
 * Permanently deletes the signed-in user's account and personal/solo data,
 * cleanly exits shared multi-member groups without erasing other members' history,
 * deletes the Firebase Auth account, and wipes local SQLite/AsyncStorage data.
 */
export async function deleteUserAccount(reauth?: DeleteAccountReauthOptions): Promise<void> {
  const firebaseUser = auth.currentUser;
  if (!firebaseUser) {
    throw new Error('No active user session found.');
  }

  const hasPasswordReauth = Boolean(reauth?.password && firebaseUser.email);
  const hasGoogleReauth = Boolean(reauth?.googleIdToken || reauth?.googleAccessToken);

  if (hasPasswordReauth && firebaseUser.email && reauth?.password) {
    const cred = EmailAuthProvider.credential(firebaseUser.email, reauth.password);
    await reauthenticateWithCredential(firebaseUser, cred);
  } else if (hasGoogleReauth) {
    const cred = GoogleAuthProvider.credential(
      reauth?.googleIdToken ?? null,
      reauth?.googleAccessToken ?? null
    );
    await reauthenticateWithCredential(firebaseUser, cred);
  } else if (
    shouldRequireRecentLoginForDeletion({
      isAnonymous: firebaseUser.isAnonymous,
      hasReauthCredentials: false,
      lastSignInTime: firebaseUser.metadata?.lastSignInTime,
    })
  ) {
    const err = new Error('Please re-authenticate to confirm permanent account deletion.');
    (err as any).code = 'auth/requires-recent-login';
    throw err;
  }

  const uid = firebaseUser.uid;
  try {
    syncService.reset();
  } catch {}

  // Clean up Firestore memberships & personal/solo groups before deleting Auth credentials
  try {
    const groupsSnap = await getDocs(
      query(groupsCol(), where('memberIds', 'array-contains', uid))
    );
    for (const gDoc of groupsSnap.docs) {
      const data = gDoc.data();
      const { action } = classifyGroupForAccountDeletion(
        {
          memberIds: data.memberIds,
          isPersonal: data.isPersonal,
          type: data.type,
          icon: data.icon,
        },
        uid
      );

      if (action === 'delete_group') {
        await Promise.all(
          ['expenses', 'settlements', 'members', 'budgets', 'conversions', 'activities'].map((sub) =>
            deleteSubcollectionDocs(gDoc.id, sub).catch(() => {})
          )
        );
        await deleteDoc(gDoc.ref).catch(() => {});
      } else if (action === 'leave_group') {
        const membersRef = collection(db, 'splitwiser', 'data', 'groups', gDoc.id, 'members');
        await deleteDoc(doc(membersRef, uid)).catch(() => {});
        await updateDoc(gDoc.ref, { memberIds: arrayRemove(uid) }).catch(() => {});
        const remainingSnap = await getDocs(membersRef).catch(() => null);
        if (remainingSnap && !remainingSnap.empty) {
          const hasAdmin = remainingSnap.docs.some((d) => d.data().role === 'admin');
          if (!hasAdmin) {
            await updateDoc(remainingSnap.docs[0].ref, { role: 'admin' }).catch(() => {});
          }
        }
      }
    }

    const friendsSnap = await getDocs(
      query(
        collection(db, 'splitwiser', 'data', 'friendships'),
        where('memberUids', 'array-contains', uid)
      )
    );
    for (const fDoc of friendsSnap.docs) {
      await deleteDoc(fDoc.ref).catch(() => {});
    }

    await deleteDoc(
      doc(db, 'splitwiser', 'data', 'users', uid, 'metadata', 'categoryLearning')
    ).catch(() => {});
    await deleteDoc(usersPath(uid)).catch(() => {});
  } catch (cleanupErr: any) {
    console.warn('[deleteUserAccount] Remote cleanup notice:', cleanupErr?.message || cleanupErr);
  }

  await deleteUser(firebaseUser);

  try {
    await signOutNativeGoogle();
  } catch {}
  await clearAllUserData();
}

/**
 * Subscribe to Firebase Auth state changes.
 */
export function subscribeToAuthState(
  callback: (user: FirebaseUser | null) => void
): () => void {
  return onAuthStateChanged(auth, callback);
}

/**
 * Automatically synchronizes Google account profile picture on auth refresh without
 * ever overwriting a user's manually uploaded custom picture.
 */
export async function syncGoogleProfileOnAuth(
  firebaseUser: FirebaseUser
): Promise<AppUser | null> {
  const profile = await loadUserProfile(firebaseUser.uid);
  if (!profile) return null;

  const isGoogle =
    profile.authProvider === 'google' ||
    firebaseUser.providerData?.some((p) => p.providerId === 'google.com');

  if (isGoogle) {
    const googleProvider = firebaseUser.providerData.find((p) => p.providerId === 'google.com');
    let googlePhoto = googleProvider?.photoURL || firebaseUser.photoURL || null;
    let googleDisplayName = firebaseUser.displayName || googleProvider?.displayName || null;
    let googleEmail = firebaseUser.email || googleProvider?.email || null;

    if (!googlePhoto || !googleEmail) {
      try {
        const nativeGoogle = await getNativeGoogleUser();
        if (nativeGoogle) {
          if (!googlePhoto && nativeGoogle.photo) googlePhoto = nativeGoogle.photo;
          if (!googleDisplayName && nativeGoogle.name) googleDisplayName = nativeGoogle.name;
          if (!googleEmail && nativeGoogle.email) googleEmail = nativeGoogle.email;
        }
      } catch {}
    }

    const sync = calculateGoogleSyncUpdates(
      profile,
      googlePhoto,
      googleDisplayName,
      googleEmail
    );

    // Also force-fix if googlePhoto exists and imageUrl/photoSource need to be set
    const isCustomActive = profile.photoSource === 'custom' && profile.customPhotoUrl;
    const needsPhotoFix =
      googlePhoto &&
      !isCustomActive &&
      (!profile.imageUrl || profile.imageUrl !== googlePhoto || profile.photoSource !== 'google');

    if (sync.hasChanges || needsPhotoFix) {
      const firestoreUpdates = {
        ...sync.updates,
        ...(needsPhotoFix
          ? {
              googlePhotoUrl: googlePhoto,
              imageUrl: googlePhoto,
              photoSource: 'google' as const,
              photoURL: googlePhoto,
            }
          : {}),
        ...(googleEmail && !profile.email ? { email: googleEmail } : {}),
      };
      await setDoc(
        usersPath(firebaseUser.uid),
        { ...firestoreUpdates, updatedAt: serverTimestamp() },
        { merge: true }
      );
      const updated = await loadUserProfile(firebaseUser.uid);
      if (updated) {
        await updateLocalMemberProfile(updated.uid, updated.name, updated.imageUrl);
        await updateUserAcrossGroups(updated.uid, updated.name, updated.imageUrl).catch(() => {});
        return updated;
      }
    }

    // Always ensure the active profile photo is propagated across groups and local cache
    const activePhoto =
      profile.photoSource === 'custom' && profile.customPhotoUrl
        ? profile.customPhotoUrl
        : profile.googlePhotoUrl || profile.imageUrl || profile.photoURL || googlePhoto;

    if (activePhoto) {
      updateLocalMemberProfile(profile.uid, profile.name, activePhoto).catch(() => {});
      updateUserAcrossGroups(profile.uid, profile.name, activePhoto).catch(() => {});
    }
  }

  return profile;
}
