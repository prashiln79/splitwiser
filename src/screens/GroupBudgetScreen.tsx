import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Edit3,
  History,
  Lock,
  Plus,
  Target,
  X,
} from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BudgetPeriodType,
  CategoryBudgetAllocation,
  CurrencyConversionRecord,
  Expense,
  Group,
  GroupBudget,
  GroupMember,
} from '../types';
import { useAuth } from '../context/AuthContext';
import { useAppTheme, ThemeColors } from '../theme';
import { AppHeader } from '../components/common/AppHeader';
import { CategoryIcon } from '../components/common/CategoryIcon';
import { BudgetSetupModal } from '../components/budget/BudgetSetupModal';
import { getLocalGroupById, getLocalGroupMembers } from '../repositories/groupRepository';
import { getGroupExpensesLocal } from '../repositories/expenseRepository';
import { getGroupConversionsLocal } from '../repositories/conversionRepository';
import {
  deleteGroupBudgetLocal,
  getGroupBudgetLocal,
  saveGroupBudgetLocal,
} from '../repositories/budgetRepository';
import {
  calculateGroupBudgetStatus,
  canUserManageGroupBudget,
  getCompletedBudgetPeriods,
} from '../utils/budgetCalculator';
import { parseExpensePayers } from '../utils/balanceCalculator';
import { formatCurrency } from '../utils/currency';
import { syncQueue } from '../sync/syncQueue';
import { syncService } from '../sync/syncService';
import { logGroupActivity } from '../services/activityService';

const STATUS_BADGE_MAP = {
  within: { label: 'Within budget', barColor: '#059669' },
  approaching: { label: 'Approaching limit', barColor: '#F59E0B' },
  reached: { label: 'Budget reached', barColor: '#EA580C' },
  over: { label: 'Over budget', barColor: '#EF4444' },
} as const;

