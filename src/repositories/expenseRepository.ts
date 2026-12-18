import * as Crypto from 'expo-crypto';
import { getDatabase, runInTransaction } from '../db/sqlite';
import { Expense, ExpenseCreateInput, ExpenseSplit, SplitType, SyncStatus } from '../types';
import { syncQueue } from '../sync/syncQueue';
import { dispatchNotificationEvent } from '../services/notificationService';
import { normalizeCurrencyCode, formatCurrency } from '../utils/currency';
import { parseFirestoreDate } from '../utils/firestoreDate';
import { extractExpenseCategoryMeta } from '../services/categoryDetector/groupTemplates';
import {
  ExpenseMutationActor,
  isHumanActorDisplayName,
  resolveExpenseNotificationRecipients,
} from '../utils/notificationUtils';

async function resolveExpenseActorIdentity(
  database: Awaited<ReturnType<typeof getDatabase>>,
  groupId: string,
  actorId: string,
  fallbackName?: string | null,
  fallbackAvatarUrl?: string | null
): Promise<{ name: string; avatarUrl?: string }> {
  let actorName: string | undefined = isHumanActorDisplayName(fallbackName)
    ? fallbackName!.trim()
    : undefined;
  let actorAvatarUrl: string | undefined = fallbackAvatarUrl || undefined;

  if (actorId) {
    try {
      const groupRow = await database.getFirstAsync<{ user_name: string; image_url: string | null }>(
        `SELECT user_name, image_url FROM local_group_members WHERE group_id = ? AND user_id = ?`,
        [groupId, actorId]
      );
      if (groupRow && isHumanActorDisplayName(groupRow.user_name)) {
        actorName = groupRow.user_name.trim();
      }
      if (!actorAvatarUrl && groupRow?.image_url) {
        actorAvatarUrl = groupRow.image_url;
      }

      if (!actorName) {
        const anyRow = await database.getFirstAsync<{ user_name: string; image_url: string | null }>(
          `SELECT user_name, image_url FROM local_group_members WHERE user_id = ? AND user_name IS NOT NULL AND user_name != '' LIMIT 1`,
          [actorId]
        );
        if (anyRow && isHumanActorDisplayName(anyRow.user_name)) {
          actorName = anyRow.user_name.trim();
        }
        if (!actorAvatarUrl && anyRow?.image_url) {
          actorAvatarUrl = anyRow.image_url;
        }
      }
    } catch {}
  }

  return {
    name: actorName || 'A member',
    avatarUrl: actorAvatarUrl,
  };
}

export interface LocalExpenseRow {
  id: string;
  group_id: string;
  created_by: string;
  paid_by: string;
  description: string;
  amount: number;
  split_type: SplitType;
  splits_json: string;
  currency: string;
  tags_json: string;
  category_id?: string | null;
  subcategory_id?: string | null;
  created_at: number;
  updated_at: number;
  sync_status: SyncStatus;
  is_deleted: number;
}

function rowToExpense(row: LocalExpenseRow): Expense {
  let splits: ExpenseSplit[] = [];
  let tags: string[] = [];

  try {
    splits = JSON.parse(row.splits_json);
  } catch {
    splits = [];
  }

  try {
    tags = JSON.parse(row.tags_json);
  } catch {
    tags = [];
  }

  const extracted = extractExpenseCategoryMeta({
    tags,
    categoryId: row.category_id,
    subcategoryId: row.subcategory_id,
  });

  return {
    id: row.id,
    groupId: row.group_id,
    createdBy: row.created_by,
    paidBy: row.paid_by,
    description: row.description,
    amount: row.amount,
    splits,
    splitType: row.split_type,
    currency: row.currency || 'INR',
    tags,
    categoryId: row.category_id || extracted.explicitCategoryId || undefined,
    subcategoryId: row.subcategory_id || extracted.explicitSubcategoryId || undefined,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
    syncStatus: row.sync_status,
    isDeleted: Boolean(row.is_deleted),
  };
}

/**
 * Creates an expense locally immediately with 'pending' status,
 * enqueues it for remote synchronization, and returns it with zero network lag.
 */
