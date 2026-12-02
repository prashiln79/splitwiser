import React from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  Platform,
  View,
} from 'react-native';
import { UserPlus, Hash } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { useAppTheme } from '../../theme';

interface QuickActionsProps {
  onCreateGroup: () => void;
  onJoinGroup: () => void;
}

export const QuickActions: React.FC<QuickActionsProps> = ({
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