export const GroupBudgetScreen = ({ route, navigation }: any) => {
  const { groupId, openSetup } = route.params || {};
  const { user } = useAuth();
  const { colors, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);

  const [group, setGroup] = useState<Group | null>(null);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [conversions, setConversions] = useState<CurrencyConversionRecord[]>([]);
  const [budget, setBudget] = useState<GroupBudget | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [setupVisible, setSetupVisible] = useState(Boolean(openSetup));

  const [categoryDrilldown, setCategoryDrilldown] = useState<{
    title: string;
    subtitle: string;
    items: Expense[];
  } | null>(null);

  const loadData = useCallback(async () => {
    if (!groupId) return;
    const [g, m, e, c, b] = await Promise.all([
      getLocalGroupById(groupId),
      getLocalGroupMembers(groupId),
      getGroupExpensesLocal(groupId),
      getGroupConversionsLocal(groupId),
      getGroupBudgetLocal(groupId),
    ]);
    setGroup(g);
    setMembers(m);
    setExpenses(e);
    setConversions(c);
    setBudget(b);
  }, [groupId]);

  useEffect(() => {
    loadData();
    const unsubQueue = syncQueue.subscribe(() => {
      loadData();
    });
    const unsubSync = syncService.subscribeToActiveGroup(groupId, () => {
      loadData();
    });
    return () => {
      unsubQueue();
      unsubSync();
    };
  }, [groupId, loadData]);

  const onRefresh = async () => {
    setIsRefreshing(true);
    if (user) {
      await syncService.syncUserGroups(user.uid);
    }
    await loadData();
    setIsRefreshing(false);
  };

  const permCheck = useMemo(
    () => canUserManageGroupBudget(group, members, user?.uid),
    [group, members, user?.uid]
  );

  const memberNameMap = useMemo(() => {
    const map = new Map<string, string>();
    members.forEach((m) => map.set(m.userId, m.userName));
    return map;
  }, [members]);

  const isPersonalGroup = Boolean(group?.isPersonal || group?.type === 'personal');

  const summary = useMemo(() => {
    if (!budget) return null;
    return calculateGroupBudgetStatus(budget, expenses, new Date(), conversions, {
      isPersonalGroup,
    });
  }, [budget, expenses, conversions, isPersonalGroup]);

  const completedPeriods = useMemo(() => {
    if (!budget) return [];
    return getCompletedBudgetPeriods(budget, expenses, new Date(), 6, { isPersonalGroup });
  }, [budget, expenses, isPersonalGroup]);

  const handleSaveBudget = async (payload: {
    amount: number;
    currency: string;
    periodType: BudgetPeriodType;
    startDate: Date;
    endDate?: Date;
    categoryBudgets: CategoryBudgetAllocation[];
    warningThresholds: number[];
  }) => {
    if (!user) return;
    const isEdit = Boolean(budget);
    await saveGroupBudgetLocal({ groupId, ...payload }, user.uid);
    logGroupActivity(
      groupId,
      { id: user.uid, name: user.name || 'Member' },
      isEdit ? 'budget_updated' : 'budget_created',
      `${user.name || 'Member'} ${isEdit ? 'updated' : 'set'} the group budget (${formatCurrency(payload.amount, payload.currency)})`
    ).catch(() => {});
    await loadData();
  };

  const handleDeleteBudget = async (budgetId: string) => {
    if (!user) return;
    await deleteGroupBudgetLocal(groupId, budgetId, user.uid);
    logGroupActivity(
      groupId,
      { id: user.uid, name: user.name || 'Member' },
      'budget_deleted',
      `${user.name || 'Member'} removed the group budget`
    ).catch(() => {});
    await loadData();
  };

  const openExpenseInGroup = (expense: Expense) => {
    setCategoryDrilldown(null);
    navigation.navigate('GroupDetails', {
      groupId,
      groupName: group?.name || 'Group',
      initialExpenseId: expense.id,
    });
  };

  const getPayerLabel = (exp: Expense): string => {
    const payers = parseExpensePayers(exp);
    if (payers.length > 1) return `${payers.length} people paid`;
    const pid = payers[0]?.userId || exp.createdBy;
    if (pid === user?.uid) return 'You paid';
    return `${memberNameMap.get(pid) || 'Member'} paid`;
  };

  return (
    <View style={styles.container}>
      <AppHeader
        title="Group Budget"
        onBack={() => navigation.goBack()}
        rightAction={
          permCheck.allowed && budget ? (
            <TouchableOpacity
              onPress={() => setSetupVisible(true)}
              style={{ padding: 6 }}
              accessibilityLabel="Edit group budget"
            >
              <Edit3 size={20} color={colors.textPrimary} />
            </TouchableOpacity>
          ) : undefined
        }
      />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + 24, 32) },
        ]}
        refreshControl={
          <RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} colors={['#059669']} />
        }
      >
        {!permCheck.allowed && permCheck.reason && (
          <View style={styles.permissionBanner}>
            <Lock size={14} color={colors.textMuted} />
            <Text style={styles.permissionText}>{permCheck.reason}</Text>
          </View>
        )}

        {!summary ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyCircle}>
              <Target size={32} color={colors.primary} />
            </View>
            <Text style={styles.emptyTitle}>No Group Budget Set</Text>
            <Text style={styles.emptySub}>
              Set a shared spending limit with optional category budgets to track expenses cleanly across the group.
            </Text>
            {permCheck.allowed && (
              <TouchableOpacity style={styles.primaryCta} onPress={() => setSetupVisible(true)}>
                <Plus size={16} color="#FFFFFF" />
                <Text style={styles.primaryCtaText}>Set Group Budget</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <>
            {/* 1. Warning Threshold Banner */}
            {summary.highestCrossedThreshold !== null && (
              <View
                style={[
                  styles.warningBanner,
                  summary.status === 'over' && styles.warningBannerDanger,
                ]}
              >
                <AlertTriangle
                  size={18}
                  color={summary.status === 'over' ? '#EF4444' : '#D97706'}
                />
                <Text
                  style={[
                    styles.warningBannerText,
                    summary.status === 'over' && { color: isDark ? '#FCA5A5' : '#991B1B' },
                  ]}
                >
                  {summary.status === 'over'
                    ? `Over budget by ${formatCurrency(summary.overBudgetAmount, summary.currency)} (${summary.percentageConsumed.toFixed(0)}% spent).`
                    : summary.status === 'reached'
                    ? `Group spending reached 100% of your ${formatCurrency(summary.budgetAmount, summary.currency)} budget.`
                    : `${summary.highestCrossedThreshold}% threshold reached — ${formatCurrency(summary.remainingAmount, summary.currency)} remaining.`}
                </Text>
              </View>
            )}

            {/* 2. Overall Budget Summary Card */}
            <View style={styles.heroCard}>
              <View style={styles.heroHeaderRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.heroGroupLabel}>{group?.name || 'Shared Group'}</Text>
                  <Text style={styles.heroAmount}>
                    {formatCurrency(summary.budgetAmount, summary.currency)}
                  </Text>
                  <View style={styles.periodRow}>
                    <Calendar size={12} color={colors.textMuted} />
                    <Text style={styles.periodText}>
                      {summary.window.label} · {summary.currency}
                    </Text>
                  </View>
                </View>

                <View
                  style={[
                    styles.statusPill,
                    {
                      backgroundColor:
                        summary.status === 'within'
                          ? isDark
                            ? 'rgba(5,150,105,0.18)'
                            : '#ECFDF5'
                          : summary.status === 'over'
                          ? isDark
                            ? 'rgba(239,68,68,0.18)'
                            : '#FEF2F2'
                          : isDark
                          ? 'rgba(245,158,11,0.18)'
                          : '#FFFBEB',
                    },
                  ]}
                >
                  {summary.status === 'within' ? (
                    <CheckCircle2 size={13} color={STATUS_BADGE_MAP[summary.status].barColor} />
                  ) : (
                    <AlertTriangle size={13} color={STATUS_BADGE_MAP[summary.status].barColor} />
                  )}
                  <Text
                    style={[
                      styles.statusPillText,
                      { color: STATUS_BADGE_MAP[summary.status].barColor },
                    ]}
                  >
                    {STATUS_BADGE_MAP[summary.status].label}
                  </Text>
                </View>
              </View>

              <View style={styles.progressTrack}>
                <View
                  style={[
                    styles.progressFill,
                    {
                      width: `${Math.min(100, Math.max(0, summary.percentageConsumed))}%`,
                      backgroundColor: STATUS_BADGE_MAP[summary.status].barColor,
                    },
                  ]}
                />
              </View>

              <View style={styles.heroStatsGrid}>
                <View style={styles.heroStatCell}>
                  <Text style={styles.heroStatLabel}>Total Spent</Text>
                  <Text style={styles.heroStatValue}>
                    {formatCurrency(summary.totalSpent, summary.currency)}
                  </Text>
                </View>
                <View style={styles.heroStatCell}>
                  <Text style={styles.heroStatLabel}>
                    {summary.status === 'over' ? 'Overspent' : 'Remaining'}
                  </Text>
                  <Text
                    style={[
                      styles.heroStatValue,
                      summary.status === 'over' && { color: '#EF4444' },
                    ]}
                  >
                    {summary.status === 'over'
                      ? formatCurrency(summary.overBudgetAmount, summary.currency)
                      : formatCurrency(Math.max(0, summary.remainingAmount), summary.currency)}
                  </Text>
                </View>
                <View style={styles.heroStatCell}>
                  <Text style={styles.heroStatLabel}>Consumed</Text>
                  <Text style={styles.heroStatValue}>
                    {summary.percentageConsumed.toFixed(0)}%
                  </Text>
                </View>
              </View>

              {summary.budget.categoryBudgets.length > 0 && (
                <View style={styles.allocationFooter}>
                  <Text style={styles.allocationFooterText}>
                    Allocated: {formatCurrency(summary.allocatedBudgetTotal, summary.currency)} · Unallocated budget:{' '}
                    {formatCurrency(summary.unallocatedBudget, summary.currency)}
                  </Text>
                </View>
              )}
            </View>

            {/* 3. Multi-Currency Isolation Card (Separate totals; never subtracted from budget) */}
            {summary.otherCurrencySpending.length > 0 && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Other Currencies in Period</Text>
                <Text style={styles.multiCurrHint}>
                  Expenses in other currencies are shown separately and are not subtracted from your{' '}
                  {summary.currency} budget.
                </Text>
                {summary.otherCurrencySpending.map((oc) => (
                  <View key={`oc-${oc.currency}`} style={styles.otherCurrRow}>
                    <View>
                      <Text style={styles.otherCurrCode}>{oc.currency}</Text>
                      <Text style={styles.otherCurrCount}>
                        {oc.count} {oc.count === 1 ? 'expense' : 'expenses'}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={styles.otherCurrAmt}>
                        {formatCurrency(oc.amount, oc.currency)}
                      </Text>
                      {oc.explicitConvertedAmount !== undefined && (
                        <Text style={styles.otherCurrConv}>
                          Converted ref: {formatCurrency(oc.explicitConvertedAmount, summary.currency)}
                        </Text>
                      )}
                    </View>
                  </View>
                ))}
              </View>
            )}

            {/* 4. Category Budgets & Unallocated Spending */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Spending & Category Budgets</Text>
              {summary.categoryStatuses.length === 0 ? (
                <Text style={styles.emptySectionText}>
                  No eligible expenses recorded in {summary.window.label} yet.
                </Text>
              ) : (
                summary.categoryStatuses.map((cat, idx) => {
                  const pctBar = cat.isAllocated
                    ? Math.min(100, Math.max(0, cat.percentageOfCategoryBudget || 0))
                    : Math.min(100, Math.max(0, cat.percentageOfTotalSpent));
                  const barColor =
                    cat.status === 'over'
                      ? '#EF4444'
                      : cat.status === 'approaching' || cat.status === 'reached'
                      ? '#F59E0B'
                      : cat.color;
                  return (
                    <TouchableOpacity
                      key={`cat-budget-${cat.category}`}
                      style={[
                        styles.catRow,
                        idx === summary.categoryStatuses.length - 1 && { borderBottomWidth: 0 },
                      ]}
                      activeOpacity={0.75}
                      onPress={() => {
                        if (Platform.OS !== 'web') {
                          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                        }
                        setCategoryDrilldown({
                          title: cat.label,
                          subtitle: `${cat.count} ${cat.count === 1 ? 'expense' : 'expenses'} · ${summary.window.label}`,
                          items: cat.expenses,
                        });
                      }}
                    >
                      <CategoryIcon category={cat.category} size={34} />
                      <View style={{ flex: 1 }}>
                        <View style={styles.catTopRow}>
                          <Text style={styles.catName} numberOfLines={1}>
                            {cat.label}
                          </Text>
                          <Text style={styles.catAmounts}>
                            {formatCurrency(cat.spentAmount, summary.currency)}
                            {cat.isAllocated && cat.budgetedAmount !== null
                              ? ` / ${formatCurrency(cat.budgetedAmount, summary.currency)}`
                              : ''}
                          </Text>
                        </View>
                        <View style={styles.catBarTrack}>
                          <View
                            style={[
                              styles.catBarFill,
                              { width: `${pctBar}%`, backgroundColor: barColor },
                            ]}
                          />
                        </View>
                        <View style={styles.catBottomRow}>
                          <Text style={styles.catMetaText}>
                            {cat.isAllocated
                              ? cat.remainingAmount !== null && cat.remainingAmount < 0
                                ? `Over by ${formatCurrency(Math.abs(cat.remainingAmount), summary.currency)}`
                                : `${formatCurrency(Math.max(0, cat.remainingAmount || 0), summary.currency)} left (${(cat.percentageOfCategoryBudget || 0).toFixed(0)}%)`
                              : `Unallocated · ${cat.percentageOfTotalSpent.toFixed(0)}% of spent`}
                          </Text>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                            <Text style={styles.catMetaText}>{cat.count}</Text>
                            <ChevronRight size={14} color={colors.textMuted} />
                          </View>
                        </View>
                      </View>
                    </TouchableOpacity>
                  );
                })
              )}
            </View>

            {/* 5. Contributing Expense History */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>
                Contributing Expenses ({summary.eligibleExpenses.length})
              </Text>
              {summary.eligibleExpenses.length === 0 ? (
                <Text style={styles.emptySectionText}>
                  Eligible group expenses in {summary.currency} within this period will appear here.
                </Text>
              ) : (
                summary.eligibleExpenses.slice(0, 20).map((exp, idx) => {
                  const dateStr = new Date(exp.createdAt).toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                  });
                  return (
                    <TouchableOpacity
                      key={`bexp-${exp.id}`}
                      style={[
                        styles.txRow,
                        idx === Math.min(20, summary.eligibleExpenses.length) - 1 && {
                          borderBottomWidth: 0,
                        },
                      ]}
                      onPress={() => openExpenseInGroup(exp)}
                      activeOpacity={0.75}
                    >
                      <CategoryIcon description={exp.description} tags={exp.tags} size={34} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.txDesc} numberOfLines={1}>
                          {exp.description}
                        </Text>
                        <Text style={styles.txMeta} numberOfLines={1}>
                          {dateStr} · {getPayerLabel(exp)}
                        </Text>
                      </View>
                      <Text style={styles.txAmount}>
                        {formatCurrency(exp.amount, exp.currency)}
                      </Text>
                    </TouchableOpacity>
                  );
                })
              )}
            </View>

            {/* 6. Completed Periods History */}
            {completedPeriods.length > 0 && (
              <View style={styles.card}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                  <History size={16} color={colors.primary} />
                  <Text style={[styles.cardTitle, { marginBottom: 0 }]}>
                    Completed Budget Periods
                  </Text>
                </View>
                {completedPeriods.map((item, idx) => {
                  const statusColor = STATUS_BADGE_MAP[item.status].barColor;
                  return (
                    <View
                      key={item.window.periodKey}
                      style={[
                        styles.historyRow,
                        idx === completedPeriods.length - 1 && { borderBottomWidth: 0 },
                      ]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.historyTitle}>{item.window.label}</Text>
                        <Text style={styles.historySub}>
                          {item.expenseCount} {item.expenseCount === 1 ? 'expense' : 'expenses'} ·{' '}
                          {item.percentageConsumed.toFixed(0)}% of budget
                        </Text>
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={styles.historyAmt}>
                          {formatCurrency(item.totalSpent, summary.currency)} /{' '}
                          {formatCurrency(item.budgetAmount, summary.currency)}
                        </Text>
                        <Text style={[styles.historyStatus, { color: statusColor }]}>
                          {STATUS_BADGE_MAP[item.status].label}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </>
        )}
      </ScrollView>

      <BudgetSetupModal
        visible={setupVisible}
        groupId={groupId}
        defaultCurrency={group?.currency || 'INR'}
        existingBudget={budget}
        onClose={() => setSetupVisible(false)}
        onSave={handleSaveBudget}
        onDelete={handleDeleteBudget}
      />

      {/* Category Filtered Expenses Sheet */}
      <Modal
        visible={Boolean(categoryDrilldown)}
        transparent
        animationType="slide"
        onRequestClose={() => setCategoryDrilldown(null)}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setCategoryDrilldown(null)}
          />
          <View style={[styles.modalSheet, { paddingBottom: Math.max(insets.bottom, 20) }]}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle} numberOfLines={1}>
                  {categoryDrilldown?.title}
                </Text>
                <Text style={styles.modalSubtitle}>{categoryDrilldown?.subtitle}</Text>
              </View>
              <TouchableOpacity
                onPress={() => setCategoryDrilldown(null)}
                style={styles.modalCloseBtn}
              >
                <X size={20} color={colors.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              {!categoryDrilldown || categoryDrilldown.items.length === 0 ? (
                <View style={{ paddingVertical: 28, alignItems: 'center' }}>
                  <Clock size={26} color={colors.textMuted} />
                  <Text style={[styles.emptySectionText, { marginTop: 8 }]}>
                    No expenses recorded in this category yet.
                  </Text>
                </View>
              ) : (
                categoryDrilldown.items.map((exp, idx) => {
                  const d = new Date(exp.createdAt).toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                  });
                  return (
                    <TouchableOpacity
                      key={`drill-${exp.id}`}
                      style={[
                        styles.txRow,
                        idx === categoryDrilldown.items.length - 1 && { borderBottomWidth: 0 },
                      ]}
                      onPress={() => openExpenseInGroup(exp)}
                    >
                      <CategoryIcon description={exp.description} tags={exp.tags} size={34} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.txDesc} numberOfLines={1}>
                          {exp.description}
                        </Text>
                        <Text style={styles.txMeta}>
                          {d} · {getPayerLabel(exp)}
                        </Text>
                      </View>
                      <Text style={styles.txAmount}>
                        {formatCurrency(exp.amount, exp.currency)}
                      </Text>
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    scrollContent: { padding: 16, gap: 14 },
    permissionBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 12,
      borderRadius: 12,
      backgroundColor: colors.surfaceSecondary,
      borderWidth: 1,
      borderColor: colors.border,
    },
    permissionText: { flex: 1, fontSize: 12, color: colors.textMuted },
    emptyCard: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: 26,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: colors.border,
    },
    emptyCircle: {
      width: 60,
      height: 60,
      borderRadius: 30,
      backgroundColor: isDark ? 'rgba(5,150,105,0.16)' : '#ECFDF5',
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 14,
    },
    emptyTitle: { fontSize: 17, fontWeight: '700', color: colors.textPrimary },
    emptySub: {
      fontSize: 13,
      color: colors.textMuted,
      textAlign: 'center',
      marginTop: 6,
      lineHeight: 19,
    },
    primaryCta: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 18,
      backgroundColor: colors.primary,
      paddingHorizontal: 18,
      paddingVertical: 11,
      borderRadius: 12,
    },
    primaryCtaText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
    warningBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      padding: 12,
      borderRadius: 14,
      backgroundColor: isDark ? 'rgba(245,158,11,0.16)' : '#FFFBEB',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(245,158,11,0.3)' : '#FDE68A',
    },
    warningBannerDanger: {
      backgroundColor: isDark ? 'rgba(239,68,68,0.16)' : '#FEF2F2',
      borderColor: isDark ? 'rgba(239,68,68,0.35)' : '#FECACA',
    },
    warningBannerText: {
      flex: 1,
      fontSize: 13,
      fontWeight: '600',
      color: isDark ? '#FDE68A' : '#92400E',
    },
    heroCard: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: 16,
      borderWidth: 1,
      borderColor: colors.border,
    },
    heroHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
    heroGroupLabel: { fontSize: 12, fontWeight: '600', color: colors.textMuted },
    heroAmount: { fontSize: 26, fontWeight: '800', color: colors.textPrimary, marginTop: 2, fontVariant: ['tabular-nums'] },
    periodRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 },
    periodText: { fontSize: 12, color: colors.textMuted },
    statusPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 12,
    },
    statusPillText: { fontSize: 11, fontWeight: '700' },
    progressTrack: {
      height: 9,
      backgroundColor: colors.surfaceSecondary,
      borderRadius: 5,
      overflow: 'hidden',
      marginTop: 14,
    },
    progressFill: { height: '100%', borderRadius: 5 },
    heroStatsGrid: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 14 },
    heroStatCell: { flex: 1 },
    heroStatLabel: { fontSize: 11, color: colors.textMuted },
    heroStatValue: { fontSize: 15, fontWeight: '700', color: colors.textPrimary, marginTop: 2, fontVariant: ['tabular-nums'] },
    allocationFooter: {
      marginTop: 12,
      paddingTop: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    allocationFooterText: { fontSize: 12, color: colors.textMuted },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: 16,
      borderWidth: 1,
      borderColor: colors.border,
    },
    cardTitle: { fontSize: 15, fontWeight: '700', color: colors.textPrimary, marginBottom: 10 },
    multiCurrHint: { fontSize: 12, color: colors.textMuted, marginBottom: 8 },
    otherCurrRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    otherCurrCode: { fontSize: 14, fontWeight: '700', color: colors.textPrimary },
    otherCurrCount: { fontSize: 11, color: colors.textMuted },
    otherCurrAmt: { fontSize: 14, fontWeight: '700', color: colors.textPrimary, fontVariant: ['tabular-nums'] },
    otherCurrConv: { fontSize: 11, color: colors.primary },
    emptySectionText: { fontSize: 13, color: colors.textMuted, paddingVertical: 6 },
    catRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 11,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    catTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 },
    catName: { fontSize: 14, fontWeight: '600', color: colors.textPrimary, flex: 1, marginRight: 8 },
    catAmounts: { fontSize: 13, fontWeight: '700', color: colors.textPrimary, fontVariant: ['tabular-nums'] },
    catBarTrack: { height: 6, backgroundColor: colors.surfaceSecondary, borderRadius: 3, overflow: 'hidden' },
    catBarFill: { height: '100%', borderRadius: 3 },
    catBottomRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
    catMetaText: { fontSize: 11, color: colors.textMuted },
    txRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    txDesc: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
    txMeta: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
    txAmount: { fontSize: 14, fontWeight: '700', color: colors.textPrimary, fontVariant: ['tabular-nums'] },
    historyRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    historyTitle: { fontSize: 13, fontWeight: '600', color: colors.textPrimary },
    historySub: { fontSize: 11, color: colors.textMuted, marginTop: 2 },
    historyAmt: { fontSize: 13, fontWeight: '700', color: colors.textPrimary, fontVariant: ['tabular-nums'] },
    historyStatus: { fontSize: 11, fontWeight: '700', marginTop: 2 },
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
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
    },
    modalTitle: { fontSize: 17, fontWeight: '700', color: colors.textPrimary },
    modalSubtitle: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
    modalCloseBtn: { padding: 6, borderRadius: 16, backgroundColor: colors.surfaceSecondary },
  });

export default GroupBudgetScreen;
