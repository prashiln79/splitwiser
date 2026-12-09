// ─── Sync Status ─────────────────────────────────────────────────────────────
export type SyncStatus = 'pending' | 'syncing' | 'synced' | 'failed';

// ─── User ────────────────────────────────────────────────────────────────────
export type ProfilePhotoSource = 'custom' | 'google' | 'none';

export interface AppUser {
  uid: string;
  name: string;
  createdAt: Date;
  isAnonymous: boolean;
  imageUrl?: string;
  customPhotoUrl?: string;
  googlePhotoUrl?: string;
  photoSource?: ProfilePhotoSource;
  email?: string;
  photoURL?: string;
  authProvider?: string;
  updatedAt?: Date;
  lastActiveAt?: Date;
  accountStatus?: 'active' | 'disabled' | 'pending_deletion' | 'deleted';
  accountLinkedAt?: Date;
  phone?: string;
  currency?: string;
  timezone?: string;
  language?: string;
  onboardingCompleted?: boolean;
  hasCompletedProfile?: boolean;
}

// ─── Group ───────────────────────────────────────────────────────────────────
export type MemberRole = 'admin' | 'member';

export type GroupType = 'home' | 'trip' | 'couple' | 'family' | 'friends' | 'office' | 'other' | 'personal';

export interface GroupCustomCategory {
  id: string;
  label: string;
  iconKey: string;
  color: string;
  bgColor?: string;
  canonicalReportingGroup?: string;
  isArchived?: boolean;
  createdAt?: number;
  createdBy?: string;
}

export interface GroupCategoryProfile {
  templateGroupType?: GroupType;
  enabledCategoryIds?: string[];
  categoryOrder?: string[];
  preferredCategoryIds?: string[];
  customCategories?: GroupCustomCategory[];
  archivedCategoryIds?: string[];
  labelOverrides?: Record<string, string>;
  updatedAt?: number;
}

export interface GroupSettings {
  simplifyDebts?: boolean;
  defaultSplitType?: SplitType;
  defaultParticipants?: 'all' | 'custom' | 'last';
  memberPermissions?: 'anyone' | 'admin_only';
  categoryProfile?: GroupCategoryProfile;
}

export interface GroupUserPreferences {
  hideUninvolvedExpenses: boolean;
  muted: boolean;
  lastUsedCurrency?: string;
  lastUsedSplitMethod?: SplitType;
  notifications: {
    newExpenses: boolean;
    expenseUpdates: boolean;
    settlements: boolean;
    comments: boolean;
    reminders: boolean;
  };
}

export const DEFAULT_GROUP_PREFERENCES: GroupUserPreferences = {
  hideUninvolvedExpenses: false,
  muted: false,
  notifications: {
    newExpenses: true,
    expenseUpdates: true,
    settlements: true,
    comments: true,
    reminders: true,
  },
};

export interface GroupActivity {
  id: string;
  groupId: string;
  actorId: string;
  actorName: string;
  action: string;
  description: string;
  metadata?: Record<string, any>;
  createdAt: Date;
}

export interface GroupMember {
  userId: string;
  userName: string;
  role: MemberRole;
  joinedAt: Date;
  imageUrl?: string;
}

