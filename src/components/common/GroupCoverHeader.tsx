import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Image,
  TouchableOpacity,
  Platform,
  Animated,
  ScrollView,
  Share,
  TextInput,
} from 'react-native';
import { ArrowLeft, Settings, Camera, Gem, Share2, Users, Wallet, Search, X, Target } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../../theme';
import { Group, GroupBudgetStatusSummary, OptimizedSettlement } from '../../types';
import { formatCurrency } from '../../utils/currency';
import {
  formatGroupBudgetLine,
  isBudgetAboutToBreach,
} from '../../utils/budgetCalculator';
import {
  computePillTabScrollX,
  computeMinimalPillTabScrollX,
  PillTabFrame,
} from '../../utils/groupTabScroll';
import { shareService } from '../../services/shareService';
import { GroupExpenseCategoryOption } from '../../utils/expenseSearch';
import { resolveCategoryIconComponent } from './CategoryIcon';

export const COVER_SCROLL_DISTANCE = 140; // Scroll distance after which the cover body completely collapses

export type TabKey = 'expenses' | 'settle' | 'balances' | 'total' | 'charts' | 'budget';

export interface TabItem {
  key: TabKey;
  label: string;
  hasSparkle?: boolean;
}

export const TABS: TabItem[] = [
  { key: 'expenses', label: 'Expenses' },
  { key: 'settle', label: 'Settle up' },
  { key: 'balances', label: 'Balances' },
  { key: 'total', label: 'Totals' },
  { key: 'charts', label: 'Charts', hasSparkle: true },
  { key: 'budget', label: 'Budget' },
];

export const PERSONAL_TABS: TabItem[] = [
  { key: 'expenses', label: 'Expenses' },
  { key: 'total', label: 'Totals' },
  { key: 'charts', label: 'Charts', hasSparkle: true },
];

export interface GroupCoverHeaderProps {
  group: Group | null;
  initialGroupName?: string;
  memberCount: number;
  expenseCount?: number;
  netBalance: number;
  currencyBalances?: { currency: string; balance: number }[];
  settlements?: OptimizedSettlement[];
  currentUserId?: string;
  onShareCode?: () => void;
  isPersonal?: boolean;
  budgetSummary?: GroupBudgetStatusSummary | null;
  onPressBudget?: () => void;
  children?: React.ReactNode;
}

