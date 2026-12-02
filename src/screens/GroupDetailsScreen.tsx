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
  Image,
  useWindowDimensions,
  NativeSyntheticEvent,
  NativeScrollEvent,
  TextInput,
  KeyboardAvoidingView,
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
  Trash2,
  Camera,
  Pencil,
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
  SendHorizontal,
  ImagePlus,
  Gem,
  RefreshCw,
  Share2,
  Search,
} from 'lucide-react-native';
import { shareService } from '../services/shareService';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { getGroupById, getGroupMembers } from '../services/groups';
import { getLocalGroupById, getLocalGroupMembers, upsertRemoteGroups, upsertRemoteMembers } from '../repositories/groupRepository';
import { getGroupExpensesLocal, deleteExpenseLocal } from '../repositories/expenseRepository';
import { getGroupSettlementsLocal } from '../repositories/settlementRepository';
import { getExpenseCommentsLocal, addExpenseCommentLocal } from '../repositories/commentRepository';
import { syncService } from '../sync/syncService';
import { syncQueue } from '../sync/syncQueue';
import {
  getOptimizedSettlements,
  calculateGroupSettlementsByCurrency,
  computeNetBalancesByCurrency,
  getUserCurrencyBalances,
  parseExpensePayers,
} from '../utils/balanceCalculator';
import { filterGroupExpenses } from '../utils/expenseSearch';
import { getGroupConversionsLocal } from '../repositories/conversionRepository';
import { getGroupBudgetLocal } from '../repositories/budgetRepository';
import { calculateGroupBudgetStatus } from '../utils/budgetCalculator';
import { GroupBudgetPanel } from '../components/budget/GroupBudgetPanel';
import { CurrencyConversionModal } from '../components/currency/CurrencyConversionModal';
import { useAuth } from '../context/AuthContext';
import { useAppTheme, ThemeColors } from '../theme';
import { resolveProfilePicture } from '../utils/profilePhotoHelper';
import { MemberAvatar } from '../components/common/MemberAvatar';
import { ExpenseListItem } from '../components/common/ExpenseListItem';
import { GroupDetailsSkeleton } from '../components/common/Skeleton';
import { CategoryIcon, detectCategory } from '../components/common/CategoryIcon';
import { HierarchicalCategoryBreakdown } from '../components/common/HierarchicalCategoryBreakdown';
import {
  buildGroupCategoryBreakdown,
  isSettlementOrTransferExpense,
} from '../services/categoryDetector';
import { MonthlyTrendsChart, MonthTrendItem } from '../components/common/MonthlyTrendsChart';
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
import { ConfirmationDialog } from '../components/common/ConfirmationDialog';
import { EmptyState } from '../components/common/EmptyState';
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
  fromMinorUnit,
} from '../utils/currency';
import { useIsFocused } from '@react-navigation/native';

