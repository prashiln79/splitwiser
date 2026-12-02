import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  Platform,
  Modal,
  Image,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ChevronLeft,
  ChevronRight,
  TrendingUp,
  Receipt,
  PieChart as PieChartIcon,
  CreditCard,
  Wallet,
  ArrowUpRight,
  Calendar,
  Layers,
  Share2,
  Sparkles,
  X,
  Users,
  Target,
} from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { useAuth } from '../context/AuthContext';
import { useAppTheme, ThemeColors } from '../theme';
import { AppHeader } from '../components/common/AppHeader';
import { getAllUserExpensesLocal } from '../repositories/expenseRepository';
import { getLocalGroups } from '../repositories/groupRepository';
import { getAllActiveGroupBudgetsLocal } from '../repositories/budgetRepository';
import { calculateGroupBudgetStatus } from '../utils/budgetCalculator';
import { syncQueue } from '../sync/syncQueue';
import { syncService } from '../sync/syncService';
import {
  detectCategory,
  CATEGORIES_CONFIG,
  CategoryIcon,
} from '../components/common/CategoryIcon';
import { HierarchicalCategoryBreakdown } from '../components/common/HierarchicalCategoryBreakdown';
import { SpendingTrendChart } from '../components/statistics/SpendingTrendChart';
import { StatisticsSkeleton } from '../components/common/Skeleton';
import { formatCurrency, getCurrencySymbol, normalizeCurrencyCode } from '../utils/currency';
import { Group, GroupBudget, GroupBudgetStatusSummary } from '../types';
import { shareService } from '../services/shareService';
import {
  ScopedExpense,
  StatsScopeFilter,
  TrendTimeframe,
  TrendPoint,
  MainCategoryId,
  filterExpensesByScopeAndMonth,
  isolateByCurrency,
  aggregateMonthlyStats,
  buildSpendingTrend,
  generateFinancialInsights,
} from '../utils/statisticsAnalytics';

