import React, { useState, useEffect, useMemo } from 'react';
import { View, Text, StyleSheet, Pressable, Image } from 'react-native';
import { Home, Plane, Utensils, Heart, Briefcase, Users, Wallet } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { Group, GroupBudgetStatusSummary } from '../../types';
import { formatCurrency } from '../../utils/currency';
import { formatGroupBudgetLine } from '../../utils/budgetCalculator';
import { useAppTheme, ThemeColors } from '../../theme';

export interface GroupSubBalance {
  memberName: string;
  amount: number;
  type: 'owes_you' | 'you_owe';
  currency?: string;
}

interface GroupCardProps {
  group: Group;
  netBalance?: number;
  balanceCurrency?: string;
  isSettled?: boolean;
  subBalances?: GroupSubBalance[];
  budgetSummary?: GroupBudgetStatusSummary | null;
  onPress?: () => void;
  onPressGroup?: (group: Group) => void;
}

const BG_COLORS = [
  '#059669', // Emerald
  '#0284C7', // Sky
  '#7C3AED', // Violet
  '#EA580C', // Orange
  '#D97706', // Amber
  '#0891B2', // Cyan
  '#DB2777', // Pink
];

const getGroupColor = (name: string): string => {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return BG_COLORS[Math.abs(hash) % BG_COLORS.length];
};

const getGroupSmartIcon = (name: string) => {
  const lower = name.toLowerCase();
  if (/\b(apartment|flat|rent|home|house|room|living|pg|society)\b/.test(lower)) {
    return { icon: Home, bg: '#0D9488' }; // Teal
  }
  if (/\b(trip|travel|tour|vacation|flight|beach|road|holiday|goa|paris|trunk)\b/.test(lower)) {
    return { icon: Plane, bg: '#0284C7' }; // Sky Blue
  }
  if (/\b(dinner|food|party|drinks|bar|restaurant|cafe|coffee|lunch|brewery)\b/.test(lower)) {
    return { icon: Utensils, bg: '#D97706' }; // Amber
  }
  if (/\b(love|couple|heart|anniversary|elle|earl)\b/.test(lower)) {
    return { icon: Heart, bg: '#9F1239' }; // Deep Rose Red (Splitwise Style)
  }
  if (/\b(office|work|project|business|company)\b/.test(lower)) {
    return { icon: Briefcase, bg: '#4F46E5' }; // Indigo
  }
  return null;
};

const cachedCardStyles: { light?: ReturnType<typeof createStyles>; dark?: ReturnType<typeof createStyles> } = {};
const getCardStyles = (colors: ThemeColors, isDark: boolean) => {
  const key = isDark ? 'dark' : 'light';
  if (!cachedCardStyles[key]) {
    cachedCardStyles[key] = createStyles(colors, isDark);
  }
  return cachedCardStyles[key]!;
};