export const GroupCoverHeader: React.FC<GroupCoverHeaderProps> = ({
  group,
  initialGroupName,
  memberCount,
  expenseCount,
  netBalance,
  currencyBalances,
  settlements = [],
  currentUserId = '',
  onShareCode,
  isPersonal,
  budgetSummary = null,
  onPressBudget,
  children,
}) => {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useAppTheme();
  const isPersonalGroup = isPersonal ?? Boolean(group?.type === 'personal' || group?.isPersonal);

  const handleShareCode = async () => {
    if (onShareCode) {
      onShareCode();
      return;
    }
    if (!group?.joinCode) return;
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    const message = shareService.buildGroupInviteMessage({
      groupName: group.name,
      joinCode: group.joinCode,
      groupType: group.type,
    });
    await shareService.shareWithOptions({
      message,
      title: `Join ${group.name}`,
      dialogTitle: 'Share Group Invitation',
    });
  };

  // Resolved cover image URL: only if explicitly set via coverPhoto or bannerUrl (no default)
  const coverImageUrl = useMemo(() => {
    if (group?.coverPhoto?.imageUrl?.trim()) return group.coverPhoto.imageUrl.trim();
    if (group?.bannerUrl?.trim()) return group.bannerUrl.trim();
    return null;
  }, [group?.coverPhoto?.imageUrl, group?.bannerUrl]);

  const hasCover = Boolean(coverImageUrl);

  // Balance status sentence
  const balanceSummary = useMemo(() => {
    // If there are no expenses or transactions in the group yet, hide balance status
    if (typeof expenseCount === 'number' && expenseCount === 0) {
      return null;
    }

    const safeNet = typeof netBalance === 'number' && !isNaN(netBalance) ? netBalance : 0;
    const isSettled = Math.abs(safeNet) < 0.01;
    if (isSettled) {
      return {
        text: 'All settled up',
        isSettled: true,
      };
    }

    const safeSettlements = Array.isArray(settlements) ? settlements : [];
    const myOwedSettlements = safeSettlements.filter(
      (s) => s.toUserId === currentUserId && s.amount > 0.01
    );
    const myOwingSettlements = safeSettlements.filter(
      (s) => s.fromUserId === currentUserId && s.amount > 0.01
    );

    if (myOwedSettlements.length === 1 && myOwingSettlements.length === 0) {
      const s = myOwedSettlements[0];
      const cur = s.currency || group?.currency || 'INR';
      return {
        prefix: `${s.fromUserName} owes you `,
        amount: formatCurrency(s.amount, cur),
        isPositive: true,
      };
    }

    if (myOwingSettlements.length === 1 && myOwedSettlements.length === 0) {
      const s = myOwingSettlements[0];
      const cur = s.currency || group?.currency || 'INR';
      return {
        prefix: `You owe ${s.toUserName} `,
        amount: formatCurrency(s.amount, cur),
        isPositive: false,
      };
    }

    const defaultCur = group?.currency || 'INR';
    if (safeNet > 0.01) {
      return {
        prefix: 'You are owed ',
        amount: `${formatCurrency(safeNet, defaultCur)} overall`,
        isPositive: true,
      };
    }

    return {
      prefix: 'You owe ',
      amount: `${formatCurrency(Math.abs(safeNet), defaultCur)} overall`,
      isPositive: false,
    };
  }, [netBalance, settlements, currentUserId, group?.currency]);

  const groupDisplayName = group?.name || initialGroupName || 'Group';
  const [headerHeight, setHeaderHeight] = useState<number>(0);

  const budgetLine = useMemo(
    () =>
      !isPersonalGroup && isBudgetAboutToBreach(budgetSummary)
        ? formatGroupBudgetLine(budgetSummary)
        : null,
    [isPersonalGroup, budgetSummary]
  );

  return (
    <View
      onLayout={(e) => {
        const h = Math.round(e.nativeEvent.layout.height);
        if (h > 0 && Math.abs(h - headerHeight) > 1) {
          setHeaderHeight(h);
        }
      }}
      style={[
        styles.coverContainer,
        {
          backgroundColor: hasCover ? '#1E293B' : colors.surface,
          paddingTop: insets.top + (hasCover ? 48 : 32),
          minHeight: hasCover ? 200 : undefined,
        },
      ]}
    >
      {/* Landscape Cover Photo Background with Scrim Overlays */}
      {hasCover && (
        <>
          <Image
            source={{ uri: coverImageUrl! }}
            style={[
              styles.coverImageBackground,
              headerHeight > 0 ? { height: headerHeight } : null,
            ]}
            resizeMode="cover"
          />
          <View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: 'rgba(0, 0, 0, 0.36)' },
              headerHeight > 0 ? { height: headerHeight } : null,
            ]}
            pointerEvents="none"
          />
        </>
      )}

      {/* Cover Header Body Content */}
      <View style={styles.coverBodyContent}>
        {/* Group Name Title (Centered, Splitwise Typography) */}
        <Text
          style={[
            styles.groupTitleText,
            hasCover ? styles.groupTitleDark : [styles.groupTitleLight, { color: colors.textPrimary }],
          ]}
          numberOfLines={2}
        >
          {groupDisplayName}
        </Text>

        {/* Member Count & Group Join Code in one row */}
        <View style={[styles.metaRow, ((!balanceSummary && !budgetLine) || isPersonalGroup) && { marginBottom: 16 }]}>
          {isPersonalGroup ? (
            <View style={styles.memberCountContainer}>
              <Wallet
                size={13}
                color={hasCover ? 'rgba(255, 255, 255, 0.92)' : colors.textMuted}
                strokeWidth={2.4}
                style={{ marginRight: 4 }}
              />
              <Text
                style={[
                  styles.metaText,
                  hasCover ? styles.metaTextDark : [styles.metaTextLight, { color: colors.textMuted }],
                ]}
              >
                Personal
              </Text>
            </View>
          ) : (
            <View
              style={styles.memberCountContainer}
              accessibilityLabel={`${memberCount} ${memberCount === 1 ? 'person' : 'people'}`}
            >
              <Users
                size={13}
                color={hasCover ? 'rgba(255, 255, 255, 0.92)' : colors.textMuted}
                strokeWidth={2.4}
                style={{ marginRight: 4 }}
              />
              <Text
                style={[
                  styles.metaText,
                  hasCover ? styles.metaTextDark : [styles.metaTextLight, { color: colors.textMuted }],
                ]}
              >
                {memberCount}
              </Text>
            </View>
          )}

          {!isPersonalGroup && group?.joinCode ? (
            <>
              <Text
                style={[
                  styles.metaDotSeparator,
                  hasCover ? styles.metaDotDark : [styles.metaDotLight, { color: colors.textMuted }],
                ]}
              >
                •
              </Text>
              <TouchableOpacity
                style={[
                  styles.codeBadge,
                  hasCover
                    ? styles.codeBadgeDark
                    : [styles.codeBadgeLight, { backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6', borderColor: isDark ? colors.border : '#E5E7EB' }],
                ]}
                onPress={handleShareCode}
                activeOpacity={0.75}
                accessibilityLabel={`Group join code: ${group.joinCode}. Tap to share.`}
                accessibilityRole="button"
              >
                <Share2
                  size={10.5}
                  color={hasCover ? '#FFFFFF' : colors.primary}
                  strokeWidth={2.4}
                  style={{ marginRight: 4 }}
                />
                <Text
                  style={[
                    styles.codeBadgePrefix,
                    hasCover ? styles.codeBadgePrefixDark : [styles.codeBadgePrefixLight, { color: colors.textMuted }],
                  ]}
                >
                  Code:{' '}
                </Text>
                <Text
                  style={[
                    styles.codeBadgeValue,
                    hasCover ? styles.codeBadgeValueDark : [styles.codeBadgeValueLight, { color: colors.primary }],
                  ]}
                >
                  {group.joinCode}
                </Text>
              </TouchableOpacity>
            </>
          ) : null}
        </View>

        {/* Current Balance Summary Sentence or Multi-Currency Pills */}
        {!isPersonalGroup && (currencyBalances && currencyBalances.length > 1 ? (
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              justifyContent: 'center',
              gap: 8,
              marginTop: 4,
              marginBottom: 10,
              paddingHorizontal: 16,
            }}
          >
            {currencyBalances.map((cb) => {
              const isPositive = cb.balance > 0.01;
              const isNegative = cb.balance < -0.01;
              return (
                <View
                  key={cb.currency}
                  style={{
                    backgroundColor: hasCover
                      ? 'rgba(0, 0, 0, 0.45)'
                      : isDark
                      ? colors.surfaceSecondary
                      : '#F3F4F6',
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 12,
                    flexDirection: 'row',
                    alignItems: 'center',
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: hasCover ? 'rgba(255, 255, 255, 0.2)' : colors.border,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '700',
                      color: hasCover ? '#FFFFFF' : colors.textPrimary,
                      marginRight: 4,
                    }}
                  >
                    {cb.currency}:
                  </Text>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '700',
                      color: isPositive
                        ? hasCover
                          ? '#34D399'
                          : colors.income
                        : isNegative
                        ? hasCover
                          ? '#F87171'
                          : colors.expense
                        : colors.textMuted,
                    }}
                  >
                    {isPositive
                      ? `+${formatCurrency(cb.balance, cb.currency)}`
                      : isNegative
                      ? `-${formatCurrency(Math.abs(cb.balance), cb.currency)}`
                      : 'settled'}
                  </Text>
                </View>
              );
            })}
          </View>
        ) : balanceSummary ? (
          <View style={[styles.balanceRow, budgetLine && { marginBottom: 6 }]}>
            {balanceSummary.text ? (
              <Text
                style={[
                  styles.balanceText,
                  hasCover
                    ? styles.balanceTextDark
                    : [styles.balanceSettledLight, { color: colors.primary }],
                ]}
              >
                {balanceSummary.text}
              </Text>
            ) : (
              <Text
                style={[
                  styles.balanceText,
                  hasCover ? styles.balanceTextDark : [styles.balancePrefixLight, { color: colors.textMuted }],
                ]}
              >
                {balanceSummary.prefix}
                <Text
                  style={[
                    styles.balanceAmountText,
                    hasCover
                      ? styles.balanceAmountDark
                      : balanceSummary.isPositive
                      ? [styles.balanceAmountPositiveLight, { color: colors.income }]
                      : [styles.balanceAmountNegativeLight, { color: colors.expense }],
                  ]}
                >
                  {balanceSummary.amount}
                </Text>
              </Text>
            )}
          </View>
        ) : null)}

        {/* Group Budget Summary Pill (when an active budget is configured) */}
        {!isPersonalGroup && budgetLine && (
          <TouchableOpacity
            style={[
              styles.budgetBadge,
              hasCover
                ? styles.budgetBadgeDark
                : {
                    backgroundColor:
                      budgetLine.status === 'over'
                        ? isDark
                          ? 'rgba(239, 68, 68, 0.16)'
                          : '#FEF2F2'
                        : budgetLine.status === 'approaching' || budgetLine.status === 'reached'
                        ? isDark
                          ? 'rgba(245, 158, 11, 0.16)'
                          : '#FFFBEB'
                        : isDark
                        ? colors.surfaceSecondary
                        : '#F3F4F6',
                    borderColor:
                      budgetLine.status === 'over'
                        ? isDark
                          ? 'rgba(239, 68, 68, 0.35)'
                          : '#FECACA'
                        : budgetLine.status === 'approaching' || budgetLine.status === 'reached'
                        ? isDark
                          ? 'rgba(245, 158, 11, 0.3)'
                          : '#FDE68A'
                        : colors.border,
                  },
            ]}
            onPress={onPressBudget}
            disabled={!onPressBudget}
            activeOpacity={0.75}
            accessibilityRole={onPressBudget ? 'button' : 'text'}
            accessibilityLabel={budgetLine.text}
          >
            <Target
              size={12}
              color={
                hasCover
                  ? budgetLine.status === 'over'
                    ? '#FCA5A5'
                    : '#FFFFFF'
                  : budgetLine.status === 'over'
                  ? colors.expense
                  : budgetLine.status === 'approaching' || budgetLine.status === 'reached'
                  ? '#D97706'
                  : colors.primary
              }
              strokeWidth={2.3}
            />
            <Text
              style={[
                styles.budgetBadgeText,
                hasCover
                  ? [
                      styles.budgetBadgeTextDark,
                      budgetLine.status === 'over' && { color: '#FECACA' },
                    ]
                  : {
                      color:
                        budgetLine.status === 'over'
                          ? colors.expense
                          : budgetLine.status === 'approaching' || budgetLine.status === 'reached'
                          ? '#B45309'
                          : colors.textSecondary,
                    },
              ]}
              numberOfLines={1}
            >
              {budgetLine.text}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Optional Children (Inline Navigation Pill Tabs) */}
      {children}
    </View>
  );
};

