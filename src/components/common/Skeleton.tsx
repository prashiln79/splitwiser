import React, { useEffect, useRef } from 'react';
import {
  View,
  StyleSheet,
  Animated,
  StyleProp,
  ViewStyle,
  DimensionValue,
} from 'react-native';
import { useAppTheme } from '../../theme';

export interface SkeletonProps {
  width?: DimensionValue;
  height?: number;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}

export const Skeleton: React.FC<SkeletonProps> = ({
  width = '100%',
  height = 16,
  borderRadius = 4,
  style,
}) => {
  const { colors } = useAppTheme();
  const animatedOpacity = useRef(new Animated.Value(0.4)).current;

  useEffect(() => {
    const pulseAnimation = Animated.loop(
      Animated.sequence([
        Animated.timing(animatedOpacity, {
          toValue: 0.85,
          duration: 750,
          useNativeDriver: true,
        }),
        Animated.timing(animatedOpacity, {
          toValue: 0.35,
          duration: 750,
          useNativeDriver: true,
        }),
      ])
    );

    pulseAnimation.start();
    return () => pulseAnimation.stop();
  }, [animatedOpacity]);

  return (
    <Animated.View
      style={[
        {
          width,
          height,
          borderRadius,
          backgroundColor: colors.skeleton,
          opacity: animatedOpacity,
        },
        style,
      ]}
    />
  );
};

export const SkeletonRow: React.FC<{ style?: StyleProp<ViewStyle> }> = ({ style }) => {
  const { colors } = useAppTheme();

  return (
    <View style={[styles.rowContainer, { borderBottomColor: colors.border }, style]}>
      {/* Avatar / Icon Placeholder */}
      <Skeleton width={44} height={44} borderRadius={10} style={styles.rowAvatar} />

      {/* Info Column */}
      <View style={styles.rowInfo}>
        <Skeleton width="65%" height={16} borderRadius={4} style={{ marginBottom: 6 }} />
        <Skeleton width="40%" height={12} borderRadius={4} />
      </View>

      {/* Right Column (Amount / Balance) */}
      <View style={styles.rowAmountCol}>
        <Skeleton width={55} height={16} borderRadius={4} style={{ marginBottom: 4 }} />
        <Skeleton width={38} height={10} borderRadius={3} />
      </View>
    </View>
  );
};

export const SkeletonCard: React.FC<{ style?: StyleProp<ViewStyle> }> = ({ style }) => {
  const { colors } = useAppTheme();

  return (
    <View
      style={[
        styles.cardContainer,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
        },
        style,
      ]}
    >
      <Skeleton width="35%" height={14} borderRadius={4} style={{ marginBottom: 10 }} />
      <Skeleton width="55%" height={32} borderRadius={6} style={{ marginBottom: 12 }} />
      <View style={styles.cardDivider} />
      <View style={styles.cardFooterRow}>
        <Skeleton width="40%" height={12} borderRadius={4} />
        <Skeleton width="30%" height={12} borderRadius={4} />
      </View>
    </View>
  );
};

export const HomeScreenSkeleton: React.FC = () => {
  return (
    <View style={styles.screenContainer}>
      {/* Hero Balance Card Skeleton */}
      <View style={{ paddingHorizontal: 16, paddingTop: 10 }}>
        <SkeletonCard />
      </View>

      {/* Quick Action Chips Skeleton */}
      <View style={styles.chipsRow}>
        <Skeleton width={90} height={34} borderRadius={17} />
        <Skeleton width={110} height={34} borderRadius={17} />
        <Skeleton width={95} height={34} borderRadius={17} />
        <Skeleton width={80} height={34} borderRadius={17} />
      </View>

      {/* Groups Section Title */}
      <View style={styles.sectionTitleRow}>
        <Skeleton width={120} height={18} borderRadius={4} />
        <Skeleton width={30} height={18} borderRadius={4} />
      </View>

      {/* Group List Item Skeletons */}
      <SkeletonRow />
      <SkeletonRow />
      <SkeletonRow />
      <SkeletonRow />
    </View>
  );
};

export const GroupDetailsSkeleton: React.FC = () => {
  const { colors } = useAppTheme();

  return (
    <View style={styles.screenContainer}>
      {/* Cover / Header Placeholder */}
      <Skeleton width="100%" height={150} borderRadius={0} style={{ marginBottom: 14 }} />

      {/* Group Stats 2x2 Grid */}
      <View style={styles.gridPlaceholder}>
        <View style={[styles.gridCell, { borderColor: colors.border }]}>
          <Skeleton width="50%" height={12} borderRadius={4} style={{ marginBottom: 6 }} />
          <Skeleton width="75%" height={20} borderRadius={4} />
        </View>
        <View style={[styles.gridCell, { borderColor: colors.border }]}>
          <Skeleton width="50%" height={12} borderRadius={4} style={{ marginBottom: 6 }} />
          <Skeleton width="75%" height={20} borderRadius={4} />
        </View>
      </View>

      {/* Ledger Header */}
      <View style={styles.sectionTitleRow}>
        <Skeleton width={90} height={16} borderRadius={4} />
        <Skeleton width={50} height={16} borderRadius={4} />
      </View>

      {/* Expense Rows */}
      <SkeletonRow />
      <SkeletonRow />
      <SkeletonRow />
      <SkeletonRow />
    </View>
  );
};

export const StatisticsSkeleton: React.FC = () => {
  return (
    <View style={styles.screenContainer}>
      {/* Month Selector Skeleton */}
      <View style={{ alignItems: 'center', paddingVertical: 12 }}>
        <Skeleton width={140} height={28} borderRadius={14} />
      </View>

      {/* Summary Hero Card Skeleton */}
      <View style={{ paddingHorizontal: 16, marginBottom: 16 }}>
        <SkeletonCard />
      </View>

      {/* Donut Chart Placeholder */}
      <View style={{ alignItems: 'center', paddingVertical: 20 }}>
        <Skeleton width={180} height={180} borderRadius={90} />
      </View>

      {/* Category Rows */}
      <View style={{ paddingHorizontal: 16, gap: 12, marginTop: 10 }}>
        <Skeleton width="100%" height={32} borderRadius={8} />
        <Skeleton width="100%" height={32} borderRadius={8} />
        <Skeleton width="100%" height={32} borderRadius={8} />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  screenContainer: {
    flex: 1,
  },
  rowContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowAvatar: {
    marginRight: 12,
  },
  rowInfo: {
    flex: 1,
    marginRight: 10,
  },
  rowAmountCol: {
    alignItems: 'flex-end',
  },
  cardContainer: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
  },
  cardDivider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 10,
  },
  cardFooterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  chipsRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 8,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 10,
  },
  gridPlaceholder: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    gap: 10,
    marginBottom: 16,
  },
  gridCell: {
    flex: 1,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
});
