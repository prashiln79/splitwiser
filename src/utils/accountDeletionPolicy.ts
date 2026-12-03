export type GroupDeletionAction = 'delete_group' | 'leave_group' | 'skip';

/**
 * Determines how a group document should be handled when a member deletes their account:
 * - Personal or solo groups are deleted outright.
 * - Multi-member shared groups remove the departing user while preserving shared history.
 */
export function classifyGroupForAccountDeletion(
  group: {
    memberIds?: string[];
    isPersonal?: boolean;
    type?: string;
    icon?: string;
  },
  uid: string
): { action: GroupDeletionAction; remainingMemberIds: string[] } {
  const memberIds = Array.isArray(group.memberIds) ? group.memberIds : [];
  if (!uid || !memberIds.includes(uid)) {
    return { action: 'skip', remainingMemberIds: memberIds };
  }

  const remainingMemberIds = memberIds.filter((id) => id !== uid);
  const isPersonal = Boolean(
    group.isPersonal || group.type === 'personal' || group.icon === 'personal'
  );

  if (isPersonal || remainingMemberIds.length === 0) {
    return { action: 'delete_group', remainingMemberIds };
  }

  return { action: 'leave_group', remainingMemberIds };
}

/**
 * Checks whether Firebase Auth `deleteUser` likely requires fresh re-authentication
 * so we fail safely BEFORE purging remote user documents.
 */
export function shouldRequireRecentLoginForDeletion(params: {
  isAnonymous?: boolean;
  hasReauthCredentials?: boolean;
  lastSignInTime?: string | number | null;
  nowMs?: number;
  maxSessionAgeMs?: number;
}): boolean {
  if (params.isAnonymous || params.hasReauthCredentials) {
    return false;
  }
  if (!params.lastSignInTime) {
    return false;
  }
  const signedInAtMs =
    typeof params.lastSignInTime === 'number'
      ? params.lastSignInTime
      : new Date(params.lastSignInTime).getTime();
  if (!Number.isFinite(signedInAtMs) || isNaN(signedInAtMs)) {
    return false;
  }
  const now = params.nowMs ?? Date.now();
  const threshold = params.maxSessionAgeMs ?? 4 * 60 * 1000;
  return now - signedInAtMs > threshold;
}