export interface GroupTopBarProps {
  group: Group | null;
  initialGroupName?: string;
  hasCover: boolean;
  onBack: () => void;
  onSettings: () => void;
  onEditCover?: () => void;
  scrollY: Animated.Value;
  isSearchActive?: boolean;
  searchQuery?: string;
  onSearchToggle?: () => void;
  onSearchChange?: (text: string) => void;
  onSearchClose?: () => void;
  searchResultCount?: number;
  totalExpenseCount?: number;
}

export const GroupTopBar: React.FC<GroupTopBarProps> = ({
  group,
  initialGroupName,
  hasCover,
  onBack,
  onSettings,
  onEditCover,
  scrollY,
  isSearchActive = false,
  searchQuery = '',
  onSearchToggle,
  onSearchChange,
  onSearchClose,
  searchResultCount,
  totalExpenseCount,
}) => {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useAppTheme();
  const groupDisplayName = group?.name || initialGroupName || 'Group';
  const [leftActionWidth, setLeftActionWidth] = useState(36);
  const [rightActionsWidth, setRightActionsWidth] = useState(onSearchToggle ? 78 : 36);
  const sideReserve = Math.max(leftActionWidth, rightActionsWidth) + 20;

  // Smooth background fade-in as user scrolls down
  const bgOpacity = scrollY.interpolate({
    inputRange: [40, 110],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  // Border fade-in
  const borderOpacity = scrollY.interpolate({
    inputRange: [70, 110],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  // Mini title fade-in
  const miniTitleOpacity = scrollY.interpolate({
    inputRange: [60, 110],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  // Icon backdrop opacity (fades out as header background becomes solid)
  const iconBgOpacity = scrollY.interpolate({
    inputRange: [40, 90],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });

  return (
    <View
      style={[
        styles.topBarContainer,
        {
          height: insets.top + 44,
          paddingTop: insets.top,
        },
      ]}
      pointerEvents="box-none"
    >
      {/* Solid background layer that fades in smoothly (always solid when searching) */}
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: colors.surface,
            opacity: isSearchActive ? 1 : bgOpacity,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: colors.border,
          },
        ]}
      />

      {isSearchActive ? (
        <View style={styles.topBarContent}>
          <TouchableOpacity
            style={styles.topBarBtn}
            onPress={onSearchClose}
            activeOpacity={0.7}
            accessibilityLabel="Close search"
            accessibilityRole="button"
          >
            <ArrowLeft size={22} color={colors.textPrimary} strokeWidth={2.4} />
          </TouchableOpacity>

          <View
            style={[
              styles.headerSearchBox,
              {
                backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
                borderColor: colors.border,
              },
            ]}
          >
            <Search size={15} color={colors.textMuted} strokeWidth={2} />
            <TextInput
              style={[styles.headerSearchInput, { color: colors.textPrimary }]}
              placeholder={`Search ${groupDisplayName}...`}
              placeholderTextColor={colors.textMuted}
              value={searchQuery}
              onChangeText={onSearchChange}
              autoFocus
              returnKeyType="search"
              clearButtonMode="never"
              accessibilityLabel="Search group expenses"
            />
            {searchQuery.trim().length > 0 &&
              typeof searchResultCount === 'number' &&
              typeof totalExpenseCount === 'number' && (
                <Text style={[styles.headerSearchCount, { color: colors.textMuted }]}>
                  {searchResultCount}/{totalExpenseCount}
                </Text>
              )}
            <TouchableOpacity
              onPress={() => {
                if (searchQuery.length > 0) {
                  onSearchChange?.('');
                } else {
                  onSearchClose?.();
                }
              }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel={searchQuery.length > 0 ? 'Clear search' : 'Close search'}
              accessibilityRole="button"
            >
              <X size={16} color={colors.textMuted} strokeWidth={2.2} />
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <View style={styles.topBarContent}>
          {/* Back Button */}
          <TouchableOpacity
            style={styles.topBarBtn}
            onPress={onBack}
            onLayout={(e) => {
              const w = Math.ceil(e.nativeEvent.layout.width);
              if (w > 0 && w !== leftActionWidth) setLeftActionWidth(w);
            }}
            activeOpacity={0.7}
            accessibilityLabel="Back"
            accessibilityRole="button"
          >
            {hasCover && (
              <Animated.View
                style={[
                  styles.navBtnBackdrop,
                  { opacity: iconBgOpacity },
                ]}
              />
            )}
            <ArrowLeft
              size={22}
              color={hasCover ? '#FFFFFF' : colors.textPrimary}
              strokeWidth={2.4}
            />
          </TouchableOpacity>

          {/* Compact Title (Dead-centered between screen edges when cover scrolls off-screen) */}
          <Animated.View
            style={[
              styles.miniTitleWrapper,
              {
                opacity: miniTitleOpacity,
                left: sideReserve,
                right: sideReserve,
              },
            ]}
            pointerEvents="none"
          >
            <Text style={[styles.miniTitleText, { color: colors.textPrimary }]} numberOfLines={1}>
              {groupDisplayName}
            </Text>
          </Animated.View>

          {/* Right Action Buttons */}
          <View
            style={styles.topBarRightActions}
            onLayout={(e) => {
              const w = Math.ceil(e.nativeEvent.layout.width);
              if (w > 0 && w !== rightActionsWidth) setRightActionsWidth(w);
            }}
          >
            {onEditCover && (
              <TouchableOpacity
                style={hasCover ? styles.topBarBtn : [styles.addCoverPillBtnLight, isDark && { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}
                onPress={() => {
                  if (Platform.OS !== 'web') {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  }
                  onEditCover();
                }}
                activeOpacity={0.75}
                accessibilityLabel={hasCover ? 'Change cover photo' : 'Add cover photo'}
                accessibilityRole="button"
              >
                {hasCover && (
                  <Animated.View
                    style={[
                      styles.navBtnBackdrop,
                      { opacity: iconBgOpacity },
                    ]}
                  />
                )}
                <Camera
                  size={hasCover ? 18 : 14}
                  color={hasCover ? '#FFFFFF' : colors.primary}
                  strokeWidth={2.2}
                />
                {!hasCover && (
                  <Text style={[styles.addCoverPillTextLight, isDark && { color: colors.primary }]}>Add cover</Text>
                )}
              </TouchableOpacity>
            )}

            {onSearchToggle && (
              <TouchableOpacity
                style={styles.topBarBtn}
                onPress={onSearchToggle}
                activeOpacity={0.7}
                accessibilityLabel="Search expenses"
                accessibilityRole="button"
              >
                {hasCover && (
                  <Animated.View
                    style={[
                      styles.navBtnBackdrop,
                      { opacity: iconBgOpacity },
                    ]}
                  />
                )}
                <Search
                  size={20}
                  color={hasCover ? '#FFFFFF' : colors.textPrimary}
                  strokeWidth={2.2}
                />
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.topBarBtn}
              onPress={onSettings}
              activeOpacity={0.7}
              accessibilityLabel="Group settings"
              accessibilityRole="button"
            >
              {hasCover && (
                <Animated.View
                  style={[
                    styles.navBtnBackdrop,
                    { opacity: iconBgOpacity },
                  ]}
                />
              )}
              <Settings
                size={20}
                color={hasCover ? '#FFFFFF' : colors.textPrimary}
                strokeWidth={2.2}
              />
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
};

export { computePillTabScrollX, computeMinimalPillTabScrollX, PillTabFrame };

export interface GroupPillTabsProps {
  activeTabIndex: number;
  onTabPress: (index: number) => void;
  hasCover?: boolean;
  isSticky?: boolean;
  tabs?: TabItem[];
  sharedScrollXRef?: React.MutableRefObject<number>;
}

export const GroupPillTabs: React.FC<GroupPillTabsProps> = ({
  activeTabIndex,
  onTabPress,
  hasCover = false,
  isSticky = false,
  tabs,
  sharedScrollXRef,
}) => {
  const { colors, isDark } = useAppTheme();
  const tabList = tabs || TABS;

  const scrollViewRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const containerWidthRef = useRef<number>(0);
  const contentWidthRef = useRef<number>(0);
  const scrollXRef = useRef<number>(sharedScrollXRef?.current ?? 0);
  const tabLayoutsRef = useRef<Record<number, PillTabFrame>>({});
  const hasPositionedRef = useRef<boolean>(false);

  const syncScrollOffset = useCallback(
    (x: number, animated: boolean) => {
      if (!scrollViewRef.current) return;
      scrollXRef.current = x;
      if (sharedScrollXRef) {
        sharedScrollXRef.current = x;
      }
      if (animated) {
        requestAnimationFrame(() => {
          scrollViewRef.current?.scrollTo({ x, animated: true });
        });
      } else {
        scrollViewRef.current.scrollTo({ x, animated: false });
      }
    },
    [sharedScrollXRef]
  );

  const scrollToActiveTab = useCallback(
    (animated: boolean) => {
      const frame = tabLayoutsRef.current[activeTabIndex];
      const containerW = containerWidthRef.current;
      const contentW = contentWidthRef.current;
      if (!scrollViewRef.current || !frame || containerW <= 0 || contentW <= 0) {
        return;
      }

      const baselineX =
        !hasPositionedRef.current && sharedScrollXRef
          ? sharedScrollXRef.current
          : scrollXRef.current;

      const targetX = computeMinimalPillTabScrollX(frame, containerW, contentW, baselineX, 16);
      const needsScroll =
        !hasPositionedRef.current && sharedScrollXRef && Math.abs(targetX - scrollXRef.current) > 1.5
          ? true
          : Math.abs(targetX - baselineX) > 1.5;

      if (needsScroll) {
        syncScrollOffset(targetX, animated);
      } else if (!hasPositionedRef.current && sharedScrollXRef && Math.abs(baselineX - scrollXRef.current) > 1.5) {
        syncScrollOffset(baselineX, false);
      }
      hasPositionedRef.current = true;
    },
    [activeTabIndex, sharedScrollXRef, syncScrollOffset]
  );

  useEffect(() => {
    scrollToActiveTab(hasPositionedRef.current);
  }, [scrollToActiveTab]);

  // Keep sticky bar synced if external bar was scrolled while sticky overlay was hidden
  useEffect(() => {
    if (!sharedScrollXRef) return;
    if (
      containerWidthRef.current > 0 &&
      contentWidthRef.current > 0 &&
      Math.abs(sharedScrollXRef.current - scrollXRef.current) > 1.5
    ) {
      scrollViewRef.current?.scrollTo({ x: sharedScrollXRef.current, animated: false });
      scrollXRef.current = sharedScrollXRef.current;
    }
  }, [activeTabIndex, sharedScrollXRef]);

  return (
    <View
      style={[
        styles.pillTabsContainer,
        isSticky && [styles.pillTabsContainerSticky, { backgroundColor: colors.surface, borderBottomColor: colors.border }],
      ]}
    >
      <ScrollView
        ref={scrollViewRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={(e) => {
          const x = e.nativeEvent.contentOffset.x;
          scrollXRef.current = x;
          if (sharedScrollXRef) {
            sharedScrollXRef.current = x;
          }
        }}
        contentContainerStyle={styles.pillTabsScrollContent}
        onLayout={(e) => {
          containerWidthRef.current = e.nativeEvent.layout.width;
          if (!hasPositionedRef.current) {
            scrollToActiveTab(false);
          }
        }}
        onContentSizeChange={(width) => {
          contentWidthRef.current = width;
          if (!hasPositionedRef.current) {
            scrollToActiveTab(false);
          }
        }}
      >
        {tabList.map((tab, idx) => {
          const isActive = activeTabIndex === idx;

          let pillBgStyle: any;
          let textColor: string;
          let textShadowStyle: any = null;

          if (isActive) {
            pillBgStyle = [styles.pillActive, { backgroundColor: colors.primary }];
            textColor = '#FFFFFF';
          } else if (hasCover && !isSticky) {
            // Over cover image: frosted translucent glass chip allowing the cover image to show through
            pillBgStyle = styles.pillCoverInactive;
            textColor = '#FFFFFF';
            textShadowStyle = styles.pillCoverTextShadow;
          } else {
            pillBgStyle = [
              styles.pillLightInactive,
              { backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6', borderColor: colors.border },
            ];
            textColor = isDark ? colors.textMuted : '#374151';
          }

          return (
            <TouchableOpacity
              key={tab.key}
              style={[styles.pillBase, pillBgStyle]}
              onLayout={(e) => {
                const { x, width } = e.nativeEvent.layout;
                tabLayoutsRef.current[idx] = { x, width };
                if (idx === activeTabIndex && !hasPositionedRef.current) {
                  scrollToActiveTab(false);
                }
              }}
              onPress={() => onTabPress(idx)}
              activeOpacity={0.75}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
              accessibilityLabel={tab.label}
            >
              {tab.hasSparkle && (
                <Gem
                  size={13}
                  color={isActive ? '#FFFFFF' : (hasCover && !isSticky ? '#FFFFFF' : colors.primary)}
                  strokeWidth={2.5}
                  style={{ marginRight: 5 }}
                />
              )}
              <Text style={[styles.pillText, { color: textColor }, textShadowStyle]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
};

export interface GroupCategoryFilterBarProps {
  categories: GroupExpenseCategoryOption[];
  selectedCategoryId: string | null;
  totalCount: number;
  onSelectCategory: (categoryId: string | null) => void;
  isSticky?: boolean;
  sharedScrollXRef?: React.MutableRefObject<number>;
}

/**
 * Horizontal category filter chip bar shown when scrolling down inside Expenses
 * (and inline beneath tabs while an active category filter is applied).
 */
export const GroupCategoryFilterBar: React.FC<GroupCategoryFilterBarProps> = ({
  categories,
  selectedCategoryId,
  totalCount,
  onSelectCategory,
  isSticky = false,
  sharedScrollXRef,
}) => {
  const { colors, isDark } = useAppTheme();
  const scrollViewRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    if (!sharedScrollXRef || sharedScrollXRef.current <= 1.5) return;
    scrollViewRef.current?.scrollTo({ x: sharedScrollXRef.current, animated: false });
  }, [selectedCategoryId, sharedScrollXRef]);

  const isAllSelected = selectedCategoryId === null;

  return (
    <View
      style={[
        styles.pillTabsContainer,
        isSticky
          ? [
              styles.pillTabsContainerSticky,
              { backgroundColor: colors.surface, borderBottomColor: colors.border },
            ]
          : [
              styles.categoryInlineBar,
              {
                backgroundColor: isDark ? colors.surfaceSecondary : '#F9FAFB',
                borderBottomColor: colors.border,
              },
            ],
      ]}
    >
      <ScrollView
        ref={scrollViewRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={(e) => {
          if (sharedScrollXRef) {
            sharedScrollXRef.current = e.nativeEvent.contentOffset.x;
          }
        }}
        contentContainerStyle={styles.pillTabsScrollContent}
      >
        <TouchableOpacity
          style={[
            styles.pillBase,
            styles.categoryPillBase,
            isAllSelected
              ? [styles.pillActive, { backgroundColor: colors.primary }]
              : [
                  styles.pillLightInactive,
                  {
                    backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
                    borderColor: colors.border,
                  },
                ],
          ]}
          onPress={() => onSelectCategory(null)}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityState={{ selected: isAllSelected }}
          accessibilityLabel={`All categories (${totalCount})`}
        >
          <Text
            style={[
              styles.pillText,
              { color: isAllSelected ? '#FFFFFF' : isDark ? colors.textMuted : '#374151' },
            ]}
          >
            All ({totalCount})
          </Text>
        </TouchableOpacity>

        {categories.map((cat) => {
          const isSelected = selectedCategoryId === cat.categoryId;
          const { IconComp, finalColor } = resolveCategoryIconComponent({
            category: cat.categoryId,
            iconKey: cat.iconKey,
            color: cat.color,
            bgColor: cat.bgColor,
          });

          return (
            <TouchableOpacity
              key={`exp-cat-chip-${cat.categoryId}`}
              style={[
                styles.pillBase,
                styles.categoryPillBase,
                isSelected
                  ? [styles.pillActive, { backgroundColor: colors.primary }]
                  : [
                      styles.pillLightInactive,
                      {
                        backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
                        borderColor: colors.border,
                      },
                    ],
              ]}
              onPress={() => onSelectCategory(isSelected ? null : cat.categoryId)}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={`${cat.label} (${cat.count})`}
            >
              <View style={{ marginRight: 5 }}>
                <IconComp
                  size={13}
                  color={isSelected ? '#FFFFFF' : finalColor}
                  strokeWidth={2.4}
                />
              </View>
              <Text
                style={[
                  styles.pillText,
                  { color: isSelected ? '#FFFFFF' : isDark ? colors.textMuted : '#374151' },
                ]}
              >
                {cat.label}
              </Text>
              <Text
                style={[
                  styles.categoryCountText,
                  {
                    color: isSelected
                      ? 'rgba(255, 255, 255, 0.85)'
                      : isDark
                      ? colors.textMuted
                      : '#6B7280',
                  },
                ]}
              >
                · {cat.count}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  coverContainer: {
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
  },
  coverImageBackground: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
  },
  coverBodyContent: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingTop: 8,
    paddingBottom: 2,
    zIndex: 5,
  },
  groupTitleText: {
    fontSize: 24,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: -0.4,
    lineHeight: 30,
    marginBottom: 6,
  },
  groupTitleDark: {
    color: '#FFFFFF',
    textShadowColor: 'rgba(0, 0, 0, 0.75)',
    textShadowOffset: { width: 0, height: 1.5 },
    textShadowRadius: 4,
  },
  groupTitleLight: {
    color: '#111827',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
    gap: 7,
  },
  memberCountContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  metaText: {
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  metaTextDark: {
    color: 'rgba(255, 255, 255, 0.92)',
    textShadowColor: 'rgba(0, 0, 0, 0.65)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  metaTextLight: {
    color: '#6B7280',
  },
  metaDotSeparator: {
    fontSize: 13,
    fontWeight: '600',
  },
  metaDotDark: {
    color: 'rgba(255, 255, 255, 0.75)',
    textShadowColor: 'rgba(0, 0, 0, 0.65)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  metaDotLight: {
    color: '#9CA3AF',
  },
  codeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: 12,
    alignSelf: 'center',
  },
  codeBadgeDark: {
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.35)',
  },
  codeBadgeLight: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  codeBadgePrefix: {
    fontSize: 12,
    fontWeight: '500',
  },
  codeBadgePrefixDark: {
    color: 'rgba(255, 255, 255, 0.9)',
    textShadowColor: 'rgba(0, 0, 0, 0.6)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  codeBadgePrefixLight: {
    color: '#065F46',
  },
  codeBadgeValue: {
    fontSize: 12.5,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  codeBadgeValueDark: {
    color: '#FFFFFF',
    textShadowColor: 'rgba(0, 0, 0, 0.6)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  codeBadgeValueLight: {
    color: '#059669',
  },
  balanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  balanceText: {
    fontSize: 15,
    textAlign: 'center',
  },
  balanceTextDark: {
    color: '#FFFFFF',
    fontWeight: '500',
    textShadowColor: 'rgba(0, 0, 0, 0.7)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  balancePrefixLight: {
    color: '#4B5563',
    fontWeight: '500',
  },
  balanceSettledLight: {
    color: '#059669',
    fontWeight: '600',
  },
  balanceEmptyLight: {
    color: '#6B7280',
    fontWeight: '500',
  },
  balanceAmountText: {
    fontWeight: '700',
  },
  balanceAmountDark: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  balanceAmountPositiveLight: {
    color: '#059669',
  },
  balanceAmountNegativeLight: {
    color: '#DC2626',
  },
  budgetBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 4.5,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 14,
    maxWidth: '100%',
  },
  budgetBadgeDark: {
    backgroundColor: 'rgba(0, 0, 0, 0.42)',
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  budgetBadgeText: {
    fontSize: 12.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  budgetBadgeTextDark: {
    color: '#FFFFFF',
    textShadowColor: 'rgba(0, 0, 0, 0.65)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },

  // Top Bar Styles
  topBarContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 100,
  },
  topBarContent: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
  },
  topBarBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  navBtnBackdrop: {
    ...StyleSheet.absoluteFill,
    borderRadius: 18,
    backgroundColor: 'rgba(0, 0, 0, 0.38)',
  },
  miniTitleWrapper: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniTitleText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#111827',
    textAlign: 'center',
  },
  topBarRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerSearchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 12,
    marginLeft: 8,
    gap: 8,
  },
  headerSearchInput: {
    flex: 1,
    fontSize: 14,
    padding: 0,
  },
  headerSearchCount: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  addCoverPillBtnLight: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    marginRight: 4,
  },
  addCoverPillTextLight: {
    color: '#065F46',
    fontSize: 12,
    fontWeight: '600',
    marginLeft: 4,
  },

  // Pill Tabs
  pillTabsContainer: {
    paddingVertical: 10,
    zIndex: 5,
  },
  pillTabsContainerSticky: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E5E7EB',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 3,
    paddingVertical: 8,
  },
  pillTabsScrollContent: {
    paddingHorizontal: 16,
    gap: 8,
    alignItems: 'center',
  },
  pillBase: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 18,
  },
  pillText: {
    fontSize: 13,
    fontWeight: '700',
  },
  pillActive: {
    backgroundColor: '#059669', // Emerald
    borderWidth: 1,
    borderColor: 'transparent',
    shadowColor: '#059669',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
    elevation: 3,
  },
  pillCoverInactive: {
    backgroundColor: 'rgba(0, 0, 0, 0.42)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  pillCoverTextShadow: {
    textShadowColor: 'rgba(0, 0, 0, 0.65)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  pillLightInactive: {
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  categoryInlineBar: {
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  categoryPillBase: {
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  categoryCountText: {
    fontSize: 12,
    fontWeight: '600',
    marginLeft: 4,
    fontVariant: ['tabular-nums'],
  },
});
