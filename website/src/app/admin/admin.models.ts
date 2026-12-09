export type AdminSectionId =
  | 'dashboard'
  | 'users'
  | 'active'
  | 'inactive'
  | 'guests'
  | 'user-detail'
  | 'deletion-review'
  | 'audit-logs'
  | 'settings';

export type AccountActivityStatus =
  | 'active'
  | 'recently_inactive'
  | 'inactive'
  | 'long_term_inactive'
  | 'recently_created'
  | 'activity_unavailable'
  | 'pending_deletion'
  | 'disabled';

export interface AdminIdentity {
  uid: string;
  email: string | null;
  displayName: string | null;
  authTime: number | null;
}

export interface AdminMeResponse {
  admin: AdminIdentity;
  adminCount: number;
}

export interface AdminUserRow {
  uid: string;
  name: string;
  email: string | null;
  photoUrl: string | null;
  accountType: 'guest' | 'permanent';
  authProviders: string[];
  primaryProvider: string;
  isAdmin: boolean;
  currency: string;
  onboardingCompleted: boolean;
  hasCompletedProfile: boolean;
  registrationDate: string | null;
  lastSignInAt: string | null;
  lastAppActivityAt: string | null;
  activityDataUnavailable: boolean;
  activityLabel: string | null;
  daysSinceCreation: number | null;
  daysSinceSignIn: number | null;
  daysSinceAppActivity: number | null;
  effectiveInactiveDays: number | null;
  neverSignedIn: boolean;
  neverOpenedApp: boolean;
  recentlyCreatedNotYetActive: boolean;
  accountStatus: AccountActivityStatus;
  isDisabled: boolean;
  pendingDeletion: boolean;
  isDeletionCandidate: boolean;
  groupsCount: number;
  groupsOwnedCount: number;
  friendsCount?: number;
  personalExpenseCount: number;
  sharedExpenseCount: number;
  expenseCount: number;
  settlementCount: number;
  hasSplitwiserUsage?: boolean;
  hasOutstandingBalance: boolean;
  // Additional fields populated inside /inactive
  eligibilitySummary?: 'eligible' | 'requires_review' | 'requires_financial_review';
  blockedReason?: string | null;
}

export interface PaginatedUsersResponse {
  items: AdminUserRow[];
  nextPageToken: string | null;
  hasMore: boolean;
  pageSize: number;
}

export interface InactiveUsersResponse {
  items: AdminUserRow[];
  nextPageToken: string | null;
  hasMore: boolean;
  thresholdDays: number;
}

export interface DashboardDatePoint {
  date: string;
  count: number;
}

export interface DashboardCohortPoint {
  month: string;
  cohortSize: number;
  verifiedTelemetryCount: number;
  retained7dCount: number;
  retained30dCount: number;
  retention7dPct: number | null;
  retention30dPct: number | null;
}

export interface AdminDashboardStats {
  generatedAt: string;
  servedFromCache?: boolean;
  range: {
    range: string;
    startIso: string;
    endIso: string;
  };
  thresholds: {
    activeMaxDays: number;
    recentInactiveMaxDays: number;
    inactiveMaxDays: number;
    deletionCandidateDays: number;
    recentlyCreatedGraceDays: number;
  };
  userStatistics: {
    totalRegisteredUsers: number;
    newUsersToday: number;
    newUsersThisWeek: number;
    newUsersThisMonth: number;
    newUsersInRange: number;
    activeLast7Days: number;
    activeLast30Days: number;
    recentlyInactive30to89Days: number;
    inactive90Days: number;
    inactive180Days: number;
    anonymousGuestAccounts: number;
    permanentRegisteredAccounts: number;
    disabledAccounts: number;
    deletionCandidates: number;
    neverSignedInCount: number;
    neverOpenedAppCount: number;
    recentlyCreatedPendingActivityCount: number;
    activityDataUnavailableCount: number;
    splitwiserEngagedUsers?: number;
    splitwiserZeroActivityUsers?: number;
  };
  growthAnalytics: {
    dailyRegistrations: DashboardDatePoint[];
    weeklyRegistrations: { week: string; count: number }[];
    monthlyRegistrations: { month: string; count: number }[];
    activeUsersTrend: DashboardDatePoint[];
    retention: {
      reliable: boolean;
      note: string;
      cohorts: DashboardCohortPoint[];
    };
  };
  productUsage: {
    lifetime: {
      totalGroupsCreated: number;
      activeGroupsCount: number;
      totalPersonalExpenses: number;
      totalSharedExpenses: number;
      totalSettlements: number;
      averageGroupsPerActiveUser: number | null;
      averageExpensesPerActiveUser: number | null;
      usersWithNoGroups: number;
      usersWithNoExpenses: number;
    };
    period: {
      range: string;
      startIso: string;
      endIso: string;
      groupsCreated: number;
      personalExpenses: number;
      sharedExpenses: number;
      settlements: number;
    };
  };
}