export async function createExpenseLocal(
  groupId: string,
  createdBy: string,
  input: ExpenseCreateInput
): Promise<Expense> {
  const database = await getDatabase();
  const id = Crypto.randomUUID();
  const now = Date.now();
  const createdAtMs = input.createdAt
    ? (input.createdAt instanceof Date ? input.createdAt.getTime() : Number(input.createdAt))
    : now;

  // Resolve currency: explicit input > group currency > user default currency
  let resolvedCurrency = input.currency ? normalizeCurrencyCode(input.currency) : '';
  if (!resolvedCurrency) {
    try {
      const groupRow = await database.getFirstAsync<{ currency: string }>(
        `SELECT currency FROM local_groups WHERE id = ?`,
        [groupId]
      );
      if (groupRow?.currency) {
        resolvedCurrency = normalizeCurrencyCode(groupRow.currency);
      }
    } catch {}
  }
  if (!resolvedCurrency) {
    resolvedCurrency = normalizeCurrencyCode(null);
  }

  const extracted = extractExpenseCategoryMeta({
    tags: input.tags ?? [],
    categoryId: input.categoryId,
    subcategoryId: input.subcategoryId,
  });
  const resolvedCategoryId = input.categoryId ?? extracted.explicitCategoryId;
  const resolvedSubcategoryId = input.subcategoryId ?? extracted.explicitSubcategoryId;

  const expense: Expense = {
    id,
    groupId,
    createdBy,
    paidBy: input.paidBy,
    description: input.description,
    amount: input.amount,
    splits: input.splits,
    splitType: input.splitType,
    currency: resolvedCurrency,
    tags: input.tags ?? [],
    categoryId: resolvedCategoryId,
    subcategoryId: resolvedSubcategoryId,
    createdAt: new Date(createdAtMs),
    updatedAt: new Date(now),
    syncStatus: 'pending',
    isDeleted: false,
  };

  const cloudTags = (input.tags ?? []).filter((t: string) => !t.startsWith('receipt:'));
  await runInTransaction(async (txDb) => {
    await txDb.runAsync(
      `INSERT INTO local_expenses (
        id, group_id, created_by, paid_by, description, amount, split_type, splits_json, currency, tags_json, category_id, subcategory_id, created_at, updated_at, sync_status, is_deleted
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0)`,
      [
        id,
        groupId,
        createdBy,
        input.paidBy,
        input.description,
        input.amount,
        input.splitType,
        JSON.stringify(input.splits),
        resolvedCurrency,
        JSON.stringify(input.tags ?? []),
        resolvedCategoryId ?? null,
        resolvedSubcategoryId ?? null,
        createdAtMs,
        now,
      ]
    );

    await syncQueue.enqueueInTransaction(txDb, 'expense', id, 'CREATE_EXPENSE', {
      id,
      groupId,
      createdBy,
      paidBy: input.paidBy,
      description: input.description,
      amount: input.amount,
      splits: input.splits,
      splitType: input.splitType,
      currency: resolvedCurrency,
      tags: cloudTags,
      categoryId: resolvedCategoryId ?? null,
      subcategoryId: resolvedSubcategoryId ?? null,
      createdAt: createdAtMs,
      updatedAt: now,
    });
  });
  syncQueue.kick();

  // Dispatch in-app notification to group members involved (excluding creator)
  try {
    const targetUserIds = resolveExpenseNotificationRecipients({
      actorId: createdBy,
      createdBy,
      updatedPaidBy: input.paidBy,
      updatedSplits: input.splits,
      updatedTags: input.tags,
    });

    if (targetUserIds.length > 0) {
      const actorIdentity = await resolveExpenseActorIdentity(database, groupId, createdBy);
      const numAmount = Number(input.amount) || 0;
      const formattedAmount = formatCurrency(numAmount, resolvedCurrency);

      dispatchNotificationEvent({
        type: 'expense_created',
        actor: {
          id: createdBy,
          name: actorIdentity.name,
          avatarUrl: actorIdentity.avatarUrl,
        },
        groupId,
        expenseId: id,
        targetUserIds,
        params: {
          actorName: actorIdentity.name,
          expenseDescription: input.description,
          amount: String(input.amount),
          amountFormatted: formattedAmount,
          currency: resolvedCurrency,
        },
        dedupeKey: `expense_created_${id}`,
      }).catch((err) => console.warn('[createExpenseLocal] Notification dispatch failed:', err?.message));
    }
  } catch {}

  return expense;
}

