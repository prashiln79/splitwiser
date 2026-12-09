import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../config/firebase';

export const ACTIVITY_UPDATE_THROTTLE_MS = 24 * 60 * 60 * 1000; // At most once per 24 hours per user
const STORAGE_KEY_PREFIX = '@splitwiser_last_active_sync_';

const inMemoryLastSyncMs = new Map<string, number>();
const inFlightSyncByUid = new Map<string, Promise<boolean>>();

export type ActivityUpdateSource =
  | 'session_start'
  | 'foreground_resume'
  | 'auth_signup';

/**
 * Pure predicate deciding whether a user's Firestore `lastActiveAt` timestamp
 * should be refreshed, strictly enforcing at most one write per throttle window.
 */
export function shouldRecordActivityUpdate(params: {
  uid?: string | null;
  lastRecordedAtMs?: number | null;
  nowMs?: number;
  throttleMs?: number;
}): boolean {
  if (!params.uid || typeof params.uid !== 'string' || !params.uid.trim()) {
    return false;
  }
  const lastMs = params.lastRecordedAtMs;
  if (lastMs === undefined || lastMs === null || !Number.isFinite(lastMs) || lastMs <= 0) {
    return true;
  }
  const nowMs = params.nowMs ?? Date.now();
  const throttleMs = params.throttleMs ?? ACTIVITY_UPDATE_THROTTLE_MS;
  return nowMs - lastMs >= throttleMs;
}

/**
 * Updates `splitwiser/data/users/{uid}.lastActiveAt` with an authoritative Firestore
 * `serverTimestamp()`, throttled to at most once every 24 hours per user across restarts.
 */
export async function recordThrottledUserActivity(
  uid: string,
  source: ActivityUpdateSource,
  options?: {
    nowMs?: number;
    throttleMs?: number;
    writeFn?: (uid: string, source: ActivityUpdateSource) => Promise<void>;
  }
): Promise<boolean> {
  const cleanUid = uid?.trim();
  if (!cleanUid) return false;

  const existingFlight = inFlightSyncByUid.get(cleanUid);
  if (existingFlight) {
    return existingFlight;
  }

  const run = (async (): Promise<boolean> => {
    const nowMs = options?.nowMs ?? Date.now();
    const throttleMs = options?.throttleMs ?? ACTIVITY_UPDATE_THROTTLE_MS;

    let cachedMs = inMemoryLastSyncMs.get(cleanUid) ?? null;
    if (cachedMs === null) {
      try {
        const stored = await AsyncStorage.getItem(`${STORAGE_KEY_PREFIX}${cleanUid}`);
        if (stored) {
          const parsed = Number(stored);
          if (Number.isFinite(parsed) && parsed > 0) {
            cachedMs = parsed;
            inMemoryLastSyncMs.set(cleanUid, parsed);
          }
        }
      } catch {
        // Ignore AsyncStorage read errors
      }
    }

    if (
      !shouldRecordActivityUpdate({
        uid: cleanUid,
        lastRecordedAtMs: cachedMs,
        nowMs,
        throttleMs,
      })
    ) {
      return false;
    }

    try {
      if (options?.writeFn) {
        await options.writeFn(cleanUid, source);
      } else {
        await setDoc(
          doc(db, 'splitwiser', 'data', 'users', cleanUid),
          {
            lastActiveAt: serverTimestamp(),
            lastActivitySource: source,
          },
          { merge: true }
        );
      }

      inMemoryLastSyncMs.set(cleanUid, nowMs);
      AsyncStorage.setItem(`${STORAGE_KEY_PREFIX}${cleanUid}`, String(nowMs)).catch(() => {});
      return true;
    } catch {
      return false;
    }
  })();

  inFlightSyncByUid.set(cleanUid, run);
  try {
    return await run;
  } finally {
    inFlightSyncByUid.delete(cleanUid);
  }
}

export function resetActivityTrackerMemoryCache(uid?: string): void {
  if (uid) {
    inMemoryLastSyncMs.delete(uid);
  } else {
    inMemoryLastSyncMs.clear();
  }
}