export type EligibilityState =
  | 'eligible'
  | 'requires_ownership_transfer'
  | 'has_outstanding_balance'
  | 'requires_financial_review'
  | 'requires_manual_approval'
  | 'admin_blocked';

export interface DeletionEligibilityResult {
  targetUid: string;
  targetEmail: string | null;
  targetName: string | null;
  isSelf: boolean;
  isTargetAdmin: boolean;
  eligibilityState: EligibilityState;
  canDeleteWithoutOverride: boolean;
  canDeleteWithOverride: boolean;
  requiresOwnershipTransfer: boolean;
  hasOutstandingBalance: boolean;
  requiresFinancialPreservation: boolean;
  hasPendingOperations: boolean;
  blockingReasons: string[];
  checks: {
    ownsGroupsCount: number;
    soleOwnerGroupsCount: number;
    otherActiveMembersCount: number;
    outstandingBalancesCount: number;
    unsettledExpensesCount: number;
    settlementRecordsCount: number;
    historicalSharedReferencesCount: number;
    hasPendingOperations: boolean;
    recordsRequiringPreservationCount: number;
    isTargetAdmin: boolean;
  };
  ownedGroups: {
    groupId: string;
    groupName: string;
    isPersonal: boolean;
    otherMembersCount: number;
  }[];
  soleOwnerGroups: {
    groupId: string;
    groupName: string;
    transferCandidates: {
      userId: string;
      userName: string;
      role: string;
    }[];
  }[];
  outstandingBalances: {
    groupId: string;
    groupName: string;
    currency: string;
    balance: number;
  }[];
  personalGroupsToDelete: {
    groupId: string;
    groupName: string;
    expensesCount: number;
  }[];
  sharedGroupsToAnonymize: {
    groupId: string;
    groupName: string;
    otherMembersCount: number;
    expensesReferencingUser: number;
    settlementsReferencingUser: number;
    outstandingBalances: { currency: string; balance: number }[];
    isSoleOwner: boolean;
  }[];
  directFriendshipsCount: number;
  hasPersonalData: boolean;
  pendingRequest: DeletionRequestRecord | null;
  checkedAt: string;
}

export interface GroupRelationshipSummary {
  groupId: string;
  groupName: string;
  groupType: string;
  currency: string;
  isPersonal: boolean;
  isArchived: boolean;
  isOwner: boolean;
  isSoleOwner: boolean;
  cleanupActionOnDelete: 'delete_group' | 'leave_group' | 'skip';
  membersCount: number;
  members: {
    userId: string;
    userName: string;
    role: string;
    isDeletedUser: boolean;
  }[];
  outstandingBalances: { currency: string; balance: number }[];
  expensesReferencingUser: number;
  settlementsReferencingUser: number;
}

export interface AdminUserDetail {
  account: AdminUserRow & {
    emailVerified: boolean;
    language: string;
    timezone: string | null;
  };
  usage: {
    groupsCreated: number;
    groupsJoined: number;
    personalExpensesCount: number;
    sharedExpensesCount: number;
    settlementsCount: number;
    directFriendshipsCount: number;
    lastAppActivityAt: string | null;
    lastSignInAt: string | null;
    activityLabel: string | null;
  };
  groupRelationships: GroupRelationshipSummary[];
  financialReferences: {
    outstandingBalances: {
      groupId: string;
      groupName: string;
      currency: string;
      balance: number;
    }[];
    hasOutstandingBalance: boolean;
    historicalSharedReferencesCount: number;
    settlementRecordsCount: number;
    note: string;
  };
  eligibility: DeletionEligibilityResult;
}

export interface DeletionRequestRecord {
  requestId: string;
  targetUid: string;
  targetEmail: string | null;
  targetName: string | null;
  status: 'pending_deletion' | 'in_progress' | 'completed' | 'failed' | 'cancelled';
  operation?: string;
  reason?: string;
  requestedBy?: string;
  requestedByEmail?: string;
  gracePeriodDays?: number;
  gracePeriodEndsAt?: string;
  eligibilityState?: string;
  steps?: Record<string, boolean>;
  lastError?: string;
  retryCount?: number;
}

export interface AuditLogEntry {
  auditId: string;
  actionId: string;
  actorUid: string | null;
  actorEmail: string | null;
  targetUid: string | null;
  actionType: string;
  timestamp: string | null;
  reason: string;
  result: string;
  status: string;
  metadata: Record<string, unknown>;
}
