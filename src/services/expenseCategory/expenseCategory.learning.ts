import { normalizeText } from '../categoryDetector/normalizer';
import {
  analyzeExpenseText,
  buildMerchantPreferenceKey,
} from './expenseCategory.normalizer';
import {
  UserCategoryPreference,
  UserLearningState,
  UserTrainingExample,
} from './expenseCategory.types';

const LEARNING_STORAGE_PREFIX = '@splitwiser_cat_learning_v1_';
const MAX_TRAINING_EXAMPLES_PER_USER = 500;

export interface CategoryLearningPersistenceAdapter {
  loadLocal?: (userId: string) => Promise<UserLearningState | null>;
  saveLocal?: (state: UserLearningState) => Promise<void>;
  enqueueRemoteSync?: (state: UserLearningState) => Promise<void>;
}

const memoryLearningCache = new Map<string, UserLearningState>();
let externalAdapter: CategoryLearningPersistenceAdapter | null = null;
const changeListeners = new Set<(userId: string, state: UserLearningState) => void>();

export function registerCategoryLearningAdapter(
  adapter: CategoryLearningPersistenceAdapter
): void {
  externalAdapter = adapter;
}

export function onCategoryLearningChange(
  listener: (userId: string, state: UserLearningState) => void
): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

export function createEmptyLearningState(userId: string = 'global'): UserLearningState {
  return {
    userId,
    merchantPreferences: {},
    descriptionPreferences: {},
    trainingExamples: [],
    updatedAt: 0,
    syncStatus: 'synced',
  };
}

function getStorageKey(userId: string): string {
  return `${LEARNING_STORAGE_PREFIX}${userId || 'global'}`;
}

async function readAsyncStorageSafe(key: string): Promise<string | null> {
  try {
    // Lazy require avoids crashing pure Node unit tests when React Native runtime isn't mounted
    const mod = require('@react-native-async-storage/async-storage');
    const storage = mod?.default || mod;
    if (storage && typeof storage.getItem === 'function') {
      return await storage.getItem(key);
    }
  } catch {}
  return null;
}

async function writeAsyncStorageSafe(key: string, value: string): Promise<void> {
  try {
    const mod = require('@react-native-async-storage/async-storage');
    const storage = mod?.default || mod;
    if (storage && typeof storage.setItem === 'function') {
      await storage.setItem(key, value);
    }
  } catch {}
}

export function getCachedUserLearningState(
  userId: string = 'global'
): UserLearningState {
  const key = userId || 'global';
  const existing = memoryLearningCache.get(key);
  if (existing) return existing;
  const fresh = createEmptyLearningState(key);
  memoryLearningCache.set(key, fresh);
  return fresh;
}

export function setCachedUserLearningState(state: UserLearningState): void {
  const key = state.userId || 'global';
  memoryLearningCache.set(key, state);
}

export function clearCachedUserLearningState(userId?: string): void {
  if (userId) {
    memoryLearningCache.delete(userId);
  } else {
    memoryLearningCache.clear();
  }
}

export function normalizeTrainingTextKey(text: string): string {
  const analyzed = analyzeExpenseText(text);
  return analyzed.cleaned || normalizeText(text);
}

/**
 * Pure, immutable state update recording a user category selection/correction.
 * Deduplicates identical (text, categoryId) training examples by incrementing count
 * rather than inflating storage with redundant copies, and updates user-specific
 * merchant and description preferences independently from global defaults.
 */
export function recordCategoryCorrectionInState(
  currentState: UserLearningState | undefined,
  params: {
    userId?: string;
    merchant?: string | null;
    title?: string | null;
    description?: string | null;
    notes?: string | null;
    categoryId: string;
    categoryName?: string;
    now?: number;
  }
): {
  nextState: UserLearningState;
  addedExample: UserTrainingExample | null;
  merchantKey: string;
  descriptionKey: string;
} {
  const userId = params.userId || currentState?.userId || 'global';
  const base = currentState
    ? {
        ...currentState,
        userId,
        merchantPreferences: { ...currentState.merchantPreferences },
        descriptionPreferences: { ...currentState.descriptionPreferences },
        trainingExamples: [...currentState.trainingExamples],
      }
    : createEmptyLearningState(userId);

  const now = params.now ?? Date.now();
  const combinedRaw = [params.merchant, params.title, params.description, params.notes]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join(' ');
  const cleanedKey = normalizeTrainingTextKey(combinedRaw);

  if (!params.categoryId || !cleanedKey) {
    return {
      nextState: base,
      addedExample: null,
      merchantKey: '',
      descriptionKey: '',
    };
  }

  // Extract merchant preference key when an explicit merchant is given or description is short/brand-like
  const explicitMerchantKey = params.merchant
    ? buildMerchantPreferenceKey(params.merchant)
    : '';
  const inferredMerchantKey = buildMerchantPreferenceKey(
    params.title || params.description || ''
  );
  const merchantKey = explicitMerchantKey || (inferredMerchantKey.split(' ').length <= 4 ? inferredMerchantKey : '');

  if (merchantKey) {
    const prev = base.merchantPreferences[merchantKey];
    const nextCount =
      prev && prev.categoryId === params.categoryId ? prev.count + 1 : 1;
    const pref: UserCategoryPreference = {
      categoryId: params.categoryId,
      categoryName: params.categoryName,
      count: nextCount,
      updatedAt: now,
    };
    base.merchantPreferences[merchantKey] = pref;
  }

  const descriptionKey = cleanedKey;
  const prevDesc = base.descriptionPreferences[descriptionKey];
  base.descriptionPreferences[descriptionKey] = {
    categoryId: params.categoryId,
    categoryName: params.categoryName,
    count:
      prevDesc && prevDesc.categoryId === params.categoryId
        ? prevDesc.count + 1
        : 1,
    updatedAt: now,
  };

  // Deduplicate training example by (cleaned text + categoryId)
  const exampleId = `${cleanedKey}::${params.categoryId}`;
  const existingIdx = base.trainingExamples.findIndex(
    (ex) => ex.id === exampleId
  );

  let addedExample: UserTrainingExample;
  if (existingIdx >= 0) {
    const existing = base.trainingExamples[existingIdx];
    addedExample = {
      ...existing,
      categoryName: params.categoryName || existing.categoryName,
      merchantKey: merchantKey || existing.merchantKey,
      count: existing.count + 1,
      updatedAt: now,
    };
    base.trainingExamples[existingIdx] = addedExample;
  } else {
    addedExample = {
      id: exampleId,
      text: cleanedKey,
      merchantKey: merchantKey || undefined,
      categoryId: params.categoryId,
      categoryName: params.categoryName,
      count: 1,
      updatedAt: now,
    };
    base.trainingExamples.push(addedExample);
  }

  // Bound stored examples safely without evicting recently reinforced examples
  if (base.trainingExamples.length > MAX_TRAINING_EXAMPLES_PER_USER) {
    base.trainingExamples.sort((a, b) => b.updatedAt - a.updatedAt);
    base.trainingExamples = base.trainingExamples.slice(0, MAX_TRAINING_EXAMPLES_PER_USER);
  }

  base.updatedAt = now;
  base.syncStatus = 'pending';

  return {
    nextState: base,
    addedExample,
    merchantKey,
    descriptionKey,
  };
}

