import * as Crypto from 'expo-crypto';
import { getDatabase, runInTransaction } from '../db/sqlite';
import { ExpenseComment, Group, SyncStatus } from '../types';
import { syncQueue } from '../sync/syncQueue';
import {
  canUserDeleteExpenseComment,
  canUserPostExpenseComment,
  computeRemoteCommentsMergePlan,
  LocalCommentMergeRow,
  resolveCommentAuthorName,
  validateCommentText,
} from '../utils/commentUtils';

export type { ExpenseComment };

interface LocalExpenseCommentRow extends LocalCommentMergeRow {
  updated_at: number;
}

function rowToComment(row: LocalExpenseCommentRow): ExpenseComment {
  return {
    id: row.id,
    expenseId: row.expense_id,
    groupId: row.group_id ?? undefined,
    userId: row.user_id,
    userName: row.user_name,
    text: row.text,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at || row.created_at),
    syncStatus: row.sync_status as SyncStatus,
    isDeleted: Boolean(row.is_deleted),
  };
}

/**
 * Loads non-deleted comments for an expense from SQLite ordered chronologically.
 * Enforces owner-only visibility when the target group is a Personal workspace.
 */
export async function getExpenseCommentsLocal(
  expenseId: string,
  options?: { viewerUserId?: string }
): Promise<ExpenseComment[]> {
  if (!expenseId) return [];
  const database = await getDatabase();

  if (options?.viewerUserId) {
    const expMeta = await database.getFirstAsync<{
      group_id: string;
      created_by: string;
      is_personal?: number;
      group_type?: string | null;
      group_created_by?: string | null;
    }>(
      `SELECT e.group_id, e.created_by, g.is_personal, g.group_type, g.created_by AS group_created_by
       FROM local_expenses e
       LEFT JOIN local_groups g ON e.group_id = g.id
       WHERE e.id = ?`,
      [expenseId]
    );

    if (expMeta) {
      const isPersonal = Boolean(
        expMeta.is_personal === 1 || expMeta.group_type === 'personal'
      );
      const ownerId = expMeta.group_created_by || expMeta.created_by;
      if (isPersonal && ownerId && ownerId !== options.viewerUserId) {
        return [];
      }
    }
  }

  const rows = await database.getAllAsync<LocalExpenseCommentRow>(
    `SELECT * FROM local_expense_comments
     WHERE expense_id = ? AND is_deleted = 0
     ORDER BY created_at ASC`,
    [expenseId]
  );

  return rows.map(rowToComment);
}

/**
 * Validates authorization & text, persists a comment locally with `'pending'` status,
 * and atomically enqueues `ADD_COMMENT` inside the same SQLite transaction.
 */
