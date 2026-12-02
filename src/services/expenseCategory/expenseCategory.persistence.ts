import { doc, getDoc } from 'firebase/firestore';
import { db } from '../../config/firebase';
import { getDatabase } from '../../db/sqlite';
import { syncQueue } from '../../sync/syncQueue';
import { networkMonitor } from '../../sync/networkMonitor';
import {
  mergeUserLearningStates,
  registerCategoryLearningAdapter,
  setCachedUserLearningState,
  loadUserLearningState,
} from './expenseCategory.learning';
import { UserLearningState } from './expenseCategory.types';

let adapterRegistered = false;

/**
 * Wires SQLite + SyncQueue persistence into the pure `expenseCategory.learning` module.
 * Safe to invoke multiple times; registers once.
 */
export function ensureCategoryLearningPersistenceRegistered(): void {
  if (adapterRegistered) return;
  adapterRegistered = true;

  registerCategoryLearningAdapter({
    loadLocal: async (userId: string): Promise<UserLearningState | null> => {
      try {
        const database = await getDatabase();
        const row = await database.getFirstAsync<{ state_json: string }>(
          `SELECT state_json FROM local_category_learning WHERE user_id = ?`,
          [userId]
        );
        if (!row?.state_json) return null;
        return JSON.parse(row.state_json) as UserLearningState;
      } catch {
        return null;
      }
    },

    saveLocal: async (state: UserLearningState): Promise<void> => {
      const database = await getDatabase();
      await database.runAsync(
        `INSERT INTO local_category_learning (user_id, state_json, updated_at, sync_status)
         VALUES (?, ?, ?, 'pending')
         ON CONFLICT(user_id) DO UPDATE SET
           state_json = excluded.state_json,
           updated_at = excluded.updated_at,
           sync_status = excluded.sync_status`,
        [state.userId, JSON.stringify(state), state.updatedAt || Date.now()]
      );
    },

    enqueueRemoteSync: async (state: UserLearningState): Promise<void> => {
      await syncQueue.enqueue('user', state.userId, 'UPSERT_CATEGORY_LEARNING', {
        userId: state.userId,
        merchantPreferences: state.merchantPreferences,
        descriptionPreferences: state.descriptionPreferences,
        trainingExamples: state.trainingExamples,
        updatedAt: state.updatedAt,
      });
    },
  });
}

/**
 * Hydrates user learning locally from SQLite and optionally merges remote Firestore state
 * once during sign-in / foreground sync (never called on per-expense predictions).
 */
export async function hydrateAndSyncCategoryLearning(userId: string): Promise<void> {
  if (!userId) return;
  ensureCategoryLearningPersistenceRegistered();

  const localState = await loadUserLearningState(userId);
  if (!networkMonitor.isCurrentlyOnline()) return;

  try {
    const remoteRef = doc(db, 'splitwiser', 'data', 'users', userId, 'metadata', 'categoryLearning');
    const snap = await getDoc(remoteRef);
    if (!snap.exists()) return;

    const remoteData = snap.data() as Partial<UserLearningState>;
    const remoteState: UserLearningState = {
      userId,
      merchantPreferences: remoteData.merchantPreferences || {},
      descriptionPreferences: remoteData.descriptionPreferences || {},
      trainingExamples: Array.isArray(remoteData.trainingExamples)
        ? remoteData.trainingExamples
        : [],
      updatedAt: Number(remoteData.updatedAt) || 0,
      syncStatus: 'synced',
    };

    const merged = mergeUserLearningStates(localState, remoteState);
    setCachedUserLearningState(merged);

    const database = await getDatabase();
    await database.runAsync(
      `INSERT INTO local_category_learning (user_id, state_json, updated_at, sync_status)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         state_json = excluded.state_json,
         updated_at = excluded.updated_at,
         sync_status = excluded.sync_status`,
      [
        userId,
        JSON.stringify(merged),
        merged.updatedAt,
        merged.syncStatus || 'synced',
      ]
    );
  } catch (err: any) {
    console.warn('[CategoryLearning] Remote hydration skipped:', err?.message || err);
  }
}