/**
 * Merges local and remote learning states cleanly across devices without losing examples.
 */
export function mergeUserLearningStates(
  local: UserLearningState | null | undefined,
  remote: UserLearningState | null | undefined
): UserLearningState {
  if (!local && !remote) return createEmptyLearningState('global');
  if (!local) return remote!;
  if (!remote) return local;

  const mergedMerchants: Record<string, UserCategoryPreference> = {
    ...remote.merchantPreferences,
  };
  for (const [k, pref] of Object.entries(local.merchantPreferences)) {
    const r = mergedMerchants[k];
    if (!r || pref.updatedAt >= r.updatedAt) {
      mergedMerchants[k] = pref;
    }
  }

  const mergedDescriptions: Record<string, UserCategoryPreference> = {
    ...remote.descriptionPreferences,
  };
  for (const [k, pref] of Object.entries(local.descriptionPreferences)) {
    const r = mergedDescriptions[k];
    if (!r || pref.updatedAt >= r.updatedAt) {
      mergedDescriptions[k] = pref;
    }
  }

  const exMap = new Map<string, UserTrainingExample>();
  for (const ex of remote.trainingExamples || []) {
    exMap.set(ex.id, ex);
  }
  for (const ex of local.trainingExamples || []) {
    const r = exMap.get(ex.id);
    if (!r) {
      exMap.set(ex.id, ex);
    } else {
      exMap.set(ex.id, {
        ...ex,
        count: Math.max(ex.count, r.count),
        updatedAt: Math.max(ex.updatedAt, r.updatedAt),
      });
    }
  }

  const mergedExamples = Array.from(exMap.values())
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_TRAINING_EXAMPLES_PER_USER);

  return {
    userId: local.userId || remote.userId,
    merchantPreferences: mergedMerchants,
    descriptionPreferences: mergedDescriptions,
    trainingExamples: mergedExamples,
    updatedAt: Math.max(local.updatedAt || 0, remote.updatedAt || 0),
    syncStatus:
      local.syncStatus === 'pending' && local.updatedAt >= remote.updatedAt
        ? 'pending'
        : 'synced',
  };
}

export async function loadUserLearningState(
  userId: string = 'global'
): Promise<UserLearningState> {
  const key = userId || 'global';
  let loaded: UserLearningState | null = null;

  if (externalAdapter?.loadLocal) {
    try {
      loaded = await externalAdapter.loadLocal(key);
    } catch {}
  }

  if (!loaded) {
    const raw = await readAsyncStorageSafe(getStorageKey(key));
    if (raw) {
      try {
        loaded = JSON.parse(raw) as UserLearningState;
      } catch {
        loaded = null;
      }
    }
  }

  const existingMem = memoryLearningCache.get(key);
  const merged = mergeUserLearningStates(existingMem, loaded);
  memoryLearningCache.set(key, merged);
  return merged;
}

export async function persistUserLearningState(
  state: UserLearningState,
  options?: { syncRemote?: boolean }
): Promise<void> {
  const key = state.userId || 'global';
  memoryLearningCache.set(key, state);

  for (const listener of changeListeners) {
    try {
      listener(key, state);
    } catch {}
  }

  await writeAsyncStorageSafe(getStorageKey(key), JSON.stringify(state));

  if (externalAdapter?.saveLocal) {
    try {
      await externalAdapter.saveLocal(state);
    } catch {}
  }

  if (options?.syncRemote !== false && externalAdapter?.enqueueRemoteSync) {
    try {
      await externalAdapter.enqueueRemoteSync(state);
    } catch {}
  }
}
