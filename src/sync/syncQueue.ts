import { doc, setDoc, deleteDoc, deleteField, updateDoc, arrayRemove, arrayUnion, collection, query, where, getDocs, getDoc, serverTimestamp, Timestamp } from 'firebase/firestore';
import * as Crypto from 'expo-crypto';
import { db } from '../config/firebase';
import { getDatabase } from '../db/sqlite';
import { networkMonitor } from './networkMonitor';
import { dispatchNotificationEvent } from '../services/notificationService';
import { formatCurrency } from '../utils/currency';
import { parseOptionalFirestoreDate } from '../utils/firestoreDate';
import { shouldExecuteQueueItem } from './queuePolicy';
import {
  buildCommentActivityPreview,
  canUserPostExpenseComment,
  resolveCommentAuthorName,
  resolveCommentNotificationRecipients,
} from '../utils/commentUtils';
import {
  isHumanActorDisplayName,
  resolveExpenseNotificationRecipients,
} from '../utils/notificationUtils';

class PermanentSyncError extends Error {
  public readonly permanentReject = true;
}

function toFirestoreTimestamp(value: unknown): Timestamp | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Timestamp) return value;
  const parsed = parseOptionalFirestoreDate(value);
  return parsed ? Timestamp.fromDate(parsed) : null;
}

export type QueueOperation = 
  | 'CREATE_EXPENSE'
  | 'UPDATE_EXPENSE'
  | 'DELETE_EXPENSE'
  | 'RECORD_SETTLEMENT'
  | 'UPDATE_SETTLEMENT'
  | 'DELETE_SETTLEMENT'
  | 'RECORD_CONVERSION'
  | 'SAVE_BUDGET'
  | 'DELETE_BUDGET'
  | 'CREATE_GROUP'
  | 'UPDATE_GROUP'
  | 'DELETE_GROUP'
  | 'LEAVE_GROUP'
  | 'ADD_MEMBER'
  | 'UPDATE_MEMBER_ROLE'
  | 'TRANSFER_OWNERSHIP'
  | 'CREATE_FRIENDSHIP'
  | 'DELETE_FRIENDSHIP'
  | 'UPDATE_USER_PROFILE'
  | 'UPSERT_CATEGORY_LEARNING'
  | 'ADD_COMMENT'
  | 'DELETE_COMMENT';

export interface QueueItem {
  id: string;
  entity_type: string;
  entity_id: string;
  operation: QueueOperation;
  payload_json: string;
  created_at: number;
  attempts: number;
  last_attempt_at?: number | null;
  error_message?: string | null;
  status: 'pending' | 'processing' | 'failed';
}

type QueueListener = (pendingCount: number) => void;

class SyncQueue {
  private isProcessing = false;
  private hasRecoveredStaleProcessing = false;
  private listeners: Set<QueueListener> = new Set();
  private scheduledTimer: any = null;

  constructor() {
    // Listen for network changes to auto-flush queue when back online
    networkMonitor.subscribe((online) => {
      if (online) {
        this.processQueue();
      }
    });
  }