/**
 * Updates an expense locally, marks status as pending, and queues it.
 */
export async function updateExpenseLocal(
  groupId: string,
  expenseId: string,
  updates: Partial<ExpenseCreateInput>,
  actor?: ExpenseMutationActor
): Promise<void> {
  const database = await getDatabase();
  const now = Date.now();

  const existing = await database.getFirstAsync<LocalExpenseRow>(
    `SELECT * FROM local_expenses WHERE id = ?`,
    [expenseId]
  );

  if (!existing) return;

  const currentExpense = rowToExpense(existing);
  const updatedDescription = updates.description ?? currentExpense.description;
  const updatedAmount = updates.amount ?? currentExpense.amount;
  const updatedPaidBy = updates.paidBy ?? currentExpense.paidBy;
  const updatedSplitType = updates.splitType ?? currentExpense.splitType;
  const updatedSplits = updates.splits ?? currentExpense.splits;
  const updatedCurrency = updates.currency ? normalizeCurrencyCode(updates.currency) : currentExpense.currency;
  const updatedTags = updates.tags ?? currentExpense.tags;
  const extracted = extractExpenseCategoryMeta({
    tags: updatedTags,
    categoryId: updates.categoryId,
    subcategoryId: updates.subcategoryId,
  });
  const updatedCategoryId =
    updates.categoryId !== undefined
      ? updates.categoryId
      : updates.tags !== undefined
      ? extracted.explicitCategoryId
      : currentExpense.categoryId;
  const updatedSubcategoryId =
    updates.subcategoryId !== undefined
      ? updates.subcategoryId
      : updates.tags !== undefined
      ? extracted.explicitSubcategoryId
      : currentExpense.subcategoryId;
  const updatedCreatedAt = updates.createdAt
    ? (updates.createdAt instanceof Date ? updates.createdAt.getTime() : Number(updates.createdAt))
    : existing.created_at;

  const actingUserId = actor?.actorId?.trim() || existing.created_by;
  const actorIdentity = await resolveExpenseActorIdentity(
    database,
    groupId,
    actingUserId,
    actor?.actorName,
    actor?.actorAvatarUrl
  );
  const dedupeKey = `expense_updated_${expenseId}_${now}`;

  const cloudTags = updatedTags.filter((t: string) => !t.startsWith('receipt:'));
  await runInTransaction(async (txDb) => {
    await txDb.runAsync(
      `UPDATE local_expenses SET
        description = ?,
        amount = ?,
        paid_by = ?,
        split_type = ?,
        splits_json = ?,
        currency = ?,
        tags_json = ?,
        category_id = ?,
        subcategory_id = ?,
        created_at = ?,
        updated_at = ?,
        sync_status = 'pending'
      WHERE id = ?`,
      [
        updatedDescription,
        updatedAmount,
        updatedPaidBy,
        updatedSplitType,
        JSON.stringify(updatedSplits),
        updatedCurrency,
        JSON.stringify(updatedTags),
        updatedCategoryId ?? null,
        updatedSubcategoryId ?? null,
        updatedCreatedAt,
        now,
        expenseId,
      ]
    );

    await syncQueue.enqueueInTransaction(txDb, 'expense', expenseId, 'UPDATE_EXPENSE', {
      id: expenseId,
      groupId,
      description: updatedDescription,
      amount: updatedAmount,
      paidBy: updatedPaidBy,
      splitType: updatedSplitType,
      splits: updatedSplits,
      currency: updatedCurrency,
      tags: cloudTags,
      categoryId: updatedCategoryId ?? null,
      subcategoryId: updatedSubcategoryId ?? null,
      createdAt: updatedCreatedAt,
      updatedAt: now,
      updatedBy: actingUserId,
      updatedByName: actorIdentity.name,
      updatedByAvatarUrl: actorIdentity.avatarUrl ?? null,
      previousCreatedBy: existing.created_by,
      previousPaidBy: currentExpense.paidBy,
      previousSplits: currentExpense.splits,
      previousTags: currentExpense.tags,
      notificationDedupeKey: dedupeKey,
    });
  });
  syncQueue.kick();

  try {
    const targetUserIds = resolveExpenseNotificationRecipients({
      actorId: actingUserId,
      createdBy: existing.created_by,
      previousPaidBy: currentExpense.paidBy,
      updatedPaidBy,
      previousSplits: currentExpense.splits,
      updatedSplits,
      previousTags: currentExpense.tags,
      updatedTags,
    });

    if (targetUserIds.length > 0) {
      const numAmount = Number(updatedAmount) || 0;
      const formattedAmount = formatCurrency(numAmount, updatedCurrency);

      dispatchNotificationEvent({
        type: 'expense_updated',
        actor: {
          id: actingUserId || 'system',
          name: actorIdentity.name,
          avatarUrl: actorIdentity.avatarUrl,
        },
        groupId,
        expenseId,
        targetUserIds,
        params: {
          actorName: actorIdentity.name,
          expenseDescription: updatedDescription,
          amount: String(updatedAmount),
          amountFormatted: formattedAmount,
          currency: updatedCurrency,
        },
        dedupeKey,
      }).catch(() => {});
    }
  } catch {}
}

