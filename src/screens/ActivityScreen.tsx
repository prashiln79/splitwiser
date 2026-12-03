import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import {
  ArrowLeftRight,
  BellRing,
  Clock,
  Edit3,
  History,
  MessageSquare,
  RefreshCw,
  Search,
  Sparkles,
  Target,
  Trash2,
  Users,
  X,
} from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationContext';
import { useAppTheme, ThemeColors } from '../theme';
import { AppHeader } from '../components/common/AppHeader';
import { CategoryIcon } from '../components/common/CategoryIcon';
import { ExpenseDetailModal } from '../components/expense/ExpenseDetailModal';
import { getAllLocalGroupMembersGrouped, getLocalGroups } from '../repositories/groupRepository';
import { getAllUserExpenseHistoryLocal } from '../repositories/expenseRepository';
import { getAllUserSettlementsLocal } from '../repositories/settlementRepository';
import { getAllUserConversionsLocal } from '../repositories/conversionRepository';
import { getAllUserCommentsLocal, ActivityCommentRecord } from '../repositories/commentRepository';
import {
  getCachedActivitiesForGroups,
  refreshActivitiesForGroups,
} from '../services/activityService';
import { syncQueue } from '../sync/syncQueue';
import { syncService } from '../sync/syncService';
import { formatCurrency } from '../utils/currency';
import {
  ActivityFilterCategory,
  ActivityTimelineEntry,
  FlattenedActivityRow,
  buildActivityTimeline,
  filterActivityTimeline,
  groupActivityTimelineByDate,
} from '../utils/activityFeedBuilder';
import {
  CurrencyConversionRecord,
  Expense,
  Group,
  GroupActivity,
  GroupMember,
  Settlement,
} from '../types';

const FILTER_TABS: Array<{ key: ActivityFilterCategory; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'expenses', label: 'Expenses' },
  { key: 'settlements', label: 'Settlements' },
  { key: 'events', label: 'Group Events' },
  { key: 'deleted', label: 'Deleted' },
];

