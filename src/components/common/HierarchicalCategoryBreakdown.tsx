import React, { useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  PieChart as PieChartIcon,
  X,
} from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Expense } from '../../types';
import {
  MainCategoryBreakdownItem,
} from '../../services/categoryDetector/hierarchy';
import { GroupCategoryBreakdownItem } from '../../services/categoryDetector/groupTemplates';
import { useAppTheme, ThemeColors } from '../../theme';
import { formatCurrency, getCurrencySymbol } from '../../utils/currency';
import { CategoryIcon } from './CategoryIcon';
import { DonutDataItem, SpendingDonutChart } from './SpendingDonutChart';

export type AnyCategoryBreakdownItem<T extends Expense = Expense> =
  | MainCategoryBreakdownItem<T>
  | GroupCategoryBreakdownItem<T>;

export interface HierarchicalCategoryBreakdownProps<T extends Expense = Expense> {
  categories: AnyCategoryBreakdownItem<T>[];
  totalSpending: number;
  currency: string;
  periodLabel?: string;
  donutSize?: number;
  title?: string;
  emptyNotice?: string;
  /** Controlled expanded category ID (accordion style: at most one expanded at a time) */
  expandedCategory?: string | null;
  onExpandedCategoryChange?: (category: string | null) => void;
  /** Subtext metadata formatter for each transaction inside the drill-down modal */
  getTransactionMeta?: (exp: T) => string;
  /** Called when the user selects a transaction inside the drill-down modal */
  onExpensePress: (exp: T) => void;
  /** Optional card/header chrome adjustments when nested inside another card vs standalone */
  renderSectionHeaderOutside?: boolean;
}