/**
 * Soft deletes an expense locally immediately and enqueues remote deletion.
 */
export async function deleteExpenseLocal(
  groupId: string,
  expenseId: string,
  actor?: ExpenseMutationActor
): Promise<void> {
  const database = await getDatabase();
  const now = Date.now();

  const existing = await database.getFirstAsync<LocalExpenseRow>(
    `SELECT * FROM local_expenses WHERE id = ?`,
    [expenseId]
  );

  let splits: ExpenseSplit[] = [];
  let existingTags: string[] = [];
  if (existing) {
    try {
      splits = JSON.parse(existing.splits_json);
    } catch {}
    try {
      existingTags = JSON.parse(existing.tags_json);
    } catch {}
  }

  const actingUserId = actor?.actorId?.trim() || existing?.created_by || '';
  const actorIdentity = actingUserId
    ? await resolveExpenseActorIdentity(
        database,
        groupId,
        actingUserId,
        actor?.actorName,
        actor?.actorAvatarUrl
      )
    : { name: 'A member' };
  const targetUserIds =
    existing && actingUserId
      ? resolveExpenseNotificationRecipients({
          actorId: actingUserId,
          createdBy: existing.created_by,
          previousPaidBy: existing.paid_by,
          previousSplits: splits,
          previousTags: existingTags,
        })
      : [];
  const dedupeKey = `expense_deleted_${expenseId}_${now}`;

  await runInTransaction(async (txDb) => {
    await txDb.runAsync(
      `UPDATE local_expenses SET is_deleted = 1, sync_status = 'pending', updated_at = ? WHERE id = ?`,
      [now, expenseId]
    );

    // Cascade-hide local comments on this deleted expense and cancel unsent comment mutations
    await txDb.runAsync(
      `UPDATE local_expense_comments
       SET is_deleted = 1, sync_status = 'synced', updated_at = ?
       WHERE expense_id = ? AND is_deleted = 0`,
      [now, expenseId]
    );
    const pendingCommentQueue = await txDb.getAllAsync<{ id: string; payload_json: string }>(
      `SELECT id, payload_json FROM sync_queue
       WHERE entity_type = 'comment' AND status = 'pending' AND attempts = 0`
    );
    for (const qRow of pendingCommentQueue) {
      try {
        const parsed = JSON.parse(qRow.payload_json);
        if (parsed?.expenseId === expenseId) {
          await txDb.runAsync(`DELETE FROM sync_queue WHERE id = ?`, [qRow.id]);
        }
      } catch {}
    }

    await syncQueue.enqueueInTransaction(txDb, 'expense', expenseId, 'DELETE_EXPENSE', {
      id: expenseId,
      groupId,
      deletedBy: actingUserId || null,
      deletedByName: actorIdentity.name,
      deletedByAvatarUrl: actorIdentity.avatarUrl ?? null,
      targetUserIds,
      expenseDescription: existing?.description || 'Expense',
      notificationDedupeKey: dedupeKey,
    });
  });
  syncQueue.kick();

  try {
    if (existing && actingUserId && targetUserIds.length > 0) {
      dispatchNotificationEvent({
        type: 'expense_deleted',
        actor: {
          id: actingUserId,
          name: actorIdentity.name,
          avatarUrl: actorIdentity.avatarUrl,
        },
        groupId,
        expenseId,
        targetUserIds,
        params: {
          actorName: actorIdentity.name,
          expenseDescription: existing.description,
        },
        dedupeKey,
      }).catch(() => {});
    }
  } catch {}
}