export const StatisticsScreen = ({ navigation }: any) => {
  const { user } = useAuth();
  const { colors, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);

  const [expenses, setExpenses] = useState<ScopedExpense[]>([]);
  const [groupMap, setGroupMap] = useState<Map<string, Group>>(new Map());
  const [groupBudgets, setGroupBudgets] = useState<GroupBudget[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Month, Scope, Currency, and Chart state
  const [monthOffset, setMonthOffset] = useState(0);
  const [filterType, setFilterType] = useState<StatsScopeFilter>('all');
  const [selectedCurrency, setSelectedCurrency] = useState<string | null>(null);
  const [trendTimeframe, setTrendTimeframe] = useState<TrendTimeframe>('daily');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);

  // Drill-down modal state (for inspecting a trend date or category transactions)
  const [drilldownModal, setDrilldownModal] = useState<{
    title: string;
    subtitle: string;
    items: ScopedExpense[];
  } | null>(null);

  const selectedDate = useMemo(() => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() + monthOffset);
    return d;
  }, [monthOffset]);

  const monthLabel = useMemo(() => {
    return selectedDate.toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
  }, [selectedDate]);

  const isCurrentMonth = monthOffset === 0;

  const userId = user?.uid;
  const inFlightLoadRef = useRef<Promise<void> | null>(null);
  const queuedReloadRef = useRef(false);
  const lastLoadAtRef = useRef(0);

  // Load expenses & local group metadata from SQLite
  const loadExpenses = useCallback(async () => {
    if (!userId) return;
    if (inFlightLoadRef.current) {
      queuedReloadRef.current = true;
      return inFlightLoadRef.current;
    }

    lastLoadAtRef.current = Date.now();
    const task = (async () => {
      try {
        const [rows, localGroups, localBudgets] = await Promise.all([
          getAllUserExpensesLocal(userId),
          getLocalGroups(userId).catch(() => [] as Group[]),
          getAllActiveGroupBudgetsLocal().catch(() => [] as GroupBudget[]),
        ]);
        const gMap = new Map(localGroups.map((g) => [g.id, g]));
        const hasGroups = gMap.size > 0;
        const withCategory: ScopedExpense[] = rows.map((e) => {
          const grp = gMap.get(e.groupId);
          return {
            ...e,
            groupName: grp?.name ?? e.groupName,
            isPersonal: Boolean(grp?.isPersonal || grp?.type === 'personal' || e.isPersonal),
            // Defer category inference when group context exists; buildGroupCategoryBreakdown
            // classifies only the active month's filtered subset rather than all 10k rows upfront.
            category: hasGroups ? ('General' as const) : detectCategory(e.description, e.tags),
          };
        });
        setExpenses(withCategory);
        setGroupMap(gMap);
        setGroupBudgets(localBudgets);
      } catch (err) {
        console.warn('Failed to load statistics expenses:', err);
      } finally {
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
        loadExpenses();
      }
    }
  }, [userId]);

  useEffect(() => {
    loadExpenses();
    const unsubQueue = syncQueue.subscribe(
      () => {
        loadExpenses();
      },
      { emitInitial: false }
    );
    const unsubFocus = navigation?.addListener?.('focus', () => {
      if (Date.now() - lastLoadAtRef.current > 250) {
        loadExpenses();
      }
    });
    return () => {
      unsubQueue();
      if (typeof unsubFocus === 'function') unsubFocus();
    };
  }, [loadExpenses, navigation]);

  // Clear category selection when month/scope/currency changes
  useEffect(() => {
    setSelectedCategory(null);
  }, [monthOffset, filterType, selectedCurrency]);

  const onRefresh = async () => {
    setIsRefreshing(true);
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    if (user) {
      await syncService.syncUserGroups(user.uid);
    }
    await loadExpenses();
    setIsRefreshing(false);
  };

  const handlePrevMonth = () => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    setMonthOffset((prev) => prev - 1);
  };

  const handleNextMonth = () => {
    if (isCurrentMonth) return;
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    setMonthOffset((prev) => prev + 1);
  };

  const handleResetCurrentMonth = () => {
    if (isCurrentMonth) return;
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    setMonthOffset(0);
  };

  const fallbackCurrency = normalizeCurrencyCode(user?.currency || 'INR');

  // 1. Month + Scope filtering
  const monthlyScopedExpenses = useMemo(
    () => filterExpensesByScopeAndMonth(expenses, selectedDate, filterType),
    [expenses, selectedDate, filterType]
  );

  // 2. Distinct currencies available in this month & scope
  const availableCurrencies = useMemo(() => {
    const set = new Set<string>();
    monthlyScopedExpenses.forEach((e) => {
      set.add(normalizeCurrencyCode(e.currency || fallbackCurrency));
    });
    return Array.from(set);
  }, [monthlyScopedExpenses, fallbackCurrency]);

  const activeCurrency = useMemo(() => {
    if (selectedCurrency && availableCurrencies.includes(selectedCurrency)) {
      return selectedCurrency;
    }
    if (availableCurrencies.includes(fallbackCurrency)) {
      return fallbackCurrency;
    }
    return availableCurrencies[0] || fallbackCurrency;
  }, [selectedCurrency, availableCurrencies, fallbackCurrency]);

  // Separate shared group budget tracker (strictly isolated from personal/share spending figures)
  const sharedBudgetRows = useMemo(() => {
    if (filterType === 'personal' || groupBudgets.length === 0) {
      return [] as { group: Group; summary: GroupBudgetStatusSummary }[];
    }
    const refDate = isCurrentMonth
      ? new Date()
      : new Date(selectedDate.getFullYear(), selectedDate.getMonth() + 1, 0, 23, 59, 59, 999);

    const expensesByGroupId = new Map<string, ScopedExpense[]>();
    for (const exp of expenses) {
      let list = expensesByGroupId.get(exp.groupId);
      if (!list) {
        list = [];
        expensesByGroupId.set(exp.groupId, list);
      }
      list.push(exp);
    }

    return groupBudgets
      .map((budget) => {
        const group = groupMap.get(budget.groupId);
        if (!group || group.isPersonal || group.type === 'personal' || group.isArchived) {
          return null;
        }
        const grpExpenses = expensesByGroupId.get(budget.groupId) || [];
        const summary = calculateGroupBudgetStatus(budget, grpExpenses, refDate, [], {
          isPersonalGroup: false,
        });
        return { group, summary };
      })
      .filter((item): item is { group: Group; summary: GroupBudgetStatusSummary } => item !== null)
      .sort((a, b) => b.summary.percentageConsumed - a.summary.percentageConsumed);
  }, [filterType, groupBudgets, groupMap, expenses, isCurrentMonth, selectedDate]);

  // 3. Currency-isolated monthly expenses
  const monthlyExpenses = useMemo(
    () => isolateByCurrency(monthlyScopedExpenses, activeCurrency, fallbackCurrency),
    [monthlyScopedExpenses, activeCurrency, fallbackCurrency]
  );

  // 4. Core aggregations (multi-payer & split-safe)
  const {
    totalSpending,
    totalYouPaid,
    totalYourShare,
    categoryBreakdown,
    hierarchicalCategories,
    groupBreakdown,
    topExpenses,
  } = useMemo(
    () =>
      aggregateMonthlyStats(monthlyExpenses, user?.uid || '', {
        groupsById: groupMap,
        fallbackCurrency,
      }),
    [monthlyExpenses, user?.uid, groupMap, fallbackCurrency]
  );

  // 5. Trend chart points (Daily / Weekly / 6M)
  const trendPoints = useMemo(
    () =>
      buildSpendingTrend(
        expenses,
        monthlyExpenses,
        selectedDate,
        filterType,
        activeCurrency,
        trendTimeframe,
        fallbackCurrency
      ),
    [expenses, monthlyExpenses, selectedDate, filterType, activeCurrency, trendTimeframe, fallbackCurrency]
  );

  // 6. Financial Insights
  const insights = useMemo(
    () =>
      generateFinancialInsights({
        allExpenses: expenses,
        monthlyExpenses,
        selectedDate,
        isCurrentMonth,
        scope: filterType,
        currency: activeCurrency,
        categoryBreakdown,
        groupBreakdown,
        formatAmount: formatCurrency,
        fallbackCurrency,
      }),
    [
      expenses,
      monthlyExpenses,
      selectedDate,
      isCurrentMonth,
      filterType,
      activeCurrency,
      categoryBreakdown,
      groupBreakdown,
      fallbackCurrency,
    ]
  );

  // Context-aware summary labels
  const summaryLabels = useMemo(() => {
    if (filterType === 'personal') {
      return {
        headline: 'Personal Spending',
        showYourShare: false,
      };
    }
    if (filterType === 'shared') {
      return {
        headline: 'Group Spending',
        showYourShare: true,
      };
    }
    return {
      headline: 'Total Spending',
      showYourShare: true,
    };
  }, [filterType]);

  const handleExportStats = async () => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    const curr = activeCurrency;
    const scopeLabel =
      filterType === 'all' ? 'All Expenses' : filterType === 'shared' ? 'Shared Groups' : 'Personal';
    const lines: string[] = [
      `📊 *Splitwiser Spending Summary — ${monthLabel}* (${scopeLabel} · ${curr})`,
      '',
      `• ${summaryLabels.headline}: ${formatCurrency(totalSpending, curr)}`,
      `• You Paid: ${formatCurrency(totalYouPaid, curr)}`,
    ];
    if (summaryLabels.showYourShare) {
      lines.push(`• Your Share: ${formatCurrency(totalYourShare, curr)}`);
    }
    lines.push(`• Transactions: ${monthlyExpenses.length}`);

    if (hierarchicalCategories.length > 0) {
      lines.push('', '*Top Categories:*');
      hierarchicalCategories.slice(0, 5).forEach((cat) => {
        lines.push(
          `  - ${cat.label}: ${formatCurrency(cat.totalAmount, curr)} (${cat.percentage.toFixed(0)}%)`
        );
        cat.subcategories.slice(0, 3).forEach((sub) => {
          lines.push(
            `      • ${sub.label}: ${formatCurrency(sub.totalAmount, curr)} (${sub.percentageOfParent.toFixed(0)}%)`
          );
        });
      });
    }
    if (topExpenses.length > 0) {
      lines.push('', '*Largest Expenses:*');
      topExpenses.slice(0, 5).forEach((exp) => {
        lines.push(`  - ${exp.description}: ${formatCurrency(exp.amount, exp.currency || curr)}`);
      });
    }
    await shareService.shareWithOptions({
      message: lines.join('\n'),
      title: `Splitwiser Summary — ${monthLabel}`,
      dialogTitle: 'Export Spending Summary',
    });
  };

  const openTrendPointDrilldown = (point: TrendPoint) => {
    const items = [...point.expenses].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    setDrilldownModal({
      title: point.fullLabel,
      subtitle: `${formatCurrency(point.amount, activeCurrency)} across ${point.count} ${point.count === 1 ? 'bill' : 'bills'}`,
      items,
    });
  };

  const navigateToExpense = (exp: ScopedExpense) => {
    setDrilldownModal(null);
    if (exp.groupId) {
      navigation.navigate('GroupDetails', {
        groupId: exp.groupId,
        groupName: exp.groupName || (exp.isPersonal ? 'Personal' : 'Group'),
        initialExpenseId: exp.id,
      });
    }
  };

  return (
    <View style={styles.container}>
      {/* 1. Page Header & Share Action */}
      <AppHeader
        title="Statistics"
        rightAction={
          monthlyExpenses.length > 0 ? (
            <TouchableOpacity
              onPress={handleExportStats}
              style={{ padding: 6 }}
              accessibilityLabel="Export monthly spending summary"
              accessibilityRole="button"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Share2 size={20} color={colors.textPrimary} strokeWidth={2} />
            </TouchableOpacity>
          ) : undefined
        }
      />

      {/* 2. Month Selector */}
      <View style={styles.monthNavigator}>
        <TouchableOpacity
          style={styles.monthNavBtn}
          onPress={handlePrevMonth}
          activeOpacity={0.7}
          accessibilityLabel="Previous month"
        >
          <ChevronLeft size={20} color={colors.textPrimary} />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.monthTitleWrapper}
          onPress={handleResetCurrentMonth}
          activeOpacity={0.8}
          accessibilityLabel={isCurrentMonth ? monthLabel : `${monthLabel}. Tap to jump to current month`}
        >
          <Calendar size={16} color={colors.primary} style={{ marginRight: 6 }} />
          <Text style={styles.monthTitleText}>{monthLabel}</Text>
          {isCurrentMonth ? (
            <View style={styles.currentMonthBadge}>
              <Text style={styles.currentMonthBadgeText}>Now</Text>
            </View>
          ) : (
            <Text style={styles.jumpTodayHint}>Today</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.monthNavBtn, isCurrentMonth && styles.monthNavBtnDisabled]}
          onPress={handleNextMonth}
          disabled={isCurrentMonth}
          activeOpacity={0.7}
          accessibilityLabel="Next month"
        >
          <ChevronRight size={20} color={isCurrentMonth ? colors.border : colors.textPrimary} />
        </TouchableOpacity>
      </View>

      {/* 3. Scope Selector: All | Shared Groups | Personal */}
      <View style={[styles.scopeFilterRow, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
        {(['all', 'shared', 'personal'] as StatsScopeFilter[]).map((type) => {
          const isSelected = filterType === type;
          const label = type === 'all' ? 'All' : type === 'shared' ? 'Shared Groups' : 'Personal';
          return (
            <TouchableOpacity
              key={type}
              style={[
                styles.scopeFilterPill,
                { backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6' },
                isSelected && [styles.scopeFilterPillActive, { backgroundColor: colors.primary }],
              ]}
              onPress={() => {
                if (Platform.OS !== 'web') {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                }
                setFilterType(type);
              }}
              activeOpacity={0.7}
            >
              <Text
                style={[
                  styles.scopeFilterPillText,
                  { color: isDark ? colors.textMuted : '#4B5563' },
                  isSelected && styles.scopeFilterPillTextActive,
                ]}
              >
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* 4. Currency Selector (when >1 currency exists in this month & scope) */}
      {availableCurrencies.length > 1 && (
        <View style={[styles.scopeFilterRow, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
          {availableCurrencies.map((curr) => {
            const isSelected = activeCurrency === curr;
            return (
              <TouchableOpacity
                key={curr}
                style={[
                  styles.scopeFilterPill,
                  { backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6' },
                  isSelected && [styles.scopeFilterPillActive, { backgroundColor: colors.primary }],
                ]}
                onPress={() => {
                  if (Platform.OS !== 'web') {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  }
                  setSelectedCurrency(curr);
                }}
                activeOpacity={0.7}
              >
                <Text
                  style={[
                    styles.scopeFilterPillText,
                    { color: isDark ? colors.textMuted : '#4B5563' },
                    isSelected && styles.scopeFilterPillTextActive,
                  ]}
                >
                  {curr}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {isLoading ? (
        <StatisticsSkeleton />
      ) : (
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom + 24, 32) },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={onRefresh}
              colors={['#059669']}
              tintColor="#059669"
            />
          }
        >
          {/* 5. Main Financial Summary Card */}
          <View style={styles.summaryCard}>
            <View style={styles.summaryHeaderRow}>
              <View>
                <Text style={styles.summarySubTitle}>{summaryLabels.headline}</Text>
                <Text style={styles.summaryMainAmount}>
                  {formatCurrency(totalSpending, activeCurrency)}
                </Text>
                <Text style={styles.summaryTxCount}>
                  {monthlyExpenses.length}{' '}
                  {monthlyExpenses.length === 1 ? 'transaction' : 'transactions'} · {activeCurrency}
                </Text>
              </View>
              <View style={styles.trendingIconBox}>
                <TrendingUp size={22} color={colors.primary} />
              </View>
            </View>

            <View style={styles.summaryDivider} />

            <View style={styles.metricsRow}>
              {summaryLabels.showYourShare && (
                <>
                  <View style={styles.metricItem}>
                    <View style={styles.metricLabelRow}>
                      <Wallet size={14} color={colors.primary} style={{ marginRight: 4 }} />
                      <Text style={styles.metricLabel}>Your Share</Text>
                    </View>
                    <Text style={styles.metricValue}>
                      {formatCurrency(totalYourShare, activeCurrency)}
                    </Text>
                    <Text style={styles.metricSub}>Your consumption</Text>
                  </View>

                  <View style={styles.metricSeparator} />
                </>
              )}

              <View style={styles.metricItem}>
                <View style={styles.metricLabelRow}>
                  <CreditCard size={14} color={isDark ? '#60A5FA' : '#2563EB'} style={{ marginRight: 4 }} />
                  <Text style={styles.metricLabel}>You Paid</Text>
                </View>
                <Text style={[styles.metricValue, { color: isDark ? '#93C5FD' : '#1E40AF' }]}>
                  {formatCurrency(totalYouPaid, activeCurrency)}
                </Text>
                <Text style={styles.metricSub}>Out of pocket</Text>
              </View>
            </View>
          </View>

          {/* 6. Interactive Spending Trend Chart */}
          {(monthlyExpenses.length > 0 || trendTimeframe === 'monthly') && (
            <SpendingTrendChart
              points={trendPoints}
              timeframe={trendTimeframe}
              onTimeframeChange={setTrendTimeframe}
              currency={activeCurrency}
              onInspectPoint={openTrendPointDrilldown}
            />
          )}

          {monthlyExpenses.length === 0 ? (
            <View style={styles.emptyCard}>
              <View style={styles.emptyCircle}>
                <Receipt size={34} color={colors.primary} strokeWidth={1.7} />
              </View>
              <Text style={styles.emptyTitle}>No expenses in {monthLabel}</Text>
              <Text style={styles.emptyText}>
                Expenses recorded in this period will appear here with spending trends, category insights, and group breakdowns.
              </Text>
            </View>
          ) : (
            <>
              {/* 7. Hierarchical Category Breakdown (Main Donut + Expandable Subcategories + Drilldown) */}
              <HierarchicalCategoryBreakdown
                categories={hierarchicalCategories}
                totalSpending={totalSpending}
                currency={activeCurrency}
                periodLabel={monthLabel}
                expandedCategory={selectedCategory}
                onExpandedCategoryChange={setSelectedCategory}
                renderSectionHeaderOutside
                getTransactionMeta={(exp) => (exp.isPersonal ? 'Personal' : exp.groupName || 'Group')}
                onExpensePress={navigateToExpense}
              />

              {/* 8. Financial Insights */}
              {insights.length > 0 && (
                <>
                  <View style={styles.sectionHeaderRow}>
                    <View style={styles.sectionTitleRow}>
                      <Sparkles size={18} color={colors.primary} style={{ marginRight: 8 }} />
                      <Text style={styles.sectionTitle}>Financial Insights</Text>
                    </View>
                  </View>

                  <View style={styles.insightsGrid}>
                    {insights.map((ins) => (
                      <View key={ins.id} style={styles.insightCard}>
                        <Text style={styles.insightTitle}>{ins.title}</Text>
                        <Text
                          style={[
                            styles.insightValue,
                            ins.tone === 'positive' && { color: colors.income },
                            ins.tone === 'warning' && { color: colors.expense },
                          ]}
                          numberOfLines={1}
                        >
                          {ins.value}
                        </Text>
                        <Text style={styles.insightDetail} numberOfLines={2}>
                          {ins.detail}
                        </Text>
                      </View>
                    ))}
                  </View>
                </>
              )}

              {/* 9. Spending by Group (Shared groups only, >1 group) */}
              {filterType !== 'personal' && groupBreakdown.length > 1 && (
                <>
                  <View style={styles.sectionHeaderRow}>
                    <View style={styles.sectionTitleRow}>
                      <Layers size={18} color={colors.primary} style={{ marginRight: 8 }} />
                      <Text style={styles.sectionTitle}>Spending by Group</Text>
                    </View>
                    <Text style={styles.sectionBadge}>{groupBreakdown.length} groups</Text>
                  </View>

                  <View style={styles.groupCard}>
                    {groupBreakdown.map((grp, index) => {
                      const pct = Math.round(grp.percentage);
                      const groupMeta = groupMap.get(grp.groupId);
                      const thumbUrl =
                        groupMeta?.imageUrl?.trim() || groupMeta?.coverPhoto?.imageUrl?.trim();

                      return (
                        <TouchableOpacity
                          key={grp.groupId}
                          style={styles.groupItemWrapper}
                          activeOpacity={0.75}
                          onPress={() =>
                            navigation.navigate('GroupDetails', {
                              groupId: grp.groupId,
                              groupName: grp.groupName,
                            })
                          }
                        >
                          <View style={styles.groupTopRow}>
                            <View style={styles.groupLeftCol}>
                              {thumbUrl ? (
                                <Image source={{ uri: thumbUrl }} style={styles.groupThumb} />
                              ) : (
                                <View style={styles.groupIconFallback}>
                                  <Users size={15} color={colors.primary} />
                                </View>
                              )}
                              <Text style={styles.groupItemName} numberOfLines={1}>
                                {grp.groupName}
                              </Text>
                            </View>
                            <View style={styles.groupRightCol}>
                              <Text style={styles.groupItemAmount}>
                                {formatCurrency(grp.totalAmount, activeCurrency)}
                              </Text>
                              <Text style={styles.groupItemPct}>{pct}%</Text>
                            </View>
                          </View>

                          <View style={styles.progressBarBg}>
                            <View
                              style={[
                                styles.progressBarFill,
                                {
                                  width: `${Math.max(pct, 4)}%`,
                                  backgroundColor: colors.primary,
                                },
                              ]}
                            />
                          </View>
                          {index < groupBreakdown.length - 1 && (
                            <View style={styles.categoryDivider} />
                          )}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </>
              )}

              {/* 10. Top Expenses */}
              {topExpenses.length > 0 && (
                <>
                  <View style={styles.sectionHeaderRow}>
                    <View style={styles.sectionTitleRow}>
                      <ArrowUpRight size={18} color={colors.primary} style={{ marginRight: 8 }} />
                      <Text style={styles.sectionTitle}>Top Expenses</Text>
                    </View>
                    <Text style={styles.sectionBadge}>Full bill amount</Text>
                  </View>

                  <View style={styles.topExpensesCard}>
                    {topExpenses.map((exp, index) => {
                      const d = new Date(exp.createdAt);
                      const formattedDate = d.toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                      });
                      const scopeTag = exp.isPersonal ? 'Personal' : exp.groupName || 'Group';
                      const payerLabel =
                        exp.paidBy === '__MULTIPLE__'
                          ? 'Multiple payers'
                          : exp.paidBy === user?.uid
                          ? 'You paid'
                          : 'Member paid';

                      return (
                        <TouchableOpacity
                          key={exp.id}
                          style={[
                            styles.topExpenseItem,
                            index === topExpenses.length - 1 && { borderBottomWidth: 0 },
                          ]}
                          activeOpacity={0.7}
                          onPress={() => navigateToExpense(exp)}
                        >
                          <CategoryIcon
                            description={exp.description}
                            tags={exp.tags}
                            size={38}
                          />

                          <View style={styles.topExpenseInfo}>
                            <Text style={styles.topExpenseDesc} numberOfLines={1}>
                              {exp.description}
                            </Text>
                            <Text style={styles.topExpenseMeta} numberOfLines={1}>
                              {formattedDate} · {scopeTag} · {payerLabel}
                            </Text>
                          </View>

                          <Text style={styles.topExpenseAmount}>
                            {formatCurrency(exp.amount, exp.currency || activeCurrency)}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </>
              )}
            </>
          )}

          {/* 11. Shared Group Budgets (Separated from personal/actual spending analytics) */}
          {filterType !== 'personal' && sharedBudgetRows.length > 0 && (
            <>
              <View style={[styles.sectionHeaderRow, { marginTop: 6 }]}>
                <View style={styles.sectionTitleRow}>
                  <Target size={18} color={colors.primary} style={{ marginRight: 8 }} />
                  <Text style={styles.sectionTitle}>Group Budgets</Text>
                </View>
                <Text style={styles.sectionBadge}>Shared group bills</Text>
              </View>

              <View style={styles.groupCard}>
                {sharedBudgetRows.map(({ group, summary }, idx) => {
                  const pctBar = Math.min(100, Math.max(0, summary.percentageConsumed));
                  const barColor =
                    summary.status === 'over'
                      ? '#EF4444'
                      : summary.status === 'approaching' || summary.status === 'reached'
                      ? '#F59E0B'
                      : '#059669';
                  const statusLabel =
                    summary.status === 'over'
                      ? `${formatCurrency(summary.overBudgetAmount, summary.currency)} over`
                      : `${formatCurrency(summary.remainingAmount, summary.currency)} left`;

                  return (
                    <TouchableOpacity
                      key={`stats-budget-${summary.budget.id}`}
                      style={[
                        styles.groupItemWrapper,
                        idx === sharedBudgetRows.length - 1 && { paddingBottom: 0 },
                      ]}
                      activeOpacity={0.75}
                      onPress={() => {
                        if (Platform.OS !== 'web') {
                          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                        }
                        navigation.navigate('Groups', {
                          screen: 'GroupBudget',
                          params: { groupId: group.id },
                        });
                      }}
                    >
                      <View style={styles.groupTopRow}>
                        <View style={styles.groupLeftCol}>
                          {group.bannerUrl ? (
                            <Image source={{ uri: group.bannerUrl }} style={styles.groupThumb} />
                          ) : (
                            <View style={styles.groupIconFallback}>
                              <Target size={14} color={colors.primary} />
                            </View>
                          )}
                          <View style={{ flex: 1 }}>
                            <Text style={styles.groupItemName} numberOfLines={1}>
                              {group.name}
                            </Text>
                            <Text style={styles.topExpenseMeta} numberOfLines={1}>
                              {summary.window.label} · {summary.currency} · {statusLabel}
                            </Text>
                          </View>
                        </View>
                        <View style={styles.groupRightCol}>
                          <Text style={styles.groupItemAmount}>
                            {formatCurrency(summary.totalSpent, summary.currency)}
                          </Text>
                          <Text style={styles.groupItemPct}>
                            / {formatCurrency(summary.budgetAmount, summary.currency)}
                          </Text>
                        </View>
                      </View>
                      <View style={styles.progressBarBg}>
                        <View
                          style={[
                            styles.progressBarFill,
                            {
                              width: `${pctBar}%`,
                              backgroundColor: barColor,
                            },
                          ]}
                        />
                      </View>
                      {idx < sharedBudgetRows.length - 1 && (
                        <View style={styles.categoryDivider} />
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </>
          )}
        </ScrollView>
      )}

      {/* Drill-down Transactions Modal (for Trend Point or Category Selection) */}
      <Modal
        visible={Boolean(drilldownModal)}
        transparent
        animationType="fade"
        onRequestClose={() => setDrilldownModal(null)}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setDrilldownModal(null)}
          />
          <View style={[styles.modalSheet, { paddingBottom: Math.max(insets.bottom, 20) }]}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle} numberOfLines={1}>
                  {drilldownModal?.title}
                </Text>
                <Text style={styles.modalSubtitle}>{drilldownModal?.subtitle}</Text>
              </View>
              <TouchableOpacity
                onPress={() => setDrilldownModal(null)}
                style={styles.modalCloseBtn}
                accessibilityLabel="Close transactions"
              >
                <X size={20} color={colors.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalList} showsVerticalScrollIndicator={false}>
              {drilldownModal?.items.map((exp, idx) => {
                const d = new Date(exp.createdAt);
                const dateStr = d.toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                });
                return (
                  <TouchableOpacity
                    key={exp.id}
                    style={[
                      styles.topExpenseItem,
                      idx === (drilldownModal?.items.length || 0) - 1 && { borderBottomWidth: 0 },
                    ]}
                    onPress={() => navigateToExpense(exp)}
                    activeOpacity={0.7}
                  >
                    <CategoryIcon
                      description={exp.description}
                      tags={exp.tags}
                      size={36}
                    />
                    <View style={styles.topExpenseInfo}>
                      <Text style={styles.topExpenseDesc} numberOfLines={1}>
                        {exp.description}
                      </Text>
                      <Text style={styles.topExpenseMeta}>
                        {dateStr} · {exp.isPersonal ? 'Personal' : exp.groupName || 'Group'}
                      </Text>
                    </View>
                    <Text style={styles.topExpenseAmount}>
                      {formatCurrency(exp.amount, exp.currency || activeCurrency)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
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
    monthNavigator: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 10,
      backgroundColor: colors.surface,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    monthNavBtn: {
      padding: 8,
      borderRadius: 10,
      backgroundColor: colors.surfaceSecondary,
    },
    monthNavBtnDisabled: {
      opacity: 0.4,
    },
    monthTitleWrapper: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderRadius: 12,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.14)' : '#F0FDF4',
    },
    monthTitleText: {
      fontSize: 15,
      lineHeight: 20,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    currentMonthBadge: {
      marginLeft: 8,
      backgroundColor: colors.primary,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
    },
    currentMonthBadgeText: {
      color: '#FFFFFF',
      fontSize: 10,
      fontWeight: '700',
      textTransform: 'uppercase',
    },
    jumpTodayHint: {
      marginLeft: 8,
      color: colors.primary,
      fontSize: 11,
      fontWeight: '700',
    },
    scopeFilterRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 10,
      gap: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    scopeFilterPill: {
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderRadius: 18,
    },
    scopeFilterPillActive: {
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.1,
      shadowRadius: 2,
      elevation: 1,
    },
    scopeFilterPillText: {
      fontSize: 13,
      fontWeight: '600',
    },
    scopeFilterPillTextActive: {
      color: '#FFFFFF',
    },
    scrollContent: {
      padding: 16,
    },
    summaryCard: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: 20,
      marginBottom: 20,
      borderWidth: 1,
      borderColor: colors.border,
    },
    summaryHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
    },
    summarySubTitle: {
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '600',
      color: colors.textMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      marginBottom: 4,
    },
    summaryMainAmount: {
      fontSize: 32,
      lineHeight: 38,
      fontWeight: '700',
      color: colors.textPrimary,
      letterSpacing: -0.5,
      fontVariant: ['tabular-nums'],
    },
    summaryTxCount: {
      fontSize: 12,
      color: colors.textMuted,
      marginTop: 4,
      fontWeight: '500',
    },
    trendingIconBox: {
      width: 44,
      height: 44,
      borderRadius: 14,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.16)' : '#ECFDF5',
      alignItems: 'center',
      justifyContent: 'center',
    },
    summaryDivider: {
      height: 1,
      backgroundColor: colors.border,
      marginVertical: 16,
    },
    metricsRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    metricItem: {
      flex: 1,
    },
    metricLabelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: 4,
    },
    metricLabel: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    metricValue: {
      fontSize: 20,
      lineHeight: 26,
      fontWeight: '700',
      color: colors.primary,
      fontVariant: ['tabular-nums'],
    },
    metricSub: {
      fontSize: 11,
      color: colors.textMuted,
      marginTop: 2,
    },
    metricSeparator: {
      width: 1,
      height: 44,
      backgroundColor: colors.border,
      marginHorizontal: 16,
    },
    emptyCard: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: 32,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: colors.border,
    },
    emptyCircle: {
      width: 68,
      height: 68,
      borderRadius: 34,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.15)' : '#ECFDF5',
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 14,
    },
    emptyTitle: {
      fontSize: 17,
      fontWeight: '700',
      color: colors.textPrimary,
      marginBottom: 6,
    },
    emptyText: {
      fontSize: 14,
      color: colors.textMuted,
      textAlign: 'center',
      lineHeight: 20,
    },
    sectionHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 10,
      paddingHorizontal: 2,
    },
    sectionTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    sectionTitle: {
      fontSize: 16,
      lineHeight: 22,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    sectionBadge: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.textMuted,
    },
    clearFilterBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 12,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.16)' : '#ECFDF5',
    },
    clearFilterText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.primary,
    },
    categoriesCard: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: 16,
      marginBottom: 22,
      borderWidth: 1,
      borderColor: colors.border,
    },
    donutWrapper: {
      paddingVertical: 8,
      alignItems: 'center',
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
      marginTop: 8,
      gap: 4,
    },
    drilldownActionText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.primary,
    },
    categoryListDivider: {
      height: 1,
      backgroundColor: colors.border,
      marginTop: 14,
      marginBottom: 6,
    },
    categoryItemWrapper: {
      paddingVertical: 8,
      paddingHorizontal: 6,
      borderRadius: 12,
    },
    categoryItemSelected: {
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.12)' : '#F0FDF4',
    },
    categoryTopRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 8,
    },
    categoryLeftCol: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
      gap: 12,
    },
    categoryName: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.textPrimary,
    },
    categoryCount: {
      fontSize: 12,
      color: colors.textMuted,
      marginTop: 1,
    },
    categoryRightCol: {
      alignItems: 'flex-end',
      marginLeft: 8,
    },
    categoryAmount: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.textPrimary,
      fontVariant: ['tabular-nums'],
    },
    categoryPercentText: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.textMuted,
      marginTop: 1,
      fontVariant: ['tabular-nums'],
    },
    progressBarBg: {
      height: 6,
      backgroundColor: colors.surfaceSecondary,
      borderRadius: 3,
      overflow: 'hidden',
    },
    progressBarFill: {
      height: '100%',
      borderRadius: 3,
    },
    categoryDivider: {
      height: 1,
      backgroundColor: colors.border,
      marginTop: 12,
      opacity: 0.6,
    },
    insightsGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
      marginBottom: 22,
    },
    insightCard: {
      width: '48.4%',
      backgroundColor: colors.surface,
      borderRadius: 14,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.border,
    },
    insightTitle: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.textMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
      marginBottom: 4,
    },
    insightValue: {
      fontSize: 18,
      lineHeight: 24,
      fontWeight: '700',
      color: colors.textPrimary,
      fontVariant: ['tabular-nums'],
      marginBottom: 2,
    },
    insightDetail: {
      fontSize: 12,
      lineHeight: 16,
      color: colors.textSecondary,
    },
    groupCard: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: 16,
      marginBottom: 22,
      borderWidth: 1,
      borderColor: colors.border,
    },
    groupItemWrapper: {
      paddingVertical: 6,
    },
    groupTopRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 8,
    },
    groupLeftCol: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
      gap: 10,
    },
    groupThumb: {
      width: 28,
      height: 28,
      borderRadius: 8,
    },
    groupIconFallback: {
      width: 28,
      height: 28,
      borderRadius: 8,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.16)' : '#ECFDF5',
      alignItems: 'center',
      justifyContent: 'center',
    },
    groupItemName: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.textPrimary,
      flex: 1,
    },
    groupRightCol: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: 8,
      marginLeft: 8,
    },
    groupItemAmount: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.textPrimary,
      fontVariant: ['tabular-nums'],
    },
    groupItemPct: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.textMuted,
      fontVariant: ['tabular-nums'],
    },
    topExpensesCard: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      paddingHorizontal: 16,
      paddingVertical: 6,
      marginBottom: 16,
      borderWidth: 1,
      borderColor: colors.border,
    },
    topExpenseItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
      gap: 12,
    },
    topExpenseInfo: {
      flex: 1,
    },
    topExpenseDesc: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.textPrimary,
    },
    topExpenseMeta: {
      fontSize: 12,
      color: colors.textMuted,
      marginTop: 2,
    },
    topExpenseAmount: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.textPrimary,
      fontVariant: ['tabular-nums'],
    },
    modalOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.45)',
      justifyContent: 'flex-end',
    },
    modalSheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      paddingTop: 18,
      paddingHorizontal: 18,
      maxHeight: '72%',
    },
    modalHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
      gap: 12,
    },
    modalTitle: {
      fontSize: 17,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    modalSubtitle: {
      fontSize: 12,
      color: colors.textMuted,
      marginTop: 2,
    },
    modalCloseBtn: {
      padding: 6,
      borderRadius: 16,
      backgroundColor: colors.surfaceSecondary,
    },
    modalList: {
      marginTop: 4,
    },
  });

export default StatisticsScreen;