function formatTimeShort(timestampMs: number): string {
  if (!timestampMs) return '';
  const d = new Date(timestampMs);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

interface ActivityRowProps {
  item: ActivityTimelineEntry;
  colors: ThemeColors;
  isDark: boolean;
  styles: ReturnType<typeof createStyles>;
  onPress: (item: ActivityTimelineEntry) => void;
}

const ActivityRow = React.memo<ActivityRowProps>(
  ({ item, colors, isDark, styles, onPress }) => {
    const isDeleted = item.eventKind === 'expense_deleted';
    const timeStr = formatTimeShort(item.timestampMs);

    const renderLeadingIcon = () => {
      if (item.eventKind === 'expense_transaction' && item.expense) {
        return (
          <CategoryIcon
            category={item.expense.subcategoryId || item.expense.categoryId}
            description={item.title}
            tags={item.expense.tags}
            size={40}
          />
        );
      }

      if (item.eventKind === 'expense_deleted') {
        return (
          <View
            style={[
              styles.eventIconCircle,
              {
                backgroundColor: isDark ? 'rgba(239, 68, 68, 0.16)' : '#FEE2E2',
              },
            ]}
          >
            <Trash2 size={18} color={colors.expense} strokeWidth={2.1} />
          </View>
        );
      }

      if (item.eventKind === 'expense_updated') {
        return (
          <View
            style={[
              styles.eventIconCircle,
              {
                backgroundColor: isDark ? 'rgba(59, 130, 246, 0.18)' : '#EFF6FF',
              },
            ]}
          >
            <Edit3 size={18} color="#2563EB" strokeWidth={2.1} />
          </View>
        );
      }

      if (item.eventKind === 'settlement_recorded') {
        return (
          <View
            style={[
              styles.eventIconCircle,
              {
                backgroundColor: isDark ? 'rgba(16, 185, 129, 0.16)' : '#ECFDF5',
              },
            ]}
          >
            <ArrowLeftRight size={18} color={colors.primary} strokeWidth={2.2} />
          </View>
        );
      }

      if (item.eventKind === 'conversion_recorded') {
        return (
          <View
            style={[
              styles.eventIconCircle,
              {
                backgroundColor: isDark ? 'rgba(14, 165, 233, 0.16)' : '#E0F2FE',
              },
            ]}
          >
            <RefreshCw size={18} color="#0284C7" strokeWidth={2.2} />
          </View>
        );
      }

      if (item.eventKind === 'budget_event') {
        return (
          <View
            style={[
              styles.eventIconCircle,
              {
                backgroundColor: isDark ? 'rgba(245, 158, 11, 0.16)' : '#FEF3C7',
              },
            ]}
          >
            <Target size={18} color="#D97706" strokeWidth={2.2} />
          </View>
        );
      }

      if (item.eventKind === 'member_event') {
        return (
          <View
            style={[
              styles.eventIconCircle,
              {
                backgroundColor: isDark ? 'rgba(124, 58, 237, 0.16)' : '#F3E8FF',
              },
            ]}
          >
            <Users size={18} color="#7C3AED" strokeWidth={2.1} />
          </View>
        );
      }

      if (item.eventKind === 'reminder') {
        return (
          <View
            style={[
              styles.eventIconCircle,
              {
                backgroundColor: isDark ? 'rgba(234, 88, 12, 0.16)' : '#FFEDD5',
              },
            ]}
          >
            <BellRing size={18} color="#EA580C" strokeWidth={2.1} />
          </View>
        );
      }

      if (item.eventKind === 'expense_comment') {
        return (
          <View
            style={[
              styles.eventIconCircle,
              {
                backgroundColor: isDark ? 'rgba(2, 132, 199, 0.18)' : '#E0F2FE',
              },
            ]}
          >
            <MessageSquare size={18} color={isDark ? '#38BDF8' : '#0284C7'} strokeWidth={2.1} />
          </View>
        );
      }

      return (
        <View
          style={[
            styles.eventIconCircle,
            {
              backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
            },
          ]}
        >
          <Sparkles size={18} color={colors.textSecondary} strokeWidth={2.1} />
        </View>
      );
    };

    const renderAmountColumn = () => {
      if (item.eventKind === 'expense_transaction' && item.currency) {
        if (item.userImpact === 'personal' && item.amount !== undefined) {
          return (
            <View style={styles.amountCol}>
              <Text style={[styles.amountLabel, { color: colors.textMuted }]}>personal</Text>
              <Text style={[styles.amountValue, { color: colors.textPrimary }]}>
                {formatCurrency(item.amount, item.currency)}
              </Text>
            </View>
          );
        }
        if (item.userImpact === 'lent' && item.userImpactAmount) {
          return (
            <View style={styles.amountCol}>
              <Text style={[styles.amountLabel, { color: colors.income }]}>you lent</Text>
              <Text style={[styles.amountValue, { color: colors.income }]}>
                +{formatCurrency(item.userImpactAmount, item.currency)}
              </Text>
            </View>
          );
        }
        if (item.userImpact === 'borrowed' && item.userImpactAmount) {
          return (
            <View style={styles.amountCol}>
              <Text style={[styles.amountLabel, { color: colors.expense }]}>you borrowed</Text>
              <Text style={[styles.amountValue, { color: colors.expense }]}>
                -{formatCurrency(item.userImpactAmount, item.currency)}
              </Text>
            </View>
          );
        }
        if (item.userImpact === 'paid' && item.userImpactAmount) {
          return (
            <View style={styles.amountCol}>
              <Text style={[styles.amountLabel, { color: colors.textMuted }]}>you paid</Text>
              <Text style={[styles.amountValue, { color: colors.textPrimary }]}>
                {formatCurrency(item.userImpactAmount, item.currency)}
              </Text>
            </View>
          );
        }
        return (
          <View style={styles.amountCol}>
            <Text style={[styles.notInvolvedText, { color: colors.textMuted }]}>not involved</Text>
          </View>
        );
      }

      if (item.eventKind === 'settlement_recorded' && item.amount !== undefined && item.currency) {
        return (
          <View style={styles.amountCol}>
            <Text style={[styles.amountLabel, { color: colors.primary }]}>settled</Text>
            <Text style={[styles.amountValue, { color: colors.primary }]}>
              {formatCurrency(item.amount, item.currency)}
            </Text>
          </View>
        );
      }

      if (item.eventKind === 'expense_deleted' && item.amount !== undefined && item.currency) {
        return (
          <View style={styles.amountCol}>
            <Text style={[styles.amountLabel, { color: colors.expense }]}>deleted</Text>
            <Text style={[styles.amountValue, styles.strikethroughText, { color: colors.textMuted }]}>
              {formatCurrency(item.amount, item.currency)}
            </Text>
          </View>
        );
      }

      return null;
    };

    return (
      <TouchableOpacity
        style={styles.activityRow}
        onPress={() => onPress(item)}
        activeOpacity={0.72}
        accessibilityRole="button"
        accessibilityLabel={`${item.title}. ${item.subtitle}`}
      >
        <View style={styles.iconContainer}>{renderLeadingIcon()}</View>

        <View style={styles.rowBody}>
          <View style={styles.rowTitleLine}>
            <Text
              style={[
                styles.rowTitle,
                isDeleted && styles.strikethroughText,
                isDeleted && { color: colors.textSecondary },
              ]}
              numberOfLines={1}
            >
              {item.title}
            </Text>
          </View>

          <Text style={styles.rowSubtitle} numberOfLines={2}>
            {item.subtitle}
          </Text>

          <View style={styles.metaRow}>
            {item.badgeLabel && (
              <View
                style={[
                  styles.badgePill,
                  isDeleted && {
                    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.16)' : '#FEE2E2',
                  },
                  item.eventKind === 'settlement_recorded' && {
                    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.18)' : '#ECFDF5',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.badgePillText,
                    isDeleted && { color: colors.expense },
                    item.eventKind === 'settlement_recorded' && { color: colors.primary },
                  ]}
                >
                  {item.badgeLabel}
                </Text>
              </View>
            )}
            {item.syncStatus === 'pending' && (
              <View style={styles.pendingWrap}>
                <Clock size={11} color={colors.textMuted} />
                <Text style={styles.pendingText}>Pending sync</Text>
              </View>
            )}
            {timeStr ? <Text style={styles.timeText}>{timeStr}</Text> : null}
          </View>
        </View>

        {renderAmountColumn()}
      </TouchableOpacity>
    );
  }
);