export async function addExpenseCommentLocal(
  expenseId: string,
  userId: string,
  userName: string,
  text: string,
  options?: { groupId?: string }
): Promise<ExpenseComment> {
  const validation = validateCommentText(text);
  if (!validation.isValid) {
    throw new Error(validation.error || 'Invalid comment text.');
  }

  const database = await getDatabase();

  const expenseRow = await database.getFirstAsync<{
    id: string;
    group_id: string;
    created_by: string;
    is_deleted: number;
  }>(
    `SELECT id, group_id, created_by, is_deleted FROM local_expenses WHERE id = ?`,
    [expenseId]
  );

  if (expenseRow?.is_deleted === 1) {
    throw new Error('Cannot comment on a deleted expense.');
  }

  const resolvedGroupId = options?.groupId || expenseRow?.group_id || '';
  if (!resolvedGroupId) {
    throw new Error('Group context is missing for this expense.');
  }

  const [groupRow, memberRows, localUserRow] = await Promise.all([
    database.getFirstAsync<{
      id: string;
      created_by: string;
      member_ids_json: string;
      is_personal: number;
      group_type: string | null;
      is_deleted: number;
    }>(
      `SELECT id, created_by, member_ids_json, is_personal, group_type, is_deleted
       FROM local_groups WHERE id = ?`,
      [resolvedGroupId]
    ),
    database.getAllAsync<{ user_id: string; user_name: string }>(
      `SELECT user_id, user_name FROM local_group_members WHERE group_id = ?`,
      [resolvedGroupId]
    ),
    database.getFirstAsync<{ name: string }>(
      `SELECT name FROM local_users WHERE uid = ?`,
      [userId]
    ),
  ]);

  if (groupRow?.is_deleted === 1) {
    throw new Error('Cannot comment in a deleted group.');
  }

  let groupForCheck: Pick<Group, 'id' | 'createdBy' | 'memberIds' | 'isPersonal' | 'type'> | null =
    null;
  if (groupRow) {
    let parsedMemberIds: string[] = [];
    try {
      parsedMemberIds = JSON.parse(groupRow.member_ids_json || '[]');
    } catch {
      parsedMemberIds = [];
    }
    groupForCheck = {
      id: groupRow.id,
      createdBy: groupRow.created_by,
      memberIds: Array.isArray(parsedMemberIds) ? parsedMemberIds : [],
      isPersonal: Boolean(groupRow.is_personal === 1 || groupRow.group_type === 'personal'),
      type: (groupRow.group_type as any) || undefined,
    };
  }

  const access = canUserPostExpenseComment({
    actorUserId: userId,
    group: groupForCheck,
    memberIds: memberRows.map((m) => m.user_id),
    expense: expenseRow
      ? {
          id: expenseRow.id,
          groupId: expenseRow.group_id,
          createdBy: expenseRow.created_by,
          isDeleted: Boolean(expenseRow.is_deleted),
        }
      : null,
  });

  if (!access.allowed) {
    throw new Error(access.reason || 'Permission denied to comment on this expense.');
  }

  const memberDisplayName = memberRows.find((m) => m.user_id === userId)?.user_name;
  const cleanUserName = resolveCommentAuthorName(
    userName && userName !== 'You' ? userName : memberDisplayName || localUserRow?.name,
    memberDisplayName || localUserRow?.name || userName
  );

  const id = Crypto.randomUUID();
  const now = Date.now();

  await runInTransaction(async (txDb) => {
    await txDb.runAsync(
      `INSERT INTO local_expense_comments (
        id, expense_id, group_id, user_id, user_name, text, created_at, updated_at, sync_status, is_deleted
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0)`,
      [id, expenseId, resolvedGroupId, userId, cleanUserName, validation.trimmedText, now, now]
    );

    await syncQueue.enqueueInTransaction(txDb, 'comment', id, 'ADD_COMMENT', {
      id,
      groupId: resolvedGroupId,
      expenseId,
      userId,
      userName: cleanUserName,
      text: validation.trimmedText,
      createdAt: now,
      updatedAt: now,
    });
  });
  syncQueue.kick();

  return {
    id,
    expenseId,
    groupId: resolvedGroupId,
    userId,
    userName: cleanUserName,
    text: validation.trimmedText,
    createdAt: new Date(now),
    updatedAt: new Date(now),
    syncStatus: 'pending',
    isDeleted: false,
  };
}

/**
 * Author-only offline-safe soft delete of a comment.
 * Atomically marks local row deleted (`sync_status = 'pending'`) and enqueues `DELETE_COMMENT`
 * (or cancels an unsent `ADD_COMMENT` before it reaches Firestore).
 */
export async function deleteExpenseCommentLocal(
  commentId: string,
  actorUserId?: string
): Promise<void> {
  if (!commentId) return;
  const database = await getDatabase();
  const existing = await database.getFirstAsync<LocalExpenseCommentRow>(
    `SELECT * FROM local_expense_comments WHERE id = ?`,
    [commentId]
  );

  if (!existing || existing.is_deleted === 1) return;

  const perm = canUserDeleteExpenseComment(rowToComment(existing), actorUserId);
  if (!perm.allowed) {
    throw new Error(perm.reason || 'Only the comment author can delete this comment.');
  }

  let groupId = existing.group_id || '';
  if (!groupId) {
    const expRow = await database.getFirstAsync<{ group_id: string }>(
      `SELECT group_id FROM local_expenses WHERE id = ?`,
      [existing.expense_id]
    );
    groupId = expRow?.group_id || '';
  }

  const now = Date.now();
  await runInTransaction(async (txDb) => {
    await txDb.runAsync(
      `UPDATE local_expense_comments
       SET is_deleted = 1, sync_status = 'pending', updated_at = ?
       WHERE id = ?`,
      [now, commentId]
    );

    await syncQueue.enqueueInTransaction(txDb, 'comment', commentId, 'DELETE_COMMENT', {
      id: commentId,
      groupId,
      expenseId: existing.expense_id,
      userId: existing.user_id,
      updatedAt: now,
    });
  });
  syncQueue.kick();
}

/**
 * Merges remote Firestore comments into SQLite while preserving pending local offline
 * creates/deletes and avoiding resurrection of deleted synced comments.
 */
