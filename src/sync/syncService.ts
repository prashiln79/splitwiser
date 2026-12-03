import { AppState, AppStateStatus } from 'react-native';
import {
  collection,
  query,
  where,
  onSnapshot,
  getDocs,
  Unsubscribe,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { getDatabase } from '../db/sqlite';
import { networkMonitor } from './networkMonitor';
import { syncQueue } from './syncQueue';
import { upsertRemoteExpenses } from '../repositories/expenseRepository';
import { upsertRemoteSettlements } from '../repositories/settlementRepository';
import { upsertRemoteGroups, upsertRemoteMembers } from '../repositories/groupRepository';
import { upsertRemoteBudgets } from '../repositories/budgetRepository';
import { upsertRemoteComments } from '../repositories/commentRepository';
import { Expense, Settlement, Group, GroupMember, GroupBudget, ExpenseComment } from '../types';
import { normalizeCurrencyCode } from '../utils/currency';
import { parseFirestoreDate, parseOptionalFirestoreDate } from '../utils/firestoreDate';
import { extractExpenseCategoryMeta } from '../services/categoryDetector/groupTemplates';
import { hydrateAndSyncCategoryLearning } from '../services/expenseCategory/expenseCategory.persistence';
import { clearCachedUserLearningState } from '../services/expenseCategory/expenseCategory.learning';

function mapFirestoreDocToGroup(id: string, data: Record<string, any>): Group {
  const coverPhoto =
    data.coverPhoto ||
    (data.bannerUrl ? { type: 'preset', imageUrl: data.bannerUrl } : undefined);
  return {
    id,
    name: data.name,
    type: data.type || data.icon || undefined,
    isPersonal: Boolean(data.isPersonal || data.type === 'personal' || data.icon === 'personal'),
    currency: data.currency ?? 'INR',
    joinCode: data.joinCode ?? '',
    createdBy: data.createdBy,
    createdAt: parseFirestoreDate(data.createdAt),
    imageUrl: data.imageUrl,
    bannerUrl: coverPhoto?.imageUrl || data.bannerUrl,
    coverPhoto,
    icon: data.icon,
    memberIds: data.memberIds ?? [],
    settings: data.settings || undefined,
    updatedAt: parseFirestoreDate(data.updatedAt, parseFirestoreDate(data.createdAt)),
    syncStatus: 'synced',
  };
}

function mapFirestoreDocToBudget(id: string, groupId: string, data: Record<string, any>): GroupBudget {
  const resolvedCreatedAt = parseFirestoreDate(data.createdAt);
  return {
    id,
    groupId,
    amount: data.amount ?? 0,
    currency: data.currency ? normalizeCurrencyCode(data.currency) : 'INR',
    periodType: data.periodType || 'monthly',
    startDate: parseFirestoreDate(data.startDate, resolvedCreatedAt),
    endDate: parseOptionalFirestoreDate(data.endDate),
    categoryBudgets: Array.isArray(data.categoryBudgets) ? data.categoryBudgets : [],
    warningThresholds: Array.isArray(data.warningThresholds)
      ? data.warningThresholds
      : [75, 90, 100],
    createdBy: data.createdBy ?? '',
    updatedBy: data.updatedBy ?? undefined,
    createdAt: resolvedCreatedAt,
    updatedAt: parseFirestoreDate(data.updatedAt, resolvedCreatedAt),
    syncStatus: 'synced',
    isDeleted: Boolean(data.isDeleted),
  };
}

function mapFirestoreDocToComment(
  id: string,
  groupId: string,
  data: Record<string, any>
): ExpenseComment {
  const resolvedCreatedAt = parseFirestoreDate(data.createdAt);
  return {
    id,
    groupId,
    expenseId: data.expenseId ?? '',
    userId: data.userId ?? '',
    userName: data.userName ?? 'Member',
    text: data.text ?? '',
    createdAt: resolvedCreatedAt,
    updatedAt: parseFirestoreDate(data.updatedAt, resolvedCreatedAt),
    syncStatus: 'synced',
    isDeleted: Boolean(data.isDeleted),
  };
}

class SyncService {
  private activeGroupUnsubscribers: Map<string, Unsubscribe[]> = new Map();
  private userGroupsUnsubscribe: Unsubscribe | null = null;
  private isInitialized = false;
  private currentUserId: string | null = null;
  private appStateSubscription: any = null;
  private networkUnsubscribe: (() => void) | null = null;
  private inFlightUserGroupSyncs: Map<string, Promise<void>> = new Map();

  public initialize(currentUserId?: string) {
    if (currentUserId) {
      this.currentUserId = currentUserId;
      hydrateAndSyncCategoryLearning(currentUserId).catch(() => {});
    }

    if (this.isInitialized) return;
    this.isInitialized = true;

    // Listen for app state changes (foreground catch-up sync)
    this.appStateSubscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'active') {
        this.onAppForeground();
      }
    });

    // Listen for network connectivity restoration
    this.networkUnsubscribe = networkMonitor.subscribe((online) => {
      if (online) {
        syncQueue.processQueue();
        if (this.currentUserId) {
          this.syncUserGroups(this.currentUserId);
        }
      }
    });
  }

  public reset(): void {
    // 1. Unsubscribe user groups listener
    if (this.userGroupsUnsubscribe) {
      try {
        this.userGroupsUnsubscribe();
      } catch {}
      this.userGroupsUnsubscribe = null;
    }

    // 2. Unsubscribe all active group listeners
    for (const [, unsubs] of this.activeGroupUnsubscribers.entries()) {
      unsubs.forEach((unsub) => {
        try {
          unsub();
        } catch {}
      });
    }
    this.activeGroupUnsubscribers.clear();

    // 3. Remove AppState and network listeners
    if (this.appStateSubscription) {
      try {
        this.appStateSubscription.remove();
      } catch {}
      this.appStateSubscription = null;
    }
    if (this.networkUnsubscribe) {
      try {
        this.networkUnsubscribe();
      } catch {}
      this.networkUnsubscribe = null;
    }

    this.currentUserId = null;
    this.isInitialized = false;
    this.inFlightUserGroupSyncs.clear();
    clearCachedUserLearningState();
  }

  private async onAppForeground() {
    if (networkMonitor.isCurrentlyOnline()) {
      syncQueue.processQueue();
      if (this.currentUserId) {
        this.syncUserGroups(this.currentUserId);
      }
    }
  }

  /**
   * Retrieves a sync cursor from SQLite.
   */
  public async getSyncCursor(key: string): Promise<number> {
    const database = await getDatabase();
    const row = await database.getFirstAsync<{ value: string }>(
      `SELECT value FROM sync_metadata WHERE key = ?`,
      [key]
    );
    return row ? parseInt(row.value, 10) : 0;
  }

  /**
   * Updates a sync cursor in SQLite.
   */
  public async setSyncCursor(key: string, timestamp: number): Promise<void> {
    const database = await getDatabase();
    await database.runAsync(
      `INSERT INTO sync_metadata (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, timestamp.toString(), Date.now()]
    );
  }

  /**
   * Subscribes to the actively opened group with Firestore onSnapshot.
   * Remote updates are merged directly into SQLite, and onDataUpdated callback is triggered.
   * Returns a cleanup function to unsubscribe when leaving the screen.
   */
  public subscribeToActiveGroup(
    groupId: string,
    onDataUpdated: () => void
  ): () => void {
    // Unsubscribe any previous listeners for this group
    this.unsubscribeActiveGroup(groupId);

    const unsubscribers: Unsubscribe[] = [];

    // 1. Group expenses listener (query collection directly so numeric/missing createdAt never gets filtered out)
    const expensesCol = collection(db, 'splitwiser', 'data', 'groups', groupId, 'expenses');

    const unsubExpenses = onSnapshot(
      expensesCol,
      async (snap) => {
        try {
          const remoteExpenses: Expense[] = snap.docs
            .map((d) => {
              const data = d.data();
              const resolvedCreatedAt = parseFirestoreDate(data.createdAt);
              const tags = data.tags ?? [];
              const extracted = extractExpenseCategoryMeta({
                tags,
                categoryId: data.categoryId,
                subcategoryId: data.subcategoryId,
              });
              return {
                id: d.id,
                groupId,
                createdBy: data.createdBy,
                paidBy: data.paidBy,
                description: data.description,
                amount: data.amount,
                splits: data.splits ?? [],
                splitType: data.splitType ?? 'equal',
                currency: data.currency ?? 'INR',
                tags,
                categoryId: data.categoryId ?? extracted.explicitCategoryId ?? undefined,
                subcategoryId: data.subcategoryId ?? extracted.explicitSubcategoryId ?? undefined,
                createdAt: resolvedCreatedAt,
                updatedAt: parseFirestoreDate(data.updatedAt, resolvedCreatedAt),
                syncStatus: 'synced' as const,
              };
            })
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

          await upsertRemoteExpenses(groupId, remoteExpenses);
          onDataUpdated();
        } catch (err: any) {
          console.warn(`[SyncService] failed to persist expenses snapshot: ${err?.message || err}`);
        }
      },
      (error) => {
        console.warn(`[SyncService] expenses snapshot error: ${error.message}`);
      }
    );
    unsubscribers.push(unsubExpenses);

    // 2. Group settlements listener
    const settlementsCol = collection(db, 'splitwiser', 'data', 'groups', groupId, 'settlements');

    const unsubSettlements = onSnapshot(
      settlementsCol,
      async (snap) => {
        try {
          const remoteSettlements: Settlement[] = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                groupId,
                fromUserId: data.fromUserId,
                toUserId: data.toUserId,
                fromUserName: data.fromUserName,
                toUserName: data.toUserName,
                amount: data.amount,
                currency: data.currency ? normalizeCurrencyCode(data.currency) : 'INR',
                status: data.status ?? 'completed',
                note: data.note,
                createdAt: parseFirestoreDate(data.createdAt),
                syncStatus: 'synced' as const,
              };
            })
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

          await upsertRemoteSettlements(groupId, remoteSettlements);
          onDataUpdated();
        } catch (err: any) {
          console.warn(`[SyncService] failed to persist settlements snapshot: ${err?.message || err}`);
        }
      },
      (error) => {
        console.warn(`[SyncService] settlements snapshot error: ${error.message}`);
      }
    );
    unsubscribers.push(unsubSettlements);

    // 3. Group members listener
    const membersCol = collection(db, 'splitwiser', 'data', 'groups', groupId, 'members');
    const unsubMembers = onSnapshot(
      membersCol,
      async (snap) => {
        try {
          const remoteMembers: GroupMember[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              userId: d.id,
              userName: data.userName ?? 'Member',
              role: data.role ?? 'member',
              joinedAt: parseFirestoreDate(data.joinedAt),
              imageUrl: data.imageUrl,
            };
          });

          await upsertRemoteMembers(groupId, remoteMembers);
          onDataUpdated();
        } catch (err: any) {
          console.warn(`[SyncService] failed to persist members snapshot: ${err?.message || err}`);
        }
      },
      (error) => {
        console.warn(`[SyncService] members snapshot error: ${error.message}`);
      }
    );
    unsubscribers.push(unsubMembers);

    // 4. Group budgets listener
    const budgetsCol = collection(db, 'splitwiser', 'data', 'groups', groupId, 'budgets');
    const unsubBudgets = onSnapshot(
      budgetsCol,
      async (snap) => {
        try {
          const remoteBudgets: GroupBudget[] = snap.docs.map((d) =>
            mapFirestoreDocToBudget(d.id, groupId, d.data())
          );

          await upsertRemoteBudgets(groupId, remoteBudgets);
          onDataUpdated();
        } catch (err: any) {
          console.warn(`[SyncService] failed to persist budgets snapshot: ${err?.message || err}`);
        }
      },
      (error) => {
        console.warn(`[SyncService] budgets snapshot error: ${error.message}`);
      }
    );
    unsubscribers.push(unsubBudgets);

    // 5. Group expense comments listener
    const commentsCol = collection(db, 'splitwiser', 'data', 'groups', groupId, 'comments');
    const unsubComments = onSnapshot(
      commentsCol,
      async (snap) => {
        try {
          const remoteComments: ExpenseComment[] = snap.docs
            .map((d) => mapFirestoreDocToComment(d.id, groupId, d.data()))
            .filter((c) => Boolean(c.expenseId) && !c.isDeleted);

          await upsertRemoteComments(groupId, remoteComments);
          onDataUpdated();
        } catch (err: any) {
          console.warn(`[SyncService] failed to persist comments snapshot: ${err?.message || err}`);
        }
      },
      (error) => {
        console.warn(`[SyncService] comments snapshot error: ${error.message}`);
      }
    );
    unsubscribers.push(unsubComments);

    this.activeGroupUnsubscribers.set(groupId, unsubscribers);

    return () => {
      this.unsubscribeActiveGroup(groupId);
    };
  }

  public unsubscribeActiveGroup(groupId: string) {
    const existing = this.activeGroupUnsubscribers.get(groupId);
    if (existing) {
      existing.forEach((unsub) => {
        try {
          unsub();
        } catch {}
      });
      this.activeGroupUnsubscribers.delete(groupId);
    }
  }

  /**
   * Subscribes to or syncs user groups into local SQLite.
   */
  public subscribeToUserGroups(
    userId: string,
    onGroupsUpdated: () => void
  ): () => void {
    if (this.userGroupsUnsubscribe) {
      this.userGroupsUnsubscribe();
      this.userGroupsUnsubscribe = null;
    }

    const groupsCol = collection(db, 'splitwiser', 'data', 'groups');
    const q = query(groupsCol, where('memberIds', 'array-contains', userId));

    this.userGroupsUnsubscribe = onSnapshot(
      q,
      async (snap) => {
        try {
          const remoteGroups: Group[] = snap.docs.map((d) =>
            mapFirestoreDocToGroup(d.id, d.data())
          );

          await upsertRemoteGroups(remoteGroups, userId);
          onGroupsUpdated();
        } catch (err: any) {
          console.warn(`[SyncService] failed to persist groups snapshot: ${err?.message || err}`);
        }
      },
      (error) => {
        console.warn(`[SyncService] groups snapshot error: ${error.message}`);
      }
    );

    return () => {
      if (this.userGroupsUnsubscribe) {
        this.userGroupsUnsubscribe();
        this.userGroupsUnsubscribe = null;
      }
    };
  }

  /**
   * Syncs all groups belonging to the user using Firestore's built-in
   * single-field `memberIds` index (no composite index required), while
   * skipping unchanged rows via local SQLite change detection.
   */
  public async syncUserGroups(userId: string): Promise<void> {
    if (!networkMonitor.isCurrentlyOnline()) return;

    const existing = this.inFlightUserGroupSyncs.get(userId);
    if (existing) {
      return existing;
    }

    const syncPromise = (async () => {
      try {
        const cursorKey = `groups_sync_${userId}`;
        const lastSyncMs = await this.getSyncCursor(cursorKey);

        const groupsCol = collection(db, 'splitwiser', 'data', 'groups');
        const snap = await getDocs(query(groupsCol, where('memberIds', 'array-contains', userId)));

        let maxUpdatedAtMs = lastSyncMs;
        const remoteGroups: Group[] = snap.docs.map((d) => {
          const group = mapFirestoreDocToGroup(d.id, d.data());
          maxUpdatedAtMs = Math.max(maxUpdatedAtMs, (group.updatedAt ?? new Date()).getTime());
          return group;
        });

        await upsertRemoteGroups(remoteGroups, userId);

        // Advance cursor only after successful local persistence
        if (maxUpdatedAtMs > lastSyncMs) {
          await this.setSyncCursor(cursorKey, maxUpdatedAtMs);
        }
      } catch (e) {
        console.warn('[SyncService] failed to sync user groups:', e);
      } finally {
        this.inFlightUserGroupSyncs.delete(userId);
      }
    })();

    this.inFlightUserGroupSyncs.set(userId, syncPromise);
    return syncPromise;
  }

  /**
   * Fetches and caches remote group budgets for a group on demand (e.g. cold-start login).
   */
  public async syncGroupBudgets(groupId: string): Promise<GroupBudget[]> {
    if (!networkMonitor.isCurrentlyOnline()) return [];
    try {
      const budgetsCol = collection(db, 'splitwiser', 'data', 'groups', groupId, 'budgets');
      const snap = await getDocs(budgetsCol);
      const remoteBudgets = snap.docs.map((d) =>
        mapFirestoreDocToBudget(d.id, groupId, d.data())
      );
      await upsertRemoteBudgets(groupId, remoteBudgets);
      return remoteBudgets.filter((b) => !b.isDeleted);
    } catch {
      return [];
    }
  }

  /**
   * Subscribes in real time to comments for a single opened expense so comments stay
   * live even when ExpenseDetailModal is launched from Home or Activity screens.
   */
  public subscribeToExpenseComments(
    groupId: string,
    expenseId: string,
    onCommentsUpdated: () => void
  ): Unsubscribe {
    if (!groupId || !expenseId) {
      return () => {};
    }
    const commentsCol = collection(db, 'splitwiser', 'data', 'groups', groupId, 'comments');
    const q = query(commentsCol, where('expenseId', '==', expenseId));
    return onSnapshot(
      q,
      async (snap) => {
        try {
          const remoteComments: ExpenseComment[] = snap.docs
            .map((d) => mapFirestoreDocToComment(d.id, groupId, d.data()))
            .filter((c) => Boolean(c.expenseId) && !c.isDeleted);

          await upsertRemoteComments(groupId, remoteComments, { scopeExpenseId: expenseId });
          onCommentsUpdated();
        } catch (err: any) {
          console.warn(`[SyncService] failed to persist expense comments snapshot: ${err?.message || err}`);
        }
      },
      (error) => {
        console.warn(`[SyncService] expense comments snapshot error: ${error.message}`);
      }
    );
  }

  /**
   * Fetches and caches remote comments for a group on demand (e.g. Activity refresh).
   */
  public async syncGroupComments(groupId: string): Promise<ExpenseComment[]> {
    if (!groupId || !networkMonitor.isCurrentlyOnline()) return [];
    try {
      const commentsCol = collection(db, 'splitwiser', 'data', 'groups', groupId, 'comments');
      const snap = await getDocs(commentsCol);
      const remoteComments = snap.docs
        .map((d) => mapFirestoreDocToComment(d.id, groupId, d.data()))
        .filter((c) => Boolean(c.expenseId) && !c.isDeleted);
      await upsertRemoteComments(groupId, remoteComments);
      return remoteComments;
    } catch {
      return [];
    }
  }

  /**
   * Refreshes comments across multiple groups concurrently.
   */
  public async syncCommentsForGroups(groupIds: string[]): Promise<void> {
    if (!groupIds || groupIds.length === 0 || !networkMonitor.isCurrentlyOnline()) return;
    await Promise.all(groupIds.map((gid) => this.syncGroupComments(gid).catch(() => [])));
  }
}

export const syncService = new SyncService();

