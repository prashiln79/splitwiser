import React, { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import {
  Alert,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ActivityIndicator,
  Share,
  Platform,
  Modal,
  ScrollView,
  useWindowDimensions,
  NativeSyntheticEvent,
  NativeScrollEvent,
  Animated,
  BackHandler,
} from 'react-native';
import {
  Plus,
  UserPlus,
  Settings,
  Handshake,
  CheckCircle2,
  Receipt,
  X,
  ArrowLeft,
  Sparkles,
  Calendar,
  ChevronDown,
  ChevronUp,
  TrendingUp,
  Scale,
  Users,
  ArrowRight,
  Wallet,
  Check,
  Gem,
  RefreshCw,
  Share2,
  Search,
  Pencil,
  Trash2,
} from 'lucide-react-native';
import { shareService } from '../services/shareService';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { getGroupById, getGroupMembers } from '../services/groups';
import { getLocalGroupById, getLocalGroupMembers, upsertRemoteGroups, upsertRemoteMembers } from '../repositories/groupRepository';
import { getGroupExpensesLocal } from '../repositories/expenseRepository';
import { getGroupSettlementsLocal, deleteSettlementLocal } from '../repositories/settlementRepository';
import { syncService } from '../sync/syncService';
import { syncQueue } from '../sync/syncQueue';
import { networkMonitor } from '../sync/networkMonitor';
import {
  countKnownGroupParticipants,
  hasConfirmedMultiMemberGroup,
  shouldShowOnlyMemberPrompt,
} from '../utils/groupMemberGuard';
import {
  getOptimizedSettlements,
  calculateGroupSettlementsByCurrency,
  computeNetBalancesByCurrency,
  getUserCurrencyBalances,
  getCurrencyMinUnit,
  parseExpensePayers,
} from '../utils/balanceCalculator';
import { filterGroupExpenses } from '../utils/expenseSearch';
import { getGroupConversionsLocal } from '../repositories/conversionRepository';
import { getGroupBudgetLocal } from '../repositories/budgetRepository';
import {
  calculateGroupBudgetStatus,
  isBudgetAboutToBreach,
} from '../utils/budgetCalculator';
import { GroupBudgetPanel } from '../components/budget/GroupBudgetPanel';
import { CurrencyConversionModal } from '../components/currency/CurrencyConversionModal';
import { useAuth } from '../context/AuthContext';
import { useAppTheme, ThemeColors } from '../theme';
import { resolveProfilePicture } from '../utils/profilePhotoHelper';
import { MemberAvatar } from '../components/common/MemberAvatar';
import { ExpenseListItem } from '../components/common/ExpenseListItem';
import { ExpenseDetailModal } from '../components/expense/ExpenseDetailModal';
import { GroupDetailsSkeleton } from '../components/common/Skeleton';
import { HierarchicalCategoryBreakdown } from '../components/common/HierarchicalCategoryBreakdown';
import {
  buildGroupCategoryBreakdown,
  GroupCategorySummary,
  isSettlementOrTransferExpense,
} from '../services/categoryDetector';
import {
  computeGroupMonthlyTrends,
  computeMemberChartSpending,
  computeUserChartFairShare,
  filterExpensesByChartTimeframe,
  GroupChartTimeframe,
} from '../utils/groupChartCalculator';
import { MonthlyTrendsChart, MonthTrendItem } from '../components/common/MonthlyTrendsChart';
import {
  computeGroupMemberTotalsByCurrency,
  computeGroupTotalsSummary,
  resolveGroupActiveCurrencies,
} from '../utils/groupTotalsCalculator';
import {
  GroupCoverHeader,
  GroupTopBar,
  GroupPillTabs,
  COVER_SCROLL_DISTANCE,
  TABS,
  PERSONAL_TABS,
  TabKey,
} from '../components/common/GroupCoverHeader';
import { GroupCoverPhotoModal } from '../components/common/GroupCoverPhotoModal';
import { SettleUpModal } from '../components/common/SettleUpModal';
import { EmptyState } from '../components/common/EmptyState';
import { ConfirmationDialog } from '../components/common/ConfirmationDialog';
import {
  Expense,
  Group,
  GroupBudget,
  GroupMember,
  OptimizedSettlement,
  Settlement,
  CurrencyConversionRecord,
} from '../types';
import {
  formatCurrency,
  normalizeCurrencyCode,
  getCurrencySymbol,
  getCurrencyName,
} from '../utils/currency';
import { useIsFocused } from '@react-navigation/native';

const EMPTY_EXPENSE_LIST: any[] = [];

export const GroupDetailsScreen = ({ route, navigation }: any) => {
  const { groupId, groupName: initialGroupName, initialGroup, initialExpenseId, highlightExpenseId } = route?.params || {};
  const targetInitialExpenseId = initialExpenseId || highlightExpenseId;
  const consumedInitialExpenseRef = useRef<string | null>(null);
  const { user } = useAuth();
  const { colors, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const { width: screenWidth } = useWindowDimensions();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);

  const mainListRef = useRef<FlatList<any>>(null);
  const currentScrollYRef = useRef<number>(0);
  const sharedPillScrollXRef = useRef<number>(0);
  const scrollY = useRef(new Animated.Value(0)).current;
  const useNativeDriver = false;
  const [activeTabIndex, setActiveTabIndex] = useState<number>(0);
  const [showSettledExpenses, setShowSettledExpenses] = useState<boolean>(false);
  const [chartTimeframe, setChartTimeframe] = useState<GroupChartTimeframe>('1M');
  const [selectedChartCurrency, setSelectedChartCurrency] = useState<string | null>(null);
  const [selectedChartCategory, setSelectedChartCategory] = useState<string | null>(null);
  const [isStickyActive, setIsStickyActive] = useState<boolean>(false);
  const [isStickyPreSynced, setIsStickyPreSynced] = useState<boolean>(false);

  useEffect(() => {
    const listenerId = scrollY.addListener(({ value }) => {
      currentScrollYRef.current = value;
      const shouldBeSticky = value >= COVER_SCROLL_DISTANCE;
      const shouldPreSync = value >= COVER_SCROLL_DISTANCE - 24;
      setIsStickyActive((prev) => (prev !== shouldBeSticky ? shouldBeSticky : prev));
      setIsStickyPreSynced((prev) => (prev !== shouldPreSync ? shouldPreSync : prev));
    });
    return () => {
      scrollY.removeListener(listenerId);
    };
  }, [scrollY]);

  const stickyTabsOpacity = scrollY.interpolate({
    inputRange: [COVER_SCROLL_DISTANCE - 15, COVER_SCROLL_DISTANCE],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  const [group, setGroup] = useState<Group | null>(initialGroup || null);
  const isPersonal = useMemo(() => Boolean(group?.type === 'personal' || group?.isPersonal), [group]);
  const isChartsTabActive = isPersonal ? activeTabIndex === 2 : activeTabIndex === 4;
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [recordedSettlements, setRecordedSettlements] = useState<Settlement[]>([]);
  const [recordedConversions, setRecordedConversions] = useState<CurrencyConversionRecord[]>([]);
  const [groupBudget, setGroupBudget] = useState<GroupBudget | null>(null);
  const [budgetSetupVisible, setBudgetSetupVisible] = useState(false);
  const [conversionModalVisible, setConversionModalVisible] = useState(false);
  const [settleCurrency, setSettleCurrency] = useState<string>('INR');
  const [settlements, setSettlements] = useState<OptimizedSettlement[]>([]);
  const [editingSettlement, setEditingSettlement] = useState<Settlement | null>(null);
  const [settlementToDelete, setSettlementToDelete] = useState<Settlement | null>(null);
  const [isDeletingSettlement, setIsDeletingSettlement] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [settleModalVisible, setSettleModalVisible] = useState(false);
  const [settlePrefill, setSettlePrefill] = useState<{
    fromUserId?: string;
    toUserId?: string;
    amount?: number;
    currency?: string;
  }>({});
  const [onlyMemberPromptVisible, setOnlyMemberPromptVisible] = useState(false);
  const [coverModalVisible, setCoverModalVisible] = useState(false);
  const [isSearchActive, setIsSearchActive] = useState(false);
  const [expenseSearchQuery, setExpenseSearchQuery] = useState('');

  // Expense details modal state (comments, receipt viewer & trend details live inside ExpenseDetailModal)
  const [selectedExpense, setSelectedExpense] = useState<Expense | null>(null);

  const groupCurrency = group?.currency || user?.currency || 'INR';
  const formatAmount = useCallback(
    (amt: number, curr?: string) => formatCurrency(amt, curr || groupCurrency),
    [groupCurrency]
  );

  // Coalesce local/remote reloads, track fresh hydration refs & skip redundant updates
  const isLoadingLocalRef = useRef(false);
  const pendingLocalReloadRef = useRef(false);
  const localLoadPromiseRef = useRef<Promise<void> | null>(null);
  const remoteFetchPromiseRef = useRef<Promise<void> | null>(null);
  const isLocalDataLoadedRef = useRef(false);
  const isRemoteMembersLoadedRef = useRef(false);
  const latestGroupRef = useRef<Group | null>(initialGroup || null);
  const latestMembersRef = useRef<GroupMember[]>([]);
  const latestExpensesRef = useRef<Expense[]>([]);
  const latestSettlementsRef = useRef<Settlement[]>([]);
  const latestConversionsRef = useRef<CurrencyConversionRecord[]>([]);
  const hasMountedFocusRef = useRef(false);
  const lastQueueCountRef = useRef<number | null>(null);
  const dataSigRef = useRef({
    group: '',
    members: '',
    expenses: '',
    settlements: '',
    conversions: '',
    budget: '',
  });

  useEffect(() => {
    latestGroupRef.current = group;
  }, [group]);

  useEffect(() => {
    latestMembersRef.current = members;
  }, [members]);

  useEffect(() => {
    latestExpensesRef.current = expenses;
  }, [expenses]);

  useEffect(() => {
    latestSettlementsRef.current = recordedSettlements;
  }, [recordedSettlements]);

  useEffect(() => {
    latestConversionsRef.current = recordedConversions;
  }, [recordedConversions]);

  // Load from local SQLite immediately
  const loadLocalData = useCallback(async () => {
    if (isLoadingLocalRef.current) {
      pendingLocalReloadRef.current = true;
      return localLoadPromiseRef.current || Promise.resolve();
    }
    isLoadingLocalRef.current = true;
    const task = (async () => {
      try {
        const [localG, localM, localExp, localSet, localConv, localBudget] = await Promise.all([
          getLocalGroupById(groupId),
          getLocalGroupMembers(groupId),
          getGroupExpensesLocal(groupId),
          getGroupSettlementsLocal(groupId),
          getGroupConversionsLocal(groupId),
          getGroupBudgetLocal(groupId).catch(() => null),
        ]);

        const budgetSig = localBudget
          ? `${localBudget.id}:${localBudget.amount}:${localBudget.updatedAt?.getTime?.() || 0}:${localBudget.categoryBudgets?.length || 0}`
          : 'null';
        if (budgetSig !== dataSigRef.current.budget) {
          dataSigRef.current.budget = budgetSig;
          setGroupBudget(localBudget);
        }

        if (localG) {
          latestGroupRef.current = localG;
          const groupSig = `${localG.id}:${localG.name}:${localG.type || ''}:${localG.currency}:${localG.updatedAt?.getTime?.() || 0}:${localG.coverPhoto?.imageUrl || localG.bannerUrl || ''}:${localG.settings?.simplifyDebts ?? true}:${localG.settings?.categoryProfile?.updatedAt || 0}`;
          if (groupSig !== dataSigRef.current.group) {
            dataSigRef.current.group = groupSig;
            setGroup(localG);
          }
        }

        if (localM && localM.length > 0) {
          const currentUserPhoto = user
            ? resolveProfilePicture(user).displayUrl || user.imageUrl || user.photoURL || user.googlePhotoUrl
            : null;
          const normalized = user?.uid
            ? localM.map((m) =>
                m.userId === user.uid
                  ? {
                      ...m,
                      userName: user.name || m.userName,
                      imageUrl: currentUserPhoto || m.imageUrl,
                    }
                  : m
              )
            : localM;
          latestMembersRef.current = normalized;
          const memberSig = normalized
            .map((m) => `${m.userId}:${m.userName}:${m.role}:${m.imageUrl || ''}`)
            .join('|');
          if (memberSig !== dataSigRef.current.members) {
            dataSigRef.current.members = memberSig;
            setMembers(normalized);
          }
        }

        if (localExp) {
          latestExpensesRef.current = localExp;
          let expSig = `${localExp.length}:`;
          for (let i = 0; i < localExp.length; i++) {
            const e = localExp[i];
            const u = e.updatedAt ? new Date(e.updatedAt).getTime() : 0;
            expSig += `${e.id}@${u}:${e.amount}:${e.syncStatus || ''};`;
          }
          if (expSig !== dataSigRef.current.expenses) {
            dataSigRef.current.expenses = expSig;
            setExpenses(localExp);
          }
          setSelectedExpense((prev) => {
            if (!prev) return null;
            const updated = localExp.find((e) => e.id === prev.id);
            return updated || prev;
          });
          if (targetInitialExpenseId && consumedInitialExpenseRef.current !== targetInitialExpenseId) {
            const targetExp = localExp.find((e) => e.id === targetInitialExpenseId);
            if (targetExp) {
              consumedInitialExpenseRef.current = targetInitialExpenseId;
              setSelectedExpense(targetExp);
            }
          }
        }

        if (localSet) {
          latestSettlementsRef.current = localSet;
          const setSig = localSet
            .map((s) => `${s.id}:${s.amount}:${s.currency || ''}:${new Date(s.createdAt).getTime()}:${s.syncStatus || ''}`)
            .join('|');
          if (setSig !== dataSigRef.current.settlements) {
            dataSigRef.current.settlements = setSig;
            setRecordedSettlements(localSet);
          }
        }

        if (localConv) {
          latestConversionsRef.current = localConv;
          const convSig = localConv
            .map((c) => `${c.id}:${c.sourceAmountMinor}:${c.targetAmountMinor}`)
            .join('|');
          if (convSig !== dataSigRef.current.conversions) {
            dataSigRef.current.conversions = convSig;
            setRecordedConversions(localConv);
          }
        }

        isLocalDataLoadedRef.current = true;
        setIsLoading(false);
      } catch (e) {
        console.warn('[GroupDetails] local load failed:', e);
      } finally {
        isLoadingLocalRef.current = false;
        localLoadPromiseRef.current = null;
        if (pendingLocalReloadRef.current) {
          pendingLocalReloadRef.current = false;
          loadLocalData();
        }
      }
    })();

    localLoadPromiseRef.current = task;
    return task;
  }, [groupId, user, targetInitialExpenseId]);

  // Load group details & members from remote in background
  const fetchGroupData = useCallback(async () => {
    if (remoteFetchPromiseRef.current) {
      return remoteFetchPromiseRef.current;
    }

    const task = (async () => {
      try {
        const [g, m] = await Promise.all([
          getGroupById(groupId),
          getGroupMembers(groupId),
        ]);
        if (g) {
          latestGroupRef.current = g;
          setGroup(g);
          await upsertRemoteGroups([g]);
        }
        if (m && m.length > 0) {
          await upsertRemoteMembers(groupId, m);
          const currentUserPhoto = user
            ? resolveProfilePicture(user).displayUrl || user.imageUrl || user.photoURL || user.googlePhotoUrl
            : null;
          const normalized = user?.uid
            ? m.map((item) =>
                item.userId === user.uid
                  ? {
                      ...item,
                      userName: user.name || item.userName,
                      imageUrl: currentUserPhoto || item.imageUrl,
                    }
                  : item
              )
            : m;
          latestMembersRef.current = normalized;
          dataSigRef.current.members = normalized
            .map((item) => `${item.userId}:${item.userName}:${item.role}:${item.imageUrl || ''}`)
            .join('|');
          setMembers(normalized);
        }
        isRemoteMembersLoadedRef.current = true;
      } catch (e) {
        console.error('[GroupDetails] error loading group:', e);
      } finally {
        remoteFetchPromiseRef.current = null;
      }
    })();

    remoteFetchPromiseRef.current = task;
    return task;
  }, [groupId, user]);

  useEffect(() => {
    isLocalDataLoadedRef.current = false;
    isRemoteMembersLoadedRef.current = false;
    localLoadPromiseRef.current = null;
    remoteFetchPromiseRef.current = null;
    latestGroupRef.current = initialGroup || null;
    latestMembersRef.current = [];
    latestExpensesRef.current = [];
    latestSettlementsRef.current = [];
    latestConversionsRef.current = [];
    setChartTimeframe('1M');
    setSelectedChartCategory(null);
    dataSigRef.current = {
      group: '',
      members: '',
      expenses: '',
      settlements: '',
      conversions: '',
      budget: '',
    };
    loadLocalData();

    let timerId: ReturnType<typeof setTimeout> | null = null;
    const rafId = requestAnimationFrame(() => {
      timerId = setTimeout(() => {
        fetchGroupData();
      }, 0);
    });

    const unsubSync = syncService.subscribeToActiveGroup(groupId, () => {
      loadLocalData();
    });

    const unsubQueue = syncQueue.subscribe((pendingCount) => {
      if (lastQueueCountRef.current === null) {
        lastQueueCountRef.current = pendingCount;
        return;
      }
      if (pendingCount !== lastQueueCountRef.current) {
        lastQueueCountRef.current = pendingCount;
        loadLocalData();
      }
    });

    return () => {
      cancelAnimationFrame(rafId);
      if (timerId) clearTimeout(timerId);
      unsubSync();
      unsubQueue();
    };
  }, [groupId]);

  useEffect(() => {
    if (!hasMountedFocusRef.current) {
      hasMountedFocusRef.current = true;
      return;
    }
    if (isFocused) {
      loadLocalData();
    }
  }, [isFocused, loadLocalData]);

  useEffect(() => {
    if (members.length > 0) {
      const multiSettlementsMap = calculateGroupSettlementsByCurrency(
        expenses,
        members,
        recordedSettlements,
        group?.settings?.simplifyDebts ?? true,
        recordedConversions
      );
      const flattened = Array.from(multiSettlementsMap.values()).flat();
      setSettlements(flattened);
    }
  }, [expenses, members, recordedSettlements, group?.settings?.simplifyDebts, recordedConversions]);

  const onRefresh = async () => {
    setIsRefreshing(true);
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    await fetchGroupData();
    await loadLocalData();
    setIsRefreshing(false);
  };

  const handleShareCode = useCallback(async () => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    }
    if (!group?.joinCode) return;
    const message = shareService.buildGroupInviteMessage({
      groupName: group.name,
      joinCode: group.joinCode,
      memberCount: members.length,
      groupType: group.type,
    });
    await shareService.shareWithOptions({
      message,
      title: `Join ${group.name}`,
      dialogTitle: 'Share Group Invitation',
    });
  }, [group, members.length]);

  const handleEditExpense = useCallback(
    (exp: Expense) => {
      setSelectedExpense(null);
      navigation.navigate('AddExpense', {
        groupId,
        expenseToEdit: exp,
        initialGroup: group,
        initialMembers: members,
      });
    },
    [navigation, groupId, group, members]
  );

  const handleSelectExpense = useCallback((exp: Expense) => {
    setSelectedExpense(exp);
  }, []);

  const handleCloseExpenseDetail = useCallback(() => {
    setSelectedExpense(null);
  }, []);

  const handleShareSettlementRecord = async (rec: any) => {
    if (!group) return;
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    const fromName = rec.fromUserId === user?.uid ? 'You' : getMemberName(rec.fromUserId);
    const toName = rec.toUserId === user?.uid ? 'You' : getMemberName(rec.toUserId);

    const message = shareService.buildSettlementShareMessage({
      fromName,
      toName,
      amount: rec.amount,
      currency: rec.currency,
      date: rec.createdAt,
      note: rec.note,
    });

    await shareService.shareWithOptions({
      message,
      title: `Payment Receipt: ${fromName} to ${toName}`,
      dialogTitle: 'Share Payment Receipt',
    });
  };

  // Auto-dismiss single-member prompt if background sync finishes with >1 members
  useEffect(() => {
    if (
      onlyMemberPromptVisible &&
      (isPersonal ||
        hasConfirmedMultiMemberGroup(
          group,
          members,
          expenses,
          recordedSettlements,
          recordedConversions
        ))
    ) {
      setOnlyMemberPromptVisible(false);
    }
  }, [
    onlyMemberPromptVisible,
    isPersonal,
    group,
    members,
    expenses,
    recordedSettlements,
    recordedConversions,
  ]);

  const handleAddExpenseClick = async () => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }

    const navigateToAddExpense = (
      targetGroup: Group | null,
      targetMembers: GroupMember[]
    ) => {
      navigation.navigate('AddExpense', {
        groupId,
        initialGroup: targetGroup,
        initialMembers: targetMembers,
      });
    };

    const currentGroup = latestGroupRef.current || group;
    const currentMembers = latestMembersRef.current.length > 0 ? latestMembersRef.current : members;
    const currentIsPersonal = Boolean(
      currentGroup?.type === 'personal' || currentGroup?.isPersonal
    );

    if (
      currentIsPersonal ||
      hasConfirmedMultiMemberGroup(
        currentGroup,
        currentMembers,
        latestExpensesRef.current,
        latestSettlementsRef.current,
        latestConversionsRef.current
      )
    ) {
      navigateToAddExpense(currentGroup, currentMembers);
      return;
    }

    // Wait for initial local SQLite read before deciding group membership
    if (!isLocalDataLoadedRef.current) {
      await (localLoadPromiseRef.current || loadLocalData());
    }

    let nextGroup = latestGroupRef.current;
    let nextMembers = latestMembersRef.current;
    const nextIsPersonal = Boolean(
      nextGroup?.type === 'personal' || nextGroup?.isPersonal
    );
    if (
      nextIsPersonal ||
      hasConfirmedMultiMemberGroup(
        nextGroup,
        nextMembers,
        latestExpensesRef.current,
        latestSettlementsRef.current,
        latestConversionsRef.current
      )
    ) {
      navigateToAddExpense(nextGroup, nextMembers);
      return;
    }

    // If online and remote members have not synced yet, settle brief remote fetch
    // so a stale 1-member local cache does not falsely warn on fast app startup.
    const isOnline = networkMonitor.isCurrentlyOnline();
    if (isOnline && !isRemoteMembersLoadedRef.current) {
      await Promise.race([
        fetchGroupData(),
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
      nextGroup = latestGroupRef.current;
      nextMembers = latestMembersRef.current;
    }

    const finalIsPersonal = Boolean(
      nextGroup?.type === 'personal' || nextGroup?.isPersonal
    );
    const knownCount = countKnownGroupParticipants(
      nextGroup,
      nextMembers,
      latestExpensesRef.current,
      latestSettlementsRef.current,
      latestConversionsRef.current
    );

    if (
      shouldShowOnlyMemberPrompt({
        isPersonal: finalIsPersonal,
        isGroupLoaded: Boolean(nextGroup),
        isLocalMembersLoaded: isLocalDataLoadedRef.current,
        isRemoteMembersLoaded: isRemoteMembersLoadedRef.current,
        isOnline,
        membersCount: nextMembers.length,
        groupMemberIdsCount: nextGroup?.memberIds?.length ?? 0,
        knownParticipantCount: knownCount,
      })
    ) {
      setOnlyMemberPromptVisible(true);
      return;
    }

    navigateToAddExpense(nextGroup, nextMembers);
  };

  // Member map for quick name resolution
  const memberMap = useMemo(() => {
    const map = new Map<string, string>();
    members.forEach((m) => map.set(m.userId, m.userName));
    if (user?.uid && user?.name) {
      map.set(user.uid, user.name);
    }
    return map;
  }, [members, user]);

  const getMemberName = useCallback(
    (uid: string) => {
      if (uid === user?.uid && user?.name) return user.name;
      return memberMap.get(uid) || 'Member';
    },
    [memberMap, user?.uid, user?.name]
  );

  const filteredExpenses = useMemo(
    () => filterGroupExpenses(expenses, expenseSearchQuery, getMemberName),
    [expenses, expenseSearchQuery, getMemberName]
  );

  // Precompute month headers and resolved payer names once per list update to keep FlatList frames light
  const filteredExpenseEntries = useMemo(() => {
    let prevMonthYear: string | null = null;
    return filteredExpenses.map((item) => {
      const monthYear = new Date(item.createdAt).toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
      });
      const showMonthHeader = monthYear !== prevMonthYear;
      prevMonthYear = monthYear;

      const payers = parseExpensePayers(item);
      const payerName =
        payers.length > 1
          ? `${payers.length} people`
          : getMemberName(payers[0]?.userId || item.createdBy);

      return {
        expense: item,
        showMonthHeader,
        monthHeaderLabel: monthYear,
        payerName,
      };
    });
  }, [filteredExpenses, getMemberName]);

  // Multi-currency net balances for current user
  const myCurrencyBalances = useMemo(() => {
    if (!user?.uid) return [];
    return getUserCurrencyBalances(expenses, members, recordedSettlements, user.uid, recordedConversions);
  }, [expenses, members, recordedSettlements, user?.uid, recordedConversions]);

  // Distinct currencies active across all expenses, settlements and conversions in this group
  const groupActiveCurrencies = useMemo(
    () =>
      resolveGroupActiveCurrencies({
        fallbackCurrency: group?.currency || 'INR',
        expenses,
        settlements: recordedSettlements,
        conversions: recordedConversions,
      }),
    [group?.currency, expenses, recordedSettlements, recordedConversions]
  );

  // Totals grouped by currency to avoid cross-currency summing
  const {
    totalsByCurrency,
    totalExpensesAmount,
    myPaidAmount,
    myShareAmount,
    billCount: totalBillCount,
  } = useMemo(
    () =>
      computeGroupTotalsSummary(expenses, {
        userId: user?.uid,
        fallbackCurrency: group?.currency || 'INR',
        isPersonalGroup: isPersonal,
      }),
    [expenses, user?.uid, group?.currency, isPersonal]
  );

  // Legacy single netBalance for GroupCoverHeader fallback
  const { netBalance } = useMemo(() => {
    if (!user) return { netBalance: 0 };
    const normGroupCurrency = normalizeCurrencyCode(group?.currency || 'INR');
    const primaryBalance = myCurrencyBalances.find(
      (b) => normalizeCurrencyCode(b.currency) === normGroupCurrency
    );
    return { netBalance: primaryBalance ? primaryBalance.balance : (myCurrencyBalances[0]?.balance || 0) };
  }, [myCurrencyBalances, group?.currency, user]);

  const isSettled = useMemo(() => {
    if (myCurrencyBalances.length === 0) return true;
    return myCurrencyBalances.every(
      (b) => Math.abs(b.balance) < getCurrencyMinUnit(b.currency) / 2
    );
  }, [myCurrencyBalances]);

  // Chart Timeframe Filtered Expenses (lazy: computed only when Charts tab is active)
  const chartFilteredExpenses = useMemo(() => {
    if (!isChartsTabActive) return [];
    return filterExpensesByChartTimeframe(expenses, chartTimeframe);
  }, [isChartsTabActive, expenses, chartTimeframe]);

  const availableChartCurrencies = useMemo(() => {
    if (!isChartsTabActive) return [];
    const set = new Set<string>();
    chartFilteredExpenses.forEach((e) => {
      set.add(normalizeCurrencyCode(e.currency || groupCurrency));
    });
    return Array.from(set);
  }, [isChartsTabActive, chartFilteredExpenses, groupCurrency]);

  const activeChartCurrency = useMemo(() => {
    if (selectedChartCurrency && availableChartCurrencies.includes(selectedChartCurrency)) {
      return selectedChartCurrency;
    }
    const normGroup = normalizeCurrencyCode(groupCurrency);
    if (availableChartCurrencies.includes(normGroup)) return normGroup;
    return availableChartCurrencies[0] || normGroup;
  }, [selectedChartCurrency, availableChartCurrencies, groupCurrency]);

  // Strict currency isolation for Charts tab calculations
  const chartCurrencyExpenses = useMemo(
    () =>
      isChartsTabActive
        ? chartFilteredExpenses.filter(
            (e) => normalizeCurrencyCode(e.currency || groupCurrency) === activeChartCurrency
          )
        : [],
    [isChartsTabActive, chartFilteredExpenses, groupCurrency, activeChartCurrency]
  );

  // Context-Aware Group Category Breakdown (Donut + Subcategories + Custom Categories + Drilldown)
  const groupChartSummary = useMemo<GroupCategorySummary<Expense>>(() => {
    if (!isChartsTabActive) {
      return {
        currency: activeChartCurrency,
        totalSpending: 0,
        categories: [],
      };
    }
    return buildGroupCategoryBreakdown(chartCurrencyExpenses, {
      group,
      userId: user?.uid || '',
      currency: activeChartCurrency,
      fallbackCurrency: groupCurrency,
    });
  }, [isChartsTabActive, chartCurrencyExpenses, group, user?.uid, activeChartCurrency, groupCurrency]);

  const hierarchicalChartCategories = groupChartSummary.categories;
  const filteredTotalExpensesAmount = groupChartSummary.totalSpending;

  const filteredMyShareAmount = useMemo(() => {
    if (!isChartsTabActive) return 0;
    return computeUserChartFairShare(
      chartCurrencyExpenses,
      user?.uid,
      activeChartCurrency,
      isPersonal
    );
  }, [isChartsTabActive, chartCurrencyExpenses, user?.uid, activeChartCurrency, isPersonal]);

  // 6-month historical spending trends (currency-isolated, settlements excluded)
  const monthlyTrendsData = useMemo<MonthTrendItem[]>(() => {
    if (!isChartsTabActive) return [];
    return computeGroupMonthlyTrends(expenses, activeChartCurrency, groupCurrency);
  }, [isChartsTabActive, expenses, groupCurrency, activeChartCurrency]);

  // Map of userId -> profile picture URL for fast lookup across the screen
  const memberPhotoMap = useMemo(() => {
    const map = new Map<string, string | undefined>();
    members.forEach((m) => {
      if (m.imageUrl) map.set(m.userId, m.imageUrl);
    });
    if (user?.uid) {
      const uPhoto =
        resolveProfilePicture(user).displayUrl || user.imageUrl || user.photoURL || user.googlePhotoUrl;
      if (uPhoto) map.set(user.uid, uPhoto);
    }
    return map;
  }, [members, user]);

  // Filtered member spending for Charts tab (distinguishing cash disbursed vs fair share)
  const filteredMemberSpending = useMemo(() => {
    if (!isChartsTabActive) return [];
    const currentUserPhoto = user
      ? resolveProfilePicture(user).displayUrl || user.imageUrl || user.photoURL || user.googlePhotoUrl
      : null;

    return computeMemberChartSpending(
      chartCurrencyExpenses,
      members,
      filteredTotalExpensesAmount,
      activeChartCurrency,
      user
        ? {
            uid: user.uid,
            name: user.name,
            resolvedPhotoUrl: currentUserPhoto,
          }
        : null,
      isPersonal
    );
  }, [
    isChartsTabActive,
    members,
    chartCurrencyExpenses,
    filteredTotalExpensesAmount,
    activeChartCurrency,
    user,
    isPersonal,
  ]);

  // Member balances grouped by currency (uses canonical settlement/conversion reconciliation for net balances)
  const memberBalancesByCurrency = useMemo(
    () =>
      computeGroupMemberTotalsByCurrency({
        activeCurrencies: groupActiveCurrencies,
        members,
        expenses,
        settlements: recordedSettlements,
        conversions: recordedConversions,
        fallbackCurrency: group?.currency || 'INR',
        currentUser: user
          ? {
              uid: user.uid,
              name: user.name,
              resolvedPhotoUrl:
                resolveProfilePicture(user).displayUrl ||
                user.imageUrl ||
                user.photoURL ||
                user.googlePhotoUrl ||
                null,
            }
          : null,
        isPersonalGroup: isPersonal,
      }),
    [
      groupActiveCurrencies,
      members,
      expenses,
      recordedSettlements,
      recordedConversions,
      group?.currency,
      user,
      isPersonal,
    ]
  );

  const hasCover = Boolean(group?.coverPhoto?.imageUrl?.trim() || group?.bannerUrl?.trim());

  const headerBudgetSummary = useMemo(() => {
    if (!group || isPersonal || !groupBudget) return null;
    return calculateGroupBudgetStatus(groupBudget, expenses, new Date(), recordedConversions, {
      isPersonalGroup: false,
    });
  }, [group, isPersonal, groupBudget, expenses, recordedConversions]);

  const handleOpenSearch = useCallback(() => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    if (activeTabIndex !== 0) {
      setActiveTabIndex(0);
      if (currentScrollYRef.current > 1) {
        setIsStickyActive(false);
        setIsStickyPreSynced(false);
        scrollY.setValue(0);
        currentScrollYRef.current = 0;
        requestAnimationFrame(() => {
          mainListRef.current?.scrollToOffset({ offset: 0, animated: false });
        });
      }
    }
    setIsSearchActive(true);
  }, [activeTabIndex, scrollY]);

  const handleCloseSearch = useCallback(() => {
    setIsSearchActive(false);
    setExpenseSearchQuery('');
  }, []);

  useEffect(() => {
    if (!isSearchActive) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleCloseSearch();
      return true;
    });
    return () => sub.remove();
  }, [isSearchActive, handleCloseSearch]);

  // Page navigation handling (switches tab content while keeping cover + chip bar mounted)
  const handleTabPress = useCallback(
    (index: number) => {
      if (Platform.OS !== 'web') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }
      if (index === activeTabIndex) {
        return;
      }
      setActiveTabIndex(index);
      if (currentScrollYRef.current > 1) {
        setIsStickyActive(false);
        setIsStickyPreSynced(false);
        scrollY.setValue(0);
        currentScrollYRef.current = 0;
        requestAnimationFrame(() => {
          mainListRef.current?.scrollToOffset({ offset: 0, animated: false });
        });
      }
    },
    [activeTabIndex, scrollY]
  );

  const handleOpenBudgetTab = useCallback(() => {
    handleTabPress(5);
  }, [handleTabPress]);

  // Persistent memoized header element so switching tabs updates props in-place
  // instead of unmounting/remounting GroupCoverHeader or resetting GroupPillTabs scroll.
  const sharedHeaderElement = useMemo(
    () => (
      <GroupCoverHeader
        group={group}
        initialGroupName={initialGroupName}
        memberCount={members.length}
        expenseCount={expenses.length}
        netBalance={netBalance}
        settlements={settlements}
        currentUserId={user?.uid || ''}
        onShareCode={isPersonal ? undefined : handleShareCode}
        currencyBalances={myCurrencyBalances}
        isPersonal={isPersonal}
        budgetSummary={headerBudgetSummary}
        onPressBudget={
          !isPersonal && isBudgetAboutToBreach(headerBudgetSummary)
            ? handleOpenBudgetTab
            : undefined
        }
      >
        <GroupPillTabs
          activeTabIndex={activeTabIndex}
          onTabPress={handleTabPress}
          hasCover={hasCover}
          isVisible={!isStickyActive}
          tabs={isPersonal ? PERSONAL_TABS : TABS}
          sharedScrollXRef={sharedPillScrollXRef}
        />
      </GroupCoverHeader>
    ),
    [
      group,
      initialGroupName,
      members.length,
      expenses.length,
      netBalance,
      settlements,
      user?.uid,
      isPersonal,
      handleShareCode,
      myCurrencyBalances,
      headerBudgetSummary,
      handleOpenBudgetTab,
      activeTabIndex,
      handleTabPress,
      hasCover,
      isStickyActive,
    ]
  );

  const handleViewCharts = useCallback(() => {
    handleTabPress(isPersonal ? 2 : 4);
  }, [handleTabPress, isPersonal]);

  const openQuickSettle = (
    toUserId?: string,
    amount?: number,
    currency?: string,
    fromUserId?: string
  ) => {
    const resolvedCurrency = currency || group?.currency || 'INR';
    setSettlePrefill({ fromUserId, toUserId, amount, currency: resolvedCurrency });
    setSettleCurrency(resolvedCurrency);
    setSettleModalVisible(true);
  };

  const renderExpenseRow = useCallback(
    ({ item }: { item: (typeof filteredExpenseEntries)[number] }) => (
      <View>
        {item.showMonthHeader && (
          <View style={styles.monthHeaderContainer}>
            <Text style={styles.monthHeaderText}>{item.monthHeaderLabel}</Text>
          </View>
        )}
        <ExpenseListItem
          expense={item.expense}
          currentUserId={user?.uid || ''}
          payerName={item.payerName}
          onPressExpense={handleSelectExpense}
        />
      </View>
    ),
    [styles.monthHeaderContainer, styles.monthHeaderText, user?.uid, handleSelectExpense]
  );

  const expenseKeyExtractor = useCallback((item: { expense: Expense }) => item.expense.id, []);

  // Section 0 Empty State (Expenses)
  const renderExpensesEmptyState = () => {
    const isSearching = expenseSearchQuery.trim().length > 0;
    return isSearching ? (
      <EmptyState
        icon={Search}
        title="No matching expenses"
        description={`No expenses matched "${expenseSearchQuery.trim()}". Try a different description, amount, category, or member.`}
        actionLabel="Clear search"
        onAction={() => setExpenseSearchQuery('')}
      />
    ) : (
      <EmptyState
        icon={Receipt}
        title="No expenses yet"
        description="Keep track of meals, bills, or trips by adding the first expense to this group."
        actionLabel="Add Expense"
        onAction={handleAddExpenseClick}
      />
    );
  };

  // Section 1: Settle Up
  const renderSettleUpSection = () => {
    const myPendingDebts = settlements.filter((s) => s.fromUserId === user?.uid);
    const myPendingCredits = settlements.filter((s) => s.toUserId === user?.uid);
    const hasMySettlements = myPendingDebts.length > 0 || myPendingCredits.length > 0;

    return (
      <View style={styles.tabBodyContent}>
          {isSettled ? (
          <View style={styles.settledCelebrationCard}>
            <Text style={styles.settledTitle}>You are all settled up</Text>

            <TouchableOpacity
              style={styles.toggleSettledBtn}
              onPress={() => setShowSettledExpenses((prev) => !prev)}
              activeOpacity={0.7}
            >
              <Text style={styles.toggleSettledBtnText}>
                {showSettledExpenses
                  ? 'Hide settlement history'
                  : recordedSettlements.length > 0
                  ? `Show settlement history (${recordedSettlements.length})`
                  : 'Tap to show settlement history'}
              </Text>
              {showSettledExpenses ? (
                <ChevronUp size={16} color="#4B5563" />
              ) : (
                <ChevronDown size={16} color="#4B5563" />
              )}
            </TouchableOpacity>

            {/* Stylized Modern Checkmark Badge */}
            <View style={styles.modernCheckContainer}>
              <View style={styles.modernCheckBadge}>
                <Check size={44} color="#059669" strokeWidth={3.5} />
              </View>
            </View>

            <Text style={styles.settledNotice}>
              No one in this group owes you anything, and you owe no one. Great job!
            </Text>
          </View>
        ) : (
          <View style={styles.pendingSection}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionHeading}>Pending Settlements</Text>
              <Text style={styles.sectionSubCount}>{settlements.length} transfers needed</Text>
            </View>

            {settlements.map((s, index) => {
              const isMePayer = s.fromUserId === user?.uid;
              const isMeReceiver = s.toUserId === user?.uid;

              return (
                <View key={`settlement-${s.fromUserId}-${s.toUserId}-${index}`} style={styles.settlementCard}>
                  <View style={styles.settlementCardHeader}>
                    <View style={styles.settlementParties}>
                      <MemberAvatar
                        name={s.fromUserName}
                        imageUrl={memberPhotoMap.get(s.fromUserId)}
                        size={36}
                      />
                      <View style={styles.transferArrowWrapper}>
                        <ArrowRight size={16} color="#059669" strokeWidth={2.5} />
                      </View>
                      <MemberAvatar
                        name={s.toUserName}
                        imageUrl={memberPhotoMap.get(s.toUserId)}
                        size={36}
                      />
                    </View>

                    <View style={styles.settlementAmountBox}>
                      <Text style={styles.settlementAmountText}>
                        {formatAmount(s.amount, s.currency)}
                      </Text>
                      <Text style={styles.settlementSubRole}>
                        {isMePayer ? 'You owe' : isMeReceiver ? 'Owes you' : 'Between members'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.settlementCardDetails}>
                    <Text style={styles.settlementDetailSentence}>
                      <Text style={{ fontWeight: '700', color: isMePayer ? '#DC2626' : colors.textPrimary }}>
                        {isMePayer ? 'You' : s.fromUserName}
                      </Text>
                      {' pays '}
                      <Text style={{ fontWeight: '700', color: isMeReceiver ? '#059669' : colors.textPrimary }}>
                        {isMeReceiver ? 'you' : s.toUserName}
                      </Text>
                    </Text>

                    {(isMePayer || isMeReceiver) && (
                      <TouchableOpacity
                        style={styles.cardSettleBtn}
                        onPress={() => openQuickSettle(s.toUserId, s.amount, s.currency, s.fromUserId)}
                        activeOpacity={0.8}
                      >
                        <Handshake size={15} color="#FFFFFF" strokeWidth={2.2} />
                        <Text style={styles.cardSettleBtnText}>Record Payment</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              );
            })}

            <TouchableOpacity
              style={styles.toggleSettledBtnRow}
              onPress={() => setShowSettledExpenses((prev) => !prev)}
              activeOpacity={0.7}
            >
              <Text style={styles.toggleSettledBtnText}>
                {showSettledExpenses
                  ? 'Hide settlement history'
                  : recordedSettlements.length > 0
                  ? `View settlement history (${recordedSettlements.length})`
                  : 'View past settled history'}
              </Text>
              {showSettledExpenses ? (
                <ChevronUp size={16} color="#4B5563" />
              ) : (
                <ChevronDown size={16} color="#4B5563" />
              )}
            </TouchableOpacity>
          </View>
        )}

        {/* Collapsible Settled History List */}
        {showSettledExpenses && (
          <View style={styles.settledHistorySection}>
            <Text style={styles.settledHistoryHeader}>Settlement History</Text>
            {recordedSettlements.length === 0 ? (
              <View style={styles.emptySettledBox}>
                <CheckCircle2 size={24} color="#9CA3AF" />
                <Text style={styles.emptySettledText}>No past settlements recorded yet.</Text>
              </View>
            ) : (
              recordedSettlements.map((rec) => (
                <View key={rec.id} style={styles.settledHistoryItem}>
                  <View style={styles.settledHistoryIconCircle}>
                    <CheckCircle2 size={20} color="#059669" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.settledHistoryTitle}>
                      {getMemberName(rec.fromUserId)} paid {getMemberName(rec.toUserId)}
                    </Text>
                    <Text style={styles.settledHistoryDate}>
                      {new Date(rec.createdAt).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                      {rec.note ? ` · ${rec.note}` : ''}
                    </Text>
                  </View>
                  <Text style={styles.settledHistoryAmount}>
                    {formatAmount(rec.amount, rec.currency)}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginLeft: 4 }}>
                    <TouchableOpacity
                      onPress={() => {
                        setEditingSettlement(rec);
                        setSettleModalVisible(true);
                      }}
                      style={{ padding: 6 }}
                      activeOpacity={0.7}
                      accessibilityLabel="Edit payment"
                    >
                      <Pencil size={15} color={colors.textMuted} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => setSettlementToDelete(rec)}
                      style={{ padding: 6 }}
                      activeOpacity={0.7}
                      accessibilityLabel="Delete payment"
                    >
                      <Trash2 size={15} color={colors.danger || '#EF4444'} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleShareSettlementRecord(rec)}
                      style={{ padding: 6 }}
                      activeOpacity={0.7}
                      accessibilityLabel="Share payment receipt"
                    >
                      <Share2 size={15} color={colors.textMuted} />
                    </TouchableOpacity>
                  </View>
                </View>
              ))
            )}
          </View>
        )}
      </View>
    );
  };

  // Section 2: Charts
  const renderChartsSection = () => {
    return (
      <View style={styles.tabBodyContent}>
          {/* Timeframe Filter Selector */}
        <View style={styles.chartFilterPillsRow}>
          {(['1M', '3M', 'ALL'] as const).map((tf) => {
            const isSelected = chartTimeframe === tf;
            const label = tf === '1M' ? 'This month' : tf === '3M' ? 'Past 3 months' : 'All';
            return (
              <TouchableOpacity
                key={tf}
                style={[styles.chartFilterPill, isSelected && styles.chartFilterPillActive]}
                onPress={() => {
                  if (Platform.OS !== 'web') {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  }
                  setChartTimeframe(tf);
                  setSelectedChartCategory(null);
                }}
                activeOpacity={0.7}
              >
                <Text
                  style={[
                    styles.chartFilterPillText,
                    isSelected && styles.chartFilterPillTextActive,
                  ]}
                >
                  {label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Currency Selector (only shown when multiple currencies exist in the group charts) */}
        {availableChartCurrencies.length > 1 && (
          <View style={styles.chartFilterPillsRow}>
            {availableChartCurrencies.map((curr) => {
              const isSelected = activeChartCurrency === curr;
              return (
                <TouchableOpacity
                  key={`chart-curr-${curr}`}
                  style={[styles.chartFilterPill, isSelected && styles.chartFilterPillActive]}
                  onPress={() => {
                    if (Platform.OS !== 'web') {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    }
                    setSelectedChartCurrency(curr);
                    setSelectedChartCategory(null);
                  }}
                  activeOpacity={0.7}
                >
                  <Text
                    style={[
                      styles.chartFilterPillText,
                      isSelected && styles.chartFilterPillTextActive,
                    ]}
                  >
                    {getCurrencySymbol(curr)} {curr}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {/* Spending Hero Card */}
        <View style={styles.chartsHeroCard}>
          <View style={styles.chartsHeroHeader}>
            <View>
              <Text style={styles.chartsHeroLabel}>Total Group Spending</Text>
              <Text style={styles.chartsHeroAmount}>
                {formatAmount(filteredTotalExpensesAmount, activeChartCurrency)}
              </Text>
            </View>
            <View style={styles.sparkleIconBadge}>
              <Gem size={22} color="#7C3AED" />
            </View>
          </View>

          <View style={styles.chartsHeroDivider} />

          <View style={styles.chartsHeroStatsRow}>
            <View style={styles.chartsHeroStat}>
              <Text style={styles.chartsHeroStatLabel}>Total Expenses</Text>
              <Text style={styles.chartsHeroStatVal}>{chartCurrencyExpenses.length}</Text>
            </View>
            <View style={styles.chartsHeroStat}>
              <Text style={styles.chartsHeroStatLabel}>Average / Person</Text>
              <Text style={styles.chartsHeroStatVal}>
                {formatAmount(
                  members.length > 0
                    ? filteredTotalExpensesAmount / members.length
                    : isPersonal
                    ? filteredTotalExpensesAmount
                    : 0,
                  activeChartCurrency
                )}
              </Text>
            </View>
            <View style={styles.chartsHeroStat}>
              <Text style={styles.chartsHeroStatLabel}>Your Fair Share</Text>
              <Text style={styles.chartsHeroStatVal}>
                {formatAmount(filteredMyShareAmount, activeChartCurrency)}
              </Text>
            </View>
          </View>
        </View>

        {/* Hierarchical Category-Wise Spending Breakdown (Main Donut + Expandable Subcategories + Drilldown) */}
        <HierarchicalCategoryBreakdown
          categories={hierarchicalChartCategories}
          totalSpending={filteredTotalExpensesAmount}
          currency={activeChartCurrency}
          periodLabel={
            chartTimeframe === '1M'
              ? 'This month'
              : chartTimeframe === '3M'
              ? 'Past 3 months'
              : 'All'
          }
          expandedCategory={selectedChartCategory}
          onExpandedCategoryChange={setSelectedChartCategory}
          donutSize={210}
          getTransactionMeta={(exp) => {
            const payers = parseExpensePayers(exp);
            if (payers.length > 1) return `${payers.length} people paid`;
            const pid = payers[0]?.userId || exp.createdBy;
            return `${pid === user?.uid ? 'You' : getMemberName(pid)} paid`;
          }}
          onExpensePress={setSelectedExpense}
        />

        {/* 6-Month Spending Trends Bar Chart */}
        <View style={styles.chartBlockCard}>
          <View style={styles.chartBlockHeader}>
            <TrendingUp size={18} color="#059669" />
            <Text style={styles.chartBlockTitle}>6-Month Spending Trends</Text>
          </View>
          <View style={{ marginVertical: 8 }}>
            <MonthlyTrendsChart
              data={monthlyTrendsData}
              height={170}
              currency={activeChartCurrency}
            />
          </View>
        </View>

        {/* Member-Wise Spending & Contribution (Amount Paid vs Fair Share) */}
        <View style={styles.chartBlockCard}>
          <View style={styles.chartBlockHeader}>
            <Users size={18} color="#059669" />
            <Text style={styles.chartBlockTitle}>Member Spending & Contribution</Text>
          </View>

          {filteredMemberSpending.map((m) => {
            const minUnit = getCurrencyMinUnit(activeChartCurrency);
            const isOverpaid = m.net >= minUnit;
            const isUnderpaid = m.net <= -minUnit;

            return (
              <View key={m.userId} style={styles.memberSpendingRow}>
                <MemberAvatar name={m.userName} imageUrl={m.imageUrl} size={38} />
                <View style={styles.memberSpendingRight}>
                  <View style={styles.breakdownLabelRow}>
                    <Text style={styles.memberSpendingName}>
                      {m.userName} {m.isMe ? '(You)' : ''}
                    </Text>
                    <Text style={styles.memberPaidAmount}>{formatAmount(m.totalPaid, activeChartCurrency)}</Text>
                  </View>

                  <View style={styles.progressBarTrack}>
                    <View
                      style={[
                        styles.progressBarFill,
                        {
                          width: `${Math.min(100, Math.max(3, Number.isFinite(m.percentage) ? m.percentage : 0))}%`,
                          backgroundColor: m.isMe ? '#059669' : '#3B82F6',
                        },
                      ]}
                    />
                  </View>

                  <View style={styles.memberSpendingSubRow}>
                    <Text style={styles.memberShareText}>
                      Fair share: {formatAmount(m.totalShare, activeChartCurrency)}
                    </Text>
                    {isOverpaid ? (
                      <View style={styles.memberNetBadgeGreen}>
                        <Text style={styles.memberNetBadgeGreenText}>
                          +{formatAmount(m.net, activeChartCurrency)} overpaid
                        </Text>
                      </View>
                    ) : isUnderpaid ? (
                      <View style={styles.memberNetBadgeRed}>
                        <Text style={styles.memberNetBadgeRedText}>
                          -{formatAmount(Math.abs(m.net), activeChartCurrency)} underpaid
                        </Text>
                      </View>
                    ) : (
                      <Text style={styles.memberPercentText}>{m.percentage.toFixed(0)}% paid</Text>
                    )}
                  </View>
                </View>
              </View>
            );
          })}
        </View>
      </View>
    );
  };

  // Section 5: Budget (Shared group budget dashboard & setup)
  const renderBudgetSection = () => {
    return (
      <View style={styles.tabBodyContent}>
        <GroupBudgetPanel
          groupId={groupId}
          group={group}
          members={members}
          expenses={expenses}
          conversions={recordedConversions}
          budget={groupBudget}
          setupVisible={budgetSetupVisible}
          onOpenSetup={() => setBudgetSetupVisible(true)}
          onCloseSetup={() => setBudgetSetupVisible(false)}
          onBudgetChanged={loadLocalData}
          onSelectExpense={(exp) => setSelectedExpense(exp)}
        />
      </View>
    );
  };

  // Section 3: Balances
  const renderBalancesSection = () => {
    return (
      <View style={styles.tabBodyContent}>
          {/* Multi-Currency Conversion Action Banner */}
          <View style={styles.currencyConvertBanner}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={styles.currencyConvertTitle}>Multi-Currency Balances</Text>
              <Text style={styles.currencyConvertSub}>
                Tapit tracks each currency independently. Convert explicitly at live exchange rates.
              </Text>
            </View>
            <TouchableOpacity
              style={styles.convertCurrencyBtn}
              onPress={() => setConversionModalVisible(true)}
              activeOpacity={0.8}
            >
              <RefreshCw size={14} color="#FFFFFF" strokeWidth={2.4} />
              <Text style={styles.convertCurrencyBtnText}>Convert</Text>
            </TouchableOpacity>
          </View>

          {/* Member Balances Grouped by Currency */}
          {memberBalancesByCurrency.length === 0 ? (
            <View style={styles.chartBlockCard}>
              <View style={styles.emptySettledBox}>
                <CheckCircle2 size={24} color="#059669" />
                <Text style={[styles.emptySettledText, { color: '#059669', fontWeight: '600' }]}>
                  All balances are settled up across all currencies!
                </Text>
              </View>
            </View>
          ) : (
            memberBalancesByCurrency.map((currGroup) => (
              <View key={`currency-group-${currGroup.currency}`} style={styles.chartBlockCard}>
                <View style={styles.currencyGroupHeaderRow}>
                  <View style={styles.currencyGroupHeaderLeft}>
                    <Scale size={18} color="#059669" />
                    <Text style={styles.chartBlockTitle}>
                      {currGroup.currency} · {getCurrencyName(currGroup.currency)} ({getCurrencySymbol(currGroup.currency)})
                    </Text>
                  </View>
                  <View style={styles.currencyBadgeBox}>
                    <Text style={styles.currencyBadgeBoxText}>{currGroup.currency}</Text>
                  </View>
                </View>

                {currGroup.members.map((m) => {
                  const minUnit = getCurrencyMinUnit(currGroup.currency);
                  const isOwed = m.net >= minUnit;
                  const owes = m.net <= -minUnit;

                  return (
                    <View key={`mbal-${currGroup.currency}-${m.userId}`} style={styles.memberBalanceRow}>
                      <MemberAvatar name={m.userName} imageUrl={m.imageUrl} size={40} />
                      <View style={{ flex: 1, marginLeft: 12 }}>
                        <Text style={styles.memberBalanceName}>
                          {m.userName} {m.isMe ? '(You)' : ''}
                        </Text>
                        <Text
                          style={[
                            styles.memberBalanceStatus,
                            isOwed ? { color: '#059669' } : owes ? { color: '#DC2626' } : { color: '#6B7280' },
                          ]}
                        >
                          {isOwed
                            ? `gets back ${formatAmount(m.net, currGroup.currency)}`
                            : owes
                            ? `owes ${formatAmount(Math.abs(m.net), currGroup.currency)}`
                            : 'settled up'}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            ))
          )}

          {/* Suggested Optimized Payments */}
          <View style={styles.chartBlockCard}>
            <View style={styles.chartBlockHeader}>
              <Handshake size={18} color="#059669" />
              <Text style={styles.chartBlockTitle}>Suggested Payments</Text>
            </View>

            {settlements.length === 0 ? (
              <View style={styles.emptySettledBox}>
                <CheckCircle2 size={24} color="#059669" />
                <Text style={[styles.emptySettledText, { color: '#059669', fontWeight: '600' }]}>
                  No debts! Everyone is settled up.
                </Text>
              </View>
            ) : (
              settlements.map((s, idx) => {
                const isMeDebtor = s.fromUserId === user?.uid;
                const isMeCreditor = s.toUserId === user?.uid;

                return (
                  <View key={`balance-settlement-${idx}`} style={styles.suggestedPaymentCard}>
                    <View style={styles.suggestedPaymentRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.suggestedPaymentText}>
                          <Text style={isMeDebtor ? { color: '#DC2626', fontWeight: '700' } : { color: colors.textPrimary, fontWeight: '600' }}>
                            {isMeDebtor ? 'You' : s.fromUserName}
                          </Text>
                          <Text style={{ color: colors.textMuted }}> owes </Text>
                          <Text style={isMeCreditor ? { color: '#059669', fontWeight: '700' } : { color: colors.textPrimary, fontWeight: '600' }}>
                            {isMeCreditor ? 'you' : s.toUserName}
                          </Text>
                        </Text>
                        <Text style={styles.suggestedPaymentAmount}>
                          {formatAmount(s.amount, s.currency)}
                        </Text>
                      </View>

                      {(isMeDebtor || isMeCreditor) && (
                        <TouchableOpacity
                          style={styles.cardSettleBtnSmall}
                          onPress={() => openQuickSettle(s.toUserId, s.amount, s.currency, s.fromUserId)}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.cardSettleBtnSmallText}>Settle up</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                );
              })
            )}
          </View>
      </View>
    );
  };

  // Section 4: Total & Overview
  const renderTotalSection = () => {
    return (
      <View style={styles.tabBodyContent}>
          {/* Multi-Currency Totals Breakdown Card */}
          {totalsByCurrency.length > 1 ? (
            <View style={styles.chartBlockCard}>
              <View style={styles.chartBlockHeader}>
                <Scale size={18} color="#059669" />
                <Text style={styles.chartBlockTitle}>Group Spending by Currency</Text>
              </View>
              {totalsByCurrency.map((tb) => (
                <View key={`tb-${tb.currency}`} style={styles.breakdownRow}>
                  <View style={styles.currencyBadgeBox}>
                    <Text style={styles.currencyBadgeBoxText}>{tb.currency}</Text>
                  </View>
                  <View style={styles.breakdownMiddle}>
                    <View style={styles.breakdownLabelRow}>
                      <Text style={styles.breakdownCategoryName}>{getCurrencyName(tb.currency)}</Text>
                      <Text style={styles.breakdownAmountText}>{formatAmount(tb.total, tb.currency)}</Text>
                    </View>
                    <View style={styles.breakdownSubRow}>
                      <Text style={styles.breakdownCountText}>
                        You paid: {formatAmount(tb.myPaid, tb.currency)}
                      </Text>
                      <Text style={[styles.breakdownPercentText, { color: colors.textMuted }]}>
                        Fair share: {formatAmount(tb.myShare, tb.currency)}
                      </Text>
                    </View>
                  </View>
                </View>
              ))}
            </View>
          ) : (
            <View style={styles.totalHeaderContainer}>
              {/* 4-Card Summary Grid */}
              <View style={styles.grid2x2}>
                <View style={styles.gridCard}>
                  <Text style={styles.gridCardLabel}>Total Expenses</Text>
                  <Text style={styles.gridCardValue}>
                  {totalsByCurrency[0] ? formatAmount(totalsByCurrency[0].total, totalsByCurrency[0].currency) : formatAmount(totalExpensesAmount, group?.currency)}
                  </Text>
                </View>
                <View style={styles.gridCard}>
                  <Text style={styles.gridCardLabel}>Number of Bills</Text>
                  <Text style={styles.gridCardValue}>{totalBillCount}</Text>
                </View>
                <View style={styles.gridCard}>
                  <Text style={styles.gridCardLabel}>You Paid</Text>
                  <Text style={[styles.gridCardValue, { color: '#059669' }]}>
                    {totalsByCurrency[0] ? formatAmount(totalsByCurrency[0].myPaid, totalsByCurrency[0].currency) : formatAmount(myPaidAmount, group?.currency)}
                  </Text>
                </View>
                <View style={styles.gridCard}>
                  <Text style={styles.gridCardLabel}>Your Fair Share</Text>
                  <Text style={[styles.gridCardValue, { color: '#DC2626' }]}>
                    {totalsByCurrency[0] ? formatAmount(totalsByCurrency[0].myShare, totalsByCurrency[0].currency) : formatAmount(myShareAmount, group?.currency)}
                  </Text>
                </View>
              </View>
            </View>
          )}

          {/* Member Spending Summary (strictly isolated per currency) */}
          {memberBalancesByCurrency.length === 0 ? (
            <View style={styles.chartBlockCard}>
              <View style={styles.chartBlockHeader}>
                <Users size={18} color="#059669" />
                <Text style={styles.chartBlockTitle}>Member Spending Summary</Text>
              </View>
              {members.map((m) => {
                const isMe = m.userId === user?.uid;
                const displayName = isMe && user?.name ? user.name : m.userName;
                return (
                  <View key={`total-member-empty-${m.userId}`} style={styles.breakdownRow}>
                    <MemberAvatar name={displayName} imageUrl={m.imageUrl} size={36} />
                    <View style={styles.breakdownMiddle}>
                      <View style={styles.breakdownLabelRow}>
                        <Text style={styles.breakdownCategoryName}>
                          {displayName} {isMe ? '(You)' : ''}
                        </Text>
                        <Text style={styles.breakdownAmountText}>
                          {formatAmount(0, group?.currency)}
                        </Text>
                      </View>
                      <View style={styles.breakdownSubRow}>
                        <Text style={styles.breakdownCountText}>
                          Fair share: {formatAmount(0, group?.currency)}
                        </Text>
                        <Text style={[styles.breakdownPercentText, { color: '#6B7280' }]}>
                          settled
                        </Text>
                      </View>
                    </View>
                  </View>
                );
              })}
            </View>
          ) : (
            memberBalancesByCurrency.map((currGroup) => {
              const minUnit = getCurrencyMinUnit(currGroup.currency);
              return (
                <View key={`total-summary-${currGroup.currency}`} style={styles.chartBlockCard}>
                  <View style={styles.currencyGroupHeaderRow}>
                    <View style={styles.currencyGroupHeaderLeft}>
                      <Users size={18} color="#059669" />
                      <Text style={styles.chartBlockTitle}>
                        Member Spending Summary{memberBalancesByCurrency.length > 1 ? ` · ${currGroup.currency}` : ''}
                      </Text>
                    </View>
                    {memberBalancesByCurrency.length > 1 && (
                      <View style={styles.currencyBadgeBox}>
                        <Text style={styles.currencyBadgeBoxText}>{currGroup.currency}</Text>
                      </View>
                    )}
                  </View>

                  {currGroup.members.map((m) => {
                    const isOwed = m.net >= minUnit;
                    const owes = m.net <= -minUnit;
                    return (
                      <View key={`total-member-${currGroup.currency}-${m.userId}`} style={styles.breakdownRow}>
                        <MemberAvatar name={m.userName} imageUrl={m.imageUrl} size={36} />
                        <View style={styles.breakdownMiddle}>
                          <View style={styles.breakdownLabelRow}>
                            <Text style={styles.breakdownCategoryName}>
                              {m.userName} {m.isMe ? '(You)' : ''}
                            </Text>
                            <Text style={styles.breakdownAmountText}>
                              {formatAmount(m.totalPaid, currGroup.currency)}
                            </Text>
                          </View>
                          <View style={styles.breakdownSubRow}>
                            <Text style={styles.breakdownCountText}>
                              Fair share: {formatAmount(m.totalShare, currGroup.currency)}
                            </Text>
                            <Text
                              style={[
                                styles.breakdownPercentText,
                                isOwed
                                  ? { color: '#059669' }
                                  : owes
                                  ? { color: '#DC2626' }
                                  : { color: '#6B7280' },
                              ]}
                            >
                              {isOwed
                                ? `+${formatAmount(m.net, currGroup.currency)}`
                                : owes
                                ? `-${formatAmount(Math.abs(m.net), currGroup.currency)}`
                                : 'settled'}
                            </Text>
                          </View>
                        </View>
                      </View>
                    );
                  })}
                </View>
              );
            })
          )}
      </View>
    );
  };

  const renderActiveTabBody = () => {
    if (isPersonal) {
      if (activeTabIndex === 1) return renderTotalSection();
      if (activeTabIndex === 2) return renderChartsSection();
      return renderExpensesEmptyState();
    }
    if (activeTabIndex === 1) return renderSettleUpSection();
    if (activeTabIndex === 2) return renderBalancesSection();
    if (activeTabIndex === 3) return renderTotalSection();
    if (activeTabIndex === 4) return renderChartsSection();
    if (activeTabIndex === 5) return renderBudgetSection();
    return renderExpensesEmptyState();
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Persistent Scroll Container: header & chip bar remain mounted across all tabs */}
      {isLoading ? (
        <GroupDetailsSkeleton />
      ) : (
        <FlatList
          ref={mainListRef}
          style={{ flex: 1 }}
          data={activeTabIndex === 0 ? filteredExpenseEntries : EMPTY_EXPENSE_LIST}
          keyExtractor={expenseKeyExtractor}
          ListHeaderComponent={sharedHeaderElement}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={12}
          maxToRenderPerBatch={10}
          windowSize={7}
          removeClippedSubviews={false}
          contentContainerStyle={[
            styles.pageScrollContent,
            {
              paddingBottom: Math.max(insets.bottom + 90, 110),
            },
          ]}
          showsVerticalScrollIndicator={false}
          onScroll={Animated.event(
            [{ nativeEvent: { contentOffset: { y: scrollY } } }],
            { useNativeDriver }
          )}
          scrollEventThrottle={16}
          renderItem={renderExpenseRow}
          ListEmptyComponent={activeTabIndex === 0 ? renderExpensesEmptyState() : undefined}
          ListFooterComponent={activeTabIndex !== 0 ? renderActiveTabBody() : undefined}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={onRefresh}
              colors={['#059669']}
              tintColor="#059669"
            />
          }
        />
      )}

      {/* Pinned Top Navigation Bar (Back, Mini Title, Search, Settings) */}
      <GroupTopBar
        group={group}
        initialGroupName={initialGroupName}
        hasCover={hasCover}
        onBack={() => navigation.goBack()}
        onSettings={() => navigation.navigate('GroupSettings', { groupId })}
        scrollY={scrollY}
        isSearchActive={isSearchActive}
        searchQuery={expenseSearchQuery}
        onSearchToggle={handleOpenSearch}
        onSearchChange={setExpenseSearchQuery}
        onSearchClose={handleCloseSearch}
        searchResultCount={filteredExpenses.length}
        totalExpenseCount={expenses.length}
      />

      {/* Sticky Pill Navigation Tabs (Docked directly below Top Bar when scrolled) */}
      <Animated.View
        style={[
          styles.stickyTabsWrapper,
          {
            top: insets.top + 44,
            opacity: stickyTabsOpacity,
          },
        ]}
        pointerEvents={isStickyActive ? 'auto' : 'none'}
      >
        <GroupPillTabs
          activeTabIndex={activeTabIndex}
          onTabPress={handleTabPress}
          hasCover={hasCover}
          isSticky
          isVisible={isStickyActive}
          syncTrigger={isStickyPreSynced}
          tabs={isPersonal ? PERSONAL_TABS : TABS}
          sharedScrollXRef={sharedPillScrollXRef}
        />
      </Animated.View>

      {/* Floating Action Button (Bottom Right) */}
      {!isLoading && (
        <TouchableOpacity
          style={styles.floatingAddExpenseBtn}
          onPress={handleAddExpenseClick}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Add expense"
        >
          <Receipt size={17} color="#FFFFFF" strokeWidth={2.4} style={{ marginRight: 6 }} />
          <Text style={styles.floatingAddExpenseBtnText}>Add expense</Text>
        </TouchableOpacity>
      )}

      {/* Settlement Modal */}
      <SettleUpModal
        visible={settleModalVisible}
        onDismiss={() => {
          setSettleModalVisible(false);
          setSettlePrefill({});
          setEditingSettlement(null);
        }}
        groupId={groupId}
        settlements={settlements}
        currentUserId={user?.uid || ''}
        groupCurrency={settleCurrency || group?.currency || 'INR'}
        members={members}
        prefill={settlePrefill}
        settlementToEdit={editingSettlement}
        onSuccess={() => {
          fetchGroupData();
          loadLocalData();
        }}
      />

      <ConfirmationDialog
        visible={Boolean(settlementToDelete)}
        onDismiss={() => {
          if (!isDeletingSettlement) setSettlementToDelete(null);
        }}
        onConfirm={async () => {
          if (!settlementToDelete) return;
          setIsDeletingSettlement(true);
          try {
            await deleteSettlementLocal(groupId, settlementToDelete.id);
            setSettlementToDelete(null);
            fetchGroupData();
            loadLocalData();
          } catch (err: any) {
            Alert.alert('Error', err?.message || 'Failed to delete settlement.');
          } finally {
            setIsDeletingSettlement(false);
          }
        }}
        title="Delete Settlement?"
        message={
          settlementToDelete
            ? `Remove this ${formatAmount(settlementToDelete.amount, settlementToDelete.currency)} payment record and recalculate group balances?`
            : ''
        }
        confirmLabel="Delete Payment"
        isDestructive
        isLoading={isDeletingSettlement}
        icon="trash"
      />

      {/* Multi-Currency Conversion Modal */}
      <CurrencyConversionModal
        visible={conversionModalVisible}
        onDismiss={() => setConversionModalVisible(false)}
        groupId={groupId}
        currentUserId={user?.uid || ''}
        members={members}
        availableSourceCurrencies={groupActiveCurrencies}
        defaultTargetCurrency={user?.currency || group?.currency || 'INR'}
        onConversionSuccess={() => {
          fetchGroupData();
          loadLocalData();
        }}
      />

      {/* Group Cover Photo Selection & Management Modal */}
      <GroupCoverPhotoModal
        visible={coverModalVisible}
        group={group}
        currentUserId={user?.uid || ''}
        onClose={() => setCoverModalVisible(false)}
        onSuccess={(updatedCover) => {
          setGroup((prev) =>
            prev
              ? {
                  ...prev,
                  coverPhoto: updatedCover || undefined,
                  bannerUrl: updatedCover?.imageUrl || undefined,
                }
              : null
          );
          fetchGroupData();
          loadLocalData();
        }}
      />

      {/* Isolated Full-Screen Expense Detail Modal */}
      <ExpenseDetailModal
        expense={selectedExpense}
        group={group}
        groupId={groupId}
        expenses={expenses}
        currentUserId={user?.uid || ''}
        currentUserName={user?.name || 'You'}
        groupCurrency={groupCurrency}
        getMemberName={getMemberName}
        memberPhotoMap={memberPhotoMap}
        onClose={handleCloseExpenseDetail}
        onEdit={handleEditExpense}
        onDeleted={loadLocalData}
        onViewCharts={handleViewCharts}
      />

      {/* Splitwise Prompt: Only Member in Group */}
      {!isPersonal && (
        <Modal
          visible={onlyMemberPromptVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setOnlyMemberPromptVisible(false)}
        >
          <TouchableOpacity
            style={styles.modalBackdrop}
            activeOpacity={1}
            onPress={() => setOnlyMemberPromptVisible(false)}
          >
            <View style={styles.onlyMemberDialog}>
              <Text style={styles.onlyMemberTitle}>
                You are the only person in this group.
              </Text>
              <Text style={styles.onlyMemberSub}>
                Do you need to add anyone to your group before you start adding expenses?
              </Text>
              <TouchableOpacity
                style={styles.onlyMemberPrimaryBtn}
                onPress={() => {
                  setOnlyMemberPromptVisible(false);
                  navigation.navigate('AddExpense', {
                    groupId,
                    initialGroup: group,
                    initialMembers: members,
                  });
                }}
                activeOpacity={0.85}
              >
                <Text style={styles.onlyMemberPrimaryBtnText}>Start adding expenses</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.onlyMemberSecondaryBtn}
                onPress={() => {
                  setOnlyMemberPromptVisible(false);
                  handleShareCode();
                }}
                activeOpacity={0.7}
              >
                <Text style={styles.onlyMemberSecondaryBtnText}>Add group members</Text>
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        </Modal>
      )}
    </View>
  );
};

const createStyles = (colors: ThemeColors, isDark: boolean) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  loaderContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },

  // Emerald Banner Header
  emeraldBanner: {
    backgroundColor: '#064E3B',
    paddingHorizontal: 16,
    paddingBottom: 20,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  bannerNavRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  bannerCircleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  bannerGroupTitle: {
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: -0.5,
    marginBottom: 14,
  },
  bannerPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  bannerActionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    gap: 6,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  bannerActionPillText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
  },

  // Status Alert Strip
  statusAlertStrip: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  statusAlertText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },

  // Sticky Pill Navigation Tabs
  stickyTabsWrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 90,
  },
  stickyHeaderWrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    backgroundColor: colors.surface,
    elevation: 4,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 3,
  },
  pillTabsContainer: {
    backgroundColor: colors.surface,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  searchBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: colors.background,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    gap: 10,
  },
  searchInputBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: Platform.OS === 'ios' ? 8 : 6,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.textPrimary,
    padding: 0,
  },
  searchResultCount: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  pillTabsScrollContent: {
    paddingHorizontal: 16,
    gap: 8,
    alignItems: 'center',
  },
  navPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
  },
  navPillActive: {
    backgroundColor: '#059669',
  },
  navPillSettleActive: {
    backgroundColor: '#EA580C',
  },
  navPillInactive: {
    backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
    borderWidth: 1,
    borderColor: colors.border,
  },
  navPillText: {
    fontSize: 13,
    fontWeight: '600',
  },
  navPillTextActive: {
    color: '#FFFFFF',
  },
  navPillTextInactive: {
    color: colors.textMuted,
  },

  // Pager Scroll
  pagerContainer: {
    flex: 1,
  },
  pageScrollContent: {
    paddingHorizontal: 0,
    paddingTop: 0,
  },
  tabBodyContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
  },

  // Section 1: Settle Up
  settledCelebrationCard: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2,
    borderWidth: 1,
    borderColor: colors.border,
  },
  settledTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 8,
  },
  toggleSettledBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 8,
    marginBottom: 28,
  },
  toggleSettledBtnText: {
    fontSize: 13,
    color: colors.textMuted,
    fontWeight: '500',
  },
  modernCheckContainer: {
    marginVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modernCheckBadge: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: isDark ? colors.surfaceSecondary : '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: isDark ? colors.border : '#A7F3D0',
  },
  settledNotice: {
    fontSize: 13,
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: 20,
    lineHeight: 18,
    maxWidth: 280,
  },

  pendingSection: {
    gap: 12,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  sectionHeading: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  sectionSubCount: {
    fontSize: 12,
    color: colors.textMuted,
    fontWeight: '500',
  },
  settlementCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
    borderWidth: 1,
    borderColor: colors.border,
  },
  settlementCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  settlementParties: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  transferArrowWrapper: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: isDark ? colors.surfaceSecondary : '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  settlementAmountBox: {
    alignItems: 'flex-end',
  },
  settlementAmountText: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  settlementSubRole: {
    fontSize: 11,
    color: colors.textMuted,
    fontWeight: '500',
  },
  settlementCardDetails: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  settlementDetailSentence: {
    fontSize: 13,
    color: colors.textMuted,
    flex: 1,
  },
  cardSettleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#059669',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
  },
  cardSettleBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  toggleSettledBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    marginTop: 6,
  },

  settledHistorySection: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 16,
    marginTop: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  settledHistoryHeader: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 12,
  },
  settledHistoryItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 12,
  },
  settledHistoryIconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: isDark ? colors.surfaceSecondary : '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  settledHistoryTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  settledHistoryDate: {
    fontSize: 11,
    color: colors.textMuted,
    marginTop: 2,
  },
  settledHistoryAmount: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.income,
    fontVariant: ['tabular-nums'],
  },
  emptySettledBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 20,
    gap: 6,
  },
  emptySettledText: {
    fontSize: 13,
    color: colors.textMuted,
  },

  // Section 2: Charts
  chartsHeroCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 18,
    marginBottom: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chartsHeroHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  chartsHeroLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6B7280',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  chartsHeroAmount: {
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '700',
    color: colors.textPrimary,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  sparkleIconBadge: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: isDark ? 'rgba(5, 150, 105, 0.2)' : colors.brandAccentLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chartsHeroDivider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: 14,
  },
  chartsHeroStatsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  chartsHeroStat: {
    flex: 1,
  },
  chartsHeroStatLabel: {
    fontSize: 11,
    color: colors.textMuted,
    fontWeight: '500',
    marginBottom: 3,
  },
  chartsHeroStatVal: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },

  chartBlockCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 18,
    marginBottom: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chartBlockHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
  },
  categoryBlockHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  clearCategoryBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: isDark ? 'rgba(5, 150, 105, 0.16)' : '#ECFDF5',
  },
  clearCategoryText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#059669',
  },
  categoryCountBadge: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
  },
  drilldownActionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    backgroundColor: isDark ? 'rgba(5, 150, 105, 0.16)' : '#ECFDF5',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(5, 150, 105, 0.3)' : '#A7F3D0',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginTop: 4,
    marginBottom: 10,
    gap: 4,
  },
  drilldownActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#059669',
  },
  chartBlockTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  emptyChartNotice: {
    fontSize: 13,
    color: '#6B7280',
    textAlign: 'center',
    paddingVertical: 12,
  },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 12,
  },
  breakdownRowSelected: {
    backgroundColor: isDark ? 'rgba(5, 150, 105, 0.12)' : '#F0FDF4',
  },
  breakdownMiddle: {
    flex: 1,
  },
  breakdownLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 5,
  },
  breakdownCategoryName: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  breakdownAmountText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  progressBarTrack: {
    height: 6,
    backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
    borderRadius: 3,
    overflow: 'hidden',
    marginVertical: 3,
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: '#059669',
    borderRadius: 3,
  },
  breakdownSubRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 2,
  },
  breakdownCountText: {
    fontSize: 11,
    color: colors.textMuted,
  },
  breakdownPercentText: {
    fontSize: 11,
    color: '#059669',
    fontWeight: '700',
  },

  memberSpendingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 12,
  },
  memberSpendingRight: {
    flex: 1,
  },
  memberSpendingName: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  memberPaidAmount: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  memberSpendingSubRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 2,
  },
  memberShareText: {
    fontSize: 11,
    color: colors.textMuted,
  },
  memberPercentText: {
    fontSize: 11,
    color: '#3B82F6',
    fontWeight: '700',
  },

  // Section 3: Balances
  currencyConvertBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: isDark ? colors.surfaceSecondary : '#ECFDF5',
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: isDark ? colors.border : '#A7F3D0',
  },
  currencyConvertTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: isDark ? colors.textPrimary : '#065F46',
    marginBottom: 2,
  },
  currencyConvertSub: {
    fontSize: 12,
    color: isDark ? colors.textMuted : '#047857',
    lineHeight: 16,
  },
  convertCurrencyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#059669',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    gap: 6,
  },
  convertCurrencyBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  currencyGroupHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  currencyGroupHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  currencyBadgeBox: {
    backgroundColor: isDark ? 'rgba(5, 150, 105, 0.2)' : '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(5, 150, 105, 0.4)' : '#A7F3D0',
  },
  currencyBadgeBoxText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#059669',
  },
  memberBalanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  memberBalanceName: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  memberBalanceStatus: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 2,
  },
  suggestedPaymentCard: {
    backgroundColor: isDark ? colors.surfaceSecondary : '#F9FAFB',
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  suggestedPaymentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  suggestedPaymentText: {
    fontSize: 13,
    marginBottom: 2,
  },
  suggestedPaymentAmount: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  cardSettleBtnSmall: {
    backgroundColor: colors.brandAccent,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
  },
  cardSettleBtnSmallText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  // Section 4: Total & Ledger
  totalHeaderContainer: {
    marginBottom: 12,
  },
  grid2x2: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  gridCard: {
    width: '48%',
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  gridCardLabel: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    color: colors.textMuted,
    marginBottom: 4,
    textTransform: 'uppercase',
  },
  gridCardValue: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  ledgerHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  ledgerHeading: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  ledgerSubText: {
    fontSize: 12,
    color: colors.textMuted,
  },
  monthHeaderContainer: {
    backgroundColor: isDark ? colors.surfaceSecondary : '#EDF0F4',
    paddingVertical: 7,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  monthHeaderText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
  },

  // Floating Action Button (Bottom Right)
  floatingAddExpenseBtn: {
    position: 'absolute',
    right: 16,
    bottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#059669',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 6,
    zIndex: 20,
  },
  floatingAddExpenseBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.2,
  },

  // Modals & Details
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalDialog: {
    backgroundColor: colors.surface,
    borderRadius: 24,
    padding: 20,
    width: '100%',
    maxWidth: 420,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 8,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  modalHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  editBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: isDark ? 'rgba(5, 150, 105, 0.2)' : '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: isDark ? '#059669' : '#A7F3D0',
  },
  trashBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.2)' : '#FEF2F2',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: isDark ? '#DC2626' : '#FECACA',
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  expenseDetailTitle: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 4,
  },
  expenseDetailAmount: {
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '700',
    color: colors.brandAccent,
    marginBottom: 4,
    fontVariant: ['tabular-nums'],
  },
  expenseDetailDate: {
    fontSize: 12,
    color: colors.textMuted,
    marginBottom: 16,
  },
  breakdownBox: {
    backgroundColor: isDark ? colors.surfaceSecondary : '#F9FAFB',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 16,
  },
  payerDetailRow: {
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    marginBottom: 10,
  },
  payerDetailText: {
    fontSize: 14,
    color: colors.textSecondary,
  },
  splitsScrollView: {
    maxHeight: 160,
  },
  splitDetailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 5,
  },
  splitMemberName: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  splitAmountText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  receiptPreviewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: isDark ? 'rgba(5, 150, 105, 0.2)' : '#ECFDF5',
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: isDark ? '#059669' : '#A7F3D0',
  },
  receiptPreviewBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#059669',
  },
  receiptFullImage: {
    width: '100%',
    height: 360,
    borderRadius: 12,
    backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
    marginVertical: 12,
  },
  receiptLocalNotice: {
    fontSize: 11,
    color: '#9CA3AF',
    textAlign: 'center',
  },

  // Only Member Prompt
  onlyMemberDialog: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 24,
    width: '100%',
    maxWidth: 340,
    alignItems: 'center',
  },
  onlyMemberTitle: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'center',
    marginBottom: 8,
  },
  onlyMemberSub: {
    fontSize: 13,
    color: colors.textMuted,
    textAlign: 'center',
    marginBottom: 20,
    lineHeight: 18,
  },
  onlyMemberPrimaryBtn: {
    width: '100%',
    backgroundColor: '#059669',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 8,
  },
  onlyMemberPrimaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  onlyMemberSecondaryBtn: {
    width: '100%',
    backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  onlyMemberSecondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },

  // Chart Timeframe Filter & Badges
  chartFilterPillsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 16,
  },
  chartFilterPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
    borderWidth: 1,
    borderColor: colors.border,
  },
  chartFilterPillActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  chartFilterPillText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  chartFilterPillTextActive: {
    color: '#FFFFFF',
  },
  memberNetBadgeGreen: {
    backgroundColor: isDark ? 'rgba(5, 150, 105, 0.2)' : '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: isDark ? '#059669' : '#A7F3D0',
  },
  memberNetBadgeGreenText: {
    fontSize: 11,
    fontWeight: '700',
    color: isDark ? '#34D399' : '#059669',
  },
  memberNetBadgeRed: {
    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.2)' : '#FEF2F2',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: isDark ? '#DC2626' : '#FECACA',
  },
  memberNetBadgeRedText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#DC2626',
  },
});

export default GroupDetailsScreen;