/**
 * Reads all active expenses for a group from SQLite.
 */
export async function getGroupExpensesLocal(groupId: string): Promise<Expense[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<LocalExpenseRow>(
    `SELECT * FROM local_expenses 
     WHERE group_id = ? AND is_deleted = 0 
     ORDER BY created_at DESC`,
    [groupId]
  );

  return rows.map(rowToExpense);
}

/**
 * Merges remote snapshot expenses into SQLite while preserving local pending edits.
 */
export async function upsertRemoteExpenses(groupId: string, remoteExpenses: Expense[]): Promise<void> {
  const database = await getDatabase();
  const remoteIds = new Set(remoteExpenses.map((e) => e.id));

  // 1. Get all local records for this group
  const localRows = await database.getAllAsync<LocalExpenseRow>(
    `SELECT * FROM local_expenses WHERE group_id = ?`,
    [groupId]
  );

  const localMap = new Map<string, LocalExpenseRow>();
  for (const row of localRows) {
    localMap.set(row.id, row);
  }

  // 2. Collect changed records & stale deletions to batch inside one SQLite transaction
  const pendingUpserts: any[][] = [];
  for (const remote of remoteExpenses) {
    const local = localMap.get(remote.id);

    // If local has pending changes, DO NOT overwrite with remote
    if (local && local.sync_status === 'pending') {
      continue;
    }

    const resolvedCreatedAt = parseFirestoreDate(remote.createdAt);
    const createdAtMs = resolvedCreatedAt.getTime();
    const updatedAtMs = remote.updatedAt
      ? parseFirestoreDate(remote.updatedAt, resolvedCreatedAt).getTime()
      : createdAtMs;

    // Preserve local-only receipt tag if already present locally
    let mergedTags = remote.tags || [];
    if (local && local.tags_json) {
      try {
        const localTags: string[] = JSON.parse(local.tags_json);
        const localReceiptTag = localTags.find((t: string) => t.startsWith('receipt:'));
        if (localReceiptTag && !mergedTags.some((t: string) => t.startsWith('receipt:'))) {
          mergedTags = [...mergedTags, localReceiptTag];
        }
      } catch {}
    }

    const splitsJson = JSON.stringify(remote.splits);
    const tagsJson = JSON.stringify(mergedTags);
    const remoteCurrency = remote.currency || 'INR';
    const extractedRemote = extractExpenseCategoryMeta({
      tags: mergedTags,
      categoryId: remote.categoryId,
      subcategoryId: remote.subcategoryId,
    });
    const remoteCategoryId = remote.categoryId ?? extractedRemote.explicitCategoryId ?? null;
    const remoteSubcategoryId = remote.subcategoryId ?? extractedRemote.explicitSubcategoryId ?? null;

    // Content-change check: skip SQLite write if all values are already identical
    if (
      local &&
      local.sync_status === 'synced' &&
      local.is_deleted === 0 &&
      local.created_at === createdAtMs &&
      local.updated_at === updatedAtMs &&
      local.amount === remote.amount &&
      local.description === remote.description &&
      local.paid_by === remote.paidBy &&
      local.split_type === remote.splitType &&
      (local.currency || 'INR') === remoteCurrency &&
      local.splits_json === splitsJson &&
      local.tags_json === tagsJson &&
      (local.category_id ?? null) === remoteCategoryId &&
      (local.subcategory_id ?? null) === remoteSubcategoryId
    ) {
      continue;
    }

    pendingUpserts.push([
      remote.id,
      groupId,
      remote.createdBy,
      remote.paidBy,
      remote.description,
      remote.amount,
      remote.splitType,
      splitsJson,
      remoteCurrency,
      tagsJson,
      remoteCategoryId,
      remoteSubcategoryId,
      createdAtMs,
      updatedAtMs,
    ]);
  }

  // 3. Collect records that no longer exist remotely, unless locally pending create
  const idsToSoftDelete: string[] = [];
  for (const local of localRows) {
    if (!remoteIds.has(local.id) && local.sync_status === 'synced' && local.is_deleted === 0) {
      idsToSoftDelete.push(local.id);
    }
  }

  if (pendingUpserts.length === 0 && idsToSoftDelete.length === 0) {
    return;
  }

  await runInTransaction(async (txDb) => {
    for (const params of pendingUpserts) {
      await txDb.runAsync(
        `INSERT INTO local_expenses (
          id, group_id, created_by, paid_by, description, amount, split_type, splits_json, currency, tags_json, category_id, subcategory_id, created_at, updated_at, sync_status, is_deleted
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced', 0)
        ON CONFLICT(id) DO UPDATE SET
          description = excluded.description,
          amount = excluded.amount,
          paid_by = excluded.paid_by,
          split_type = excluded.split_type,
          splits_json = excluded.splits_json,
          currency = excluded.currency,
          tags_json = excluded.tags_json,
          category_id = excluded.category_id,
          subcategory_id = excluded.subcategory_id,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at,
          sync_status = 'synced',
          is_deleted = 0
        WHERE local_expenses.sync_status != 'pending'
          AND local_expenses.updated_at <= excluded.updated_at`,
        params
      );
    }

    for (const deleteId of idsToSoftDelete) {
      await txDb.runAsync(
        `UPDATE local_expenses SET is_deleted = 1 WHERE id = ?`,
        [deleteId]
      );
    }
  });
}