export interface GroupCoverPhoto {
  type: 'preset' | 'custom';
  imageUrl: string;
  storagePath?: string;
  presetId?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface Group {
  id: string;
  name: string;
  type?: GroupType;
  description?: string;
  currency: string;
  joinCode: string;
  createdBy: string;
  createdAt: Date;
  imageUrl?: string;
  bannerUrl?: string;
  coverPhoto?: GroupCoverPhoto;
  icon?: string;
  isPersonal?: boolean;
  memberIds: string[];
  settings?: GroupSettings;
  isArchived?: boolean;
  status?: 'active' | 'archived' | 'deleted';
  updatedAt?: Date;
  syncStatus?: SyncStatus;
  isDeleted?: boolean;
}

// ─── Expense ─────────────────────────────────────────────────────────────────
export type SplitType = 'equal' | 'unequal' | 'percentage' | 'shares' | 'adjustment' | 'itemized';

export interface ExpenseSplit {
  userId: string;
  amount: number;
  type: SplitType;
}

export interface Expense {
  id: string;
  groupId: string;
  createdBy: string;
  paidBy: string;
  description: string;
  amount: number;
  splits: ExpenseSplit[];
  splitType: SplitType;
  currency: string;
  tags: string[];
  categoryId?: string;
  subcategoryId?: string;
  createdAt: Date;
  updatedAt: Date;
  syncStatus?: SyncStatus;
  isDeleted?: boolean;
}

export interface ExpenseCreateInput {
  description: string;
  amount: number;
  paidBy: string;
  splitType: SplitType;
  splits: ExpenseSplit[];
  currency?: string;
  tags?: string[];
  categoryId?: string;
  subcategoryId?: string;
  createdAt?: Date | number;
}

export interface ExpenseComment {
  id: string;
  expenseId: string;
  groupId?: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: Date;
  updatedAt?: Date;
  syncStatus?: SyncStatus;
  isDeleted?: boolean;
}

// ─── Settlement ───────────────────────────────────────────────────────────────
export type SettlementStatus = 'pending' | 'completed';

export interface Settlement {
  id: string;
  groupId: string;
  fromUserId: string;
  toUserId: string;
  fromUserName: string;
  toUserName: string;
  amount: number;
  currency?: string;
  status: SettlementStatus;
  createdAt: Date;
  note?: string;
  syncStatus?: SyncStatus;
  isDeleted?: boolean;
}

// Optimized settlement (computed client-side, not stored)
export interface OptimizedSettlement {
  fromUserId: string;
  toUserId: string;
  fromUserName: string;
  toUserName: string;
  amount: number;
  currency?: string;
}

// Currency Conversion record (explicit manual conversions in a group)
export interface CurrencyConversionRecord {
  id: string;
  groupId: string;
  createdBy: string;
  sourceCurrency: string;
  targetCurrency: string;
  sourceAmountMinor: number;
  targetAmountMinor: number;
  exchangeRate: number;
  rateTimestamp: number;
  rateSource: 'live' | 'cached' | 'offline';
  note?: string;
  createdAt: Date;
  syncStatus?: SyncStatus;
  isDeleted?: boolean;
}

export interface CurrencyBalance {
  currency: string;
  balance: number; // positive = owed to me, negative = I owe
}

// ─── Friends / Balance ────────────────────────────────────────────────────────
export type FriendshipStatus = 'pending' | 'accepted' | 'declined' | 'removed';

export interface Friendship {
  id: string;
  userId: string;
  friendId: string;
  friendName: string;
  friendEmail?: string;
  friendPhotoUrl?: string;
  status: FriendshipStatus;
  initiatedBy: string;
  createdAt: Date;
  updatedAt: Date;
  syncStatus?: SyncStatus;
}

export interface GroupBalance {
  groupId: string;
  groupName: string;
  balance: number;
  currency?: string;
  currencyBalances?: CurrencyBalance[];
}

export interface FriendBalance {
  userId: string;
  userName: string;
  userEmail?: string;
  userPhotoUrl?: string;
  netBalance: number;
  currencyBalances?: CurrencyBalance[];
  groups: GroupBalance[];
  directBalance?: number;
  friendshipId?: string;
  status?: FriendshipStatus;
}

export interface FriendTransactionItem {
  id: string;
  type: 'expense' | 'settlement';
  description: string;
  amount: number;
  currency?: string;
  paidBy: string;
  payerName: string;
  date: Date;
  groupId: string | null;
  groupName?: string;
  balanceImpact: number; // positive = increased what friend owes me, negative = decreased
}

// ─── Group Budgets ────────────────────────────────────────────────────────────
export type BudgetPeriodType = 'weekly' | 'monthly' | 'trip' | 'custom';
export type BudgetHealthStatus = 'within' | 'approaching' | 'reached' | 'over';

export interface CategoryBudgetAllocation {
  category: string;
  amount: number;
}

export interface GroupBudget {
  id: string;
  groupId: string;
  amount: number;
  currency: string;
  periodType: BudgetPeriodType;
  startDate: Date;
  endDate?: Date;
  categoryBudgets: CategoryBudgetAllocation[];
  warningThresholds: number[];
  createdBy: string;
  updatedBy?: string;
  createdAt: Date;
  updatedAt: Date;
  syncStatus?: SyncStatus;
  isDeleted?: boolean;
}

export interface BudgetPeriodWindow {
  periodType: BudgetPeriodType;
  periodKey: string;
  label: string;
  startDate: Date;
  endDate: Date;
  isCompleted: boolean;
  isUpcoming: boolean;
}

export interface CategoryBudgetStatus {
  category: string;
  label: string;
  color: string;
  bgColor: string;
  isAllocated: boolean;
  budgetedAmount: number | null;
  spentAmount: number;
  remainingAmount: number | null;
  percentageOfCategoryBudget: number | null;
  percentageOfTotalSpent: number;
  count: number;
  status: BudgetHealthStatus | 'unallocated';
  expenses: Expense[];
}

export interface OtherCurrencySpending {
  currency: string;
  amount: number;
  count: number;
  explicitConvertedAmount?: number;
}

export interface GroupBudgetStatusSummary {
  budget: GroupBudget;
  currency: string;
  window: BudgetPeriodWindow;
  budgetAmount: number;
  totalSpent: number;
  remainingAmount: number;
  overBudgetAmount: number;
  percentageConsumed: number;
  status: BudgetHealthStatus;
  allocatedBudgetTotal: number;
  unallocatedBudget: number;
  unallocatedSpent: number;
  eligibleExpenses: Expense[];
  categoryStatuses: CategoryBudgetStatus[];
  otherCurrencySpending: OtherCurrencySpending[];
  crossedThresholds: number[];
  highestCrossedThreshold: number | null;
}

export interface BudgetPeriodHistoryItem {
  window: BudgetPeriodWindow;
  budgetAmount: number;
  totalSpent: number;
  remainingAmount: number;
  percentageConsumed: number;
  status: BudgetHealthStatus;
  expenseCount: number;
}

export * from './notifications';
