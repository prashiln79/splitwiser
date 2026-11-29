import React from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  Platform,
  View,
} from 'react-native';
import { Wallet, Receipt, UserPlus, Hash } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { useAppTheme } from '../../theme';

interface QuickActionsProps {
  onAddPersonalExpense: () => void;
  onAddGroupExpense: () => void;
  onCreateGroup: () => void;
  onJoinGroup: () => void;
}

export const QuickActions: React.FC<QuickActionsProps> = ({
  onAddPersonalExpense,
  onAddGroupExpense,
  onCreateGroup,
  onJoinGroup,
}) => {
  const { colors, isDark } = useAppTheme();

  const handlePress = (callback: () => void) => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    callback();
  };

  return (
    <View style={styles.container}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Personal Expense Chip */}
        <TouchableOpacity
          style={[
            styles.actionChip,
            {
              backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : colors.brandAccentLight,
              borderColor: isDark ? 'rgba(16, 185, 129, 0.3)' : 'rgba(5, 150, 105, 0.25)',
            },
          ]}
          onPress={() => handlePress(onAddPersonalExpense)}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel="Add personal expense"
        >
          <Wallet size={15} color={colors.primary} strokeWidth={2.4} style={styles.chipIcon} />
          <Text style={[styles.actionChipText, { color: colors.primary }]}>
            + Personal
          </Text>
        </TouchableOpacity>

        {/* Group Expense Chip */}
        <TouchableOpacity
          style={[
            styles.actionChip,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
            },
          ]}
          onPress={() => handlePress(onAddGroupExpense)}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel="Add group expense"
        >
          <Receipt size={15} color={colors.textPrimary} strokeWidth={2.2} style={styles.chipIcon} />
          <Text style={[styles.actionChipText, { color: colors.textPrimary }]}>
            + Group Expense
          </Text>
        </TouchableOpacity>

        {/* Start Group Chip */}
        <TouchableOpacity
          style={[
            styles.actionChip,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
            },
          ]}
          onPress={() => handlePress(onCreateGroup)}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel="Start a new group"
        >
          <UserPlus size={15} color={colors.textSecondary} strokeWidth={2.2} style={styles.chipIcon} />
          <Text style={[styles.actionChipText, { color: colors.textSecondary }]}>
            + New Group
          </Text>
        </TouchableOpacity>

        {/* Join Group Chip */}
        <TouchableOpacity
          style={[
            styles.actionChip,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
            },
          ]}
          onPress={() => handlePress(onJoinGroup)}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel="Join group with code"
        >
          <Hash size={14} color={colors.textSecondary} strokeWidth={2.2} style={styles.chipIcon} />
          <Text style={[styles.actionChipText, { color: colors.textSecondary }]}>
            Join Code
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    paddingVertical: 10,
  },
  scrollContent: {
    paddingHorizontal: 16,
    gap: 8,
    alignItems: 'center',
  },
  actionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
  },
  chipIcon: {
    marginRight: 6,
  },
  actionChipText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    letterSpacing: -0.1,
  },
});
