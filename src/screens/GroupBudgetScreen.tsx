import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Edit3 } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CurrencyConversionRecord,
  Expense,
  Group,
  GroupBudget,
  GroupMember,
} from '../types';
import { useAuth } from '../context/AuthContext';
import { useAppTheme, ThemeColors } from '../theme';
import { AppHeader } from '../components/common/AppHeader';
import { GroupBudgetPanel } from '../components/budget/GroupBudgetPanel';
import { getLocalGroupById, getLocalGroupMembers } from '../repositories/groupRepository';
import { getGroupExpensesLocal } from '../repositories/expenseRepository';
import { getGroupConversionsLocal } from '../repositories/conversionRepository';
import { getGroupBudgetLocal } from '../repositories/budgetRepository';
import { canUserManageGroupBudget } from '../utils/budgetCalculator';
import { syncQueue } from '../sync/syncQueue';
import { syncService } from '../sync/syncService';

export const GroupBudgetScreen = ({ route, navigation }: any) => {
  const { groupId, openSetup } = route.params || {};
  const { user } = useAuth();
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [group, setGroup] = useState<Group | null>(null);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [conversions, setConversions] = useState<CurrencyConversionRecord[]>([]);
  const [budget, setBudget] = useState<GroupBudget | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [setupVisible, setSetupVisible] = useState(Boolean(openSetup));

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
        <GroupBudgetPanel
          groupId={groupId}
          group={group}
          members={members}
          expenses={expenses}
          conversions={conversions}
          budget={budget}
          setupVisible={setupVisible}
          onOpenSetup={() => setSetupVisible(true)}
          onCloseSetup={() => setSetupVisible(false)}
          onBudgetChanged={loadData}
          onSelectExpense={(expense) =>
            navigation.navigate('GroupDetails', {
              groupId,
              groupName: group?.name || 'Group',
              initialExpenseId: expense.id,
            })
          }
        />
      </ScrollView>
    </View>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    scrollContent: { padding: 16 },
  });

export default GroupBudgetScreen;