export async function upsertRemoteComments(
  groupId: string,
  remoteComments: ExpenseComment[],
  options?: { scopeExpenseId?: string }
): Promise<void> {
  if (!groupId) return;
  const database = await getDatabase();
  const scopeExpenseId = options?.scopeExpenseId;

  const localRows = scopeExpenseId
    ? await database.getAllAsync<LocalExpenseCommentRow>(
        `SELECT * FROM local_expense_comments WHERE expense_id = ?`,
        [scopeExpenseId]
      )
    : await database.getAllAsync<LocalExpenseCommentRow>(
        `SELECT * FROM local_expense_comments
         WHERE group_id = ?
            OR expense_id IN (SELECT id FROM local_expenses WHERE group_id = ?)`,
        [groupId, groupId]
      );

  const plan = computeRemoteCommentsMergePlan(
    groupId,
    localRows,
    remoteComments,
    scopeExpenseId
  );

  if (plan.upserts.length === 0 && plan.softDeleteIds.length === 0) {
    return;
  }

  const now = Date.now();
  await runInTransaction(async (txDb) => {
    for (const item of plan.upserts) {
      await txDb.runAsync(
        `INSERT INTO local_expense_comments (
          id, expense_id, group_id, user_id, user_name, text, created_at, updated_at, sync_status, is_deleted
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'synced', 0)
        ON CONFLICT(id) DO UPDATE SET
          group_id = COALESCE(excluded.group_id, local_expense_comments.group_id),
          user_name = excluded.user_name,
          text = excluded.text,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at,
          sync_status = 'synced',
          is_deleted = 0
        WHERE local_expense_comments.sync_status != 'pending'
          AND local_expense_comments.is_deleted = 0
          AND COALESCE(local_expense_comments.updated_at, 0) <= excluded.updated_at`,
        [
          item.id,
          item.expenseId,
          item.groupId,
          item.userId,
          item.userName,
          item.text,
          item.createdAtMs,
          item.updatedAtMs,
        ]
      );
    }

    for (const deleteId of plan.softDeleteIds) {
      await txDb.runAsync(
        `UPDATE local_expense_comments
         SET is_deleted = 1, sync_status = 'synced', updated_at = ?
         WHERE id = ? AND sync_status = 'synced'`,
        [now, deleteId]
      );
    }
  });
}

export interface ActivityCommentRecord extends ExpenseComment {
  groupId: string;
  groupName?: string;
  expenseDescription?: string;
  isPersonal?: boolean;
}

/**
 * Returns active comments across groups the user belongs to for the Activity timeline.
 * Excludes comments on deleted expenses/groups and keeps Personal notes restricted to the owner.
 */
export async function getAllUserCommentsLocal(
  uid: string,
  options?: { memberGroupIds?: string[] }
): Promise<ActivityCommentRecord[]> {
  if (!uid) return [];
  const database = await getDatabase();
  const groupSet = options?.memberGroupIds ? new Set(options.memberGroupIds) : null;

  const rows = await database.getAllAsync<
    LocalExpenseCommentRow & {
      exp_group_id?: string;
      exp_description?: string;
      exp_created_by?: string;
      exp_paid_by?: string;
      exp_splits_json?: string;
      exp_is_deleted?: number;
      group_name?: string;
      group_type?: string;
      is_personal?: number;
      group_created_by?: string;
      group_is_deleted?: number;
    }
  >(
    `SELECT c.*,
            e.group_id AS exp_group_id,
            e.description AS exp_description,
            e.created_by AS exp_created_by,
            e.paid_by AS exp_paid_by,
            e.splits_json AS exp_splits_json,
            e.is_deleted AS exp_is_deleted,
            g.name AS group_name,
            g.group_type AS group_type,
            g.is_personal AS is_personal,
            g.created_by AS group_created_by,
            g.is_deleted AS group_is_deleted
     FROM local_expense_comments c
     LEFT JOIN local_expenses e ON c.expense_id = e.id
     LEFT JOIN local_groups g ON COALESCE(c.group_id, e.group_id) = g.id
     WHERE c.is_deleted = 0
     ORDER BY c.created_at DESC`
  );

  const results: ActivityCommentRecord[] = [];
  for (const r of rows) {
    if (r.exp_is_deleted === 1 || r.group_is_deleted === 1) continue;

    const resolvedGroupId = r.group_id || r.exp_group_id || '';
    if (!resolvedGroupId) continue;

    const isPersonal = Boolean(r.is_personal === 1 || r.group_type === 'personal');
    if (isPersonal) {
      const ownerId = r.group_created_by || r.exp_created_by;
      if (ownerId !== uid && r.user_id !== uid) continue;
    }

    const inMemberGroup = Boolean(groupSet && groupSet.has(resolvedGroupId));
    const isCommentAuthor = r.user_id === uid;
    const isExpenseParticipant =
      r.exp_created_by === uid ||
      r.exp_paid_by === uid ||
      (typeof r.exp_splits_json === 'string' && r.exp_splits_json.includes(uid));

    if (!inMemberGroup && !isCommentAuthor && !isExpenseParticipant) {
      continue;
    }

    results.push({
      ...rowToComment(r),
      groupId: resolvedGroupId,
      groupName: r.group_name || 'Group',
      expenseDescription: r.exp_description || undefined,
      isPersonal,
    });
  }

  return results;
}
