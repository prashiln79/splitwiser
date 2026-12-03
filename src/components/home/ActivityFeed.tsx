import React from 'react';
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Platform,
} from 'react-native';
import { ChevronRight, ArrowUpRight, ArrowDownLeft, Clock } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { Expense } from '../../types';
import { useAppTheme } from '../../theme';
import { formatCurrency } from '../../utils/currency';
import { getUserNetImpactInExpense, getCurrencyMinUnit } from '../../utils/balanceCalculator';
import { CategoryIcon } from '../common/CategoryIcon';

export type FeedExpense = Expense & {
  groupName?: string;
  isPersonal?: boolean;
};

interface ActivityFeedProps {
  expenses: FeedExpense[];
  currentUserId?: string;
  onExpensePress: (expense: FeedExpense) => void;
  onViewAllPress: () => void;
}

function formatFeedDate(date: any): string {
  if (!date) return '';
  const d = date instanceof Date ? date : new Date(date);
  if (isNaN(d.getTime())) return '';

  const now = new Date();
  const isToday =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();

  if (isToday) return 'Today';

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    d.getDate() === yesterday.getDate() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getFullYear() === yesterday.getFullYear();

  if (isYesterday) return 'Yesterday';

  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const ActivityFeed: React.FC<ActivityFeedProps> = ({
  expenses,
  currentUserId,
  onExpensePress,
  onViewAllPress,
}) => {
  const { colors, isDark } = useAppTheme();

  if (expenses.length === 0) {
    return null;
  }

  const recentExpenses = expenses.slice(0, 5);

  const handleRowPress = (item: FeedExpense) => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    onExpensePress(item);
  };

  const handleViewAll = () => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    onViewAllPress();
  };

  return (
    <View style={styles.container}>
      {/* Header Row */}
      <View style={styles.headerRow}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          Recent Activity
        </Text>
        <TouchableOpacity
          onPress={handleViewAll}
          style={styles.seeAllBtn}
          accessibilityRole="button"
          accessibilityLabel="See all recent activity"
        >
          <Text style={[styles.seeAllText, { color: colors.primary }]}>See all</Text>
          <ChevronRight size={15} color={colors.primary} />
        </TouchableOpacity>
      </View>

      {/* Expense List Card */}
      <View
        style={[
          styles.feedCard,
          {
            backgroundColor: colors.surface,
            borderColor: colors.border,
          },
        ]}
      >
        {recentExpenses.map((expense, idx) => {
          const expCurrency = expense.currency || 'INR';
          const isPersonal = Boolean(expense.isPersonal);
          const { paid: myPaid, net } = currentUserId
            ? getUserNetImpactInExpense(expense, currentUserId)
            : { paid: 0, net: 0 };
          const minUnit = getCurrencyMinUnit(expCurrency);
          const lentAmount = net >= minUnit ? net : 0;
          const borrowedAmount = net <= -minUnit ? Math.abs(net) : 0;
          const isSettledPaid = lentAmount === 0 && borrowedAmount === 0 && myPaid >= minUnit;
          const dateStr = formatFeedDate(expense.createdAt);

          const isLast = idx === recentExpenses.length - 1;

          return (
            <TouchableOpacity
              key={expense.id || `feed-exp-${idx}`}
              style={[
                styles.feedItem,
                !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
              ]}
              onPress={() => handleRowPress(expense)}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={`${expense.description}, ${formatCurrency(expense.amount, expCurrency)}`}
            >
              <View style={styles.iconWrapper}>
                <CategoryIcon
                  category={expense.subcategoryId || expense.categoryId}
                  description={expense.description}
                  tags={expense.tags}
                  size={36}
                />
              </View>

              <View style={styles.contentCol}>
                <Text
                  style={[styles.description, { color: colors.textPrimary }]}
                  numberOfLines={1}
                >
                  {expense.description}
                </Text>
                <View style={styles.metaRow}>
                  <Text
                    style={[styles.metaText, { color: colors.textSecondary }]}
                    numberOfLines={1}
                  >
                    {isPersonal
                      ? 'Personal'
                      : expense.groupName
                      ? expense.groupName
                      : 'Shared'}
                  </Text>
                  {dateStr ? (
                    <>
                      <Text style={[styles.dotSeparator, { color: colors.textMuted }]}>·</Text>
                      <Text style={[styles.dateText, { color: colors.textMuted }]}>
                        {dateStr}
                      </Text>
                    </>
                  ) : null}
                </View>
              </View>

              <View style={styles.amountCol}>
                {isPersonal ? (
                  <Text style={[styles.amountText, { color: colors.textPrimary }]}>
                    {formatCurrency(expense.amount, expCurrency)}
                  </Text>
                ) : lentAmount > 0 ? (
                  <>
                    <Text style={[styles.amountLabel, { color: colors.income }]}>you lent</Text>
                    <Text style={[styles.amountText, { color: colors.income }]}>
                      +{formatCurrency(lentAmount, expCurrency)}
                    </Text>
                  </>
                ) : borrowedAmount > 0 ? (
                  <>
                    <Text style={[styles.amountLabel, { color: colors.expense }]}>you borrowed</Text>
                    <Text style={[styles.amountText, { color: colors.expense }]}>
                      -{formatCurrency(borrowedAmount, expCurrency)}
                    </Text>
                  </>
                ) : isSettledPaid ? (
                  <>
                    <Text style={[styles.amountLabel, { color: colors.textMuted }]}>you paid</Text>
                    <Text style={[styles.amountText, { color: colors.textPrimary }]}>
                      {formatCurrency(myPaid, expCurrency)}
                    </Text>
                  </>
                ) : (
                  <Text style={[styles.notInvolvedText, { color: colors.textMuted }]}>
                    not involved
                  </Text>
                )}
              </View>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 14,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    paddingHorizontal: 2,
  },
  sectionTitle: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  seeAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
  seeAllText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    marginRight: 2,
  },
  feedCard: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  feedItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  iconWrapper: {
    marginRight: 12,
  },
  contentCol: {
    flex: 1,
    marginRight: 10,
  },
  description: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    letterSpacing: -0.1,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  metaText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  dotSeparator: {
    marginHorizontal: 4,
    fontSize: 12,
    lineHeight: 16,
  },
  dateText: {
    fontSize: 12,
    lineHeight: 16,
  },
  amountCol: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  amountLabel: {
    fontSize: 10,
    lineHeight: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.2,
    marginBottom: 1,
  },
  amountText: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  notInvolvedText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
});
