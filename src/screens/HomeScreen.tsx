import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  Alert,
  FlatList,
  RefreshControl,
  StyleSheet,
  View,
  Text,
  Modal,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Image,
} from 'react-native';
import {
  Search,
  X,
  Users,
  Hash,
  Receipt,
  UserPlus,
  Eye,
  EyeOff,
  ChevronDown,
  ChevronUp,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import {
  joinGroup,
  getGroupMembers,
} from '../services/groups';
import { resolveProfilePicture } from '../utils/profilePhotoHelper';
import {
  getLocalGroups,
  getAllLocalGroupMembersGrouped,
  upsertRemoteMembers,
} from '../repositories/groupRepository';
import {
  getAllGroupExpensesGroupedLocal,
  upsertRemoteExpenses,
  getRecentUserExpensesLocal,
} from '../repositories/expenseRepository';
import {
  upsertRemoteSettlements,
  getAllGroupSettlementsGroupedLocal,
} from '../repositories/settlementRepository';
import { syncService } from '../sync/syncService';
import { syncQueue } from '../sync/syncQueue';
import { networkMonitor } from '../sync/networkMonitor';
import { getGroupExpenses } from '../services/expenses';
import { getGroupSettlements } from '../services/settlements';
import { calculateGroupSettlementsByCurrency } from '../utils/balanceCalculator';
import { getGroupConversionsLocal, getAllGroupConversionsGroupedLocal } from '../repositories/conversionRepository';
import type { GroupMember, Expense, Settlement, CurrencyConversionRecord } from '../types';
import { getAllActiveGroupBudgetsLocal } from '../repositories/budgetRepository';
import { calculateGroupBudgetStatus } from '../utils/budgetCalculator';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationContext';
import { useAppTheme, ThemeColors } from '../theme';
import { AppHeader } from '../components/common/AppHeader';
import { BalanceCard, CurrencyBalanceSummary } from '../components/common/BalanceCard';
import { OfflineSyncBanner } from '../components/common/OfflineSyncBanner';
import { GroupCard, GroupSubBalance } from '../components/common/GroupCard';
import { HomeScreenSkeleton } from '../components/common/Skeleton';
import { QuickActions } from '../components/home/QuickActions';
import { ActivityFeed, FeedExpense } from '../components/home/ActivityFeed';
import { computeLastGroupActivityMs, partitionHomeGroups } from '../utils/homeGroupVisibility';
import { Group, GroupBudget, GroupBudgetStatusSummary } from '../types';

interface GroupSettlementData {
  netBalance: number;
  balanceCurrency: string;
  isSettled: boolean;
  hasActivity: boolean;
  lastActivityAt: number | null;
  isLoaded: boolean;
  subBalances: GroupSubBalance[];
  currencyTotals: Record<string, { owed: number; owes: number }>;
  budgetSummary: GroupBudgetStatusSummary | null;
}

const HomeScreen = ({ navigation }: any) => {
  const { user } = useAuth();
  const { unreadCount } = useNotifications();
  const { colors, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();

  const [groups, setGroups] = useState<Group[]>([]);
  const [recentExpenses, setRecentExpenses] = useState<FeedExpense[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [groupSettlements, setGroupSettlements] = useState<Record<string, GroupSettlementData>>({});

  const [isJoinModalVisible, setIsJoinModalVisible] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [isJoiningGroup, setIsJoiningGroup] = useState(false);
  const [isSearchActive, setIsSearchActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectGroupModalVisible, setSelectGroupModalVisible] = useState(false);

  const userUid = user?.uid;
  const userName = user?.name;
  const userCurrency = user?.currency || 'INR';
  const inFlightLoadRef = useRef<Promise<void> | null>(null);
  const queuedReloadRef = useRef(false);

  // ── Settlement status per group ───────────────────────────────────────────
  const computeGroupStatus = useCallback(
    (
      group: Group,
      rawMembers: GroupMember[],
      expenses: Expense[],
      recordedSets: Settlement[],
      conversions: CurrencyConversionRecord[],
      budget: GroupBudget | null = null
    ): GroupSettlementData => {
      if (!userUid) {
        return {
          netBalance: 0,
          balanceCurrency: group.currency || 'INR',
          isSettled: true,
          hasActivity: false,
          lastActivityAt: null,
          isLoaded: true,
          subBalances: [],
          currencyTotals: {},
          budgetSummary: null,
        };
      }

      const members =
        userUid && userName
          ? rawMembers.map((m) => (m.userId === userUid ? { ...m, userName } : m))
          : rawMembers;

      const hasActivity =
        expenses.some((e) => !e.isDeleted) ||
        recordedSets.some((s) => !s.isDeleted) ||
        conversions.some((c) => !c.isDeleted);
      const lastActivityAt = computeLastGroupActivityMs(expenses, recordedSets, conversions);

      const settlementsByCurr = calculateGroupSettlementsByCurrency(
        expenses,
        members,
        recordedSets,
        group.settings?.simplifyDebts ?? true,
        conversions
      );
      const allSettlements = Array.from(settlementsByCurr.values()).flat();
      const myOwesSettlements = allSettlements.filter(
        (s) => s.fromUserId === userUid && s.amount > 0.01
      );
      const myOwedSettlements = allSettlements.filter(
        (s) => s.toUserId === userUid && s.amount > 0.01
      );

      const currencyTotals: Record<string, { owed: number; owes: number }> = {};
      myOwedSettlements.forEach((s) => {
        const curr = s.currency || group.currency || userCurrency;
        if (!currencyTotals[curr]) currencyTotals[curr] = { owed: 0, owes: 0 };
        currencyTotals[curr].owed += s.amount;
      });
      myOwesSettlements.forEach((s) => {
        const curr = s.currency || group.currency || userCurrency;
        if (!currencyTotals[curr]) currencyTotals[curr] = { owed: 0, owes: 0 };
        currencyTotals[curr].owes += s.amount;
      });

      const primaryCurr = group.currency || userCurrency;
      const primaryTotals = currencyTotals[primaryCurr];
      const firstCurrEntry = Object.entries(currencyTotals)[0];
      const balanceCurrency = primaryTotals ? primaryCurr : firstCurrEntry?.[0] || primaryCurr;
      const netBalance = primaryTotals
        ? primaryTotals.owed - primaryTotals.owes
        : firstCurrEntry
        ? firstCurrEntry[1].owed - firstCurrEntry[1].owes
        : 0;
      const hasAnyOpenBalance = myOwedSettlements.length > 0 || myOwesSettlements.length > 0;

      const subBalances: GroupSubBalance[] = [];
      myOwedSettlements.forEach((s) => {
        subBalances.push({
          memberName: s.fromUserName,
          amount: s.amount,
          type: 'owes_you',
          currency: s.currency || group.currency || userCurrency,
        });
      });
      myOwesSettlements.forEach((s) => {
        subBalances.push({
          memberName: s.toUserName,
          amount: s.amount,
          type: 'you_owe',
          currency: s.currency || group.currency || userCurrency,
        });
      });

      const isPersonalGroup = Boolean(group.isPersonal || group.type === 'personal');
      const budgetSummary =
        !isPersonalGroup && budget && !budget.isDeleted
          ? calculateGroupBudgetStatus(budget, expenses, new Date(), conversions, {
              isPersonalGroup: false,
            })
          : null;

      return {
        netBalance,
        balanceCurrency,
        isSettled: !hasAnyOpenBalance,
        hasActivity,
        lastActivityAt,
        isLoaded: true,
        subBalances,
        currencyTotals,
        budgetSummary,
      };
    },
    [userUid, userName, userCurrency]
  );

  const refreshSettlements = useCallback(
    async (groupList: Group[]) => {
      if (!userUid) return;
      const results: Record<string, GroupSettlementData> = {};
      const groupsNeedingRemote: Group[] = [];
      const groupIds = groupList.map((g) => g.id);

      // Batch all local SQLite queries across groups (5 queries total vs 4*G+1)
      const [membersByGroup, expensesByGroup, settlementsByGroup, conversionsByGroup, activeBudgets] =
        await Promise.all([
          getAllLocalGroupMembersGrouped(groupIds),
          getAllGroupExpensesGroupedLocal(groupIds),
          getAllGroupSettlementsGroupedLocal(groupIds),
          getAllGroupConversionsGroupedLocal(groupIds),
          getAllActiveGroupBudgetsLocal().catch(() => [] as GroupBudget[]),
        ]);

      const budgetByGroupId = new Map<string, GroupBudget>(
        activeBudgets.map((b) => [b.groupId, b])
      );

      const isOnline = networkMonitor.isCurrentlyOnline();
      for (const group of groupList) {
        try {
          const members = membersByGroup.get(group.id) || [];
          const expenses = expensesByGroup.get(group.id) || [];
          const recordedSets = settlementsByGroup.get(group.id) || [];
          const conversions = conversionsByGroup.get(group.id) || [];

          if (
            (members.length === 0 ||
              (Array.isArray(group.memberIds) && members.length < group.memberIds.length)) &&
            isOnline
          ) {
            groupsNeedingRemote.push(group);
          }

          results[group.id] = computeGroupStatus(
            group,
            members,
            expenses,
            recordedSets,
            conversions,
            budgetByGroupId.get(group.id) || null
          );
        } catch {
          results[group.id] = {
            netBalance: 0,
            balanceCurrency: group.currency || userCurrency,
            isSettled: true,
            hasActivity: false,
            lastActivityAt: null,
            isLoaded: true,
            subBalances: [],
            currencyTotals: {},
            budgetSummary: null,
          };
        }
      }

      setGroupSettlements(results);

      // Hydrate un-cached groups from remote in background without blocking initial render
      if (groupsNeedingRemote.length > 0 && networkMonitor.isCurrentlyOnline()) {
        Promise.all(
          groupsNeedingRemote.map(async (group) => {
            try {
              const [remM, remE, remS, conversions, remBudgets] = await Promise.all([
                getGroupMembers(group.id),
                getGroupExpenses(group.id),
                getGroupSettlements(group.id),
                getGroupConversionsLocal(group.id),
                syncService.syncGroupBudgets(group.id),
              ]);
              if (remM?.length) {
                await upsertRemoteMembers(group.id, remM);
              }
              if (remE?.length) {
                await upsertRemoteExpenses(group.id, remE);
              }
              if (remS?.length) {
                await upsertRemoteSettlements(group.id, remS);
              }
              const resolvedBudget =
                remBudgets[0] || budgetByGroupId.get(group.id) || null;
              const updated = computeGroupStatus(
                group,
                remM,
                remE,
                remS,
                conversions,
                resolvedBudget
              );
              setGroupSettlements((prev) => ({ ...prev, [group.id]: updated }));
            } catch {
              // Ignore remote hydration failures in background
            }
          })
        )
          .then(async () => {
            if (userUid) {
              const refreshedExps = await getRecentUserExpensesLocal(userUid, 20).catch(() => null);
              if (refreshedExps) setRecentExpenses(refreshedExps);
            }
          })
          .catch(() => {});
      }
    },
    [userUid, userCurrency, computeGroupStatus]
  );

  // ── Instant Local Load + Real-time sync to groups & recent activity ─────────
  const loadRecentExpenses = useCallback(async () => {
    if (!userUid) return;
    try {
      const exps = await getRecentUserExpensesLocal(userUid, 20);
      setRecentExpenses(exps || []);
    } catch (e) {
      console.warn('[HomeScreen] failed to load recent expenses:', e);
    }
  }, [userUid]);

  const loadGroups = useCallback(async () => {
    if (!userUid) return;
    if (inFlightLoadRef.current) {
      queuedReloadRef.current = true;
      return inFlightLoadRef.current;
    }

    const task = (async () => {
      try {
        const [local, exps] = await Promise.all([
          getLocalGroups(userUid),
          getRecentUserExpensesLocal(userUid, 20),
        ]);
        const localList = local || [];
        await refreshSettlements(localList);
        setGroups(localList);
        setRecentExpenses(exps || []);
        setIsLoading(false);
      } catch (e) {
        console.warn('[HomeScreen] load error:', e);
        setIsLoading(false);
      }
    })();

    inFlightLoadRef.current = task;
    try {
      await task;
    } finally {
      inFlightLoadRef.current = null;
      if (queuedReloadRef.current) {
        queuedReloadRef.current = false;
        loadGroups();
      }
    }
  }, [userUid, refreshSettlements]);

  // Focus effect: reload groups on mount and whenever returning to HomeScreen
  useEffect(() => {
    if (isFocused && userUid) {
      loadGroups();
    }
  }, [isFocused, userUid, loadGroups]);

  // Real-time remote sync & queue subscriptions
  useEffect(() => {
    if (!userUid) return;

    // Real-time remote subscription via SyncService
    const unsubscribeGroups = syncService.subscribeToUserGroups(userUid, () => {
      loadGroups();
    });

    // Queue subscription (skip immediate initial fire to avoid duplicate mount query)
    const unsubscribeQueue = syncQueue.subscribe(
      () => {
        loadGroups();
      },
      { emitInitial: false }
    );

    return () => {
      unsubscribeGroups();
      unsubscribeQueue();
    };
  }, [userUid, loadGroups]);

  const onRefresh = async () => {
    setIsRefreshing(true);
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    if (user) {
      await syncQueue.processQueue();
      await syncService.syncUserGroups(user.uid);
    }
    await Promise.all([
      refreshSettlements(groups),
      loadRecentExpenses(),
    ]);
    setIsRefreshing(false);
  };

  const handleJoinGroup = async () => {
    const code = joinCode.trim().toUpperCase();
    if (!code) {
      Alert.alert('Code Required', 'Please enter a 6-character group join code.');
      return;
    }
    if (!user) return;

    setIsJoiningGroup(true);
    try {
      const userPhoto =
        resolveProfilePicture(user).displayUrl || user.imageUrl || user.photoURL || user.googlePhotoUrl;
      const group = await joinGroup(code, user.uid, user.name, userPhoto || undefined);
      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
      setIsJoinModalVisible(false);
      setJoinCode('');
      Alert.alert('Welcome!', `You have successfully joined "${group.name}".`);
      navigation.navigate('GroupDetails', {
        groupId: group.id,
        groupName: group.name,
      });
    } catch (error: any) {
      Alert.alert(
        'Unable to Join',
        error.message || 'No group found with that code. Please verify and try again.'
      );
    } finally {
      setIsJoiningGroup(false);
    }
  };

  // Aggregated totals across all groups, strictly grouped by currency
  const { totalOwed, totalOwes, overallCurrencyBalances } = useMemo(() => {
    const byCurr = new Map<string, { owed: number; owes: number }>();
    Object.values(groupSettlements).forEach((s) => {
      Object.entries(s.currencyTotals || {}).forEach(([curr, vals]) => {
        const prev = byCurr.get(curr) || { owed: 0, owes: 0 };
        prev.owed += vals.owed;
        prev.owes += vals.owes;
        byCurr.set(curr, prev);
      });
    });

    const summaries: CurrencyBalanceSummary[] = Array.from(byCurr.entries()).map(
      ([currency, vals]) => ({
        currency,
        totalOwed: vals.owed,
        totalOwes: vals.owes,
      })
    );

    const primaryCurr = user?.currency || summaries[0]?.currency || 'INR';
    const primary = summaries.find((c) => c.currency === primaryCurr) || summaries[0];
    return {
      totalOwed: primary?.totalOwed || 0,
      totalOwes: primary?.totalOwes || 0,
      overallCurrencyBalances: summaries,
    };
  }, [groupSettlements, user?.currency]);

  // Toggle for viewing settled (hidden) groups
  const [showHiddenSettled, setShowHiddenSettled] = useState(false);

  // Partition & order groups (most recent activity/transaction first)
  const { orderedGroups, unsettledGroups, settledGroups, visibleGroups } = useMemo(
    () =>
      partitionHomeGroups(groups, groupSettlements, {
        searchQuery,
        showHiddenSettled,
      }),
    [groups, groupSettlements, searchQuery, showHiddenSettled]
  );

  // Automatically reset toggle when no settled groups remain
  useEffect(() => {
    if (settledGroups.length === 0 && showHiddenSettled) {
      setShowHiddenSettled(false);
    }
  }, [settledGroups.length, showHiddenSettled]);

  const handleAddExpenseClick = () => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    if (groups.length === 0) {
      navigation.navigate('CreateGroup');
    } else if (groups.length === 1) {
      navigation.navigate('AddExpense', { groupId: groups[0].id });
    } else {
      setSelectGroupModalVisible(true);
    }
  };

  const renderHeader = () => {
    return (
      <View style={styles.headerComponentContainer}>
        {/* Balance Card (shown when groups exist or when balances are non-zero) */}
        {groups.length > 0 && (
          <BalanceCard
            totalOwed={totalOwed}
            totalOwes={totalOwes}
            currency={overallCurrencyBalances[0]?.currency || user?.currency}
            currencyBalances={overallCurrencyBalances}
          />
        )}

        {/* Quick Actions Bar */}
        <QuickActions
          onCreateGroup={() => navigation.navigate('CreateGroup')}
          onJoinGroup={() => setIsJoinModalVisible(true)}
        />

        {/* Recent Activity Feed (Personal + Group expenses) */}
        <ActivityFeed
          expenses={recentExpenses}
          currentUserId={user?.uid}
          onExpensePress={(item) => {
            if (item.groupId) {
              const targetGroup = groups.find((g) => g.id === item.groupId);
              navigation.navigate('GroupDetails', {
                groupId: item.groupId,
                groupName: item.groupName || targetGroup?.name || 'Group',
                initialGroup: targetGroup,
                initialExpenseId: item.id,
              });
            }
          }}
          onViewAllPress={() => navigation.navigate('Activity')}
        />

        {/* Section title for Groups */}
        {visibleGroups.length > 0 && (
          <View style={styles.groupsSectionHeader}>
            <Text style={[styles.groupsSectionTitle, { color: colors.textPrimary }]}>
              Your Groups
            </Text>
            <Text style={[styles.groupsCountBadge, { color: colors.textMuted }]}>
              {visibleGroups.length}
            </Text>
          </View>
        )}
      </View>
    );
  };

  const isAllSettledUp = useMemo(() => {
    const currenciesClear = overallCurrencyBalances.every(
      (c) => c.totalOwed <= 0.01 && c.totalOwes <= 0.01
    );
    const groupsClear = Object.values(groupSettlements).every((s) => s.isSettled);
    return currenciesClear && groupsClear;
  }, [overallCurrencyBalances, groupSettlements]);

  const renderFooter = () => (
    <View style={styles.footerContainer}>
      {/* Option to view / hide settled groups */}
      {settledGroups.length > 0 && !searchQuery.trim() && (
        <TouchableOpacity
          style={styles.viewHiddenGroupsBtn}
          onPress={() => {
            if (Platform.OS !== 'web') {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            }
            setShowHiddenSettled(!showHiddenSettled);
          }}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={
            showHiddenSettled
              ? 'Hide settled groups'
              : `View hidden groups (${settledGroups.length})`
          }
        >
          {showHiddenSettled ? (
            <>
              <EyeOff size={16} color={colors.textSecondary} style={{ marginRight: 6 }} />
              <Text style={styles.viewHiddenGroupsText}>Hide settled groups</Text>
              <ChevronUp size={16} color={colors.textSecondary} style={{ marginLeft: 4 }} />
            </>
          ) : (
            <>
              <Eye size={16} color={colors.textSecondary} style={{ marginRight: 6 }} />
              <Text style={styles.viewHiddenGroupsText}>
                View hidden groups ({settledGroups.length})
              </Text>
              <ChevronDown size={16} color={colors.textSecondary} style={{ marginLeft: 4 }} />
            </>
          )}
        </TouchableOpacity>
      )}

      {/* Show celebratory illustration when all settled up and settled groups are expanded */}
      {isAllSettledUp && showHiddenSettled && (
        <View style={styles.settledIllustrationContainer}>
          <Image
            source={require('../../assets/settled-illustration.png')}
            style={styles.settledIllustrationImage}
            resizeMode="contain"
          />
          <Text style={styles.settledIllustrationTitle}>You're all settled up!</Text>
          <Text style={styles.settledIllustrationSubtitle}>
            No outstanding balances across your groups.
          </Text>
        </View>
      )}

      <TouchableOpacity
        style={styles.createGroupFooterBtn}
        onPress={() => navigation.navigate('CreateGroup')}
        activeOpacity={0.7}
      >
        <UserPlus size={18} color={colors.primary} strokeWidth={2.2} style={{ marginRight: 8 }} />
        <Text style={styles.createGroupFooterText}>Start a new group</Text>
      </TouchableOpacity>
    </View>
  );

  const renderEmptyState = () => {
    // 1. Search active with no matching groups (must come before settled check)
    if (searchQuery.trim().length > 0) {
      return (
        <View style={styles.settledAllHiddenContainer}>
          <View
            style={[
              styles.emptyIllustrationCircle,
              {
                backgroundColor: isDark ? 'rgba(107, 114, 128, 0.14)' : colors.surfaceSecondary,
                borderColor: colors.border,
              },
            ]}
          >
            <Search size={42} color={colors.textMuted} strokeWidth={1.8} />
          </View>
          <Text style={styles.settledIllustrationTitle}>No matching groups</Text>
          <Text style={styles.settledIllustrationSubtitle}>
            No groups matched "{searchQuery.trim()}".
          </Text>
          <TouchableOpacity
            style={[styles.createGroupFooterBtn, { marginTop: 16 }]}
            onPress={() => setSearchQuery('')}
            activeOpacity={0.75}
          >
            <Text style={styles.createGroupFooterText}>Clear search</Text>
          </TouchableOpacity>
        </View>
      );
    }

    // 2. User has groups, and all of them are settled & hidden:
    if (groups.length > 0 && settledGroups.length > 0) {
      return (
        <View style={styles.settledAllHiddenContainer}>
          <Image
            source={require('../../assets/settled-illustration.png')}
            style={styles.settledIllustrationImage}
            resizeMode="contain"
          />
          <Text style={styles.settledIllustrationTitle}>You're all settled up!</Text>
          <Text style={styles.settledIllustrationSubtitle}>
            All your groups are settled up. Hidden to keep things easy to navigate.
          </Text>

          <TouchableOpacity
            style={styles.viewHiddenGroupsPrimaryBtn}
            onPress={() => {
              if (Platform.OS !== 'web') {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              }
              setShowHiddenSettled(true);
            }}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={`View hidden groups (${settledGroups.length})`}
          >
            <Eye size={16} color={colors.primary} style={{ marginRight: 6 }} />
            <Text style={styles.viewHiddenGroupsPrimaryText}>
              View hidden groups ({settledGroups.length})
            </Text>
            <ChevronDown size={16} color={colors.primary} style={{ marginLeft: 4 }} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.createGroupFooterBtn, { marginTop: 14 }]}
            onPress={() => navigation.navigate('CreateGroup')}
            activeOpacity={0.7}
          >
            <UserPlus size={18} color={colors.primary} strokeWidth={2.2} style={{ marginRight: 8 }} />
            <Text style={styles.createGroupFooterText}>Start a new group</Text>
          </TouchableOpacity>
        </View>
      );
    }

    const firstName = user?.name ? user.name.trim().split(' ')[0] : '';
    return (
      <View style={styles.emptyContainer}>
        <View
          style={[
            styles.emptyIllustrationCircle,
            {
              backgroundColor: isDark ? 'rgba(5, 150, 105, 0.15)' : colors.brandAccentLight,
              borderColor: isDark ? 'rgba(5, 150, 105, 0.25)' : colors.surfaceVariant,
            },
          ]}
        >
          <Users size={56} color={colors.primary} strokeWidth={1.8} />
        </View>

        <Text style={[styles.emptyWelcomeTitle, { color: colors.textPrimary }]}>
          Welcome to Splitwiser{firstName ? `, ${firstName}` : ''}!
        </Text>

        <Text style={[styles.emptyDescription, { color: colors.textSecondary }]}>
          Create a group to split expenses with friends, family, and roommates, or join an existing group with a code.
        </Text>

        <TouchableOpacity
          style={[
            styles.startGroupPillBtn,
            {
              backgroundColor: colors.surface,
              borderColor: colors.primary,
            },
          ]}
          onPress={() => {
            if (Platform.OS !== 'web') {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            }
            navigation.navigate('CreateGroup');
          }}
          activeOpacity={0.75}
        >
          <UserPlus size={18} color={colors.primary} strokeWidth={2.4} style={{ marginRight: 8 }} />
          <Text style={[styles.startGroupPillText, { color: colors.primary }]}>Start a new group</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.joinGroupTextBtn}
          onPress={() => setIsJoinModalVisible(true)}
          activeOpacity={0.7}
        >
          <Hash size={14} color={colors.textSecondary} style={{ marginRight: 4 }} />
          <Text style={[styles.joinGroupBtnText, { color: colors.textSecondary }]}>
            Have a code? Join group
          </Text>
        </TouchableOpacity>
      </View>
    );
  };

  const groupKeyExtractor = useCallback((item: Group) => item.id, []);

  const handleOpenGroup = useCallback(
    (group: Group) => {
      navigation.navigate('GroupDetails', {
        groupId: group.id,
        groupName: group.name,
        initialGroup: group,
      });
    },
    [navigation]
  );

  const renderGroupItem = useCallback(
    ({ item }: { item: Group }) => {
      const status = groupSettlements[item.id];
      return (
        <GroupCard
          group={item}
          netBalance={status?.netBalance ?? 0}
          balanceCurrency={status?.balanceCurrency}
          isSettled={status?.isSettled ?? true}
          subBalances={status?.subBalances ?? []}
          budgetSummary={status?.budgetSummary ?? null}
          onPressGroup={handleOpenGroup}
        />
      );
    },
    [groupSettlements, handleOpenGroup]
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <AppHeader
        title="Groups"
        showNotificationBell
        unreadCount={unreadCount}
        onNotificationPress={() => navigation.navigate('NotificationCenter')}
        rightAction={
          <View style={styles.headerActions}>
            <TouchableOpacity
              onPress={() => {
                if (Platform.OS !== 'web') {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                }
                setIsSearchActive(!isSearchActive);
                if (isSearchActive) setSearchQuery('');
              }}
              style={styles.headerIconBtn}
              accessibilityLabel="Search groups"
              accessibilityRole="button"
            >
              {isSearchActive ? (
                <X size={20} color={colors.textPrimary} strokeWidth={2} />
              ) : (
                <Search size={20} color={colors.textPrimary} strokeWidth={2} />
              )}
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => setIsJoinModalVisible(true)}
              style={styles.headerIconBtn}
              accessibilityLabel="Join group with code"
              accessibilityRole="button"
            >
              <Hash size={20} color={colors.textPrimary} strokeWidth={2} />
            </TouchableOpacity>
          </View>
        }
      />

      {/* Offline / Pending Sync Status Banner */}
      <OfflineSyncBanner />

      {/* Search Bar */}
      {isSearchActive && (
        <View style={[styles.searchBarContainer, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
          <Search size={16} color={colors.textMuted} style={{ marginRight: 8 }} />
          <TextInput
            style={[styles.searchInput, { color: colors.textPrimary }]}
            placeholder="Search groups..."
            placeholderTextColor={colors.textMuted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            autoFocus
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity
              onPress={() => setSearchQuery('')}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <X size={16} color={colors.textMuted} />
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Main Content */}
      {isLoading && groups.length === 0 ? (
        <HomeScreenSkeleton />
      ) : (
        <FlatList
          data={visibleGroups}
          keyExtractor={groupKeyExtractor}
          initialNumToRender={10}
          maxToRenderPerBatch={10}
          windowSize={7}
          removeClippedSubviews={Platform.OS === 'android'}
          ListHeaderComponent={renderHeader}
          ListFooterComponent={visibleGroups.length > 0 ? renderFooter : undefined}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: 90 },
          ]}
          renderItem={renderGroupItem}
          ListEmptyComponent={isLoading ? undefined : renderEmptyState}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={onRefresh}
              colors={[colors.primary]}
              tintColor={colors.primary}
            />
          }
        />
      )}

      {/* Floating Add Expense Pill (Splitwise Style) */}
      {groups.length > 0 && (
        <TouchableOpacity
          style={styles.addExpensePill}
          onPress={handleAddExpenseClick}
          activeOpacity={0.88}
          accessibilityRole="button"
          accessibilityLabel="Add an expense"
        >
          <Receipt size={17} color="#FFFFFF" strokeWidth={2.4} style={{ marginRight: 6 }} />
          <Text style={styles.addExpensePillText}>Add expense</Text>
        </TouchableOpacity>
      )}

      {/* Quick Group Select Modal for FAB */}
      <Modal
        visible={selectGroupModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectGroupModalVisible(false)}
      >
        <TouchableOpacity
          style={styles.modalBackdrop}
          activeOpacity={1}
          onPress={() => setSelectGroupModalVisible(false)}
        >
          <View style={styles.selectGroupDialog}>
            <Text style={styles.selectGroupTitle}>Choose a group</Text>
            {orderedGroups.map((g) => (
              <TouchableOpacity
                key={g.id}
                style={styles.selectGroupItem}
                onPress={() => {
                  setSelectGroupModalVisible(false);
                  navigation.navigate('AddExpense', { groupId: g.id });
                }}
              >
                <Users size={18} color="#059669" style={{ marginRight: 12 }} />
                <Text style={styles.selectGroupName}>{g.name}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Join Group Modal */}
      <Modal
        visible={isJoinModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setIsJoinModalVisible(false);
          setJoinCode('');
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalBackdrop}
        >
          <View style={[styles.modalDialog, { backgroundColor: colors.surface }]}>
            <View style={styles.modalHeaderRow}>
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Join a Group</Text>
              <TouchableOpacity
                onPress={() => {
                  setIsJoinModalVisible(false);
                  setJoinCode('');
                }}
                style={styles.modalCloseBtn}
                accessibilityRole="button"
                accessibilityLabel="Close"
              >
                <X size={18} color={colors.textSecondary} strokeWidth={2} />
              </TouchableOpacity>
            </View>

            <Text style={[styles.modalSubtitle, { color: colors.textSecondary }]}>
              Enter the 6-character code shared by the group creator.
            </Text>

            <TextInput
              style={[
                styles.modalInput,
                {
                  fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
                  letterSpacing: 4,
                  fontSize: 20,
                  fontWeight: '700',
                  textAlign: 'center',
                  color: colors.textPrimary,
                  borderBottomColor: joinCode.trim().length >= 6 ? colors.primary : colors.border,
                },
              ]}
              placeholder="e.g. 7X8K2M"
              placeholderTextColor={colors.textMuted}
              value={joinCode}
              onChangeText={(text) => setJoinCode(text.toUpperCase())}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={8}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={handleJoinGroup}
              accessibilityLabel="Group join code input"
            />

            <View style={styles.modalActionsRow}>
              <TouchableOpacity
                style={[styles.modalCancelBtn, { borderColor: colors.border }]}
                onPress={() => {
                  setIsJoinModalVisible(false);
                  setJoinCode('');
                }}
                disabled={isJoiningGroup}
                accessibilityRole="button"
                accessibilityLabel="Cancel"
              >
                <Text style={[styles.modalCancelText, { color: colors.textPrimary }]}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.modalSubmitBtn,
                  {
                    backgroundColor:
                      joinCode.trim().length >= 4 ? '#059669' : '#E8E8E8',
                  },
                ]}
                onPress={handleJoinGroup}
                disabled={isJoiningGroup || joinCode.trim().length < 4}
                accessibilityRole="button"
              >
                {isJoiningGroup ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={[
                    styles.modalSubmitText,
                    { color: joinCode.trim().length >= 4 ? '#FFFFFF' : '#9E9E9E' },
                  ]}>
                    Join Group
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
};

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    headerIconBtn: {
      width: 36,
      height: 36,
      alignItems: 'center',
      justifyContent: 'center',
    },
    searchBarContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.surface,
      paddingHorizontal: 16,
      height: 44,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    searchInput: {
      flex: 1,
      fontSize: 15,
      color: colors.textPrimary,
      paddingVertical: 0,
    },
    loaderContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },
    headerComponentContainer: {
      paddingBottom: 4,
    },
    groupsSectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 6,
    },
    groupsSectionTitle: {
      fontSize: 16,
      lineHeight: 22,
      fontWeight: '700',
      letterSpacing: -0.2,
    },
    groupsCountBadge: {
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '600',
    },
    listContent: {
      paddingBottom: 32,
    },
    footerContainer: {
      paddingVertical: 16,
      alignItems: 'center',
    },
    settledIllustrationContainer: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 24,
      paddingTop: 8,
      paddingBottom: 20,
    },
    settledIllustrationImage: {
      width: 230,
      height: 208,
      marginBottom: 10,
    },
    settledIllustrationTitle: {
      fontSize: 17,
      fontWeight: '700',
      color: colors.textPrimary,
      marginBottom: 4,
      textAlign: 'center',
    },
    settledIllustrationSubtitle: {
      fontSize: 13,
      color: colors.textMuted,
      textAlign: 'center',
      lineHeight: 18,
      maxWidth: 280,
    },
    settledAllHiddenContainer: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 24,
      paddingTop: 32,
      paddingBottom: 40,
    },
    viewHiddenGroupsBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 10,
      paddingHorizontal: 16,
      borderRadius: 20,
      backgroundColor: isDark ? colors.surfaceSecondary : '#FFFFFF',
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: 16,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.04,
      shadowRadius: 2,
      elevation: 1,
    },
    viewHiddenGroupsText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    viewHiddenGroupsPrimaryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 11,
      paddingHorizontal: 20,
      borderRadius: 22,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.15)' : '#ECFDF5',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(5, 150, 105, 0.3)' : '#A7F3D0',
      marginTop: 14,
      marginBottom: 6,
    },
    viewHiddenGroupsPrimaryText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.primary,
    },
    createGroupFooterBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 10,
      paddingHorizontal: 20,
      borderRadius: 22,
      borderWidth: 1.5,
      borderColor: colors.primary,
      backgroundColor: 'transparent',
    },
    createGroupFooterText: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.primary,
    },
    // Floating Add Expense Pill
    addExpensePill: {
      position: 'absolute',
      right: 16,
      bottom: 16,
      height: 46,
      paddingHorizontal: 18,
      borderRadius: 23,
      backgroundColor: colors.primary,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      elevation: 4,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.25,
      shadowRadius: 4,
    },
    addExpensePillText: {
      color: '#FFFFFF',
      fontSize: 14,
      lineHeight: 18,
      fontWeight: '700',
    },
    // Group select modal
    selectGroupDialog: {
      width: '100%',
      maxWidth: 320,
      backgroundColor: colors.surface,
      borderRadius: 14,
      paddingVertical: 16,
      paddingHorizontal: 16,
    },
    selectGroupTitle: {
      fontSize: 16,
      lineHeight: 22,
      fontWeight: '700',
      color: colors.textPrimary,
      marginBottom: 12,
    },
    selectGroupItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    selectGroupName: {
      fontSize: 15,
      lineHeight: 20,
      fontWeight: '500',
      color: colors.textPrimary,
    },
    // Modal styles
    modalBackdrop: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: 'rgba(0, 0, 0, 0.5)',
      padding: 24,
    },
    modalDialog: {
      width: '100%',
      maxWidth: 400,
      backgroundColor: colors.surface,
      borderRadius: 16,
      padding: 24,
    },
    modalHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 4,
    },
    modalTitle: {
      fontSize: 18,
      lineHeight: 24,
      fontWeight: '700',
      color: colors.textPrimary,
      flex: 1,
    },
    modalSubtitle: {
      fontSize: 14,
      color: colors.textMuted,
      marginBottom: 16,
      lineHeight: 20,
    },
    // Splitwise Empty State
    emptyContainer: {
      paddingHorizontal: 24,
      paddingTop: 32,
      paddingBottom: 40,
      alignItems: 'center',
    },
    emptyWelcomeTitle: {
      fontSize: 22,
      lineHeight: 28,
      fontWeight: '700',
      color: colors.textPrimary,
      textAlign: 'center',
      marginBottom: 16,
    },
    emptyIllustrationCircle: {
      width: 120,
      height: 120,
      borderRadius: 60,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.15)' : colors.brandAccentLight,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 20,
      borderWidth: 4,
      borderColor: isDark ? 'rgba(5, 150, 105, 0.25)' : colors.surfaceVariant,
    },
    emptyDescription: {
      fontSize: 14,
      color: colors.textSecondary,
      textAlign: 'center',
      lineHeight: 20,
      paddingHorizontal: 16,
      marginBottom: 24,
    },
    startGroupPillBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1.5,
      borderColor: colors.primary,
      backgroundColor: isDark ? colors.surfaceSecondary : '#FFFFFF',
      paddingVertical: 12,
      paddingHorizontal: 28,
      borderRadius: 24,
      shadowColor: colors.primary,
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.1,
      shadowRadius: 4,
      elevation: 2,
      marginBottom: 20,
    },
    startGroupPillText: {
      fontSize: 15,
      lineHeight: 20,
      fontWeight: '700',
      color: colors.primary,
    },
    joinGroupTextBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 8,
      paddingHorizontal: 12,
    },
    joinGroupBtnText: {
      fontSize: 14,
      color: colors.textMuted,
      fontWeight: '500',
    },
    modalCloseBtn: {
      width: 32,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
    },
    modalInput: {
      borderBottomWidth: 2,
      borderBottomColor: colors.border,
      paddingVertical: 12,
      fontSize: 16,
      color: colors.textPrimary,
      marginBottom: 20,
    },
    modalActionsRow: {
      flexDirection: 'row',
      gap: 12,
    },
    modalCancelBtn: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 14,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: isDark ? colors.surfaceSecondary : 'transparent',
    },
    modalCancelText: {
      fontWeight: '600',
      fontSize: 15,
      color: colors.textPrimary,
    },
    modalSubmitBtn: {
      flex: 1.4,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 14,
      borderRadius: 10,
    },
    modalSubmitText: {
      fontWeight: '700',
      fontSize: 15,
    },
  });

export default HomeScreen;