  public subscribe(
    listener: QueueListener,
    options?: { emitInitial?: boolean }
  ): () => void {
    this.listeners.add(listener);
    if (options?.emitInitial !== false) {
      this.getPendingCount()
        .then((count) => {
          if (this.listeners.has(listener)) {
            listener(count);
          }
        })
        .catch(() => {});
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async notifyListeners() {
    try {
      const count = await this.getPendingCount();
      for (const listener of this.listeners) {
        listener(count);
      }
    } catch {
      // Ignore count error
    }
  }

  /**
   * Enqueues an operation into the durable SQLite queue using a caller-provided DB/tx handle.
   * Does not schedule remote processing until caller commits and invokes `kick()`.
   */
  public async enqueueInTransaction(
    database: Awaited<ReturnType<typeof getDatabase>>,
    entityType: 'expense' | 'settlement' | 'group' | 'friendship' | 'user' | 'conversion' | 'budget' | 'comment',
    entityId: string,
    operation: QueueOperation,
    payload: Record<string, any>
  ): Promise<string> {
    const id = Crypto.randomUUID();
    const now = Date.now();

    // If deleting an expense that was created offline and never yet attempted to upload,
    // cancel its unsent CREATE/UPDATE mutations directly so no ghost expense/notification syncs.
    if (entityType === 'expense' && operation === 'DELETE_EXPENSE') {
      const unsentCreate = await database.getFirstAsync<{ id: string }>(
        `SELECT id FROM sync_queue
         WHERE entity_type = 'expense'
           AND entity_id = ?
           AND operation = 'CREATE_EXPENSE'
           AND status = 'pending'
           AND attempts = 0`,
        [entityId]
      );
      if (unsentCreate) {
        await database.runAsync(
          `DELETE FROM sync_queue
           WHERE entity_type = 'expense'
             AND entity_id = ?
             AND status = 'pending'
             AND attempts = 0`,
          [entityId]
        );
        await database.runAsync(
          `UPDATE local_expenses SET sync_status = 'synced', updated_at = ? WHERE id = ?`,
          [now, entityId]
        );
        return unsentCreate.id;
      }
    }

    // Cancel unsent offline settlement creation when deleted before upload
    if (entityType === 'settlement' && operation === 'DELETE_SETTLEMENT') {
      const unsentSettlement = await database.getFirstAsync<{ id: string }>(
        `SELECT id FROM sync_queue
         WHERE entity_type = 'settlement'
           AND entity_id = ?
           AND operation = 'RECORD_SETTLEMENT'
           AND status = 'pending'
           AND attempts = 0`,
        [entityId]
      );
      if (unsentSettlement) {
        await database.runAsync(
          `DELETE FROM sync_queue
           WHERE entity_type = 'settlement'
             AND entity_id = ?
             AND status = 'pending'
             AND attempts = 0`,
          [entityId]
        );
        await database.runAsync(
          `UPDATE local_settlements SET sync_status = 'synced', updated_at = ? WHERE id = ?`,
          [now, entityId]
        );
        return unsentSettlement.id;
      }
    }

    // Cancel unsent offline comment creation when deleted before upload
    if (entityType === 'comment' && operation === 'DELETE_COMMENT') {
      const unsentComment = await database.getFirstAsync<{ id: string }>(
        `SELECT id FROM sync_queue
         WHERE entity_type = 'comment'
           AND entity_id = ?
           AND operation = 'ADD_COMMENT'
           AND status = 'pending'
           AND attempts = 0`,
        [entityId]
      );
      if (unsentComment) {
        await database.runAsync(
          `DELETE FROM sync_queue
           WHERE entity_type = 'comment'
             AND entity_id = ?
             AND status = 'pending'
             AND attempts = 0`,
          [entityId]
        );
        await database.runAsync(
          `UPDATE local_expense_comments SET sync_status = 'synced', updated_at = ? WHERE id = ?`,
          [now, entityId]
        );
        return unsentComment.id;
      }
    }

    await database.runAsync(
      `INSERT INTO sync_queue (
        id, entity_type, entity_id, operation, payload_json, created_at, attempts, status
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 'pending')`,
      [id, entityType, entityId, operation, JSON.stringify(payload), now]
    );

    return id;
  }

  /**
   * Notifies queue listeners and kicks background processing if currently online.
   */
  public kick(): void {
    this.notifyListeners();
    if (networkMonitor.isCurrentlyOnline()) {
      this.processQueue();
    }
  }

  /**
   * Enqueues an operation into the durable SQLite queue.
   */
  public async enqueue(
    entityType: 'expense' | 'settlement' | 'group' | 'friendship' | 'user' | 'conversion' | 'budget' | 'comment',
    entityId: string,
    operation: QueueOperation,
    payload: Record<string, any>
  ): Promise<string> {
    const database = await getDatabase();
    const id = await this.enqueueInTransaction(database, entityType, entityId, operation, payload);
    this.kick();
    return id;
  }

  public async getPendingCount(): Promise<number> {
    const database = await getDatabase();
    const row = await database.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) as count FROM sync_queue WHERE status = 'pending' OR status = 'failed'`
    );
    return row?.count ?? 0;
  }

  /**
   * Processes all pending operations in chronological order.
   */
  public async processQueue(): Promise<void> {
    if (this.isProcessing) return;
    if (!networkMonitor.isCurrentlyOnline()) return;

    this.isProcessing = true;
    const database = await getDatabase();
    let shouldContinueBatch = false;

    try {
      // Recover any rows orphaned in 'processing' if the app closed mid-sync
      if (!this.hasRecoveredStaleProcessing) {
        await database.runAsync(
          `UPDATE sync_queue SET status = 'pending' WHERE status = 'processing'`
        );
        this.hasRecoveredStaleProcessing = true;
      }

      // Fetch pending items
      const items = await database.getAllAsync<QueueItem>(
        `SELECT * FROM sync_queue 
         WHERE status IN ('pending', 'failed') 
         ORDER BY created_at ASC 
         LIMIT 20`
      );

      const now = Date.now();
      const blockedEntityKeys = new Set<string>();
      let executedAny = false;

      for (const item of items) {
        const decision = shouldExecuteQueueItem(item, now, blockedEntityKeys);
        if (!decision.execute) {
          continue; // Preserve per-entity FIFO ordering while earlier op waits/fails
        }

        // Mark as processing
        await database.runAsync(
          `UPDATE sync_queue SET status = 'processing', attempts = attempts + 1, last_attempt_at = ? WHERE id = ?`,
          [now, item.id]
        );

        try {
          await this.executeItem(item);
          executedAny = true;

          // Success: remove from sync_queue
          await database.runAsync(`DELETE FROM sync_queue WHERE id = ?`, [item.id]);

          // Mark local item as synced
          await this.markEntitySynced(item.entity_type, item.entity_id);
        } catch (err: any) {
          console.warn(`[SyncQueue] Failed item ${item.id} (${item.operation}):`, err?.message || err);

          if (err instanceof PermanentSyncError || err?.permanentReject) {
            await database.runAsync(`DELETE FROM sync_queue WHERE id = ?`, [item.id]);
            await this.markEntityFailed(item.entity_type, item.entity_id);
            continue;
          }

          blockedEntityKeys.add(decision.entityKey);
          const newAttempts = item.attempts + 1;
          const newStatus = newAttempts >= 8 ? 'failed' : 'pending';

          await database.runAsync(
            `UPDATE sync_queue SET status = ?, error_message = ? WHERE id = ?`,
            [newStatus, String(err?.message || err), item.id]
          );

          if (newStatus === 'failed') {
            await this.markEntityFailed(item.entity_type, item.entity_id);
          }
        }
      }

      if (items.length === 20 && executedAny) {
        shouldContinueBatch = true;
      }
    } finally {
      this.isProcessing = false;
      this.notifyListeners();
      if (shouldContinueBatch && networkMonitor.isCurrentlyOnline()) {
        this.scheduledTimer = setTimeout(() => {
          this.processQueue();
        }, 15);
      }
    }
  }

  private async executeItem(item: QueueItem): Promise<void> {
    const payload = JSON.parse(item.payload_json);

    switch (item.operation) {
      case 'CREATE_EXPENSE': {
        const { id, groupId, createdBy, paidBy, description, amount, splits, splitType, currency, tags, categoryId, subcategoryId, createdAt, updatedAt } = payload;
        // Ensure local receipt tags never leak to cloud Firestore
        const cleanTags = Array.isArray(tags) ? tags.filter((t: string) => !t.startsWith('receipt:')) : [];
        const ref = doc(db, 'splitwiser', 'data', 'groups', groupId, 'expenses', id);
        await setDoc(ref, {
          groupId,
          createdBy,
          paidBy,
          description,
          amount,
          splits,
          splitType,
          currency: currency || 'INR',
          tags: cleanTags,
          categoryId: categoryId ?? null,
          subcategoryId: subcategoryId ?? null,
          createdAt: toFirestoreTimestamp(createdAt) ?? serverTimestamp(),
          updatedAt: toFirestoreTimestamp(updatedAt) ?? serverTimestamp(),
        });

        // Dispatch in-app notification to group members involved
        try {
          const targetUserIds = resolveExpenseNotificationRecipients({
            actorId: createdBy,
            createdBy,
            updatedPaidBy: paidBy,
            updatedSplits: splits,
            updatedTags: tags,
          });

          if (targetUserIds.length > 0) {
            let actorName = 'A member';
            try {
              const database = await getDatabase();
              let row = await database.getFirstAsync<{ user_name: string }>(
                `SELECT user_name FROM local_group_members WHERE group_id = ? AND user_id = ?`,
                [groupId, createdBy]
              );
              if (!isHumanActorDisplayName(row?.user_name)) {
                row = await database.getFirstAsync<{ user_name: string }>(
                  `SELECT user_name FROM local_group_members WHERE user_id = ? AND user_name IS NOT NULL AND user_name != '' LIMIT 1`,
                  [createdBy]
                );
              }
              if (isHumanActorDisplayName(row?.user_name)) {
                actorName = row!.user_name.trim();
              }
            } catch {}

            const formatted = formatCurrency(Number(amount) || 0, currency || 'INR');

            dispatchNotificationEvent({
              type: 'expense_created',
              actor: {
                id: createdBy,
                name: actorName,
              },
              groupId,
              expenseId: id,
              targetUserIds,
              params: {
                actorName,
                expenseDescription: description,
                amount: String(amount),
                amountFormatted: formatted,
                currency: currency || 'INR',
              },
              dedupeKey: `expense_created_${id}`,
            }).catch(() => {});
          }
        } catch {}
        break;
      }

      case 'UPDATE_EXPENSE': {
        const {
          id,
          groupId,
          tags,
          createdAt,
          updatedAt,
          updatedBy,
          updatedByName,
          updatedByAvatarUrl,
          previousCreatedBy,
          previousPaidBy,
          previousSplits,
          previousTags,
          notificationDedupeKey,
          ...updates
        } = payload;
        const cleanUpdates: Record<string, any> = { ...updates };
        if (tags !== undefined) {
          cleanUpdates.tags = Array.isArray(tags) ? tags.filter((t: string) => !t.startsWith('receipt:')) : [];
        }
        const parsedCreatedAt = toFirestoreTimestamp(createdAt);
        if (parsedCreatedAt) {
          cleanUpdates.createdAt = parsedCreatedAt;
        }
        const parsedUpdatedAt = toFirestoreTimestamp(updatedAt);
        const ref = doc(db, 'splitwiser', 'data', 'groups', groupId, 'expenses', id);
        await setDoc(ref, {
          ...cleanUpdates,
          updatedAt: parsedUpdatedAt ?? serverTimestamp(),
        }, { merge: true });

        try {
          if (updatedBy) {
            const targetUserIds = resolveExpenseNotificationRecipients({
              actorId: updatedBy,
              createdBy: previousCreatedBy,
              previousPaidBy,
              updatedPaidBy: updates.paidBy,
              previousSplits,
              updatedSplits: updates.splits,
              previousTags,
              updatedTags: tags,
            });
            if (targetUserIds.length > 0) {
              const resolvedName = isHumanActorDisplayName(updatedByName)
                ? updatedByName.trim()
                : 'A member';
              const curr = updates.currency || 'INR';
              dispatchNotificationEvent({
                type: 'expense_updated',
                actor: {
                  id: updatedBy,
                  name: resolvedName,
                  avatarUrl: updatedByAvatarUrl || null,
                },
                groupId,
                expenseId: id,
                targetUserIds,
                params: {
                  actorName: resolvedName,
                  expenseDescription: updates.description || 'Expense',
                  amount: updates.amount !== undefined ? String(updates.amount) : undefined,
                  amountFormatted:
                    updates.amount !== undefined
                      ? formatCurrency(Number(updates.amount) || 0, curr)
                      : undefined,
                  currency: curr,
                },
                dedupeKey: notificationDedupeKey || `expense_updated_${id}_${updatedAt || Date.now()}`,
              }).catch(() => {});
            }
          }
        } catch {}
        break;
      }

      case 'DELETE_EXPENSE': {
        const {
          id,
          groupId,
          deletedBy,
          deletedByName,
          deletedByAvatarUrl,
          targetUserIds,
          expenseDescription,
          notificationDedupeKey,
        } = payload;
        const ref = doc(db, 'splitwiser', 'data', 'groups', groupId, 'expenses', id);
        await deleteDoc(ref);

        try {
          if (deletedBy && Array.isArray(targetUserIds) && targetUserIds.length > 0) {
            const resolvedName = isHumanActorDisplayName(deletedByName)
              ? deletedByName.trim()
              : 'A member';
            dispatchNotificationEvent({
              type: 'expense_deleted',
              actor: {
                id: deletedBy,
                name: resolvedName,
                avatarUrl: deletedByAvatarUrl || null,
              },
              groupId,
              expenseId: id,
              targetUserIds,
              params: {
                actorName: resolvedName,
                expenseDescription: expenseDescription || 'Expense',
              },
              dedupeKey: notificationDedupeKey || `expense_deleted_${id}`,
            }).catch(() => {});
          }
        } catch {}
        break;
      }

      case 'RECORD_SETTLEMENT': {
        const { id, groupId, fromUserId, toUserId, fromUserName, toUserName, amount, currency, status, note, createdAt } = payload;
        const settlementCurrency = currency || 'INR';
        const ref = doc(db, 'splitwiser', 'data', 'groups', groupId, 'settlements', id);
        await setDoc(ref, {
          groupId,
          fromUserId,
          toUserId,
          fromUserName,
          toUserName,
          amount,
          currency: settlementCurrency,
          status: status || 'completed',
          note: note || null,
          createdAt: toFirestoreTimestamp(createdAt) ?? serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        try {
          if (toUserId && toUserId !== fromUserId) {
            dispatchNotificationEvent({
              type: 'settlement_created',
              actor: {
                id: fromUserId,
                name: fromUserName,
              },
              groupId,
              settlementId: id,
              targetUserIds: [toUserId],
              params: {
                actorName: fromUserName,
                amount: String(amount),
                amountFormatted: formatCurrency(Number(amount) || 0, settlementCurrency),
                currency: settlementCurrency,
              },
              dedupeKey: `settlement_created_${id}`,
            }).catch(() => {});
          }
        } catch {}
        break;
      }

      case 'UPDATE_SETTLEMENT': {
        const { id, groupId, amount, currency, note, updatedAt } = payload;
        const ref = doc(db, 'splitwiser', 'data', 'groups', groupId, 'settlements', id);
        await setDoc(
          ref,
          {
            ...(amount !== undefined ? { amount } : {}),
            ...(currency !== undefined ? { currency } : {}),
            note: note ?? null,
            updatedAt: toFirestoreTimestamp(updatedAt) ?? serverTimestamp(),
          },
          { merge: true }
        );
        break;
      }

      case 'DELETE_SETTLEMENT': {
        const { id, groupId } = payload;
        const ref = doc(db, 'splitwiser', 'data', 'groups', groupId, 'settlements', id);
        await deleteDoc(ref);
        break;
      }

      case 'RECORD_CONVERSION': {
        const {
          id,
          groupId,
          createdBy,
          sourceCurrency,
          targetCurrency,
          sourceAmountMinor,
          targetAmountMinor,
          exchangeRate,
          rateTimestamp: rTimestamp,
          rateSource,
          note,
          createdAt,
        } = payload;
        const ref = doc(db, 'splitwiser', 'data', 'groups', groupId, 'conversions', id);
        await setDoc(ref, {
          groupId,
          createdBy,
          sourceCurrency,
          targetCurrency,
          sourceAmountMinor,
          targetAmountMinor,
          exchangeRate,
          rateTimestamp: rTimestamp,
          rateSource,
          note: note || null,
          createdAt: toFirestoreTimestamp(createdAt) ?? serverTimestamp(),
        });
        break;
      }

      case 'SAVE_BUDGET': {
        const {
          id,
          groupId,
          amount,
          currency,
          periodType,
          startDate,
          endDate,
          categoryBudgets,
          warningThresholds,
          createdBy,
          updatedBy,
          createdAt,
          updatedAt,
        } = payload;
        const ref = doc(db, 'splitwiser', 'data', 'groups', groupId, 'budgets', id);
        await setDoc(
          ref,
          {
            groupId,
            amount,
            currency: currency || 'INR',
            periodType,
            startDate: toFirestoreTimestamp(startDate) ?? serverTimestamp(),
            endDate: toFirestoreTimestamp(endDate),
            categoryBudgets: Array.isArray(categoryBudgets) ? categoryBudgets : [],
            warningThresholds: Array.isArray(warningThresholds) ? warningThresholds : [75, 90, 100],
            createdBy,
            updatedBy: updatedBy || createdBy,
            createdAt: toFirestoreTimestamp(createdAt) ?? serverTimestamp(),
            updatedAt: toFirestoreTimestamp(updatedAt) ?? serverTimestamp(),
            isDeleted: false,
          },
          { merge: true }
        );
        break;
      }

      case 'DELETE_BUDGET': {
        const { id, groupId, updatedBy, updatedAt } = payload;
        const ref = doc(db, 'splitwiser', 'data', 'groups', groupId, 'budgets', id);
        await setDoc(
          ref,
          {
            groupId,
            isDeleted: true,
            updatedBy: updatedBy || null,
            updatedAt: toFirestoreTimestamp(updatedAt) ?? serverTimestamp(),
          },
          { merge: true }
        );
        break;
      }

      case 'CREATE_GROUP': {
        const { id, name, currency, joinCode, createdBy, createdAt, memberIds, creatorName, imageUrl, bannerUrl, coverPhoto, icon, type, isPersonal, settings } = payload;
        const groupRef = doc(db, 'splitwiser', 'data', 'groups', id);
        const memberRef = doc(db, 'splitwiser', 'data', 'groups', id, 'members', createdBy);
        const personalFlag = Boolean(isPersonal || type === 'personal' || icon === 'personal');
        const groupType = type || icon || (personalFlag ? 'personal' : 'home');

        await setDoc(groupRef, {
          name,
          type: groupType,
          isPersonal: personalFlag,
          currency: currency || 'INR',
          joinCode,
          createdBy,
          createdAt: toFirestoreTimestamp(createdAt) ?? serverTimestamp(),
          memberIds: memberIds || [createdBy],
          imageUrl: imageUrl || null,
          bannerUrl: bannerUrl || null,
          coverPhoto: coverPhoto || null,
          icon: icon || null,
          settings: settings || null,
        });

        await setDoc(memberRef, {
          userId: createdBy,
          userName: creatorName || 'User',
          role: 'admin',
          joinedAt: serverTimestamp(),
        });
        break;
      }

      case 'UPDATE_GROUP': {
        const { groupId, updates } = payload;
        if (groupId && updates && typeof updates === 'object') {
          const groupRef = doc(db, 'splitwiser', 'data', 'groups', groupId);
          const cleanUpdates: Record<string, any> = {};
          for (const [k, v] of Object.entries(updates)) {
            cleanUpdates[k] = v !== undefined && v !== null ? v : deleteField();
          }
          await setDoc(groupRef, {
            ...cleanUpdates,
            updatedAt: serverTimestamp(),
          }, { merge: true });
        }
        break;
      }

      case 'DELETE_GROUP': {
        const { groupId } = payload;
        const groupRef = doc(db, 'splitwiser', 'data', 'groups', groupId);
        await deleteDoc(groupRef);
        break;
      }

      case 'LEAVE_GROUP': {
        const { groupId, uid } = payload;
        const memberRef = doc(db, 'splitwiser', 'data', 'groups', groupId, 'members', uid);
        await deleteDoc(memberRef).catch(() => {});

        const groupRef = doc(db, 'splitwiser', 'data', 'groups', groupId);
        const groupSnap = await getDoc(groupRef).catch(() => null);
        if (groupSnap && groupSnap.exists()) {
          await updateDoc(groupRef, { memberIds: arrayRemove(uid) }).catch(() => {});

          const membersCol = collection(db, 'splitwiser', 'data', 'groups', groupId, 'members');
          const remainingSnap = await getDocs(membersCol).catch(() => null);
          if (remainingSnap && !remainingSnap.empty) {
            const hasAdmin = remainingSnap.docs.some((d) => d.data().role === 'admin');
            if (!hasAdmin) {
              await updateDoc(remainingSnap.docs[0].ref, { role: 'admin' }).catch(() => {});
            }
          }
        }
        break;
      }

      case 'ADD_MEMBER': {
        const { groupId, user: memberUser, role, groupName } = payload;
        if (groupId && memberUser?.uid) {
          const memberRef = doc(db, 'splitwiser', 'data', 'groups', groupId, 'members', memberUser.uid);
          const groupRef = doc(db, 'splitwiser', 'data', 'groups', groupId);
          await setDoc(
            memberRef,
            {
              userId: memberUser.uid,
              userName: memberUser.name || 'Member',
              role: role || 'member',
              imageUrl: memberUser.photoUrl || null,
              joinedAt: serverTimestamp(),
            },
            { merge: true }
          );
          await updateDoc(groupRef, {
            memberIds: arrayUnion(memberUser.uid),
            updatedAt: serverTimestamp(),
          });

          dispatchNotificationEvent({
            type: 'group_invitation',
            actor: { id: 'admin', name: 'Group Admin' },
            groupId,
            groupName,
            targetUserIds: [memberUser.uid],
            params: {
              actorName: 'Group Admin',
              groupName: groupName || 'group',
            },
            dedupeKey: `group_invitation_${groupId}_${memberUser.uid}`,
          }).catch(() => {});
        }
        break;
      }

      case 'UPDATE_MEMBER_ROLE': {
        const { groupId, memberUid, role } = payload;
        if (groupId && memberUid && role) {
          const memberRef = doc(db, 'splitwiser', 'data', 'groups', groupId, 'members', memberUid);
          await setDoc(memberRef, { role }, { merge: true });
        }
        break;
      }

      case 'TRANSFER_OWNERSHIP': {
        const { groupId, currentAdminUid, newAdminUid } = payload;
        if (groupId && newAdminUid) {
          const newAdminRef = doc(db, 'splitwiser', 'data', 'groups', groupId, 'members', newAdminUid);
          await setDoc(newAdminRef, { role: 'admin' }, { merge: true });
          if (currentAdminUid && currentAdminUid !== newAdminUid) {
            const oldAdminRef = doc(db, 'splitwiser', 'data', 'groups', groupId, 'members', currentAdminUid);
            await setDoc(oldAdminRef, { role: 'member' }, { merge: true });
          }
        }
        break;
      }

      case 'CREATE_FRIENDSHIP': {
        const { id, userId, friendId, friendName, friendEmail, friendPhotoUrl, status } = payload;
        const ref = doc(db, 'splitwiser', 'data', 'friendships', id);
        await setDoc(ref, {
          id,
          memberUids: [userId, friendId],
          status: status || 'accepted',
          names: { [friendId]: friendName },
          emails: friendEmail ? { [friendId]: friendEmail } : {},
          photos: friendPhotoUrl ? { [friendId]: friendPhotoUrl } : {},
          initiatedBy: userId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }, { merge: true });
        break;
      }

      case 'DELETE_FRIENDSHIP': {
        const { id } = payload;
        const ref = doc(db, 'splitwiser', 'data', 'friendships', id);
        await setDoc(ref, {
          status: 'removed',
          updatedAt: serverTimestamp(),
        }, { merge: true });
        break;
      }

      case 'UPDATE_USER_PROFILE': {
        const { uid, name, imageUrl } = payload;
        const { updateUserAcrossGroups } = await import('../services/groups');
        await updateUserAcrossGroups(uid, name, imageUrl);
        break;
      }

      case 'UPSERT_CATEGORY_LEARNING': {
        const {
          userId,
          merchantPreferences,
          descriptionPreferences,
          trainingExamples,
          updatedAt,
        } = payload;
        if (userId) {
          const ref = doc(db, 'splitwiser', 'data', 'users', userId, 'metadata', 'categoryLearning');
          await setDoc(
            ref,
            {
              userId,
              merchantPreferences: merchantPreferences || {},
              descriptionPreferences: descriptionPreferences || {},
              trainingExamples: Array.isArray(trainingExamples) ? trainingExamples : [],
              updatedAt: updatedAt || Date.now(),
              syncedAt: serverTimestamp(),
            },
            { merge: true }
          );
          try {
            const database = await getDatabase();
            await database.runAsync(
              `UPDATE local_category_learning SET sync_status = 'synced' WHERE user_id = ?`,
              [userId]
            );
          } catch {}
        }
        break;
      }

      case 'ADD_COMMENT': {
        const { id, groupId, expenseId, userId, userName, text, createdAt, updatedAt } = payload;
        if (!id || !groupId || !expenseId || !userId || !text) {
          throw new PermanentSyncError('Malformed comment sync payload.');
        }

        const database = await getDatabase();
        const groupRef = doc(db, 'splitwiser', 'data', 'groups', groupId);
        const expenseRef = doc(db, 'splitwiser', 'data', 'groups', groupId, 'expenses', expenseId);
        const membersColRef = collection(db, 'splitwiser', 'data', 'groups', groupId, 'members');

        const [groupSnap, expenseSnap, membersSnap] = await Promise.all([
          getDoc(groupRef),
          getDoc(expenseRef),
          getDocs(membersColRef).catch(() => null),
        ]);

        if (!expenseSnap.exists()) {
          const pendingExpenseCreate = await database.getFirstAsync<{ id: string }>(
            `SELECT id FROM sync_queue
             WHERE entity_type = 'expense'
               AND entity_id = ?
               AND operation = 'CREATE_EXPENSE'
               AND status IN ('pending', 'processing', 'failed')`,
            [expenseId]
          );
          if (pendingExpenseCreate) {
            throw new Error('Waiting for parent expense to finish syncing before syncing comment.');
          }
          // Expense was deleted remotely; mark local comment deleted so it doesn't reappear
          await database.runAsync(
            `UPDATE local_expense_comments
             SET is_deleted = 1, sync_status = 'synced', updated_at = ?
             WHERE id = ?`,
            [Date.now(), id]
          );
          break;
        }

        const groupData = groupSnap.exists() ? (groupSnap.data() as Record<string, any>) : null;
        const expenseData = expenseSnap.data() as Record<string, any>;
        const remoteMemberIds: string[] = [];
        if (membersSnap && !membersSnap.empty) {
          membersSnap.docs.forEach((d) => {
            if (d.id) remoteMemberIds.push(d.id);
          });
        }
        if (Array.isArray(groupData?.memberIds)) {
          for (const mid of groupData.memberIds) {
            if (mid && !remoteMemberIds.includes(mid)) {
              remoteMemberIds.push(mid);
            }
          }
        }

        const isPersonalGroup = Boolean(
          groupData?.isPersonal || groupData?.type === 'personal' || groupData?.icon === 'personal'
        );

        const access = canUserPostExpenseComment({
          actorUserId: userId,
          group: groupSnap.exists()
            ? {
                id: groupId,
                createdBy: groupData?.createdBy || '',
                memberIds: Array.isArray(groupData?.memberIds) ? groupData.memberIds : [],
                isPersonal: isPersonalGroup,
                type: groupData?.type || groupData?.icon,
              }
            : null,
          memberIds: remoteMemberIds,
          expense: {
            id: expenseId,
            groupId,
            createdBy: expenseData.createdBy || '',
            isDeleted: Boolean(expenseData.isDeleted),
          },
        });

        if (!access.allowed) {
          throw new PermanentSyncError(access.reason || 'Permission denied to sync comment.');
        }

        let actorName = resolveCommentAuthorName(userName);
        let actorAvatarUrl: string | undefined;
        try {
          if (membersSnap) {
            const memberDocMatch = membersSnap.docs.find((d) => d.id === userId);
            if (memberDocMatch) {
              const mData = memberDocMatch.data();
              actorName = resolveCommentAuthorName(mData?.userName, actorName);
              actorAvatarUrl = mData?.imageUrl || undefined;
            }
          }
          if (actorName === 'Group member') {
            const localMember = await database.getFirstAsync<{ user_name: string; image_url: string | null }>(
              `SELECT user_name, image_url FROM local_group_members WHERE group_id = ? AND user_id = ?`,
              [groupId, userId]
            );
            if (localMember?.user_name) {
              actorName = resolveCommentAuthorName(localMember.user_name, actorName);
              actorAvatarUrl = actorAvatarUrl || localMember.image_url || undefined;
            }
          }
        } catch {}

        const commentRef = doc(db, 'splitwiser', 'data', 'groups', groupId, 'comments', id);
        await setDoc(commentRef, {
          id,
          groupId,
          expenseId,
          userId,
          userName: actorName,
          text,
          createdAt: toFirestoreTimestamp(createdAt) ?? serverTimestamp(),
          updatedAt: toFirestoreTimestamp(updatedAt) ?? serverTimestamp(),
        });

        // Dispatch `expense_comment` notification to involved participants & prior commenters
        if (!isPersonalGroup) {
          try {
            const remoteCommentsSnap = await getDocs(
              query(
                collection(db, 'splitwiser', 'data', 'groups', groupId, 'comments'),
                where('expenseId', '==', expenseId)
              )
            ).catch(() => null);

            const localCommentUsers = await database
              .getAllAsync<{ user_id: string }>(
                `SELECT DISTINCT user_id FROM local_expense_comments
                 WHERE expense_id = ? AND is_deleted = 0`,
                [expenseId]
              )
              .catch(() => [] as { user_id: string }[]);

            const priorCommenters: Array<{ userId: string; isDeleted?: boolean }> = [];
            remoteCommentsSnap?.docs.forEach((d) => {
              const dData = d.data();
              if (d.id !== id && dData?.userId) {
                priorCommenters.push({ userId: dData.userId, isDeleted: Boolean(dData.isDeleted) });
              }
            });
            localCommentUsers.forEach((r) => {
              if (r.user_id) priorCommenters.push({ userId: r.user_id, isDeleted: false });
            });

            const targetUserIds = resolveCommentNotificationRecipients({
              expense: {
                createdBy: expenseData.createdBy || '',
                paidBy: expenseData.paidBy || '',
                splits: Array.isArray(expenseData.splits) ? expenseData.splits : [],
              },
              existingComments: priorCommenters,
              groupMemberIds: remoteMemberIds,
              actorUserId: userId,
              isPersonal: isPersonalGroup,
            });

            if (targetUserIds.length > 0) {
              dispatchNotificationEvent({
                type: 'expense_comment',
                actor: {
                  id: userId,
                  name: actorName,
                  avatarUrl: actorAvatarUrl || null,
                },
                groupId,
                groupName: groupData?.name || undefined,
                expenseId,
                targetUserIds,
                params: {
                  actorName,
                  expenseDescription: expenseData.description || 'Expense',
                  groupName: groupData?.name || 'Group',
                  note: buildCommentActivityPreview(text),
                  commentId: id,
                },
                dedupeKey: `expense_comment_${id}`,
              }).catch(() => {});
            }
          } catch {}
        }
        break;
      }

      case 'DELETE_COMMENT': {
        const { id, groupId, userId } = payload;
        if (!id || !groupId) {
          throw new PermanentSyncError('Malformed comment deletion payload.');
        }
        const commentRef = doc(db, 'splitwiser', 'data', 'groups', groupId, 'comments', id);
        const snap = await getDoc(commentRef).catch(() => null);
        if (snap && snap.exists()) {
          const data = snap.data();
          if (data?.userId && userId && data.userId !== userId) {
            throw new PermanentSyncError('Only the comment author can delete this comment.');
          }
        }
        await deleteDoc(commentRef);
        break;
      }

      default:
        throw new Error(`Unknown queue operation: ${item.operation}`);
    }
  }

  private async markEntitySynced(entityType: string, entityId: string): Promise<void> {
    if (entityType === 'user') return;
    const database = await getDatabase();
    // Do not mark synced if newer queued operations for this entity are still pending/failed
    const remaining = await database.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) as count FROM sync_queue WHERE entity_type = ? AND entity_id = ? AND status IN ('pending', 'processing', 'failed')`,
      [entityType, entityId]
    );
    if ((remaining?.count ?? 0) > 0) {
      return;
    }
    // Stamp updated_at with current time so the next incremental sync doesn't
    // re-download the same record (server updatedAt >= our local updated_at).
    const now = Date.now();
    if (entityType === 'expense') {
      await database.runAsync(
        `UPDATE local_expenses SET sync_status = 'synced', updated_at = ? WHERE id = ?`,
        [now, entityId]
      );
    } else if (entityType === 'settlement') {
      await database.runAsync(
        `UPDATE local_settlements SET sync_status = 'synced', updated_at = ? WHERE id = ?`,
        [now, entityId]
      );
    } else if (entityType === 'group') {
      await database.runAsync(
        `UPDATE local_groups SET sync_status = 'synced', updated_at = ? WHERE id = ?`,
        [now, entityId]
      );
    } else if (entityType === 'friendship') {
      await database.runAsync(
        `UPDATE local_friendships SET sync_status = 'synced', updated_at = ? WHERE id = ?`,
        [now, entityId]
      );
    } else if (entityType === 'budget') {
      await database.runAsync(
        `UPDATE local_group_budgets SET sync_status = 'synced', updated_at = ? WHERE id = ?`,
        [now, entityId]
      );
    } else if (entityType === 'comment') {
      await database.runAsync(
        `UPDATE local_expense_comments SET sync_status = 'synced', updated_at = ? WHERE id = ?`,
        [now, entityId]
      );
    }
  }

  private async markEntityFailed(entityType: string, entityId: string): Promise<void> {
    const database = await getDatabase();
    if (entityType === 'expense') {
      await database.runAsync(
        `UPDATE local_expenses SET sync_status = 'failed' WHERE id = ?`,
        [entityId]
      );
    } else if (entityType === 'settlement') {
      await database.runAsync(
        `UPDATE local_settlements SET sync_status = 'failed' WHERE id = ?`,
        [entityId]
      );
    } else if (entityType === 'friendship') {
      await database.runAsync(
        `UPDATE local_friendships SET sync_status = 'failed' WHERE id = ?`,
        [entityId]
      );
    } else if (entityType === 'budget') {
      await database.runAsync(
        `UPDATE local_group_budgets SET sync_status = 'failed' WHERE id = ?`,
        [entityId]
      );
    } else if (entityType === 'comment') {
      await database.runAsync(
        `UPDATE local_expense_comments SET sync_status = 'failed' WHERE id = ?`,
        [entityId]
      );
    }
  }
}

export const syncQueue = new SyncQueue();