export function HierarchicalCategoryBreakdown<T extends Expense = Expense>({
  categories,
  totalSpending,
  currency,
  periodLabel,
  donutSize = 196,
  title = 'Category Breakdown',
  emptyNotice = 'No expense categories recorded for this period.',
  expandedCategory: controlledExpanded,
  onExpandedCategoryChange,
  getTransactionMeta,
  onExpensePress,
  renderSectionHeaderOutside = false,
}: HierarchicalCategoryBreakdownProps<T>) {
  const { colors, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);

  const [internalExpanded, setInternalExpanded] = useState<string | null>(null);
  const expandedCategory =
    controlledExpanded !== undefined ? controlledExpanded : internalExpanded;

  const setExpandedCategory = (next: string | null) => {
    if (controlledExpanded === undefined) {
      setInternalExpanded(next);
    }
    onExpandedCategoryChange?.(next);
  };

  const [drilldownState, setDrilldownState] = useState<{
    title: string;
    subtitle: string;
    items: T[];
  } | null>(null);

  const donutData: DonutDataItem[] = useMemo(
    () =>
      categories.map((cat) => ({
        category: cat.category,
        label: cat.label,
        amount: cat.totalAmount,
        percentage: cat.percentage,
        color: cat.color,
        count: cat.count,
      })),
    [categories]
  );

  const triggerHaptic = () => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  };

  const openDrilldown = (drillTitle: string, drillSubtitle: string, items: T[]) => {
    const sorted = [...items].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    setDrilldownState({
      title: drillTitle,
      subtitle: drillSubtitle,
      items: sorted,
    });
  };

  const headerNode = (
    <View style={renderSectionHeaderOutside ? styles.outsideHeaderRow : styles.insideHeaderRow}>
      <View style={styles.headerLeftRow}>
        <PieChartIcon size={18} color={colors.primary} style={{ marginRight: 8 }} />
        <Text style={styles.headerTitle}>{title}</Text>
      </View>
      {expandedCategory ? (
        <TouchableOpacity
          onPress={() => {
            triggerHaptic();
            setExpandedCategory(null);
          }}
          style={styles.clearFilterBadge}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="Collapse expanded category"
        >
          <Text style={styles.clearFilterText}>Clear</Text>
          <X size={12} color={colors.primary} />
        </TouchableOpacity>
      ) : categories.length > 0 ? (
        <Text style={styles.sectionBadge}>
          {categories.length} {categories.length === 1 ? 'category' : 'categories'}
        </Text>
      ) : null}
    </View>
  );

  const cardBody =
    categories.length === 0 ? (
      <Text style={styles.emptyNotice}>{emptyNotice}</Text>
    ) : (
      <>
        <View style={styles.donutWrapper}>
          <SpendingDonutChart
            data={donutData}
            totalAmount={totalSpending}
            size={donutSize}
            currencySymbol={getCurrencySymbol(currency)}
            currencyCode={currency}
            selectedCategory={expandedCategory}
            onSelectCategory={(next) => {
              triggerHaptic();
              setExpandedCategory(next || null);
            }}
          />
        </View>

        <View style={styles.listDivider} />

        {categories.map((cat, idx) => {
          const isExpanded = expandedCategory === cat.category;
          const isDimmed = Boolean(expandedCategory && !isExpanded);
          const pctText = `${cat.percentage.toFixed(0)}%`;
          const groupCat = cat as GroupCategoryBreakdownItem<T>;
          const directItems: T[] =
            groupCat.directExpenses ||
            cat.expenses.filter(
              (exp) => !cat.subcategories.some((sub) => sub.expenses.some((se) => se.id === exp.id))
            );

          return (
            <View
              key={cat.category}
              style={[
                styles.mainItemContainer,
                isExpanded && styles.mainItemExpandedBg,
                isDimmed && { opacity: 0.5 },
              ]}
            >
              {/* Main Category Header Row */}
              <TouchableOpacity
                style={styles.mainRowTouchable}
                activeOpacity={0.75}
                onPress={() => {
                  triggerHaptic();
                  setExpandedCategory(isExpanded ? null : cat.category);
                }}
                accessibilityRole="button"
                accessibilityState={{ expanded: isExpanded }}
                accessibilityLabel={`${cat.label}, ${formatCurrency(cat.totalAmount, currency)}, ${pctText}`}
              >
                <View style={styles.mainTopRow}>
                  <View style={styles.mainLeftCol}>
                    <CategoryIcon
                      category={cat.category}
                      iconKey={groupCat.iconKey}
                      color={cat.color}
                      bgColor={cat.bgColor}
                      size={36}
                    />
                    <View style={styles.labelCol}>
                      <Text style={styles.mainCategoryName} numberOfLines={2}>
                        {cat.label}
                        {groupCat.isArchived
                          ? ' (Archived)'
                          : groupCat.isDisabledInGroup
                          ? ' (Past)'
                          : ''}
                      </Text>
                      <Text style={styles.mainCategoryCount}>
                        {cat.count} {cat.count === 1 ? 'expense' : 'expenses'}
                        {groupCat.isCustom ? ' · Custom' : ''}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.mainRightCol}>
                    <Text style={styles.mainCategoryAmount}>
                      {formatCurrency(cat.totalAmount, currency)}
                    </Text>
                    <View style={styles.pctAndChevronRow}>
                      <Text style={styles.mainCategoryPct}>{pctText}</Text>
                      {isExpanded ? (
                        <ChevronUp size={15} color={colors.primary} strokeWidth={2.4} />
                      ) : (
                        <ChevronDown size={15} color={colors.textMuted} strokeWidth={2.2} />
                      )}
                    </View>
                  </View>
                </View>

                <View style={styles.progressTrack}>
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${Math.min(100, Math.max(3, Number.isFinite(cat.percentage) ? cat.percentage : 0))}%`,
                        backgroundColor: cat.color,
                      },
                    ]}
                  />
                </View>
              </TouchableOpacity>

              {/* Expanded Subcategory Tree OR Clear Empty State */}
              {isExpanded && (
                <View
                  style={[
                    styles.subTreeContainer,
                    { borderLeftColor: `${cat.color}66` },
                  ]}
                >
                  {cat.subcategories.length > 0 ? (
                    <>
                      {cat.subcategories.map((sub, sIdx) => {
                        const subPct = `${sub.percentageOfParent.toFixed(0)}% of ${cat.label}`;
                        const subSuffix = periodLabel ? ` · ${periodLabel}` : '';
                        const subSubtitle = `${cat.label} · ${sub.count} ${
                          sub.count === 1 ? 'transaction' : 'transactions'
                        }${subSuffix}`;
                        return (
                          <TouchableOpacity
                            key={sub.id}
                            style={[
                              styles.subRow,
                              (sIdx < cat.subcategories.length - 1 || cat.directCount > 0) &&
                                styles.subRowBorder,
                            ]}
                            activeOpacity={0.72}
                            onPress={() => {
                              triggerHaptic();
                              openDrilldown(sub.label, subSubtitle, sub.expenses);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={`View ${sub.label} transactions`}
                          >
                            <CategoryIcon category={sub.id} size={28} />
                            <View style={styles.subLabelCol}>
                              <Text style={styles.subName} numberOfLines={2}>
                                {sub.label}
                              </Text>
                              <Text style={styles.subCount}>
                                {sub.count} {sub.count === 1 ? 'expense' : 'expenses'}
                              </Text>
                            </View>
                            <View style={styles.subRightCol}>
                              <Text style={styles.subAmount}>
                                {formatCurrency(sub.totalAmount, currency)}
                              </Text>
                              <Text style={styles.subPct} numberOfLines={1}>
                                {subPct}
                              </Text>
                            </View>
                            <ChevronRight size={15} color={colors.textMuted} />
                          </TouchableOpacity>
                        );
                      })}
                      {cat.directCount > 0 && (
                        <TouchableOpacity
                          style={styles.subRow}
                          activeOpacity={0.72}
                          onPress={() => {
                            triggerHaptic();
                            const subSuffix = periodLabel ? ` · ${periodLabel}` : '';
                            openDrilldown(
                              `Direct ${cat.label}`,
                              `${cat.directCount} direct ${
                                cat.directCount === 1 ? 'transaction' : 'transactions'
                              }${subSuffix}`,
                              directItems
                            );
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`View direct ${cat.label} transactions`}
                        >
                          <CategoryIcon
                            category={cat.category}
                            iconKey={groupCat.iconKey}
                            color={cat.color}
                            bgColor={cat.bgColor}
                            size={28}
                          />
                          <View style={styles.subLabelCol}>
                            <Text style={styles.subName} numberOfLines={2}>
                              Direct {cat.label}
                            </Text>
                            <Text style={styles.subCount}>
                              {cat.directCount} {cat.directCount === 1 ? 'expense' : 'expenses'}
                            </Text>
                          </View>
                          <View style={styles.subRightCol}>
                            <Text style={styles.subAmount}>
                              {formatCurrency(cat.directAmount, currency)}
                            </Text>
                            <Text style={styles.subPct} numberOfLines={1}>
                              {cat.totalAmount > 0
                                ? `${((cat.directAmount / cat.totalAmount) * 100).toFixed(0)}% of ${cat.label}`
                                : '0%'}
                            </Text>
                          </View>
                          <ChevronRight size={15} color={colors.textMuted} />
                        </TouchableOpacity>
                      )}
                      <View style={styles.allCatFooterRow}>
                        <TouchableOpacity
                          style={styles.viewDirectBtn}
                          activeOpacity={0.75}
                          onPress={() => {
                            triggerHaptic();
                            const subSuffix = periodLabel ? ` · ${periodLabel}` : '';
                            openDrilldown(
                              cat.label,
                              `${cat.count} ${cat.count === 1 ? 'transaction' : 'transactions'}${subSuffix}`,
                              cat.expenses
                            );
                          }}
                        >
                          <Text style={styles.viewDirectBtnText}>
                            View all {cat.count} {cat.count === 1 ? 'transaction' : 'transactions'}
                          </Text>
                          <ChevronRight size={14} color={colors.primary} />
                        </TouchableOpacity>
                      </View>
                    </>
                  ) : (
                    <View style={styles.emptySubBox}>
                      <Text style={styles.emptySubText}>
                        No subcategories recorded under {cat.label}.
                      </Text>
                      <TouchableOpacity
                        style={styles.viewDirectBtn}
                        activeOpacity={0.75}
                        onPress={() => {
                          triggerHaptic();
                          const subSuffix = periodLabel ? ` · ${periodLabel}` : '';
                          openDrilldown(
                            cat.label,
                            `${cat.count} ${cat.count === 1 ? 'transaction' : 'transactions'}${subSuffix}`,
                            cat.expenses
                          );
                        }}
                      >
                        <Text style={styles.viewDirectBtnText}>
                          View {cat.count} {cat.count === 1 ? 'transaction' : 'transactions'}
                        </Text>
                        <ChevronRight size={14} color={colors.primary} />
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              )}

              {idx < categories.length - 1 && <View style={styles.categoryDivider} />}
            </View>
          );
        })}
      </>
    );

  return (
    <View>
      {renderSectionHeaderOutside && headerNode}
      <View style={styles.card}>
        {!renderSectionHeaderOutside && headerNode}
        {cardBody}
      </View>

      {/* Subcategory / Category Transactions Drill-Down Sheet */}
      <Modal
        visible={Boolean(drilldownState)}
        transparent
        animationType="fade"
        onRequestClose={() => setDrilldownState(null)}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setDrilldownState(null)}
          />
          <View style={[styles.modalSheet, { paddingBottom: Math.max(insets.bottom, 20) }]}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle} numberOfLines={1}>
                  {drilldownState?.title}
                </Text>
                <Text style={styles.modalSubtitle} numberOfLines={2}>
                  {drilldownState?.subtitle}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setDrilldownState(null)}
                style={styles.modalCloseBtn}
                accessibilityLabel="Close transactions"
              >
                <X size={20} color={colors.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalList} showsVerticalScrollIndicator={false}>
              {drilldownState?.items.map((exp, idx) => {
                const d = new Date(exp.createdAt);
                const dateStr = d.toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                });
                const contextMeta = getTransactionMeta ? getTransactionMeta(exp) : '';
                const metaLine = contextMeta ? `${dateStr} · ${contextMeta}` : dateStr;

                return (
                  <TouchableOpacity
                    key={exp.id}
                    style={[
                      styles.txItem,
                      idx === (drilldownState?.items.length || 0) - 1 && { borderBottomWidth: 0 },
                    ]}
                    onPress={() => {
                      triggerHaptic();
                      setDrilldownState(null);
                      onExpensePress(exp);
                    }}
                    activeOpacity={0.72}
                  >
                    <CategoryIcon
                      category={exp.subcategoryId || exp.categoryId}
                      description={exp.description}
                      tags={exp.tags}
                      size={36}
                    />
                    <View style={styles.txInfo}>
                      <Text style={styles.txDesc} numberOfLines={1}>
                        {exp.description || 'Untitled expense'}
                      </Text>
                      <Text style={styles.txMeta} numberOfLines={1}>
                        {metaLine}
                      </Text>
                    </View>
                    <Text style={styles.txAmount}>
                      {formatCurrency(exp.amount, exp.currency || currency)}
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
}

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    outsideHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 10,
      marginTop: 4,
    },
    insideHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 8,
    },
    headerLeftRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
    },
    headerTitle: {
      fontSize: 16,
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
    card: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: 16,
      marginBottom: 16,
      borderWidth: 1,
      borderColor: colors.border,
    },
    emptyNotice: {
      fontSize: 13,
      color: colors.textMuted,
      textAlign: 'center',
      paddingVertical: 14,
    },
    donutWrapper: {
      paddingVertical: 8,
      alignItems: 'center',
    },
    listDivider: {
      height: 1,
      backgroundColor: colors.border,
      marginTop: 12,
      marginBottom: 6,
    },
    mainItemContainer: {
      borderRadius: 12,
      paddingHorizontal: 6,
    },
    mainItemExpandedBg: {
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.08)' : '#F8FAFC',
      paddingBottom: 6,
    },
    mainRowTouchable: {
      paddingVertical: 10,
    },
    mainTopRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 8,
      gap: 8,
    },
    mainLeftCol: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
      gap: 12,
    },
    labelCol: {
      flex: 1,
    },
    mainCategoryName: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.textPrimary,
    },
    mainCategoryCount: {
      fontSize: 12,
      color: colors.textMuted,
      marginTop: 1,
    },
    mainRightCol: {
      alignItems: 'flex-end',
      marginLeft: 6,
    },
    mainCategoryAmount: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.textPrimary,
      fontVariant: ['tabular-nums'],
    },
    pctAndChevronRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginTop: 2,
    },
    mainCategoryPct: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.textMuted,
      fontVariant: ['tabular-nums'],
    },
    progressTrack: {
      height: 6,
      backgroundColor: colors.surfaceSecondary,
      borderRadius: 3,
      overflow: 'hidden',
    },
    progressFill: {
      height: '100%',
      borderRadius: 3,
    },
    subTreeContainer: {
      marginLeft: 18,
      paddingLeft: 12,
      marginTop: 2,
      marginBottom: 6,
      borderLeftWidth: 2,
    },
    subRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 9,
      gap: 10,
    },
    subRowBorder: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    subLabelCol: {
      flex: 1,
    },
    subName: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textPrimary,
    },
    subCount: {
      fontSize: 11,
      color: colors.textMuted,
      marginTop: 1,
    },
    subRightCol: {
      alignItems: 'flex-end',
      maxWidth: '42%',
    },
    subAmount: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.textPrimary,
      fontVariant: ['tabular-nums'],
    },
    subPct: {
      fontSize: 11,
      color: colors.textMuted,
      marginTop: 1,
      fontVariant: ['tabular-nums'],
    },
    emptySubBox: {
      paddingVertical: 10,
      paddingRight: 4,
      gap: 8,
    },
    emptySubText: {
      fontSize: 12,
      color: colors.textMuted,
    },
    viewDirectBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.16)' : '#ECFDF5',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 14,
      gap: 4,
    },
    allCatFooterRow: {
      paddingTop: 4,
      paddingBottom: 8,
    },
    viewDirectBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.primary,
    },
    categoryDivider: {
      height: 1,
      backgroundColor: colors.border,
      marginTop: 4,
      opacity: 0.6,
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
    txItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
      gap: 12,
    },
    txInfo: {
      flex: 1,
    },
    txDesc: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.textPrimary,
    },
    txMeta: {
      fontSize: 12,
      color: colors.textMuted,
      marginTop: 2,
    },
    txAmount: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.textPrimary,
      fontVariant: ['tabular-nums'],
    },
  });