export const GroupDetailsScreen = ({ route, navigation }: any) => {
  const { groupId, groupName: initialGroupName, initialExpenseId } = route?.params || {};
  const consumedInitialExpenseRef = useRef(false);
  const { user } = useAuth();
  const { colors, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const { width: screenWidth } = useWindowDimensions();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);

  const scrollY = useRef(new Animated.Value(0)).current;
  const useNativeDriver = false;
  const [activeTabIndex, setActiveTabIndex] = useState<number>(0);
  const [showSettledExpenses, setShowSettledExpenses] = useState<boolean>(false);
  const [chartTimeframe, setChartTimeframe] = useState<'1M' | '3M' | 'ALL'>('ALL');
  const [selectedChartCurrency, setSelectedChartCurrency] = useState<string | null>(null);
  const [selectedChartCategory, setSelectedChartCategory] = useState<string | null>(null);
  const [isStickyActive, setIsStickyActive] = useState<boolean>(false);

  useEffect(() => {
    const listenerId = scrollY.addListener(({ value }) => {
      const shouldBeSticky = value >= COVER_SCROLL_DISTANCE;
      setIsStickyActive((prev) => (prev !== shouldBeSticky ? shouldBeSticky : prev));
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

  const [group, setGroup] = useState<Group | null>(null);
  const isPersonal = useMemo(() => Boolean(group?.type === 'personal' || group?.isPersonal), [group]);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [recordedSettlements, setRecordedSettlements] = useState<Settlement[]>([]);
  const [recordedConversions, setRecordedConversions] = useState<CurrencyConversionRecord[]>([]);
  const [groupBudget, setGroupBudget] = useState<GroupBudget | null>(null);
  const [budgetSetupVisible, setBudgetSetupVisible] = useState(false);
  const [conversionModalVisible, setConversionModalVisible] = useState(false);
  const [settleCurrency, setSettleCurrency] = useState<string>('INR');
  const [settlements, setSettlements] = useState<OptimizedSettlement[]>([]);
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

  // Expense details modal state
  const [selectedExpense, setSelectedExpense] = useState<Expense | null>(null);
  const [isDeletingExpense, setIsDeletingExpense] = useState(false);
  const [confirmDeleteExpenseVisible, setConfirmDeleteExpenseVisible] = useState(false);
  const [viewReceiptModalVisible, setViewReceiptModalVisible] = useState(false);

  const selectedExpenseReceiptUri = useMemo(() => {
    if (!selectedExpense?.tags) return null;
    const tag = selectedExpense.tags.find((t) => t.startsWith('receipt:'));
    return tag ? tag.replace(/^receipt:/, '') : null;
  }, [selectedExpense]);

  const groupCurrency = group?.currency || user?.currency || 'INR';
  const formatAmount = useCallback(
    (amt: number, curr?: string) => formatCurrency(amt, curr || groupCurrency),
    [groupCurrency]
  );

  // Comments per expense (persisted to SQLite)
  const [commentText, setCommentText] = useState('');
  const [expenseComments, setExpenseComments] = useState<
    Record<string, Array<{ id: string; author: string; text: string; time: string }>>
  >({});

  useEffect(() => {
    if (selectedExpense?.id) {
      getExpenseCommentsLocal(selectedExpense.id)
        .then((comments) => {
          setExpenseComments((prev) => ({
            ...prev,
            [selectedExpense.id]: comments.map((c) => ({
              id: c.id,
              author: c.userName,
              text: c.text,
              time: c.createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            })),
          }));
        })
        .catch((err) => console.warn('[GroupDetails] load comments failed:', err));
    }
  }, [selectedExpense?.id]);

  const handleAddComment = async () => {
    if (!commentText.trim() || !selectedExpense) return;
    const author = user?.name || 'You';
    const trimmed = commentText.trim();
    try {
      const saved = await addExpenseCommentLocal(
        selectedExpense.id,
        user?.uid || 'guest',
        author,
        trimmed
      );
      const newComment = {
        id: saved.id,
        author: saved.userName,
        text: saved.text,
        time: saved.createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setExpenseComments((prev) => ({
        ...prev,
        [selectedExpense.id]: [...(prev[selectedExpense.id] || []), newComment],
      }));
      setCommentText('');
      if (Platform.OS !== 'web') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }
    } catch (err) {
      console.warn('[GroupDetails] save comment failed:', err);
    }
  };

  // Spending trends for the selected expense category (last 3 months)
  const categoryTrends = useMemo(() => {
    if (!selectedExpense) return { categoryName: 'General', data: [] };
    const cat = detectCategory(selectedExpense.description, selectedExpense.tags);

    const expDate = new Date(selectedExpense.createdAt);
    const months: { monthLabel: string; year: number; monthIdx: number; total: number }[] = [];

    for (let i = 2; i >= 0; i--) {
      const d = new Date(expDate.getFullYear(), expDate.getMonth() - i, 1);
      months.push({
        monthLabel: d.toLocaleDateString('en-US', { month: 'short' }),
        year: d.getFullYear(),
        monthIdx: d.getMonth(),
        total: 0,
      });
    }

    expenses.forEach((e) => {
      const eCat = detectCategory(e.description, e.tags);
      if (eCat === cat) {
        const d = new Date(e.createdAt);
        const item = months.find(
          (m) => m.monthIdx === d.getMonth() && m.year === d.getFullYear()
        );
        if (item) {
          item.total += e.amount || 0;
        }
      }
    });

    const maxSpend = Math.max(...months.map((m) => m.total), 1);

    return {
      categoryName: cat,
      data: months.map((m) => ({
        ...m,
        percentage: Math.max(0, Math.min(100, (m.total / maxSpend) * 100)),
      })),
    };
  }, [selectedExpense, expenses]);

  // Load from local SQLite immediately
  const loadLocalData = async () => {
    try {
      const [localG, localM, localExp, localSet, localConv, localBudget] = await Promise.all([
        getLocalGroupById(groupId),
        getLocalGroupMembers(groupId),
        getGroupExpensesLocal(groupId),
        getGroupSettlementsLocal(groupId),
        getGroupConversionsLocal(groupId),
        getGroupBudgetLocal(groupId).catch(() => null),
      ]);
      setGroupBudget(localBudget);
      if (localG) setGroup(localG);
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
        setMembers(normalized);
      }
      if (localExp) {
        setExpenses(localExp);
        if (initialExpenseId && !consumedInitialExpenseRef.current) {
          const targetExp = localExp.find((e) => e.id === initialExpenseId);
          if (targetExp) {
            consumedInitialExpenseRef.current = true;
            setSelectedExpense(targetExp);
          }
        }
      }
      if (localSet) setRecordedSettlements(localSet);
      if (localConv) setRecordedConversions(localConv);
      setIsLoading(false);
    } catch (e) {
      console.warn('[GroupDetails] local load failed:', e);
    }
  };

  // Load group details & members from remote in background
  const fetchGroupData = async () => {
    try {
      const [g, m] = await Promise.all([
        getGroupById(groupId),
        getGroupMembers(groupId),
      ]);
      if (g) {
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
        setMembers(normalized);
      }
    } catch (e) {
      console.error('[GroupDetails] error loading group:', e);
    }
  };

  useEffect(() => {
    loadLocalData();
    fetchGroupData();

    const unsubSync = syncService.subscribeToActiveGroup(groupId, () => {
      loadLocalData();
    });

    const unsubQueue = syncQueue.subscribe(() => {
      loadLocalData();
    });

    return () => {
      unsubSync();
      unsubQueue();
    };
  }, [groupId]);

  useEffect(() => {
    if (isFocused) {
      loadLocalData();
    }
  }, [isFocused]);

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

  const handleShareCode = async () => {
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
  };

  const handleShareSelectedExpense = async () => {
    if (!selectedExpense || !group) return;
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    const selectedPayers = parseExpensePayers(selectedExpense);
    const payerName =
      selectedPayers.length > 1
        ? selectedPayers
            .map((p) => `${p.userId === user?.uid ? 'You' : getMemberName(p.userId)} (${formatAmount(p.amount, selectedExpense.currency)})`)
            .join(', ')
        : (selectedPayers[0]?.userId || selectedExpense.createdBy) === user?.uid
        ? 'You'
        : getMemberName(selectedPayers[0]?.userId || selectedExpense.createdBy);

    const message = shareService.buildExpenseShareMessage({
      groupName: group.name,
      description: selectedExpense.description,
      amount: selectedExpense.amount,
      currency: selectedExpense.currency,
      paidByName: payerName,
      date: selectedExpense.createdAt,
      splitCount: selectedExpense.splits?.length || 1,
    });

    await shareService.shareWithOptions({
      message,
      title: `Expense: ${selectedExpense.description}`,
      dialogTitle: 'Share Expense Details',
    });
  };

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

  const handleAddExpenseClick = () => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    if (!isPersonal && members.length <= 1) {
      setOnlyMemberPromptVisible(true);
    } else {
      navigation.navigate('AddExpense', {
        groupId,
        initialGroup: group,
        initialMembers: members,
      });
    }
  };

  const handleEditSelectedExpense = () => {
    if (!selectedExpense) return;
    const exp = selectedExpense;
    setSelectedExpense(null);
    navigation.navigate('AddExpense', {
      groupId,
      expenseToEdit: exp,
      initialGroup: group,
      initialMembers: members,
    });
  };

  const handleDeleteSelectedExpense = async () => {
    if (!selectedExpense) return;
    setIsDeletingExpense(true);
    try {
      await deleteExpenseLocal(groupId, selectedExpense.id);
      await loadLocalData();
      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
      setConfirmDeleteExpenseVisible(false);
      setSelectedExpense(null);
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Failed to delete expense.');
    } finally {
      setIsDeletingExpense(false);
    }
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

  // Multi-currency net balances for current user
  const myCurrencyBalances = useMemo(() => {
    if (!user?.uid) return [];
    return getUserCurrencyBalances(expenses, members, recordedSettlements, user.uid, recordedConversions);
  }, [expenses, members, recordedSettlements, user?.uid, recordedConversions]);

  // Distinct currencies active across all expenses, settlements and conversions in this group
  const groupActiveCurrencies = useMemo(() => {
    const set = new Set<string>();
    if (group?.currency) set.add(group.currency);
    expenses.forEach((e) => {
      if (e.currency) set.add(e.currency);
    });
    recordedSettlements.forEach((s) => {
      if (s.currency) set.add(s.currency);
    });
    recordedConversions.forEach((c) => {
      if (c.sourceCurrency) set.add(c.sourceCurrency);
      if (c.targetCurrency) set.add(c.targetCurrency);
    });
    if (set.size === 0) set.add('INR');
    return Array.from(set);
  }, [group?.currency, expenses, recordedSettlements, recordedConversions]);

  // Totals grouped by currency to avoid cross-currency summing
  const totalsByCurrency = useMemo(() => {
    const map = new Map<string, { total: number; myPaid: number; myShare: number }>();
    expenses.forEach((e) => {
      if (e.isDeleted) return;
      const curr = normalizeCurrencyCode(e.currency || group?.currency || 'INR');
      const existing = map.get(curr) || { total: 0, myPaid: 0, myShare: 0 };
      existing.total += e.amount || 0;
      if (user?.uid) {
        existing.myPaid += parseExpensePayers(e)
          .filter((p) => p.userId === user.uid)
          .reduce((sum, p) => sum + p.amount, 0);
      }
      if (user?.uid && e.splits) {
        const mySplit = e.splits.find((s) => s.userId === user.uid);
        if (mySplit) {
          existing.myShare += mySplit.amount || 0;
        }
      }
      map.set(curr, existing);
    });
    return Array.from(map.entries()).map(([currency, data]) => ({
      currency,
      ...data,
    }));
  }, [expenses, group?.currency, user?.uid]);

  // Legacy single netBalance for GroupCoverHeader fallback
  const { netBalance } = useMemo(() => {
    if (!user) return { netBalance: 0 };
    const primaryBalance = myCurrencyBalances.find(
      (b) => b.currency === (group?.currency || 'INR')
    );
    return { netBalance: primaryBalance ? primaryBalance.balance : (myCurrencyBalances[0]?.balance || 0) };
  }, [myCurrencyBalances, group?.currency, user]);

  const isSettled = useMemo(() => {
    if (myCurrencyBalances.length === 0) return true;
    return myCurrencyBalances.every((b) => Math.abs(b.balance) < 0.01);
  }, [myCurrencyBalances]);

  // Total expense amounts (single default currency or total sum)
  const totalExpensesAmount = useMemo(() => {
    return expenses.reduce((sum, e) => sum + (e.amount || 0), 0);
  }, [expenses]);

  const myPaidAmount = useMemo(() => {
    if (!user) return 0;
    return expenses
      .filter((e) => !e.isDeleted)
      .reduce(
        (sum, e) =>
          sum +
          parseExpensePayers(e)
            .filter((p) => p.userId === user.uid)
            .reduce((s, p) => s + p.amount, 0),
        0
      );
  }, [expenses, user]);

  const myShareAmount = useMemo(() => {
    if (!user) return 0;
    return expenses.reduce((sum, e) => {
      const mySplit = e.splits?.find((s) => s.userId === user.uid);
      return sum + (mySplit ? mySplit.amount : 0);
    }, 0);
  }, [expenses, user]);

  // Chart Timeframe Filtered Expenses (active, non-deleted, non-settlement/transfer)
  const chartFilteredExpenses = useMemo(() => {
    const active = expenses.filter((e) => !e.isDeleted && !isSettlementOrTransferExpense(e));
    if (chartTimeframe === 'ALL') return active;
    const now = new Date();
    const cutoff = new Date();
    if (chartTimeframe === '1M') {
      cutoff.setMonth(now.getMonth() - 1);
    } else if (chartTimeframe === '3M') {
      cutoff.setMonth(now.getMonth() - 3);
    }
    const cutoffTime = cutoff.getTime();
    return active.filter((e) => new Date(e.createdAt).getTime() >= cutoffTime);
  }, [expenses, chartTimeframe]);

  const availableChartCurrencies = useMemo(() => {
    const set = new Set<string>();
    chartFilteredExpenses.forEach((e) => {
      set.add(normalizeCurrencyCode(e.currency || groupCurrency));
    });
    return Array.from(set);
  }, [chartFilteredExpenses, groupCurrency]);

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
      chartFilteredExpenses.filter(
        (e) => normalizeCurrencyCode(e.currency || groupCurrency) === activeChartCurrency
      ),
    [chartFilteredExpenses, groupCurrency, activeChartCurrency]
  );

  // Context-Aware Group Category Breakdown (Donut + Subcategories + Custom Categories + Drilldown)
  const groupChartSummary = useMemo(
    () =>
      buildGroupCategoryBreakdown(chartCurrencyExpenses, {
        group,
        userId: user?.uid || '',
        currency: activeChartCurrency,
        fallbackCurrency: groupCurrency,
      }),
    [chartCurrencyExpenses, group, user?.uid, activeChartCurrency, groupCurrency]
  );

  const hierarchicalChartCategories = groupChartSummary.categories;
  const filteredTotalExpensesAmount = groupChartSummary.totalSpending;

  const filteredMyShareAmount = useMemo(() => {
    if (!user) return 0;
    return chartCurrencyExpenses.reduce((sum, e) => {
      const mySplit = e.splits?.find((s) => s.userId === user.uid);
      return sum + (mySplit ? mySplit.amount : 0);
    }, 0);
  }, [chartCurrencyExpenses, user]);

  // 6-month historical spending trends (currency-isolated)
  const monthlyTrendsData = useMemo<MonthTrendItem[]>(() => {
    const now = new Date();
    const months: MonthTrendItem[] = [];

    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({
        monthLabel: d.toLocaleDateString('en-US', { month: 'short' }),
        year: d.getFullYear(),
        monthIdx: d.getMonth(),
        total: 0,
        count: 0,
      });
    }

    expenses
      .filter(
        (e) => !e.isDeleted && normalizeCurrencyCode(e.currency || groupCurrency) === activeChartCurrency
      )
      .forEach((e) => {
        const d = new Date(e.createdAt);
        const match = months.find(
          (m) => m.monthIdx === d.getMonth() && m.year === d.getFullYear()
        );
        if (match) {
          match.total += e.amount || 0;
          match.count += 1;
        }
      });

    return months;
  }, [expenses, groupCurrency, activeChartCurrency]);

  // Per-member breakdown & net balance calculation
  const memberBalances = useMemo(() => {
    const paidMap = new Map<string, number>();
    const shareMap = new Map<string, number>();

    members.forEach((m) => {
      paidMap.set(m.userId, 0);
      shareMap.set(m.userId, 0);
    });

    expenses.forEach((e) => {
      if (e.isDeleted) return;
      parseExpensePayers(e).forEach((p) => {
        paidMap.set(p.userId, (paidMap.get(p.userId) || 0) + p.amount);
      });
      e.splits?.forEach((s) => {
        shareMap.set(s.userId, (shareMap.get(s.userId) || 0) + s.amount);
      });
    });

    const settlementNetMap = new Map<string, number>();
    members.forEach((m) => settlementNetMap.set(m.userId, 0));
    recordedSettlements.forEach((s) => {
      settlementNetMap.set(s.fromUserId, (settlementNetMap.get(s.fromUserId) || 0) + s.amount);
      settlementNetMap.set(s.toUserId, (settlementNetMap.get(s.toUserId) || 0) - s.amount);
    });

    const currentUserPhoto = user
      ? resolveProfilePicture(user).displayUrl || user.imageUrl || user.photoURL || user.googlePhotoUrl
      : null;

    return members.map((m) => {
      const totalPaid = paidMap.get(m.userId) || 0;
      const totalShare = shareMap.get(m.userId) || 0;
      const settlementAdj = settlementNetMap.get(m.userId) || 0;
      const net = totalPaid - totalShare + settlementAdj;
      const percentage = totalExpensesAmount > 0 ? (totalPaid / totalExpensesAmount) * 100 : 0;
      const isMe = m.userId === user?.uid;
      const name = isMe && user?.name ? user.name : m.userName;
      const photo = isMe ? (currentUserPhoto || m.imageUrl) : m.imageUrl;

      return {
        userId: m.userId,
        userName: name,
        imageUrl: photo,
        totalPaid,
        totalShare,
        net,
        percentage,
        isMe,
      };
    });
  }, [members, expenses, recordedSettlements, totalExpensesAmount, user]);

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
    const paidMap = new Map<string, number>();
    const shareMap = new Map<string, number>();

    members.forEach((m) => {
      paidMap.set(m.userId, 0);
      shareMap.set(m.userId, 0);
    });

    chartCurrencyExpenses.forEach((e) => {
      if (e.isDeleted) return;
      parseExpensePayers(e).forEach((p) => {
        paidMap.set(p.userId, (paidMap.get(p.userId) || 0) + p.amount);
      });
      e.splits?.forEach((s) => {
        shareMap.set(s.userId, (shareMap.get(s.userId) || 0) + s.amount);
      });
    });

    const currentUserPhoto = user
      ? resolveProfilePicture(user).displayUrl || user.imageUrl || user.photoURL || user.googlePhotoUrl
      : null;

    return members.map((m) => {
      const totalPaid = paidMap.get(m.userId) || 0;
      const totalShare = shareMap.get(m.userId) || 0;
      const net = totalPaid - totalShare;
      const percentage =
        filteredTotalExpensesAmount > 0 ? (totalPaid / filteredTotalExpensesAmount) * 100 : 0;
      const isMe = m.userId === user?.uid;
      const name = isMe && user?.name ? user.name : m.userName;
      const photo = isMe ? (currentUserPhoto || m.imageUrl) : m.imageUrl;

      return {
        userId: m.userId,
        userName: name,
        imageUrl: photo,
        totalPaid,
        totalShare,
        net,
        percentage,
        isMe,
      };
    });
  }, [members, chartCurrencyExpenses, filteredTotalExpensesAmount, user]);

  // Member balances grouped by currency
  const memberBalancesByCurrency = useMemo(() => {
    return groupActiveCurrencies.map((curr) => {
      const paidMap = new Map<string, number>();
      const shareMap = new Map<string, number>();
      members.forEach((m) => {
        paidMap.set(m.userId, 0);
        shareMap.set(m.userId, 0);
      });

      expenses
        .filter((e) => !e.isDeleted && normalizeCurrencyCode(e.currency || group?.currency || 'INR') === curr)
        .forEach((e) => {
          parseExpensePayers(e).forEach((p) => {
            paidMap.set(p.userId, (paidMap.get(p.userId) || 0) + p.amount);
          });
          e.splits?.forEach((s) => {
            shareMap.set(s.userId, (shareMap.get(s.userId) || 0) + s.amount);
          });
        });

      const settlementNetMap = new Map<string, number>();
      members.forEach((m) => settlementNetMap.set(m.userId, 0));
      recordedSettlements
        .filter((s) => (s.currency || group?.currency || 'INR') === curr)
        .forEach((s) => {
          settlementNetMap.set(s.fromUserId, (settlementNetMap.get(s.fromUserId) || 0) + s.amount);
          settlementNetMap.set(s.toUserId, (settlementNetMap.get(s.toUserId) || 0) - s.amount);
        });

      recordedConversions.forEach((conv) => {
        const srcAmt = fromMinorUnit(conv.sourceAmountMinor, conv.sourceCurrency);
        const tgtAmt = fromMinorUnit(conv.targetAmountMinor, conv.targetCurrency);
        if (conv.sourceCurrency === curr) {
          settlementNetMap.set(conv.createdBy, (settlementNetMap.get(conv.createdBy) || 0) + srcAmt);
        } else if (conv.targetCurrency === curr) {
          settlementNetMap.set(conv.createdBy, (settlementNetMap.get(conv.createdBy) || 0) - tgtAmt);
        }
      });

      const currentUserPhoto = user
        ? resolveProfilePicture(user).displayUrl || user.imageUrl || user.photoURL || user.googlePhotoUrl
        : null;

      const memberRows = members.map((m) => {
        const totalPaid = paidMap.get(m.userId) || 0;
        const totalShare = shareMap.get(m.userId) || 0;
        const settlementAdj = settlementNetMap.get(m.userId) || 0;
        const net = totalPaid - totalShare + settlementAdj;
        const isMe = m.userId === user?.uid;
        const name = isMe && user?.name ? user.name : m.userName;
        const photo = isMe ? (currentUserPhoto || m.imageUrl) : m.imageUrl;

        return {
          userId: m.userId,
          userName: name,
          imageUrl: photo,
          totalPaid,
          totalShare,
          net,
          isMe,
        };
      });

      return {
        currency: curr,
        members: memberRows,
        hasActivity: memberRows.some((m) => Math.abs(m.net) > 0.001 || m.totalPaid > 0),
      };
    }).filter((grp) => grp.hasActivity);
  }, [groupActiveCurrencies, members, expenses, group?.currency, recordedSettlements, recordedConversions, user]);

  const hasCover = Boolean(group?.coverPhoto?.imageUrl?.trim() || group?.bannerUrl?.trim());

  const headerBudgetSummary = useMemo(() => {
    if (!group || isPersonal || !groupBudget) return null;
    return calculateGroupBudgetStatus(groupBudget, expenses, new Date(), recordedConversions, {
      isPersonalGroup: false,
    });
  }, [group, isPersonal, groupBudget, expenses, recordedConversions]);

  // Shared scrollable cover header with inline navigation pill tabs
  const renderSharedHeader = () => (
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
        !isPersonal && headerBudgetSummary ? () => handleTabPress(5) : undefined
      }
    >
      <GroupPillTabs
        activeTabIndex={activeTabIndex}
        onTabPress={handleTabPress}
        hasCover={hasCover}
        tabs={isPersonal ? PERSONAL_TABS : TABS}
      />
    </GroupCoverHeader>
  );

  const handleOpenSearch = useCallback(() => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    if (activeTabIndex !== 0) {
      setActiveTabIndex(0);
      scrollY.setValue(0);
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

  // Page navigation handling
  const handleTabPress = (index: number) => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    setActiveTabIndex(index);
    setIsStickyActive(false);
    scrollY.setValue(0);
  };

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

  // Section 0: Expenses (Default)
  const renderExpensesSection = () => {
    const isSearching = expenseSearchQuery.trim().length > 0;

    return (
      <FlatList
        style={{ flex: 1 }}
        data={filteredExpenses}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={renderSharedHeader}
        keyboardShouldPersistTaps="handled"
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
        renderItem={({ item, index }) => {
          const dateObj = new Date(item.createdAt);
          const currentMonthYear = dateObj.toLocaleDateString('en-US', {
            month: 'long',
            year: 'numeric',
          });
          const prevMonthYear =
            index > 0
              ? new Date(filteredExpenses[index - 1].createdAt).toLocaleDateString('en-US', {
                  month: 'long',
                  year: 'numeric',
                })
              : null;
          const showMonthHeader = currentMonthYear !== prevMonthYear;

          return (
            <View>
              {showMonthHeader && (
                <View style={styles.monthHeaderContainer}>
                  <Text style={styles.monthHeaderText}>{currentMonthYear}</Text>
                </View>
              )}
              <ExpenseListItem
                expense={item}
                currentUserId={user?.uid || ''}
                payerName={(() => {
                  const payers = parseExpensePayers(item);
                  if (payers.length > 1) return `${payers.length} people`;
                  return getMemberName(payers[0]?.userId || item.createdBy);
                })()}
                onPress={() => setSelectedExpense(item)}
              />
            </View>
          );
        }}
        ListEmptyComponent={
          isSearching ? (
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
          )
        }
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
            colors={['#059669']}
            tintColor="#059669"
          />
        }
      />
    );
  };

  // Section 1: Settle Up
  const renderSettleUpSection = () => {
    const myPendingDebts = settlements.filter((s) => s.fromUserId === user?.uid);
    const myPendingCredits = settlements.filter((s) => s.toUserId === user?.uid);
    const hasMySettlements = myPendingDebts.length > 0 || myPendingCredits.length > 0;

    return (
      <ScrollView
        style={{ flex: 1 }}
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
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
            colors={['#059669']}
            tintColor="#059669"
          />
        }
      >
        {renderSharedHeader()}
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
                    </Text>
                  </View>
                  <Text style={styles.settledHistoryAmount}>
                    {formatAmount(rec.amount, rec.currency)}
                  </Text>
                  <TouchableOpacity
                    onPress={() => handleShareSettlementRecord(rec)}
                    style={{ padding: 6, marginLeft: 8 }}
                    activeOpacity={0.7}
                    accessibilityLabel="Share payment receipt"
                  >
                    <Share2 size={16} color={colors.textMuted} />
                  </TouchableOpacity>
                </View>
              ))
            )}
          </View>
        )}
        </View>
      </ScrollView>
    );
  };

  // Section 2: Charts
  const renderChartsSection = () => {
    return (
      <ScrollView
        style={{ flex: 1 }}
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
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
            colors={['#059669']}
            tintColor="#059669"
          />
        }
      >
        {renderSharedHeader()}
        <View style={styles.tabBodyContent}>
          {/* Timeframe Filter Selector */}
        <View style={styles.chartFilterPillsRow}>
          {(['1M', '3M', 'ALL'] as const).map((tf) => {
            const isSelected = chartTimeframe === tf;
            const label = tf === '1M' ? 'This month' : tf === '3M' ? 'Past 3 months' : 'All-time';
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
                  members.length > 0 ? filteredTotalExpensesAmount / members.length : 0,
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
              : 'All-time'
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
            <MonthlyTrendsChart data={monthlyTrendsData} height={170} />
          </View>
        </View>

        {/* Member-Wise Spending & Contribution (Amount Paid vs Fair Share) */}
        <View style={styles.chartBlockCard}>
          <View style={styles.chartBlockHeader}>
            <Users size={18} color="#059669" />
            <Text style={styles.chartBlockTitle}>Member Spending & Contribution</Text>
          </View>

          {filteredMemberSpending.map((m) => {
            const isOverpaid = m.net > 0.01;
            const isUnderpaid = m.net < -0.01;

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
                          width: `${Math.min(100, Math.max(3, m.percentage))}%`,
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
      </ScrollView>
    );
  };

  // Section 5: Budget (Shared group budget dashboard & setup)
  const renderBudgetSection = () => {
    return (
      <ScrollView
        style={{ flex: 1 }}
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
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
            colors={['#059669']}
            tintColor="#059669"
          />
        }
      >
        {renderSharedHeader()}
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
      </ScrollView>
    );
  };

  // Section 3: Balances
  const renderBalancesSection = () => {
    return (
      <ScrollView
        style={{ flex: 1 }}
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
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
            colors={['#059669']}
            tintColor="#059669"
          />
        }
      >
        {renderSharedHeader()}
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
                  const isOwed = m.net > 0.01;
                  const owes = m.net < -0.01;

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
      </ScrollView>
    );
  };

  // Section 4: Total & Overview
  const renderTotalSection = () => {
    return (
      <ScrollView
        style={{ flex: 1 }}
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
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
            colors={['#059669']}
            tintColor="#059669"
          />
        }
      >
        {renderSharedHeader()}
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
                  <Text style={styles.gridCardValue}>{expenses.length}</Text>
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

          {/* Member Spending Summary */}
          <View style={styles.chartBlockCard}>
            <View style={styles.chartBlockHeader}>
              <Users size={18} color="#059669" />
              <Text style={styles.chartBlockTitle}>Member Spending Summary</Text>
            </View>

            {memberBalances.map((m) => (
              <View key={`total-member-${m.userId}`} style={styles.breakdownRow}>
                <MemberAvatar name={m.userName} imageUrl={m.imageUrl} size={36} />
                <View style={styles.breakdownMiddle}>
                  <View style={styles.breakdownLabelRow}>
                    <Text style={styles.breakdownCategoryName}>
                      {m.userName} {m.isMe ? '(You)' : ''}
                    </Text>
                    <Text style={styles.breakdownAmountText}>{formatAmount(m.totalPaid)}</Text>
                  </View>
                  <View style={styles.breakdownSubRow}>
                    <Text style={styles.breakdownCountText}>
                      Fair share: {formatAmount(m.totalShare)}
                    </Text>
                    <Text
                      style={[
                        styles.breakdownPercentText,
                        m.net > 0.01
                          ? { color: '#059669' }
                          : m.net < -0.01
                          ? { color: '#DC2626' }
                          : { color: '#6B7280' },
                      ]}
                    >
                      {m.net > 0.01
                        ? `+${formatAmount(m.net)}`
                        : m.net < -0.01
                        ? `-${formatAmount(Math.abs(m.net))}`
                        : 'settled'}
                    </Text>
                  </View>
                </View>
              </View>
            ))}
          </View>
        </View>
      </ScrollView>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Active Tab Scroll Content */}
      {isLoading ? (
        <GroupDetailsSkeleton />
      ) : (
        <View style={{ flex: 1 }}>
          {isPersonal ? (
            <>
              {activeTabIndex === 0 && renderExpensesSection()}
              {activeTabIndex === 1 && renderTotalSection()}
              {activeTabIndex === 2 && renderChartsSection()}
            </>
          ) : (
            <>
              {activeTabIndex === 0 && renderExpensesSection()}
              {activeTabIndex === 1 && renderSettleUpSection()}
              {activeTabIndex === 2 && renderBalancesSection()}
              {activeTabIndex === 3 && renderTotalSection()}
              {activeTabIndex === 4 && renderChartsSection()}
              {activeTabIndex === 5 && renderBudgetSection()}
            </>
          )}
        </View>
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
          tabs={isPersonal ? PERSONAL_TABS : TABS}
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
        }}
        groupId={groupId}
        settlements={settlements}
        currentUserId={user?.uid || ''}
        groupCurrency={settleCurrency || group?.currency || 'INR'}
        members={members}
        prefill={settlePrefill}
        onSuccess={() => {
          fetchGroupData();
          loadLocalData();
        }}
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

      {/* Full-Screen Expense Detail Screen (Matching Reference Design) */}
      {selectedExpense && (
        <Modal
          visible={!!selectedExpense}
          animationType="slide"
          presentationStyle="fullScreen"
          onRequestClose={() => setSelectedExpense(null)}
        >
          <KeyboardAvoidingView
            style={{ flex: 1, backgroundColor: colors.background }}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            {/* Top Mint Header Bar (Splitwise Screenshot Design) */}
            <View style={[styles.expDetailTopBar, { paddingTop: insets.top + 8, backgroundColor: isDark ? colors.surfaceSecondary : '#DCEDE2' }]}>
              <View style={styles.expDetailNavRow}>
                <TouchableOpacity
                  onPress={() => setSelectedExpense(null)}
                  style={styles.expDetailIconBtn}
                  activeOpacity={0.7}
                  accessibilityLabel="Back"
                >
                  <ArrowLeft size={22} color={colors.textPrimary} strokeWidth={2.4} />
                </TouchableOpacity>

                <View style={styles.expDetailRightActions}>
                  <TouchableOpacity
                    onPress={handleShareSelectedExpense}
                    style={styles.expDetailIconBtn}
                    activeOpacity={0.7}
                    accessibilityLabel="Share expense"
                  >
                    <Share2 size={22} color={colors.textPrimary} strokeWidth={2.2} />
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => {
                      if (selectedExpenseReceiptUri) {
                        setViewReceiptModalVisible(true);
                      } else {
                        Alert.alert(
                          'No Receipt Attached',
                          'You can edit this expense to attach a receipt photo.',
                          [
                            { text: 'Cancel', style: 'cancel' },
                            { text: 'Edit Expense', onPress: handleEditSelectedExpense },
                          ]
                        );
                      }
                    }}
                    style={styles.expDetailIconBtn}
                    activeOpacity={0.7}
                    accessibilityLabel="Receipt photo"
                  >
                    <ImagePlus size={22} color={colors.textPrimary} strokeWidth={2.2} />
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setConfirmDeleteExpenseVisible(true)}
                    style={styles.expDetailIconBtn}
                    activeOpacity={0.7}
                    accessibilityLabel="Delete expense"
                  >
                    <Trash2 size={22} color={colors.textPrimary} strokeWidth={2.2} />
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={handleEditSelectedExpense}
                    style={styles.expDetailIconBtn}
                    activeOpacity={0.7}
                    accessibilityLabel="Edit expense"
                  >
                    <Pencil size={22} color={colors.textPrimary} strokeWidth={2.2} />
                  </TouchableOpacity>
                </View>
              </View>

              {/* Category Icon Placed Inside Mint Header Bar */}
              <View style={styles.expDetailHeaderIconRow}>
                <CategoryIcon
                  description={selectedExpense.description}
                  tags={selectedExpense.tags}
                  size={46}
                />
              </View>
            </View>

            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={[
                styles.expDetailScrollContent,
                { paddingBottom: Math.max(insets.bottom + 80, 100) },
              ]}
              showsVerticalScrollIndicator={false}
            >
              {/* Title, Amount & Date */}
              <View style={[styles.expDetailHeroSection, { backgroundColor: colors.surface }]}>
                <Text style={[styles.expDetailTitleText, { color: colors.textPrimary }]}>{selectedExpense.description}</Text>
                <Text style={[styles.expDetailAmountText, { color: colors.textPrimary }]}>
                  {formatAmount(selectedExpense.amount, selectedExpense.currency)}
                </Text>
                <Text style={[styles.expDetailAddedDate, { color: colors.textMuted }]}>
                  Added by{' '}
                  {(() => {
                    const creatorId =
                      selectedExpense.createdBy ||
                      parseExpensePayers(selectedExpense)[0]?.userId ||
                      '';
                    return creatorId === user?.uid ? 'you' : getMemberName(creatorId);
                  })()}{' '}
                  on{' '}
                  {new Date(selectedExpense.createdAt).toLocaleDateString('en-GB', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  })}
                </Text>
              </View>

              {/* Payer and Tree Splits Breakdown */}
              <View style={[styles.expDetailTreeSection, { borderTopColor: colors.border }]}>
                {/* Payer Row */}
                {(() => {
                  const detailPayers = parseExpensePayers(selectedExpense);
                  if (detailPayers.length > 1) {
                    return detailPayers.map((p) => (
                      <View key={`payer-row-${p.userId}`} style={styles.treePayerRow}>
                        <MemberAvatar
                          name={getMemberName(p.userId)}
                          imageUrl={memberPhotoMap.get(p.userId)}
                          size={42}
                        />
                        <Text style={[styles.treePayerText, { color: colors.textPrimary }]}>
                          {p.userId === user?.uid ? 'You' : getMemberName(p.userId)}{' '}
                          paid {formatAmount(p.amount, selectedExpense.currency)}
                        </Text>
                      </View>
                    ));
                  }
                  const singlePayerId =
                    detailPayers[0]?.userId || selectedExpense.createdBy;
                  return (
                    <View style={styles.treePayerRow}>
                      <MemberAvatar
                        name={getMemberName(singlePayerId)}
                        imageUrl={memberPhotoMap.get(singlePayerId)}
                        size={42}
                      />
                      <Text style={[styles.treePayerText, { color: colors.textPrimary }]}>
                        {singlePayerId === user?.uid ? 'You' : getMemberName(singlePayerId)}{' '}
                        paid {formatAmount(selectedExpense.amount, selectedExpense.currency)}
                      </Text>
                    </View>
                  );
                })()}

                {/* Tree Branches for Splits */}
                <View style={styles.treeBranchesContainer}>
                  {selectedExpense.splits.map((s, idx) => {
                    const isMe = s.userId === user?.uid;
                    const memberName = getMemberName(s.userId);
                    const isLast = idx === selectedExpense.splits.length - 1;

                    return (
                      <View key={s.userId} style={styles.treeBranchRow}>
                        <View style={styles.treeBranchLines}>
                          <View
                            style={[
                              styles.treeVerticalLine,
                              { backgroundColor: colors.border },
                              isLast && { height: 16 },
                            ]}
                          />
                          <View style={[styles.treeHorizontalLine, { backgroundColor: colors.border }]} />
                        </View>
                        <Text style={[styles.treeSplitText, { color: colors.textPrimary }]}>
                          {isMe ? 'You owe' : `${memberName} owes`}{' '}
                          <Text style={{ fontWeight: '600' }}>{formatAmount(s.amount, selectedExpense.currency)}</Text>
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>

              {/* Spending Trends Section */}
              <View style={[styles.spendingTrendsSection, { borderTopColor: colors.border }]}>
                <Text style={[styles.spendingTrendsTitle, { color: colors.textPrimary }]}>
                  Spending trends for {group?.name || 'Group'} :: {categoryTrends.categoryName}
                </Text>

                <View style={styles.trendsChartCard}>
                  {categoryTrends.data.map((m, idx) => (
                    <View key={`trend-${m.monthLabel}-${idx}`} style={styles.trendMonthRow}>
                      <Text style={[styles.trendMonthLabel, { color: colors.textMuted }]}>{m.monthLabel}</Text>
                      <View style={[styles.trendAxisLine, { backgroundColor: colors.border }]} />
                      <View style={styles.trendBarContainer}>
                        <View
                          style={[
                            styles.trendBarFill,
                            isDark && { backgroundColor: colors.surfaceSecondary },
                            { width: `${Math.min(100, Math.max(m.total > 0 ? 8 : 0, m.percentage))}%` },
                          ]}
                        />
                      </View>
                      <Text style={[styles.trendMonthAmount, { color: colors.textPrimary }]}>{formatAmount(m.total)}</Text>
                    </View>
                  ))}
                </View>

                {/* Violet "View more charts" Button */}
                <TouchableOpacity
                  style={styles.viewMoreChartsBtn}
                  onPress={() => {
                    setSelectedExpense(null);
                    handleTabPress(2); // Switches smoothly to Charts tab
                  }}
                  activeOpacity={0.85}
                >
                  <Gem size={15} color="#FFFFFF" strokeWidth={2.2} style={{ marginRight: 8 }} />
                  <Text style={styles.viewMoreChartsBtnText}>View more charts</Text>
                </TouchableOpacity>
              </View>

              {/* Comments Display (if any) */}
              {expenseComments[selectedExpense.id]?.length > 0 && (
                <View style={[styles.commentsListSection, { borderTopColor: colors.border }]}>
                  <Text style={[styles.commentsSectionHeader, { color: colors.textPrimary }]}>Comments</Text>
                  {expenseComments[selectedExpense.id].map((c) => (
                    <View key={c.id} style={[styles.commentItem, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
                      <View style={styles.commentHeaderRow}>
                        <Text style={[styles.commentAuthor, { color: colors.textPrimary }]}>{c.author}</Text>
                        <Text style={[styles.commentTime, { color: colors.textMuted }]}>{c.time}</Text>
                      </View>
                      <Text style={[styles.commentText, { color: colors.textPrimary }]}>{c.text}</Text>
                    </View>
                  ))}
                </View>
              )}
            </ScrollView>

            {/* Bottom Add Comment Bar */}
            <View
              style={[
                styles.bottomCommentBar,
                { backgroundColor: colors.surface, borderTopColor: colors.border, paddingBottom: Math.max(insets.bottom, Platform.OS === 'android' ? 24 : 16) + 8 },
              ]}
            >
              <View style={[styles.commentInputWrapper, { backgroundColor: colors.inputBackground, borderColor: colors.border }]}>
                <TextInput
                  style={[styles.commentInput, { color: colors.textPrimary }]}
                  placeholder="Add a comment"
                  placeholderTextColor={colors.textMuted}
                  value={commentText}
                  onChangeText={setCommentText}
                  onSubmitEditing={handleAddComment}
                />
                <TouchableOpacity
                  onPress={handleAddComment}
                  style={styles.commentSendBtn}
                  activeOpacity={0.7}
                  disabled={!commentText.trim()}
                >
                  <SendHorizontal
                    size={20}
                    color={commentText.trim() ? colors.primary : colors.textMuted}
                    strokeWidth={2.2}
                  />
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      )}

      {/* Full-Screen Local Receipt Viewer Modal */}
      {selectedExpenseReceiptUri && (
        <Modal
          visible={viewReceiptModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setViewReceiptModalVisible(false)}
        >
          <View style={styles.modalBackdrop}>
            <View style={[styles.modalDialog, { maxHeight: '85%' }]}>
              <View style={styles.modalHeaderRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Camera size={20} color="#059669" />
                  <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary }}>
                    Receipt Photo
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setViewReceiptModalVisible(false)}
                  style={styles.closeBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Close receipt photo"
                >
                  <X size={20} color="#6B6B6B" />
                </TouchableOpacity>
              </View>

              <Image
                source={{ uri: selectedExpenseReceiptUri }}
                style={styles.receiptFullImage}
                resizeMode="contain"
              />
              <Text style={styles.receiptLocalNotice}>
                Stored locally on this device only (not uploaded to cloud)
              </Text>
            </View>
          </View>
        </Modal>
      )}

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

      {/* Delete Expense Confirmation */}
      <ConfirmationDialog
        visible={confirmDeleteExpenseVisible}
        onDismiss={() => setConfirmDeleteExpenseVisible(false)}
        onConfirm={handleDeleteSelectedExpense}
        title="Delete Expense?"
        message="Are you sure you want to delete this expense? Balances will be recalculated."
        confirmLabel="Delete"
        isDestructive
        isLoading={isDeletingExpense}
        icon="trash"
      />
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

  // Full-Screen Expense Detail Screen Styles (Reference Matching)
  expDetailTopBar: {
    backgroundColor: isDark ? colors.surfaceSecondary : '#DCEDE2',
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  expDetailNavRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  expDetailIconBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  expDetailRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  expDetailHeaderIconRow: {
    paddingTop: 12,
    paddingHorizontal: 4,
  },
  expDetailScrollContent: {
    paddingBottom: 24,
  },
  expDetailHeroSection: {
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 20,
    backgroundColor: colors.surface,
  },
  expDetailCategoryIconWrapper: {
    marginBottom: 8,
  },
  expDetailTitleText: {
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '700',
    color: colors.textPrimary,
    letterSpacing: -0.3,
  },
  expDetailAmountText: {
    fontSize: 34,
    lineHeight: 42,
    fontWeight: '700',
    color: colors.textPrimary,
    marginTop: 2,
    marginBottom: 6,
    fontVariant: ['tabular-nums'],
  },
  expDetailAddedDate: {
    fontSize: 13,
    color: colors.textMuted,
    fontWeight: '400',
  },
  expDetailTreeSection: {
    paddingHorizontal: 20,
    paddingVertical: 18,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  treePayerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  treePayerText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  treeBranchesContainer: {
    marginTop: 4,
  },
  treeBranchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 34,
  },
  treeBranchLines: {
    width: 42,
    height: 34,
    position: 'relative',
    justifyContent: 'center',
  },
  treeVerticalLine: {
    position: 'absolute',
    left: 20,
    top: 0,
    bottom: 0,
    width: 1.5,
    backgroundColor: colors.border,
  },
  treeHorizontalLine: {
    position: 'absolute',
    left: 20,
    top: 16,
    width: 18,
    height: 1.5,
    backgroundColor: colors.border,
  },
  treeSplitText: {
    fontSize: 14,
    color: colors.textSecondary,
  },
  spendingTrendsSection: {
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 20,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  spendingTrendsTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 16,
  },
  trendsChartCard: {
    marginBottom: 8,
  },
  trendMonthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  trendMonthLabel: {
    width: 38,
    fontSize: 13,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  trendAxisLine: {
    width: 1.5,
    height: 24,
    backgroundColor: colors.border,
    marginRight: 10,
  },
  trendBarContainer: {
    flex: 1,
    height: 22,
    justifyContent: 'center',
    marginRight: 12,
  },
  trendBarFill: {
    height: 20,
    backgroundColor: isDark ? 'rgba(5, 150, 105, 0.3)' : '#D1FAE5',
    borderRadius: 4,
  },
  trendMonthAmount: {
    minWidth: 70,
    textAlign: 'right',
    fontSize: 13,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  viewMoreChartsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#6D28D9',
    paddingVertical: 11,
    paddingHorizontal: 22,
    borderRadius: 8,
    alignSelf: 'center',
    marginTop: 20,
    shadowColor: '#6D28D9',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 3,
  },
  viewMoreChartsBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  commentsListSection: {
    paddingHorizontal: 20,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  commentsSectionHeader: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 10,
  },
  commentItem: {
    backgroundColor: isDark ? colors.surfaceSecondary : '#F9FAFB',
    borderRadius: 12,
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  commentHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 3,
  },
  commentAuthor: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  commentTime: {
    fontSize: 10,
    color: colors.textMuted,
  },
  commentText: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  bottomCommentBar: {
    backgroundColor: colors.surface,
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  commentInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? colors.surfaceSecondary : '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 24,
    paddingHorizontal: 16,
    paddingVertical: Platform.OS === 'ios' ? 8 : 4,
  },
  commentInput: {
    flex: 1,
    fontSize: 14,
    color: colors.textPrimary,
    paddingVertical: 4,
  },
  commentSendBtn: {
    padding: 6,
  },
});

export default GroupDetailsScreen;
