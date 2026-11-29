import React, { useMemo, useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Platform,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { BarChart3, ChevronRight } from 'lucide-react-native';
import { useAppTheme, ThemeColors } from '../../theme';
import { formatCurrency } from '../../utils/currency';
import {
  TrendPoint,
  TrendTimeframe,
  ScopedExpense,
} from '../../utils/statisticsAnalytics';

interface SpendingTrendChartProps {
  points: TrendPoint[];
  timeframe: TrendTimeframe;
  onTimeframeChange: (tf: TrendTimeframe) => void;
  currency: string;
  onInspectPoint?: (point: TrendPoint) => void;
}

export const SpendingTrendChart: React.FC<SpendingTrendChartProps> = ({
  points,
  timeframe,
  onTimeframeChange,
  currency,
  onInspectPoint,
}) => {
  const { colors, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  // Reset selection if timeframe or points change
  useEffect(() => {
    setSelectedKey(null);
  }, [timeframe, currency, points.length]);

  const maxAmount = useMemo(
    () => Math.max(...points.map((p) => p.amount), 0),
    [points]
  );

  const selectedPoint = useMemo(
    () => points.find((p) => p.key === selectedKey) || null,
    [points, selectedKey]
  );

  const hasData = maxAmount > 0;
  const barChartHeight = 132;

  const handleBarPress = (point: TrendPoint) => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    setSelectedKey((prev) => (prev === point.key ? null : point.key));
  };

  return (
    <View style={styles.card}>
      {/* Header + Timeframe Switcher */}
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <BarChart3 size={17} color={colors.primary} strokeWidth={2.2} />
          <Text style={styles.title}>Spending Trend</Text>
        </View>

        <View style={styles.timeframeGroup}>
          {(['daily', 'weekly', 'monthly'] as TrendTimeframe[]).map((tf) => {
            const active = timeframe === tf;
            const label = tf === 'daily' ? 'Daily' : tf === 'weekly' ? 'Weekly' : '6M';
            return (
              <TouchableOpacity
                key={tf}
                style={[styles.tfPill, active && styles.tfPillActive]}
                onPress={() => {
                  if (Platform.OS !== 'web') {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  }
                  onTimeframeChange(tf);
                }}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel={`${label} trend view`}
              >
                <Text style={[styles.tfPillText, active && styles.tfPillTextActive]}>
                  {label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* Interactive Tooltip Banner */}
      {selectedPoint ? (
        <View style={styles.tooltipBanner}>
          <View style={styles.tooltipLeft}>
            <Text style={styles.tooltipDate}>{selectedPoint.fullLabel}</Text>
            <Text style={styles.tooltipAmount}>
              {formatCurrency(selectedPoint.amount, currency)}
            </Text>
            <Text style={styles.tooltipCount}>
              ({selectedPoint.count} {selectedPoint.count === 1 ? 'bill' : 'bills'})
            </Text>
          </View>
          {selectedPoint.count > 0 && onInspectPoint && (
            <TouchableOpacity
              style={styles.inspectBtn}
              onPress={() => onInspectPoint(selectedPoint)}
              activeOpacity={0.75}
            >
              <Text style={styles.inspectBtnText}>View</Text>
              <ChevronRight size={14} color={colors.primary} />
            </TouchableOpacity>
          )}
        </View>
      ) : (
        <Text style={styles.hintText}>
          {hasData ? 'Tap any bar to inspect date & transactions' : 'No spending recorded in this view'}
        </Text>
      )}

      {/* Chart Body */}
      {!hasData ? (
        <View style={styles.emptyChartBox}>
          <Text style={styles.emptyChartText}>
            No {timeframe === 'monthly' ? '6-month' : 'monthly'} spending data for {currency}.
          </Text>
        </View>
      ) : timeframe === 'daily' ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.dailyScrollContent}
        >
          {points.map((point) => {
            const isSelected = point.key === selectedKey;
            const isPeak = point.amount === maxAmount && maxAmount > 0;
            const barH = point.amount > 0
              ? Math.max(8, (point.amount / maxAmount) * barChartHeight)
              : 3;
            return (
              <TouchableOpacity
                key={point.key}
                style={styles.dailyBarCol}
                onPress={() => handleBarPress(point)}
                activeOpacity={0.7}
              >
                <View style={[styles.barTrack, { height: barChartHeight }]}>
                  <View
                    style={[
                      styles.barFill,
                      styles.dailyBarWidth,
                      {
                        height: barH,
                        backgroundColor: isSelected
                          ? '#047857'
                          : isPeak
                          ? colors.primary
                          : point.amount > 0
                          ? isDark ? '#34D399' : '#6EE7B7'
                          : colors.border,
                      },
                    ]}
                  />
                </View>
                <Text
                  style={[
                    styles.barLabel,
                    isSelected && styles.barLabelSelected,
                    isPeak && !selectedKey && styles.barLabelPeak,
                  ]}
                >
                  {point.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      ) : (
        <View style={styles.evenRow}>
          {points.map((point) => {
            const isSelected = point.key === selectedKey;
            const isPeak = point.amount === maxAmount && maxAmount > 0;
            const barH = point.amount > 0
              ? Math.max(10, (point.amount / maxAmount) * barChartHeight)
              : 3;
            return (
              <TouchableOpacity
                key={point.key}
                style={styles.evenBarCol}
                onPress={() => handleBarPress(point)}
                activeOpacity={0.7}
              >
                <View style={[styles.barTrack, { height: barChartHeight }]}>
                  <View
                    style={[
                      styles.barFill,
                      styles.wideBarWidth,
                      {
                        height: barH,
                        backgroundColor: isSelected
                          ? '#047857'
                          : isPeak
                          ? colors.primary
                          : point.amount > 0
                          ? isDark ? '#34D399' : '#6EE7B7'
                          : colors.border,
                      },
                    ]}
                  />
                </View>
                <Text
                  style={[
                    styles.barLabel,
                    isSelected && styles.barLabelSelected,
                    isPeak && !selectedKey && styles.barLabelPeak,
                  ]}
                >
                  {point.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
    </View>
  );
};

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: 16,
      marginBottom: 20,
      borderWidth: 1,
      borderColor: colors.border,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 10,
      gap: 8,
    },
    titleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    title: {
      fontSize: 16,
      lineHeight: 22,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    timeframeGroup: {
      flexDirection: 'row',
      backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
      borderRadius: 10,
      padding: 3,
      gap: 2,
    },
    tfPill: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
    },
    tfPillActive: {
      backgroundColor: colors.surface,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.08,
      shadowRadius: 2,
      elevation: 1,
    },
    tfPillText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.textMuted,
    },
    tfPillTextActive: {
      color: colors.primary,
      fontWeight: '700',
    },
    tooltipBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.16)' : '#ECFDF5',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(5, 150, 105, 0.35)' : '#A7F3D0',
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
      marginBottom: 12,
    },
    tooltipLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
      flex: 1,
    },
    tooltipDate: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    tooltipAmount: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.primary,
      fontVariant: ['tabular-nums'],
    },
    tooltipCount: {
      fontSize: 11,
      color: colors.textMuted,
    },
    inspectBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.surface,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 2,
    },
    inspectBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.primary,
    },
    hintText: {
      fontSize: 12,
      color: colors.textMuted,
      marginBottom: 12,
    },
    emptyChartBox: {
      height: 110,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyChartText: {
      fontSize: 13,
      color: colors.textMuted,
    },
    dailyScrollContent: {
      paddingHorizontal: 2,
      gap: 6,
      alignItems: 'flex-end',
    },
    dailyBarCol: {
      width: 24,
      alignItems: 'center',
    },
    evenRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      justifyContent: 'space-between',
      paddingHorizontal: 6,
    },
    evenBarCol: {
      flex: 1,
      alignItems: 'center',
    },
    barTrack: {
      justifyContent: 'flex-end',
      alignItems: 'center',
      width: '100%',
    },
    barFill: {
      borderTopLeftRadius: 5,
      borderTopRightRadius: 5,
    },
    dailyBarWidth: {
      width: 14,
    },
    wideBarWidth: {
      width: 26,
    },
    barLabel: {
      marginTop: 6,
      fontSize: 11,
      fontWeight: '600',
      color: colors.textMuted,
      fontVariant: ['tabular-nums'],
    },
    barLabelSelected: {
      color: colors.primary,
      fontWeight: '700',
    },
    barLabelPeak: {
      color: colors.textPrimary,
      fontWeight: '700',
    },
  });