export const GroupCard: React.FC<GroupCardProps> = React.memo(({
  group,
  netBalance = 0,
  balanceCurrency,
  isSettled = true,
  subBalances = [],
  budgetSummary = null,
  onPress,
  onPressGroup,
}) => {
  const { colors, isDark } = useAppTheme();
  const styles = useMemo(() => getCardStyles(colors, isDark), [colors, isDark]);
  const [imageError, setImageError] = useState(false);

  // Priority: Group Cover Photo (makes group visually identifiable on Home) or group avatar
  const rawImage = group.coverPhoto?.imageUrl || group.bannerUrl || group.imageUrl;

  useEffect(() => {
    setImageError(false);
  }, [rawImage]);

  const handlePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    if (onPressGroup) {
      onPressGroup(group);
    } else {
      onPress?.();
    }
  };

  // Normalize and validate group image URI (supports https, data:image, file, content)
  let imageUri: string | null = null;
  if (rawImage) {
    const raw = rawImage.trim();
    if (/^(https?:|data:image|file:|content:)/i.test(raw)) {
      imageUri = raw;
    } else if (raw.startsWith('/') || raw.startsWith('file:')) {
      imageUri = raw.startsWith('file:') ? raw : `file://${raw}`;
    } else if (raw.length > 50 && !raw.includes(' ')) {
      // Raw base64 string without data:image prefix
      imageUri = `data:image/jpeg;base64,${raw}`;
    }
  }

  const hasValidImage = Boolean(imageUri && !imageError);
  const isPersonal = Boolean(group.type === 'personal' || group.isPersonal);
  const smartConfig = isPersonal ? { icon: Wallet, bg: colors.primary } : getGroupSmartIcon(group.name || '');
  const bgColor = smartConfig?.bg || getGroupColor(group.name || 'Group');
  const SmartIcon = smartConfig?.icon;
  const initial = (group.name || '?').trim().charAt(0).toUpperCase();

  const cardCurrency = balanceCurrency || group.currency || 'INR';

  const activeSubCurrencies = new Set(subBalances.map((s) => s.currency || cardCurrency));
  const isMultiCurrency = activeSubCurrencies.size > 1;

  // Collapse duplicate summary + member line when only one counterparty owes/is owed the exact net amount
  const singleSub = !isPersonal && !isSettled && subBalances.length === 1 ? subBalances[0] : null;
  const singleSubCurrency = singleSub ? (singleSub.currency || cardCurrency) : cardCurrency;
  const isSingleCounterparty = Boolean(
    singleSub &&
      Math.abs(Math.abs(netBalance) - singleSub.amount) < 0.02 &&
      singleSubCurrency === cardCurrency
  );

  // Determine balance text & color
  let balanceText = isPersonal ? 'Personal tracker' : 'settled up';
  let balanceColor = colors.textMuted;

  if (!isPersonal && !isSettled) {
    if (isSingleCounterparty && singleSub) {
      const formattedAmt = formatCurrency(singleSub.amount, singleSubCurrency);
      if (singleSub.type === 'owes_you') {
        balanceText = `${singleSub.memberName} owes you ${formattedAmt}`;
        balanceColor = colors.income;
      } else {
        balanceText = `You owe ${singleSub.memberName} ${formattedAmt}`;
        balanceColor = colors.expense;
      }
    } else if (isMultiCurrency) {
      balanceText = 'multiple currencies';
      balanceColor = colors.textSecondary;
    } else if (Math.abs(netBalance) >= 0.01) {
      if (netBalance > 0) {
        balanceText = `you are owed ${formatCurrency(netBalance, cardCurrency)}`;
        balanceColor = colors.income;
      } else {
        balanceText = `you owe ${formatCurrency(Math.abs(netBalance), cardCurrency)}`;
        balanceColor = colors.expense;
      }
    } else if (subBalances.length > 0) {
      balanceText = 'open balances';
      balanceColor = colors.textSecondary;
    }
  }

  const budgetLine = useMemo(
    () => (isPersonal ? null : formatGroupBudgetLine(budgetSummary)),
    [isPersonal, budgetSummary]
  );

  const budgetColor =
    budgetLine?.status === 'over'
      ? colors.expense
      : budgetLine?.status === 'approaching' || budgetLine?.status === 'reached'
      ? '#D97706'
      : colors.textSecondary;

  return (
    <Pressable
      style={({ pressed }) => [
        styles.container,
        {
          backgroundColor: colors.surface,
          borderBottomColor: colors.border,
        },
        pressed && { backgroundColor: colors.surfaceVariant },
      ]}
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={
        budgetLine
          ? `Group ${group.name}. ${balanceText}. ${budgetLine.text}`
          : `Group ${group.name}. ${balanceText}`
      }
    >
      {/* Rounded Rect Avatar / Thumbnail */}
      {hasValidImage ? (
        <Image
          source={{ uri: imageUri! }}
          style={styles.thumbnail}
          resizeMode="cover"
          onError={() => setImageError(true)}
        />
      ) : SmartIcon ? (
        <View style={[styles.thumbnailPlaceholder, { backgroundColor: bgColor }]}>
          <SmartIcon size={24} color="#FFFFFF" strokeWidth={2.2} />
        </View>
      ) : (
        <View style={[styles.thumbnailPlaceholder, { backgroundColor: bgColor }]}>
          <Text style={styles.thumbnailInitial}>{initial}</Text>
        </View>
      )}

      {/* Info Column */}
      <View style={styles.infoContainer}>
        {/* Group Name */}
        <Text style={[styles.groupName, { color: colors.textPrimary }]} numberOfLines={1}>
          {group.name}
        </Text>

        {/* Primary Balance Status */}
        <Text style={[styles.balanceText, { color: balanceColor }]} numberOfLines={1}>
          {balanceText}
        </Text>

        {/* Budget Status Line (when an active shared group budget is configured) */}
        {budgetLine && (
          <Text style={[styles.budgetText, { color: budgetColor }]} numberOfLines={1}>
            {budgetLine.text}
          </Text>
        )}

        {/* Sub-balances (Shown when multiple counterparties or multiple currencies need breakdown) */}
        {!isSettled && !isSingleCounterparty && subBalances.length > 0 && (
          <View style={styles.subBalancesList}>
            {subBalances.slice(0, 3).map((sub, idx) => {
              const isOwesYou = sub.type === 'owes_you';
              return (
                <Text key={idx} style={styles.subBalanceLine} numberOfLines={1}>
                  <Text style={[styles.subMemberName, { color: colors.textSecondary }]}>
                    {isOwesYou ? `${sub.memberName} owes you ` : `You owe ${sub.memberName} `}
                  </Text>
                  <Text style={[isOwesYou ? styles.subAmountOwed : styles.subAmountOwe, { color: isOwesYou ? colors.income : colors.expense }]}>
                    {formatCurrency(sub.amount, sub.currency || cardCurrency)}
                  </Text>
                </Text>
              );
            })}
          </View>
        )}
      </View>
    </Pressable>
  );
});

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    container: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      paddingVertical: 14,
      paddingHorizontal: 16,
      backgroundColor: colors.surface,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    thumbnail: {
      width: 58,
      height: 58,
      borderRadius: 8,
      backgroundColor: colors.surfaceSecondary,
    },
    thumbnailPlaceholder: {
      width: 58,
      height: 58,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    thumbnailInitial: {
      color: '#FFFFFF',
      fontSize: 24,
      lineHeight: 28,
      fontWeight: '700',
    },
    infoContainer: {
      flex: 1,
      marginLeft: 14,
      justifyContent: 'center',
    },
    groupName: {
      fontSize: 16,
      lineHeight: 22,
      fontWeight: '600',
      color: colors.textPrimary,
      letterSpacing: -0.2,
      marginBottom: 2,
    },
    balanceText: {
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    budgetText: {
      fontSize: 12.5,
      lineHeight: 18,
      fontWeight: '500',
      marginTop: 2,
      fontVariant: ['tabular-nums'],
    },
    subBalancesList: {
      marginTop: 3,
      gap: 1,
    },
    subBalanceLine: {
      fontSize: 13,
      lineHeight: 18,
    },
    subMemberName: {
      color: colors.textSecondary,
    },
    subAmountOwed: {
      color: colors.income,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    subAmountOwe: {
      color: colors.expense,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
  });
