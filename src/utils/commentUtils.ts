import { APP_LIMITS } from '../constants/limits';
import { Expense, ExpenseComment, Group, SyncStatus } from '../types';
import { parseExpensePayers } from './balanceCalculator';

export const MAX_COMMENT_LENGTH = APP_LIMITS.EXPENSE.MAX_COMMENT_LENGTH;

const UID_LIKE_REGEX = /^[a-zA-Z0-9_-]{20,}$/;

export interface CommentValidationResult {
  isValid: boolean;
  trimmedText: string;
  error?: string;
}

/**
 * Validates and normalizes comment text prior to local persistence and sync enqueue.
 */
export function validateCommentText(text: string): CommentValidationResult {
  const trimmedText = typeof text === 'string' ? text.trim() : '';
  if (!trimmedText) {
    return {
      isValid: false,
      trimmedText: '',
      error: 'Comment cannot be empty.',
    };
  }
  if (trimmedText.length > MAX_COMMENT_LENGTH) {
    return {
      isValid: false,
      trimmedText: trimmedText.slice(0, MAX_COMMENT_LENGTH),
      error: `Comment cannot exceed ${MAX_COMMENT_LENGTH} characters.`,
    };
  }
  return { isValid: true, trimmedText };
}

/**
 * Resolves a human-readable display name without leaking raw Firebase UIDs.
 */
