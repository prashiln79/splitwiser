import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { SlidersHorizontal } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { formatCurrency } from '../../utils/currency';
import { useAppTheme } from '../../theme';

export interface CurrencyBalanceSummary {
  currency: string;
  totalOwed: number;
  totalOwes: number;
}

interface BalanceCardProps {
  totalOwed: number;
  totalOwes: number;
  currency?: string;
  currencyBalances?: CurrencyBalanceSummary[];
  onPress?: () => void;
  onFilterPress?: () => void;
  onCreateGroup?: () => void;
  onJoinGroup?: () => void;
}

export const BalanceCard: React.FC<BalanceCardProps> = ({
  totalOwed,
  totalOwes,
  currency,
  currencyBalances,
  onPress,
  onFilterPress,
}) => {
  const { colors } = useAppTheme();
  const activeCurrencySummaries = (currencyBalances || []).filter(
    (b) => b.totalOwed >= 0.01 || b.totalOwes >= 0.01
  );
  const isMultiCurrency = activeCurrencySummaries.length > 1;
  const isSettled =
    activeCurrencySummaries.length > 0
      ? false
      : totalOwed < 0.01 && totalOwes < 0.01;
  const hasOwed = totalOwed >= 0.01;
  const hasOwes = totalOwes >= 0.01;

  const handlePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    if (onPress) onPress();
  };

  const handleFilter = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    if (onFilterPress) onFilterPress();
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
      <TouchableOpacity
        style={styles.textContainer}
        onPress={handlePress}
        activeOpacity={0.7}
        disabled={!onPress}
      >
        {isSettled ? (
          <Text style={[styles.settledText, { color: colors.textMuted }]}>
            Overall, you are all settled up
          </Text>
        ) : isMultiCurrency ? (
          <View>
            {activeCurrencySummaries.map((entry, idx) => (
              <View key={entry.currency} style={idx > 0 ? { marginTop: 4 } : undefined}>
                {entry.totalOwes >= 0.01 && (
                  <Text style={[styles.balanceLine, { color: colors.textPrimary }]}>
                    You owe{' '}
                    <Text style={[styles.oweAmount, { color: colors.expense }]}>
                      {formatCurrency(entry.totalOwes, entry.currency)}
                    </Text>
                  </Text>
                )}
                {entry.totalOwed >= 0.01 && (
                  <Text style={[styles.balanceLine, { color: colors.textPrimary }]}>
                    You are owed{' '}
                    <Text style={[styles.owedAmount, { color: colors.income }]}>
                      {formatCurrency(entry.totalOwed, entry.currency)}
                    </Text>
                  </Text>
                )}
              </View>
            ))}
          </View>
        ) : hasOwes && hasOwed ? (
          <View>
            <Text style={[styles.balanceLine, { color: colors.textPrimary }]}>
              Overall, you owe{' '}
              <Text style={[styles.oweAmount, { color: colors.expense }]}>{formatCurrency(totalOwes, currency)}</Text>
            </Text>
            <Text style={[styles.balanceLine, { marginTop: 2, color: colors.textPrimary }]}>
              and you are owed{' '}
              <Text style={[styles.owedAmount, { color: colors.income }]}>{formatCurrency(totalOwed, currency)}</Text>
            </Text>
          </View>
        ) : hasOwes ? (
          <Text style={[styles.balanceLine, { color: colors.textPrimary }]}>
            Overall, you owe{' '}
            <Text style={[styles.oweAmount, { color: colors.expense }]}>{formatCurrency(totalOwes, currency)}</Text>
          </Text>
        ) : (
          <Text style={[styles.balanceLine, { color: colors.textPrimary }]}>
            Overall, you are owed{' '}
            <Text style={[styles.owedAmount, { color: colors.income }]}>{formatCurrency(totalOwed, currency)}</Text>
          </Text>
        )}
      </TouchableOpacity>

      {onFilterPress && (
        <TouchableOpacity
          onPress={handleFilter}
          style={styles.filterBtn}
          accessibilityLabel="Filter balances"
          accessibilityRole="button"
        >
          <SlidersHorizontal size={20} color={colors.textSecondary} strokeWidth={2} />
        </TouchableOpacity>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  textContainer: {
    flex: 1,
    paddingRight: 8,
  },
  balanceLine: {
    fontSize: 16,
    fontWeight: '400',
    lineHeight: 22,
  },
  settledText: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '500',
  },
  owedAmount: {
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  oweAmount: {
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  filterBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