/**
 * Batch-loads active expenses grouped by `group_id` in a single SQLite query.
 */
export async function getAllGroupExpensesGroupedLocal(
  groupIds?: string[]
): Promise<Map<string, Expense[]>> {
  const result = new Map<string, Expense[]>();
  if (groupIds && groupIds.length === 0) return result;

  const database = await getDatabase();
  const useInClause = groupIds && groupIds.length <= 400;
  const rows = useInClause
    ? await database.getAllAsync<LocalExpenseRow>(
        `SELECT * FROM local_expenses
         WHERE is_deleted = 0 AND group_id IN (${groupIds.map(() => '?').join(',')})
         ORDER BY created_at DESC`,
        groupIds
      )
    : await database.getAllAsync<LocalExpenseRow>(
        `SELECT * FROM local_expenses
         WHERE is_deleted = 0
         ORDER BY created_at DESC`
      );

  const allowedSet = groupIds && !useInClause ? new Set(groupIds) : null;
  for (const row of rows) {
    if (allowedSet && !allowedSet.has(row.group_id)) continue;
    const exp = rowToExpense(row);
    const list = result.get(row.group_id);
    if (list) {
      list.push(exp);
    } else {
      result.set(row.group_id, [exp]);
    }
  }
  return result;
}

/**
 * Returns the most recent active expenses across groups the user participates in,
 * using `idx_expenses_active_created` to avoid decoding the full SQLite table.
 */