export function resolveCommentAuthorName(
  preferredName?: string | null,
  fallbackName?: string | null
): string {
  const candidates = [preferredName, fallbackName];
  for (const raw of candidates) {
    if (!raw || typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (UID_LIKE_REGEX.test(trimmed)) continue;
    return trimmed;
  }
  return 'Group member';
}

export interface CommentAccessCheckInput {
  actorUserId?: string | null;
  group?: Pick<Group, 'id' | 'createdBy' | 'memberIds' | 'isPersonal' | 'type'> | null;
  memberIds?: string[];
  expense?: Pick<Expense, 'id' | 'groupId' | 'createdBy' | 'isDeleted'> | null;
}

export interface CommentAccessDecision {
  allowed: boolean;
  reason?: string;
}

/**
 * Enforces visibility & posting rules:
 * - Deleted expenses cannot receive comments.
 * - Personal expenses allow owner-only notes.
 * - Shared group expenses allow any current member of the group.
 */
export function canUserPostExpenseComment(
  input: CommentAccessCheckInput
): CommentAccessDecision {
  const actorId = (input.actorUserId || '').trim();
  if (!actorId || actorId === 'guest') {
    return { allowed: false, reason: 'You must be signed in to post a comment.' };
  }

  if (input.expense?.isDeleted) {
    return { allowed: false, reason: 'Cannot comment on a deleted expense.' };
  }

  if (input.group && input.expense?.groupId && input.expense.groupId !== input.group.id) {
    return { allowed: false, reason: 'Expense does not belong to this group.' };
  }

  const isPersonal = Boolean(
    input.group?.isPersonal || input.group?.type === 'personal'
  );

  if (isPersonal) {
    const ownerId = input.group?.createdBy || input.expense?.createdBy;
    if (ownerId && ownerId !== actorId) {
      return {
        allowed: false,
        reason: 'Only the owner can add notes to a personal expense.',
      };
    }
    return { allowed: true };
  }

  const roster = new Set<string>();
  if (Array.isArray(input.group?.memberIds)) {
    for (const id of input.group!.memberIds) {
      if (id) roster.add(id);
    }
  }
  if (Array.isArray(input.memberIds)) {
    for (const id of input.memberIds) {
      if (id) roster.add(id);
    }
  }

  if (roster.size > 0) {
    if (!roster.has(actorId)) {
      return {
        allowed: false,
        reason: 'Only current members of this group can comment on its expenses.',
      };
    }
    return { allowed: true };
  }

  if (input.group?.createdBy && input.group.createdBy !== actorId) {
    return {
      allowed: false,
      reason: 'Only current members of this group can comment on its expenses.',
    };
  }

  return { allowed: true };
}

/**
 * Enforces author-only comment deletion policy.
 */
export function canUserDeleteExpenseComment(
  comment: Pick<ExpenseComment, 'userId' | 'isDeleted'> | null | undefined,
  actorUserId?: string | null
): CommentAccessDecision {
  if (!comment || comment.isDeleted) {
    return { allowed: false, reason: 'Comment not found.' };
  }
  const actorId = (actorUserId || '').trim();
  if (!actorId || comment.userId !== actorId) {
    return { allowed: false, reason: 'Only the comment author can delete this comment.' };
  }
  return { allowed: true };
}

export interface CommentRecipientsInput {
  expense?: Pick<Expense, 'createdBy' | 'paidBy' | 'splits'> | null;
  existingComments?: Array<Pick<ExpenseComment, 'userId' | 'isDeleted'>>;
  groupMemberIds?: string[];
  actorUserId: string;
  isPersonal?: boolean;
}

/**
 * Resolves recipients for an `expense_comment` notification:
 * expense creator/payers + split participants + prior non-deleted commenters,
 * filtered to active group members (when known) and excluding the comment author.
 */
export function resolveCommentNotificationRecipients(
  input: CommentRecipientsInput
): string[] {
  if (input.isPersonal || !input.expense || !input.actorUserId) {
    return [];
  }

  const activeMembers =
    Array.isArray(input.groupMemberIds) && input.groupMemberIds.length > 0
      ? new Set(input.groupMemberIds.filter(Boolean))
      : null;

  const candidates = new Set<string>();
  if (input.expense.createdBy) {
    candidates.add(input.expense.createdBy);
  }
  for (const payer of parseExpensePayers(input.expense as Expense)) {
    if (payer.userId) candidates.add(payer.userId);
  }
  if (Array.isArray(input.expense.splits)) {
    for (const split of input.expense.splits) {
      if (split?.userId) candidates.add(split.userId);
    }
  }
  if (Array.isArray(input.existingComments)) {
    for (const c of input.existingComments) {
      if (c && !c.isDeleted && c.userId) {
        candidates.add(c.userId);
      }
    }
  }

  const recipients: string[] = [];
  for (const uid of candidates) {
    if (!uid || uid === input.actorUserId || uid === 'guest' || uid === 'system') {
      continue;
    }
    if (activeMembers && !activeMembers.has(uid)) {
      continue;
    }
    recipients.push(uid);
  }
  return recipients;
}

/**
 * Truncates a comment body cleanly for notification/activity previews.
 */
export function buildCommentActivityPreview(text: string, maxLength = 80): string {
  const collapsed = (text || '').replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxLength) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

export interface LocalCommentMergeRow {
  id: string;
  expense_id: string;
  group_id?: string | null;
  user_id: string;
  user_name: string;
  text: string;
  created_at: number;
  updated_at?: number | null;
  sync_status: SyncStatus;
  is_deleted: number;
}

export interface ComputedCommentSyncPlan {
  upserts: Array<{
    id: string;
    expenseId: string;
    groupId: string;
    userId: string;
    userName: string;
    text: string;
    createdAtMs: number;
    updatedAtMs: number;
  }>;
  softDeleteIds: string[];
}

/**
 * Computes conflict-safe remote comment upserts and tombstone deletions.
 * - Pending local writes (offline creates or offline deletes) are never overwritten.
 * - Locally soft-deleted synced comments are never resurrected by stale snapshots.
 * - Remotely absent synced comments are soft-deleted only within the snapshot scope.
 */
export function computeRemoteCommentsMergePlan(
  groupId: string,
  localRows: LocalCommentMergeRow[],
  remoteComments: ExpenseComment[],
  scopeExpenseId?: string
): ComputedCommentSyncPlan {
  const localMap = new Map<string, LocalCommentMergeRow>();
  for (const row of localRows) {
    localMap.set(row.id, row);
  }

  const remoteIds = new Set<string>();
  const upserts: ComputedCommentSyncPlan['upserts'] = [];

  for (const remote of remoteComments) {
    if (!remote.id || !remote.expenseId) continue;
    if (scopeExpenseId && remote.expenseId !== scopeExpenseId) continue;
    remoteIds.add(remote.id);

    const local = localMap.get(remote.id);
    if (local && (local.sync_status === 'pending' || local.is_deleted === 1)) {
      continue;
    }

    const createdAtMs =
      remote.createdAt instanceof Date
        ? remote.createdAt.getTime()
        : new Date(remote.createdAt).getTime() || Date.now();
    const updatedAtMs = remote.updatedAt
      ? remote.updatedAt instanceof Date
        ? remote.updatedAt.getTime()
        : new Date(remote.updatedAt).getTime() || createdAtMs
      : createdAtMs;

    if (local && (local.updated_at ?? 0) > updatedAtMs) {
      continue;
    }

    const resolvedName = resolveCommentAuthorName(remote.userName);
    const trimmedText = (remote.text || '').trim();

    if (
      local &&
      local.sync_status === 'synced' &&
      local.is_deleted === 0 &&
      local.expense_id === remote.expenseId &&
      (local.group_id ?? groupId) === groupId &&
      local.user_id === remote.userId &&
      local.user_name === resolvedName &&
      local.text === trimmedText &&
      local.created_at === createdAtMs &&
      (local.updated_at ?? createdAtMs) === updatedAtMs
    ) {
      continue;
    }

    upserts.push({
      id: remote.id,
      expenseId: remote.expenseId,
      groupId: remote.groupId || groupId,
      userId: remote.userId,
      userName: resolvedName,
      text: trimmedText,
      createdAtMs,
      updatedAtMs,
    });
  }

  const softDeleteIds: string[] = [];
  for (const local of localRows) {
    if (scopeExpenseId && local.expense_id !== scopeExpenseId) continue;
    if (
      !remoteIds.has(local.id) &&
      local.sync_status === 'synced' &&
      local.is_deleted === 0
    ) {
      softDeleteIds.push(local.id);
    }
  }

  return { upserts, softDeleteIds };
}
