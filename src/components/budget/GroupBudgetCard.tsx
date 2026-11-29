import React, { useMemo } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { AlertTriangle, ChevronRight, Target, CheckCircle2 } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { BudgetHealthStatus, GroupBudgetStatusSummary } from '../../types';
import { formatCurrency } from '../../utils/currency';
import { useAppTheme, ThemeColors } from '../../theme';

interface GroupBudgetCardProps {
  summary: GroupBudgetStatusSummary | null;
  canConfigure?: boolean;
  onPress: () => void;
  onPressSetup?: () => void;
}

const STATUS_META: Record<
  BudgetHealthStatus,
  { label: string; color: string; barColor: string }
> = {
  within: { label: 'Within budget', color: '#059669', barColor: '#059669' },
  approaching: { label: 'Approaching limit', color: '#D97706', barColor: '#F59E0B' },
  reached: { label: 'Budget reached', color: '#EA580C', barColor: '#EA580C' },
  over: { label: 'Over budget', color: '#DC2626', barColor: '#EF4444' },
};

export const GroupBudgetCard: React.FC<GroupBudgetCardProps> = ({
  summary,
  canConfigure = false,
  onPress,
  onPressSetup,
}) => {
  const { colors, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);

  if (!summary) {
    if (!canConfigure || !onPressSetup) return null;
    return (
      <TouchableOpacity
        style={styles.emptyBanner}
        onPress={() => {
          if (Platform.OS !== 'web') {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          }
          onPressSetup();
        }}
        activeOpacity={0.78}
        accessibilityRole="button"
        accessibilityLabel="Set shared group budget"
      >
        <View style={styles.emptyLeft}>
          <View style={styles.iconCircleMuted}>
            <Target size={16} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.emptyTitle}>Plan a Shared Group Budget</Text>
            <Text style={styles.emptySub} numberOfLines={1}>
              Track monthly, weekly, or trip spending limits
            </Text>
          </View>
        </View>
        <ChevronRight size={18} color={colors.textMuted} />
      </TouchableOpacity>
    );
  }

  const statusMeta = STATUS_META[summary.status];
  const progressPct = Math.min(100, Math.max(0, summary.percentageConsumed));
  const badgeBg =
    summary.status === 'within'
      ? isDark
        ? 'rgba(5, 150, 105, 0.16)'
        : '#ECFDF5'
      : summary.status === 'approaching'
      ? isDark
        ? 'rgba(245, 158, 11, 0.18)'
        : '#FFFBEB'
      : summary.status === 'reached'
      ? isDark
        ? 'rgba(234, 88, 12, 0.18)'
        : '#FFF7ED'
      : isDark
      ? 'rgba(239, 68, 68, 0.18)'
      : '#FEF2F2';

  const statusColor =
    summary.status === 'within'
      ? isDark
        ? '#34D399'
        : statusMeta.color
      : summary.status === 'approaching'
      ? isDark
        ? '#FBBF24'
        : statusMeta.color
      : summary.status === 'reached'
      ? isDark
        ? '#FB923C'
        : statusMeta.color
      : isDark
      ? '#FCA5A5'
      : statusMeta.color;

  return (
    <TouchableOpacity
      style={styles.card}
      onPress={() => {
        if (Platform.OS !== 'web') {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        }
        onPress();
      }}
      activeOpacity={0.82}
      accessibilityRole="button"
      accessibilityLabel={`Group budget, ${statusMeta.label}, ${summary.percentageConsumed.toFixed(0)} percent used`}
    >
      {/* Top Row: Title, Period & Status Pill */}
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <View style={styles.iconCircle}>
            <Target size={16} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Group Budget</Text>
            <Text style={styles.periodText} numberOfLines={1}>
              {summary.window.label} · {summary.currency}
            </Text>
          </View>
        </View>

        <View style={styles.rightHeader}>
          <View style={[styles.statusBadge, { backgroundColor: badgeBg }]}>
            {summary.status === 'within' ? (
              <CheckCircle2 size={12} color={statusColor} strokeWidth={2.4} />
            ) : (
              <AlertTriangle size={12} color={statusColor} strokeWidth={2.4} />
            )}
            <Text style={[styles.statusText, { color: statusColor }]}>
              {statusMeta.label}
            </Text>
          </View>
          <ChevronRight size={17} color={colors.textMuted} />
        </View>
      </View>

      {/* Metrics Row */}
      <View style={styles.metricsRow}>
        <View>
          <Text style={styles.metricLabel}>Spent</Text>
          <Text style={styles.metricPrimary}>
            {formatCurrency(summary.totalSpent, summary.currency)}
          </Text>
        </View>
        <View style={{ alignItems: 'center' }}>
          <Text style={styles.metricLabel}>Budget</Text>
          <Text style={styles.metricSecondary}>
            {formatCurrency(summary.budgetAmount, summary.currency)}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={styles.metricLabel}>
            {summary.status === 'over' ? 'Over by' : 'Remaining'}
          </Text>
          <Text
            style={[
              styles.metricSecondary,
              summary.status === 'over' && { color: statusColor },
            ]}
          >
            {summary.status === 'over'
              ? formatCurrency(summary.overBudgetAmount, summary.currency)
              : formatCurrency(Math.max(0, summary.remainingAmount), summary.currency)}
          </Text>
        </View>
      </View>

      {/* Progress Bar & Percentage */}
      <View style={styles.progressRow}>
        <View style={styles.progressTrack}>
          <View
            style={[
              styles.progressFill,
              {
                width: `${progressPct}%`,
                backgroundColor: statusMeta.barColor,
              },
            ]}
          />
        </View>
        <Text style={[styles.pctText, { color: statusColor }]}>
          {summary.percentageConsumed.toFixed(0)}%
        </Text>
      </View>

      {/* Multi-currency separation indicator if foreign expenses exist in period */}
      {summary.otherCurrencySpending.length > 0 && (
        <Text style={styles.multiCurrencyNote} numberOfLines={1}>
          Also spent{' '}
          {summary.otherCurrencySpending
            .map((o) => formatCurrency(o.amount, o.currency))
            .join(', ')}{' '}
          (not counted against {summary.currency} budget)
        </Text>
      )}
    </TouchableOpacity>
  );
};

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    emptyBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: colors.surface,
      marginHorizontal: 16,
      marginTop: 12,
      marginBottom: 4,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
    },
    emptyLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
      gap: 10,
    },
    iconCircleMuted: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.16)' : '#ECFDF5',
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    emptySub: {
      fontSize: 11,
      color: colors.textMuted,
      marginTop: 1,
    },
    card: {
      backgroundColor: colors.surface,
      marginHorizontal: 16,
      marginTop: 12,
      marginBottom: 4,
      padding: 14,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    titleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
      gap: 10,
    },
    iconCircle: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.16)' : '#ECFDF5',
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    periodText: {
      fontSize: 11,
      color: colors.textMuted,
      marginTop: 1,
    },
    rightHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    statusBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 10,
    },
    statusText: {
      fontSize: 11,
      fontWeight: '700',
    },
    metricsRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: 12,
      marginBottom: 10,
    },
    metricLabel: {
      fontSize: 11,
      color: colors.textMuted,
      marginBottom: 2,
    },
    metricPrimary: {
      fontSize: 15,
      fontWeight: '800',
      color: colors.textPrimary,
      fontVariant: ['tabular-nums'],
    },
    metricSecondary: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.textPrimary,
      fontVariant: ['tabular-nums'],
    },
    progressRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    progressTrack: {
      flex: 1,
      height: 7,
      backgroundColor: colors.surfaceSecondary,
      borderRadius: 4,
      overflow: 'hidden',
    },
    progressFill: {
      height: '100%',
      borderRadius: 4,
    },
    pctText: {
      fontSize: 12,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
      minWidth: 36,
      textAlign: 'right',
    },
    multiCurrencyNote: {
      fontSize: 11,
      color: colors.textMuted,
      marginTop: 8,
    },
  });