export async function getRecentUserExpensesLocal(
  uid: string,
  limit: number = 25
): Promise<(Expense & { groupName?: string; isPersonal?: boolean })[]> {
  if (!uid || limit <= 0) return [];
  const database = await getDatabase();
  const batchSize = Math.max(limit * 4, 80);
  const results: (Expense & { groupName?: string; isPersonal?: boolean })[] = [];
  let offset = 0;

  while (results.length < limit) {
    const rows = await database.getAllAsync<
      LocalExpenseRow & { group_name?: string; group_type?: string; is_personal?: number }
    >(
      `SELECT e.*, g.name AS group_name, g.group_type, g.is_personal
       FROM local_expenses e
       LEFT JOIN local_groups g ON e.group_id = g.id
       WHERE e.is_deleted = 0
       ORDER BY e.created_at DESC
       LIMIT ? OFFSET ?`,
      [batchSize, offset]
    );

    if (rows.length === 0) break;

    for (const r of rows) {
      const mayParticipate =
        r.created_by === uid ||
        r.paid_by === uid ||
        (typeof r.splits_json === 'string' && r.splits_json.includes(uid));
      if (!mayParticipate) continue;

      const parsed = rowToExpense(r);
      const participates =
        parsed.createdBy === uid ||
        parsed.paidBy === uid ||
        parsed.splits.some((s) => s.userId === uid);
      if (!participates) continue;

      results.push({
        ...parsed,
        groupName: r.group_name || 'Group',
        isPersonal: Boolean(r.is_personal) || r.group_type === 'personal',
      });
      if (results.length >= limit) break;
    }

    if (rows.length < batchSize) break;
    offset += batchSize;
  }

  return results;
}

/**
 * Returns all active expenses across all groups the user participates in.
 */
export async function getAllUserExpensesLocal(
  uid: string
): Promise<(Expense & { groupName?: string; isPersonal?: boolean })[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<LocalExpenseRow & { group_name?: string; group_type?: string; is_personal?: number }>(
    `SELECT e.*, g.name AS group_name, g.group_type, g.is_personal 
     FROM local_expenses e
     LEFT JOIN local_groups g ON e.group_id = g.id
     WHERE e.is_deleted = 0 
     ORDER BY e.created_at DESC`
  );

  const results: (Expense & { groupName?: string; isPersonal?: boolean })[] = [];
  for (const r of rows) {
    const mayParticipate =
      r.created_by === uid ||
      r.paid_by === uid ||
      (typeof r.splits_json === 'string' && r.splits_json.includes(uid));
    if (!mayParticipate) continue;

    const exp = rowToExpense(r);
    if (
      exp.createdBy === uid ||
      exp.paidBy === uid ||
      exp.splits.some((s) => s.userId === uid)
    ) {
      results.push({
        ...exp,
        groupName: r.group_name || 'Group',
        isPersonal: Boolean(r.is_personal) || r.group_type === 'personal',
      });
    }
  }
  return results;
}

/**
 * Returns chronological expense history (optionally including soft-deleted rows)
 * across groups the user participates in or belongs to.
 */
export async function getAllUserExpenseHistoryLocal(
  uid: string,
  options?: { includeDeleted?: boolean; memberGroupIds?: string[] }
): Promise<(Expense & { groupName?: string; isPersonal?: boolean })[]> {
  if (!uid) return [];
  const database = await getDatabase();
  const includeDeleted = Boolean(options?.includeDeleted);
  const groupSet = options?.memberGroupIds ? new Set(options.memberGroupIds) : null;

  const whereClause = includeDeleted ? '' : 'WHERE e.is_deleted = 0';
  const rows = await database.getAllAsync<
    LocalExpenseRow & { group_name?: string; group_type?: string; is_personal?: number }
  >(
    `SELECT e.*, g.name AS group_name, g.group_type, g.is_personal
     FROM local_expenses e
     LEFT JOIN local_groups g ON e.group_id = g.id
     ${whereClause}
     ORDER BY COALESCE(e.updated_at, e.created_at) DESC`
  );

  const results: (Expense & { groupName?: string; isPersonal?: boolean })[] = [];
  for (const r of rows) {
    const inUserGroup = Boolean(groupSet && groupSet.has(r.group_id));
    const mayParticipate =
      inUserGroup ||
      r.created_by === uid ||
      r.paid_by === uid ||
      (typeof r.splits_json === 'string' && r.splits_json.includes(uid));
    if (!mayParticipate) continue;

    const exp = rowToExpense(r);
    if (
      inUserGroup ||
      exp.createdBy === uid ||
      exp.paidBy === uid ||
      exp.splits.some((s) => s.userId === uid)
    ) {
      results.push({
        ...exp,
        groupName: r.group_name || 'Group',
        isPersonal: Boolean(r.is_personal) || r.group_type === 'personal',
      });
    }
  }
  return results;
}

