import React, { useEffect, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Animated,
  Platform,
} from 'react-native';
import { Check, Share2 } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { useAppTheme } from '../../theme';
import { formatCurrency } from '../../utils/currency';

interface SettlementSuccessModalProps {
  visible: boolean;
  amount: number;
  currency: string;
  fromName: string;
  toName: string;
  note?: string;
  onDismiss: () => void;
  onShare: () => void;
}

export const SettlementSuccessModal: React.FC<SettlementSuccessModalProps> = ({
  visible,
  amount,
  currency,
  fromName,
  toName,
  note,
  onDismiss,
  onShare,
}) => {
  const { colors, isDark } = useAppTheme();
  const scaleAnim = useRef(new Animated.Value(0.3)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }

      scaleAnim.setValue(0.3);
      opacityAnim.setValue(0);

      Animated.parallel([
        Animated.spring(scaleAnim, {
          toValue: 1,
          damping: 12,
          stiffness: 150,
          useNativeDriver: true,
        }),
        Animated.timing(opacityAnim, {
          toValue: 1,
          duration: 250,
          useNativeDriver: true,
        }),
      ]).start();
    }
  }, [visible, scaleAnim, opacityAnim]);

  if (!visible) return null;

  const formattedAmount = formatCurrency(amount, currency);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onDismiss}
    >
      <View style={styles.backdrop}>
        <Animated.View
          style={[
            styles.dialogContainer,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              opacity: opacityAnim,
              transform: [{ scale: scaleAnim }],
            },
          ]}
        >
          {/* Animated Celebration Icon Badge */}
          <View
            style={[
              styles.iconCircle,
              {
                backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : colors.brandAccentLight,
                borderColor: isDark ? 'rgba(16, 185, 129, 0.35)' : 'rgba(5, 150, 105, 0.25)',
              },
            ]}
          >
            <Check size={40} color={colors.primary} strokeWidth={3} />
          </View>

          {/* Title */}
          <Text style={[styles.title, { color: colors.textPrimary }]}>
            All settled up! 🎉
          </Text>

          {/* Amount Badge */}
          <View
            style={[
              styles.amountBadge,
              {
                backgroundColor: isDark ? colors.surfaceSecondary : '#F0FDF4',
                borderColor: isDark ? colors.border : '#BBF7D0',
              },
            ]}
          >
            <Text style={[styles.amountText, { color: colors.primary }]}>
              {formattedAmount}
            </Text>
          </View>

          {/* Settlement Details */}
          <Text style={[styles.detailsText, { color: colors.textSecondary }]}>
            Payment from <Text style={{ fontWeight: '700', color: colors.textPrimary }}>{fromName}</Text> to{' '}
            <Text style={{ fontWeight: '700', color: colors.textPrimary }}>{toName}</Text> has been recorded.
          </Text>

          {note ? (
            <Text style={[styles.noteText, { color: colors.textMuted }]}>
              "{note}"
            </Text>
          ) : null}

          {/* Actions */}
          <View style={styles.actionsContainer}>
            <TouchableOpacity
              style={[styles.shareBtn, { borderColor: colors.border, backgroundColor: colors.surface }]}
              onPress={() => {
                if (Platform.OS !== 'web') {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                }
                onShare();
              }}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel="Share payment receipt"
            >
              <Share2 size={16} color={colors.textPrimary} style={{ marginRight: 6 }} />
              <Text style={[styles.shareBtnText, { color: colors.textPrimary }]}>
                Share Receipt
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.doneBtn, { backgroundColor: colors.primary }]}
              onPress={() => {
                if (Platform.OS !== 'web') {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                }
                onDismiss();
              }}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel="Done"
            >
              <Text style={styles.doneBtnText}>Done</Text>
            </TouchableOpacity>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  dialogContainer: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 24,
    paddingTop: 32,
    paddingBottom: 24,
    alignItems: 'center',
  },
  iconCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
  },
  title: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 12,
    letterSpacing: -0.3,
  },
  amountBadge: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    marginBottom: 14,
  },
  amountText: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  detailsText: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 8,
    paddingHorizontal: 8,
  },
  noteText: {
    fontSize: 13,
    lineHeight: 18,
    fontStyle: 'italic',
    textAlign: 'center',
    marginBottom: 16,
  },
  actionsContainer: {
    width: '100%',
    gap: 10,
    marginTop: 12,
  },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  shareBtnText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
  doneBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    borderRadius: 14,
  },
  doneBtnText: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