export const ActivityScreen = ({ route, navigation }: any) => {
  const initialFilter: ActivityFilterCategory = route?.params?.initialFilter || 'all';
  const initialGroupId: string | null = route?.params?.groupId || null;

  const { user } = useAuth();
  const { notifications } = useNotifications();
  const { colors, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);

  const userId = user?.uid || '';

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [activeFilter, setActiveFilter] = useState<ActivityFilterCategory>(initialFilter);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(initialGroupId);
  const [isSearchActive, setIsSearchActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [groups, setGroups] = useState<Group[]>([]);
  const [rawExpenses, setRawExpenses] = useState<
    (Expense & { groupName?: string; isPersonal?: boolean })[]
  >([]);
  const [rawSettlements, setRawSettlements] = useState<
    (Settlement & { groupName?: string })[]
  >([]);
  const [rawConversions, setRawConversions] = useState<
    (CurrencyConversionRecord & { groupName?: string })[]
  >([]);
  const [rawComments, setRawComments] = useState<ActivityCommentRecord[]>([]);
  const [groupActivities, setGroupActivities] = useState<GroupActivity[]>([]);
  const [membersByGroup, setMembersByGroup] = useState<Map<string, GroupMember[]>>(new Map());

  // Detail modal state for active expense inspection
  const [selectedExpense, setSelectedExpense] = useState<Expense | null>(null);

  const inFlightLoadRef = useRef<Promise<void> | null>(null);
  const queuedReloadRef = useRef(false);

  const loadActivity = useCallback(async () => {
    if (!userId) return;
    if (inFlightLoadRef.current) {
      queuedReloadRef.current = true;
      return inFlightLoadRef.current;
    }

    const task = (async () => {
      try {
        const localGroups = await getLocalGroups(userId);
        const groupIds = localGroups.map((g) => g.id);

        const [
          expenseHistory,
          userSettlements,
          userConversions,
          userComments,
          membersMap,
          cachedGroupActs,
        ] = await Promise.all([
          getAllUserExpenseHistoryLocal(userId, {
            includeDeleted: true,
            memberGroupIds: groupIds,
          }),
          getAllUserSettlementsLocal(userId, groupIds),
          getAllUserConversionsLocal(userId, groupIds),
          getAllUserCommentsLocal(userId, { memberGroupIds: groupIds }),
          getAllLocalGroupMembersGrouped(groupIds),
          getCachedActivitiesForGroups(groupIds),
        ]);

        setGroups(localGroups);
        setRawExpenses(expenseHistory);
        setRawSettlements(userSettlements);
        setRawConversions(userConversions);
        setRawComments(userComments);
        setMembersByGroup(membersMap);
        setGroupActivities(cachedGroupActs);
      } catch (e) {
        console.warn('[ActivityScreen] load error:', e);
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
        loadActivity();
      }
    }
  }, [userId]);

  useEffect(() => {
    if (isFocused && userId) {
      loadActivity();
    }
  }, [isFocused, userId, loadActivity]);

  useEffect(() => {
    if (!userId) return;
    const unsubQueue = syncQueue.subscribe(
      () => {
        loadActivity();
      },
      { emitInitial: false }
    );
    return unsubQueue;
  }, [userId, loadActivity]);

  const handleRefresh = useCallback(async () => {
    if (!userId) return;
    setIsRefreshing(true);
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    try {
      await syncQueue.processQueue();
      await syncService.syncUserGroups(userId);
      const groupIds = groups.map((g) => g.id);
      if (groupIds.length > 0) {
        await Promise.all([
          refreshActivitiesForGroups(groupIds),
          syncService.syncCommentsForGroups(groupIds),
        ]);
      }
      await loadActivity();
    } catch {
      // Non-fatal offline pull-to-refresh fallback
    } finally {
      setIsRefreshing(false);
    }
  }, [userId, groups, loadActivity]);

  const groupsById = useMemo(
    () => new Map<string, Group>(groups.map((g) => [g.id, g])),
    [groups]
  );

  const memberNameMap = useMemo(() => {
    const map = new Map<string, string>();
    membersByGroup.forEach((memberList) => {
      for (const m of memberList) {
        if (m.userId && m.userName && !map.has(m.userId)) {
          map.set(m.userId, m.userName);
        }
      }
    });
    if (user?.uid && user?.name) {
      map.set(user.uid, user.name);
    }
    return map;
  }, [membersByGroup, user?.uid, user?.name]);

  const expensesByGroup = useMemo(() => {
    const map = new Map<string, Expense[]>();
    for (const exp of rawExpenses) {
      if (exp.isDeleted) continue;
      let list = map.get(exp.groupId);
      if (!list) {
        list = [];
        map.set(exp.groupId, list);
      }
      list.push(exp);
    }
    return map;
  }, [rawExpenses]);

  const timelineEntries = useMemo(
    () =>
      buildActivityTimeline({
        currentUserId: userId,
        expenses: rawExpenses,
        settlements: rawSettlements,
        conversions: rawConversions,
        comments: rawComments,
        groupActivities,
        notifications,
        groupsById,
        memberNameMap,
      }),
    [
      userId,
      rawExpenses,
      rawSettlements,
      rawConversions,
      rawComments,
      groupActivities,
      notifications,
      groupsById,
      memberNameMap,
    ]
  );

  const filteredEntries = useMemo(
    () =>
      filterActivityTimeline(timelineEntries, {
        filter: activeFilter,
        groupId: selectedGroupId,
        searchQuery,
      }),
    [timelineEntries, activeFilter, selectedGroupId, searchQuery]
  );

  const flattenedRows = useMemo(
    () => groupActivityTimelineByDate(filteredEntries),
    [filteredEntries]
  );

  const handleRowPress = useCallback(
    (entry: ActivityTimelineEntry) => {
      if (Platform.OS !== 'web') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }

      if (
        (entry.eventKind === 'expense_transaction' || entry.eventKind === 'expense_comment') &&
        entry.expense &&
        !entry.expense.isDeleted
      ) {
        setSelectedExpense(entry.expense);
        return;
      }

      if (entry.eventKind === 'expense_deleted') {
        Alert.alert(
          'Deleted Expense',
          entry.groupId
            ? `"${entry.title}" was deleted and excluded from balances.`
            : `"${entry.title}" was deleted.`,
          entry.groupId
            ? [
                { text: 'OK', style: 'cancel' },
                {
                  text: 'Open Group',
                  onPress: () =>
                    navigation.navigate('GroupDetails', {
                      groupId: entry.groupId,
                      groupName: entry.groupName || 'Group',
                    }),
                },
              ]
            : [{ text: 'OK' }]
        );
        return;
      }

      if (entry.groupId) {
        navigation.navigate('GroupDetails', {
          groupId: entry.groupId,
          groupName: entry.groupName || 'Group',
          initialExpenseId: entry.expenseId,
        });
      }
    },
    [navigation]
  );

  const renderRow = useCallback(
    ({ item }: { item: FlattenedActivityRow }) => {
      if (item.type === 'header') {
        return (
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionHeaderText}>{item.title}</Text>
            {item.count !== undefined && (
              <Text style={styles.sectionCountText}>{item.count}</Text>
            )}
          </View>
        );
      }

      if (!item.item) return null;
      return (
        <ActivityRow
          item={item.item}
          colors={colors}
          isDark={isDark}
          styles={styles}
          onPress={handleRowPress}
        />
      );
    },
    [colors, isDark, styles, handleRowPress]
  );

  const keyExtractor = useCallback((row: FlattenedActivityRow) => row.key, []);

  // Context for ExpenseDetailModal when an active expense is tapped
  const selectedGroup = selectedExpense ? groupsById.get(selectedExpense.groupId) || null : null;
  const selectedGroupMembers = selectedExpense
    ? membersByGroup.get(selectedExpense.groupId) || []
    : [];

  const modalMemberPhotoMap = useMemo(() => {
    const map = new Map<string, string | undefined>();
    for (const m of selectedGroupMembers) {
      map.set(m.userId, m.imageUrl);
    }
    return map;
  }, [selectedGroupMembers]);

  const modalMemberNameMap = useMemo(() => {
    const map = new Map<string, string>(memberNameMap);
    for (const m of selectedGroupMembers) {
      if (m.userId && m.userName) map.set(m.userId, m.userName);
    }
    return map;
  }, [memberNameMap, selectedGroupMembers]);

  const getModalMemberName = useCallback(
    (uid: string) => {
      if (uid === userId) return 'You';
      return modalMemberNameMap.get(uid) || 'Member';
    },
    [userId, modalMemberNameMap]
  );

  const renderEmptyState = () => {
    const hasFilters =
      activeFilter !== 'all' || Boolean(selectedGroupId) || searchQuery.trim().length > 0;
    return (
      <View style={styles.emptyContainer}>
        <View style={styles.emptyIconCircle}>
          {hasFilters ? (
            <Search size={36} color={colors.textMuted} strokeWidth={1.8} />
          ) : (
            <History size={38} color={colors.primary} strokeWidth={1.8} />
          )}
        </View>
        <Text style={styles.emptyTitle}>
          {hasFilters ? 'No matching activity' : 'No activity yet'}
        </Text>
        <Text style={styles.emptySubtitle}>
          {hasFilters
            ? 'Try adjusting your search query, group filter, or activity category.'
            : 'Expenses, settlements, currency conversions, and group events across all your groups will appear here in chronological order.'}
        </Text>
        {hasFilters && (
          <TouchableOpacity
            style={styles.clearFiltersBtn}
            onPress={() => {
              setActiveFilter('all');
              setSelectedGroupId(null);
              setSearchQuery('');
            }}
            activeOpacity={0.75}
          >
            <Text style={styles.clearFiltersBtnText}>Reset filters</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <AppHeader
        title="Activity"
        subtitle={
          timelineEntries.length > 0
            ? `${filteredEntries.length} of ${timelineEntries.length} events`
            : undefined
        }
        showBack
        onBack={() => navigation.goBack()}
        rightAction={
          <TouchableOpacity
            onPress={() => {
              if (Platform.OS !== 'web') {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              }
              setIsSearchActive((prev) => {
                if (prev) setSearchQuery('');
                return !prev;
              });
            }}
            style={styles.headerIconBtn}
            accessibilityLabel="Search activity"
            accessibilityRole="button"
          >
            {isSearchActive ? (
              <X size={20} color={colors.textPrimary} strokeWidth={2.2} />
            ) : (
              <Search size={20} color={colors.textPrimary} strokeWidth={2.2} />
            )}
          </TouchableOpacity>
        }
      />

      {isSearchActive && (
        <View style={styles.searchBarContainer}>
          <Search size={16} color={colors.textMuted} style={{ marginRight: 8 }} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search description, group, member, amount..."
            placeholderTextColor={colors.textMuted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            autoFocus
            returnKeyType="search"
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity
              onPress={() => setSearchQuery('')}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <X size={16} color={colors.textMuted} />
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Filter Chips Row */}
      <View style={styles.filtersContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterChipsScroll}
        >
          {FILTER_TABS.map((tab) => {
            const isSelected = activeFilter === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                style={[styles.filterChip, isSelected && styles.filterChipSelected]}
                onPress={() => {
                  if (Platform.OS !== 'web') {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  }
                  setActiveFilter(tab.key);
                }}
                activeOpacity={0.75}
                accessibilityRole="tab"
                accessibilityState={{ selected: isSelected }}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    isSelected && styles.filterChipTextSelected,
                  ]}
                >
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {groups.length > 1 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.groupChipsScroll}
          >
            <TouchableOpacity
              style={[
                styles.groupChip,
                !selectedGroupId && styles.groupChipSelected,
              ]}
              onPress={() => setSelectedGroupId(null)}
              activeOpacity={0.75}
            >
              <Text
                style={[
                  styles.groupChipText,
                  !selectedGroupId && styles.groupChipTextSelected,
                ]}
              >
                All groups
              </Text>
            </TouchableOpacity>
            {groups.map((grp) => {
              const isSelected = selectedGroupId === grp.id;
              return (
                <TouchableOpacity
                  key={grp.id}
                  style={[styles.groupChip, isSelected && styles.groupChipSelected]}
                  onPress={() =>
                    setSelectedGroupId((prev) => (prev === grp.id ? null : grp.id))
                  }
                  activeOpacity={0.75}
                >
                  <Text
                    style={[
                      styles.groupChipText,
                      isSelected && styles.groupChipTextSelected,
                    ]}
                    numberOfLines={1}
                  >
                    {grp.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}
      </View>

      {isLoading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={flattenedRows}
          keyExtractor={keyExtractor}
          renderItem={renderRow}
          initialNumToRender={16}
          maxToRenderPerBatch={14}
          windowSize={9}
          removeClippedSubviews={Platform.OS === 'android'}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(insets.bottom + 24, 36) },
            flattenedRows.length === 0 && { flexGrow: 1 },
          ]}
          ListEmptyComponent={renderEmptyState}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
              colors={[colors.primary]}
              tintColor={colors.primary}
            />
          }
        />
      )}

      {/* Inline Expense Detail Modal */}
      {selectedExpense && (
        <ExpenseDetailModal
          expense={selectedExpense}
          group={selectedGroup}
          groupId={selectedExpense.groupId}
          expenses={expensesByGroup.get(selectedExpense.groupId) || []}
          currentUserId={userId}
          currentUserName={user?.name || 'You'}
          groupCurrency={selectedGroup?.currency || user?.currency || 'INR'}
          getMemberName={getModalMemberName}
          memberPhotoMap={modalMemberPhotoMap}
          onClose={() => setSelectedExpense(null)}
          onEdit={(exp) => {
            setSelectedExpense(null);
            navigation.navigate('AddExpense', {
              groupId: exp.groupId,
              expenseId: exp.id,
              isPersonal: Boolean(selectedGroup?.isPersonal || selectedGroup?.type === 'personal'),
            });
          }}
          onDeleted={loadActivity}
          onCommentChanged={loadActivity}
          onViewCharts={() => {
            const targetGrpId = selectedExpense.groupId;
            const targetGrpName = selectedGroup?.name || 'Group';
            setSelectedExpense(null);
            navigation.navigate('GroupDetails', {
              groupId: targetGrpId,
              groupName: targetGrpName,
            });
          }}
        />
      )}
    </View>
  );
};

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    headerIconBtn: {
      padding: 6,
      borderRadius: 18,
    },
    searchBarContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 10,
      backgroundColor: colors.surface,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    searchInput: {
      flex: 1,
      fontSize: 14,
      color: colors.textPrimary,
      paddingVertical: 4,
    },
    filtersContainer: {
      backgroundColor: colors.surface,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
      paddingTop: 10,
      paddingBottom: 8,
    },
    filterChipsScroll: {
      paddingHorizontal: 16,
      gap: 8,
      alignItems: 'center',
    },
    filterChip: {
      paddingHorizontal: 14,
      paddingVertical: 7,
      borderRadius: 18,
      backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
      borderWidth: 1,
      borderColor: colors.border,
    },
    filterChipSelected: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    filterChipText: {
      fontSize: 13,
      fontWeight: '600',
      color: isDark ? colors.textSecondary : '#4B5563',
    },
    filterChipTextSelected: {
      color: '#FFFFFF',
    },
    groupChipsScroll: {
      paddingHorizontal: 16,
      paddingTop: 8,
      gap: 6,
      alignItems: 'center',
    },
    groupChip: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 12,
      backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#F9FAFB',
      borderWidth: 1,
      borderColor: colors.border,
      maxWidth: 150,
    },
    groupChipSelected: {
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.2)' : '#ECFDF5',
      borderColor: colors.primary,
    },
    groupChipText: {
      fontSize: 11.5,
      fontWeight: '600',
      color: colors.textMuted,
    },
    groupChipTextSelected: {
      color: colors.primary,
    },
    loadingContainer: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    listContent: {
      paddingTop: 4,
    },
    sectionHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 6,
    },
    sectionHeaderText: {
      fontSize: 13,
      fontWeight: '700',
      textTransform: 'uppercase',
      letterSpacing: 0.4,
      color: colors.textMuted,
    },
    sectionCountText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.textMuted,
      fontVariant: ['tabular-nums'],
    },
    activityRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
      backgroundColor: colors.surface,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    iconContainer: {
      marginRight: 12,
    },
    eventIconCircle: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    rowBody: {
      flex: 1,
      marginRight: 10,
    },
    rowTitleLine: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    rowTitle: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.textPrimary,
      letterSpacing: -0.1,
    },
    strikethroughText: {
      textDecorationLine: 'line-through',
    },
    rowSubtitle: {
      fontSize: 12.5,
      lineHeight: 17,
      color: colors.textSecondary,
      marginTop: 2,
    },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
      marginTop: 5,
    },
    badgePill: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
    },
    badgePillText: {
      fontSize: 10.5,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    pendingWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
    },
    pendingText: {
      fontSize: 10.5,
      fontWeight: '500',
      color: colors.textMuted,
    },
    timeText: {
      fontSize: 11,
      color: colors.textMuted,
    },
    amountCol: {
      alignItems: 'flex-end',
      justifyContent: 'center',
    },
    amountLabel: {
      fontSize: 10,
      fontWeight: '600',
      textTransform: 'uppercase',
      letterSpacing: 0.2,
      marginBottom: 1,
    },
    amountValue: {
      fontSize: 14,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    notInvolvedText: {
      fontSize: 11.5,
      fontWeight: '500',
    },
    emptyContainer: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 32,
      paddingVertical: 48,
    },
    emptyIconCircle: {
      width: 78,
      height: 78,
      borderRadius: 39,
      backgroundColor: isDark ? colors.surfaceSecondary : '#ECFDF5',
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 16,
    },
    emptyTitle: {
      fontSize: 18,
      fontWeight: '700',
      color: colors.textPrimary,
      marginBottom: 6,
      textAlign: 'center',
    },
    emptySubtitle: {
      fontSize: 13.5,
      lineHeight: 20,
      color: colors.textSecondary,
      textAlign: 'center',
    },
    clearFiltersBtn: {
      marginTop: 18,
      paddingHorizontal: 18,
      paddingVertical: 9,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.primary,
      backgroundColor: colors.surface,
    },
    clearFiltersBtnText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.primary,
    },
  });

export default ActivityScreen;
