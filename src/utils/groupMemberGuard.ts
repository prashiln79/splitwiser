import {
  CurrencyConversionRecord,
  Expense,
  Group,
  GroupMember,
  Settlement,
} from '../types';

export interface OnlyMemberPromptCheckInput {
  isPersonal: boolean;
  isGroupLoaded: boolean;
  isLocalMembersLoaded: boolean;
  isRemoteMembersLoaded: boolean;
  isOnline: boolean;
  membersCount: number;
  groupMemberIdsCount: number;
  knownParticipantCount: number;
}

/**
 * Counts distinct non-deleted user IDs across loaded members, group.memberIds,
 * and existing group transactions so a multi-member group with stale local
 * member rows is never mistaken for a 1-person group.
 */
export function countKnownGroupParticipants(
  group: Pick<Group, 'memberIds'> | null | undefined,
  members: ReadonlyArray<Pick<GroupMember, 'userId'>> = [],
  expenses: ReadonlyArray<Pick<Expense, 'createdBy' | 'paidBy' | 'splits' | 'isDeleted'>> = [],
  settlements: ReadonlyArray<Pick<Settlement, 'fromUserId' | 'toUserId' | 'isDeleted'>> = [],
  conversions: ReadonlyArray<Pick<CurrencyConversionRecord, 'createdBy' | 'isDeleted'>> = []
): number {
  const uniqueIds = new Set<string>();

  for (const m of members) {
    if (m.userId) uniqueIds.add(m.userId);
  }

  if (Array.isArray(group?.memberIds)) {
    for (const id of group.memberIds) {
      if (id) uniqueIds.add(id);
    }
  }

  for (const e of expenses) {
    if (e.isDeleted) continue;
    if (e.createdBy) uniqueIds.add(e.createdBy);
    if (e.paidBy) uniqueIds.add(e.paidBy);
    if (Array.isArray(e.splits)) {
      for (const s of e.splits) {
        if (s?.userId) uniqueIds.add(s.userId);
      }
    }
  }

  for (const s of settlements) {
    if (s.isDeleted) continue;
    if (s.fromUserId) uniqueIds.add(s.fromUserId);
    if (s.toUserId) uniqueIds.add(s.toUserId);
  }

  for (const c of conversions) {
    if (c.isDeleted) continue;
    if (c.createdBy) uniqueIds.add(c.createdBy);
  }

  return uniqueIds.size;
}

/**
 * Returns true when local or group metadata already confirms at least 2 participants.
 */
export function hasConfirmedMultiMemberGroup(
  group: Pick<Group, 'memberIds'> | null | undefined,
  members: ReadonlyArray<Pick<GroupMember, 'userId'>> = [],
  expenses: ReadonlyArray<Pick<Expense, 'createdBy' | 'paidBy' | 'splits' | 'isDeleted'>> = [],
  settlements: ReadonlyArray<Pick<Settlement, 'fromUserId' | 'toUserId' | 'isDeleted'>> = [],
  conversions: ReadonlyArray<Pick<CurrencyConversionRecord, 'createdBy' | 'isDeleted'>> = []
): boolean {
  if (members.length > 1) return true;
  if ((group?.memberIds?.length ?? 0) > 1) return true;
  return (
    countKnownGroupParticipants(group, members, expenses, settlements, conversions) > 1
  );
}

/**
 * Guards the "You are the only person in this group." modal so it only opens when:
 * - The group is not a personal tracker,
 * - Group metadata and local member cache have finished loading,
 * - Remote member sync has settled when online (prevents stale 1-row local caches
 *   from triggering a false alert on fast app startup), and
 * - Confirmed participant count is strictly 1.
 */
export function shouldShowOnlyMemberPrompt(input: OnlyMemberPromptCheckInput): boolean {
  if (input.isPersonal) return false;
  if (!input.isGroupLoaded || !input.isLocalMembersLoaded) return false;

  if (
    input.membersCount > 1 ||
    input.groupMemberIdsCount > 1 ||
    input.knownParticipantCount > 1
  ) {
    return false;
  }

  // Empty (0) members indicates unhydrated local storage rather than a confirmed solo group.
  if (input.membersCount !== 1) return false;

  if (input.isOnline && !input.isRemoteMembersLoaded) {
    return false;
  }

  return true;
}
