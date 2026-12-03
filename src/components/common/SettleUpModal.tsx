import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  TextInput,
  Alert,
  ActivityIndicator,
  Platform,
  ScrollView,
  KeyboardAvoidingView,
} from 'react-native';
import { Check, X, ArrowRight, Edit3 } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { MemberAvatar } from './MemberAvatar';
import { OptimizedSettlement, GroupMember, Settlement } from '../../types';
import { recordSettlementLocal, updateSettlementLocal } from '../../repositories/settlementRepository';
import {
  formatCurrency,
  isValidFinancialAmount,
  sanitizeCurrencyInput,
  parseStrictFinancialAmount,
  getCurrencySymbol,
  normalizeCurrencyCode,
} from '../../utils/currency';
import { getCurrencyMinUnit, roundToCurrency } from '../../utils/balanceCalculator';
import { useAppTheme, ThemeColors } from '../../theme';
import { shareService } from '../../services/shareService';
import { SettlementSuccessModal } from '../settlement/SettlementSuccessModal';

interface SettleUpModalProps {
  visible: boolean;
  onDismiss: () => void;
  groupId: string;
  settlements: OptimizedSettlement[];
  currentUserId: string;
  groupCurrency?: string;
  members?: GroupMember[];
  prefill?: {
    fromUserId?: string;
    toUserId?: string;
    amount?: number;
    currency?: string;
  };
  settlementToEdit?: Settlement | null;
  onSuccess?: () => void;
}

export const SettleUpModal: React.FC<SettleUpModalProps> = ({
  visible,
  onDismiss,
  groupId,
  settlements,
  currentUserId,
  groupCurrency = 'INR',
  members,
  prefill,
  settlementToEdit,
  onSuccess,
}) => {
  const isEditing = Boolean(settlementToEdit);
  const { colors, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const [selectedSettlement, setSelectedSettlement] = useState<OptimizedSettlement | null>(null);
  const [customAmount, setCustomAmount] = useState<string>('');
  const [isEditingAmount, setIsEditingAmount] = useState(false);
  const [note, setNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successData, setSuccessData] = useState<{
    amount: number;
    currency: string;
    fromName: string;
    toName: string;
    note?: string;
  } | null>(null);

  // Filter settlements to those involving the current user first
  const mySettlements = useMemo(
    () => settlements.filter((s) => s.fromUserId === currentUserId || s.toUserId === currentUserId),
    [settlements, currentUserId]
  );
  const displaySettlements = mySettlements.length > 0 ? mySettlements : settlements;

  // Track whether we have already auto-selected on this modal open,
  // to prevent repeated resets when the settlements prop changes after onSuccess refresh.
  const hasAutoSelected = React.useRef(false);
  const isSubmittingRef = React.useRef(false);

  useEffect(() => {
    if (!visible) {
      // Reset all state when modal closes
      hasAutoSelected.current = false;
      isSubmittingRef.current = false;
      setSelectedSettlement(null);
      setCustomAmount('');
      setIsEditingAmount(false);
      setNote('');
      return;
    }

    if (settlementToEdit && !hasAutoSelected.current) {
      hasAutoSelected.current = true;
      const fromNameResolved =
        members?.find((m) => m.userId === settlementToEdit.fromUserId)?.userName ||
        settlementToEdit.fromUserName ||
        'Member';
      const toNameResolved =
        members?.find((m) => m.userId === settlementToEdit.toUserId)?.userName ||
        settlementToEdit.toUserName ||
        'Member';
      setSelectedSettlement({
        fromUserId: settlementToEdit.fromUserId,
        toUserId: settlementToEdit.toUserId,
        fromUserName: fromNameResolved,
        toUserName: toNameResolved,
        amount: settlementToEdit.amount,
        currency: normalizeCurrencyCode(settlementToEdit.currency || groupCurrency || 'INR'),
      });
      setCustomAmount(String(settlementToEdit.amount));
      setNote(settlementToEdit.note || '');
      return;
    }

    if (!hasAutoSelected.current && displaySettlements.length > 0) {
      if (prefill?.fromUserId || prefill?.toUserId) {
        const matched = displaySettlements.find((s) => {
          const matchesFrom = !prefill.fromUserId || s.fromUserId === prefill.fromUserId;
          const matchesTo = !prefill.toUserId || s.toUserId === prefill.toUserId;
          const matchesCurr =
            !prefill.currency ||
            (s.currency || groupCurrency || 'INR') === prefill.currency;
          return matchesFrom && matchesTo && matchesCurr;
        });
        if (matched) {
          hasAutoSelected.current = true;
          setSelectedSettlement(matched);
          setCustomAmount(String(prefill.amount ?? matched.amount));
          return;
        }
      }

      if (displaySettlements.length === 1) {
        hasAutoSelected.current = true;
        const s = displaySettlements[0];
        setSelectedSettlement(s);
        setCustomAmount(String(s.amount));
      }
    }
  }, [visible, displaySettlements, prefill, groupCurrency, settlementToEdit, members]);

  const handleSelect = (s: OptimizedSettlement) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setSelectedSettlement(s);
    setCustomAmount(String(s.amount));
    setIsEditingAmount(false);
  };

  const settlementCurrency = normalizeCurrencyCode(selectedSettlement?.currency || groupCurrency || 'INR');

  const executeSettlement = async (amountNum: number) => {
    if (!selectedSettlement || isSubmittingRef.current) return;
    const roundedAmount = roundToCurrency(amountNum, settlementCurrency);

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      if (settlementToEdit) {
        await updateSettlementLocal(groupId, settlementToEdit.id, {
          amount: roundedAmount,
          currency: settlementCurrency,
          note: note.trim() || undefined,
        });
        if (Platform.OS !== 'web') {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        }
        onDismiss();
        if (onSuccess) onSuccess();
        return;
      }

      await recordSettlementLocal(
        groupId,
        selectedSettlement.fromUserId,
        selectedSettlement.toUserId,
        selectedSettlement.fromUserName,
        selectedSettlement.toUserName,
        roundedAmount,
        settlementCurrency,
        note.trim() || undefined
      );

      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }

      const fromPerson = selectedSettlement.fromUserName;
      const toPerson = selectedSettlement.toUserName;
      const paymentNote = note.trim() || undefined;

      setSuccessData({
        amount: roundedAmount,
        currency: settlementCurrency,
        fromName: fromPerson,
        toName: toPerson,
        note: paymentNote,
      });
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to record settlement.');
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleConfirmSettlement = async () => {
    if (!selectedSettlement || isSubmittingRef.current) return;

    if (selectedSettlement.fromUserId === selectedSettlement.toUserId) {
      Alert.alert('Invalid Settlement', 'Payer and recipient cannot be the same user.');
      return;
    }

    const rawAmount = customAmount.trim() ? customAmount.trim() : selectedSettlement.amount;
    const validation = parseStrictFinancialAmount(rawAmount, settlementCurrency);
    if (!validation.isValid) {
      Alert.alert('Invalid Amount', validation.errorMessage || 'Please enter a valid settlement amount.');
      return;
    }
    const amountNum = validation.value;

    const minUnit = getCurrencyMinUnit(settlementCurrency);
    if (!isEditing && amountNum - selectedSettlement.amount >= minUnit) {
      Alert.alert(
        'Overpayment Warning',
        `${formatCurrency(amountNum, settlementCurrency)} is more than the remaining balance of ${formatCurrency(selectedSettlement.amount, settlementCurrency)}. Record this overpayment anyway?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Record Payment',
            onPress: () => {
              void executeSettlement(amountNum);
            },
          },
        ]
      );
      return;
    }

    await executeSettlement(amountNum);
  };

  const fromName =
    selectedSettlement?.fromUserId === currentUserId ? 'You' : selectedSettlement?.fromUserName;
  const toName =
    selectedSettlement?.toUserId === currentUserId ? 'you' : selectedSettlement?.toUserName;

  return (
    <>
      <Modal visible={visible && !successData} transparent animationType="fade" onRequestClose={onDismiss}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <View style={styles.modalContent}>
          {/* Header */}
          <View style={styles.headerRow}>
            <Text style={styles.modalTitle}>{isEditing ? 'Edit payment' : 'Record a payment'}</Text>
            <TouchableOpacity
              onPress={onDismiss}
              style={styles.closeButton}
              accessibilityRole="button"
              accessibilityLabel="Close"
            >
              <X size={20} color={colors.textMuted} strokeWidth={2} />
            </TouchableOpacity>
          </View>

          {!isEditing && displaySettlements.length === 0 ? (
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyText}>
                All balances are completely settled in this group!
              </Text>
            </View>
          ) : (
            <>
              {/* If multiple settlements, show selection chips */}
              {!isEditing && displaySettlements.length > 1 && (
                <View style={styles.selectorContainer}>
                  <Text style={styles.sectionSubtitle}>Select balance to settle:</Text>
                  <ScrollView
                    style={styles.settlementsList}
                    contentContainerStyle={{ gap: 8 }}
                    showsVerticalScrollIndicator={false}
                  >
                    {displaySettlements.map((s, idx) => {
                      const cur = s.currency || groupCurrency || 'INR';
                      const isSelected =
                        selectedSettlement?.fromUserId === s.fromUserId &&
                        selectedSettlement?.toUserId === s.toUserId &&
                        (selectedSettlement?.currency || groupCurrency || 'INR') === cur;
                      return (
                        <TouchableOpacity
                          key={`${s.fromUserId}-${s.toUserId}-${cur}-${idx}`}
                          style={[
                            styles.settlementChoice,
                            isSelected && styles.settlementChoiceActive,
                          ]}
                          onPress={() => handleSelect(s)}
                          activeOpacity={0.7}
                        >
                          <View style={styles.choiceHeader}>
                            <Text
                              style={[styles.choiceText, isSelected && styles.choiceTextActive]}
                            >
                              {s.fromUserId === currentUserId ? 'You' : s.fromUserName} →{' '}
                              {s.toUserId === currentUserId ? 'You' : s.toUserName}
                            </Text>
                            <View style={styles.currencyBadge}>
                              <Text style={styles.currencyBadgeText}>{cur}</Text>
                            </View>
                          </View>
                          <Text style={[styles.choiceAmount, isSelected && styles.choiceAmountActive]}>
                            {formatCurrency(s.amount, cur)}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>
              )}

              {/* Splitwise Avatar Transfer Hero */}
              {selectedSettlement && (
                <View style={styles.paymentCard}>
                  <View style={styles.avatarTransferRow}>
                    <View style={styles.avatarCol}>
                      <MemberAvatar
                        name={selectedSettlement.fromUserName}
                        imageUrl={
                          members?.find((m) => m.userId === selectedSettlement.fromUserId)?.imageUrl
                        }
                        size={48}
                      />
                      <Text style={styles.avatarName} numberOfLines={1}>
                        {fromName}
                      </Text>
                    </View>

                    <View style={styles.arrowBox}>
                      <ArrowRight size={20} color="#059669" strokeWidth={2.5} />
                    </View>

                    <View style={styles.avatarCol}>
                      <MemberAvatar
                        name={selectedSettlement.toUserName}
                        imageUrl={
                          members?.find((m) => m.userId === selectedSettlement.toUserId)?.imageUrl
                        }
                        size={48}
                      />
                      <Text style={styles.avatarName} numberOfLines={1}>
                        {toName}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.transferSummary}>
                    {fromName} paid {toName}
                  </Text>

                  {/* Amount with editable support for partial settlements */}
                  <View style={styles.amountContainer}>
                    {isEditingAmount ? (
                      <View style={styles.editAmountRow}>
                        <Text style={styles.amountCurrencyPrefix}>
                          {getCurrencySymbol(settlementCurrency)}
                        </Text>
                        <TextInput
                          style={styles.amountInput}
                          value={customAmount}
                          onChangeText={(text) =>
                            setCustomAmount(sanitizeCurrencyInput(text, settlementCurrency))
                          }
                          keyboardType="decimal-pad"
                          autoFocus
                          selectTextOnFocus
                        />
                        <Text style={styles.currencySuffix}>{settlementCurrency}</Text>
                      </View>
                    ) : (
                      <TouchableOpacity
                        style={styles.amountDisplayRow}
                        onPress={() => setIsEditingAmount(true)}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.transferAmount}>
                          {formatCurrency(
                            customAmount ? parseFloat(customAmount) || 0 : selectedSettlement.amount,
                            settlementCurrency
                          )}
                        </Text>
                        <Text style={styles.currencyBadgeInline}>{settlementCurrency}</Text>
                        <Edit3 size={15} color={colors.textMuted} style={{ marginLeft: 6 }} />
                      </TouchableOpacity>
                    )}
                  </View>

                  {/* Note Input */}
                  <View style={styles.noteContainer}>
                    <TextInput
                      style={styles.noteInput}
                      placeholder="Add a payment note (e.g. Bank transfer, Cash, UPI)"
                      placeholderTextColor={colors.textMuted}
                      value={note}
                      onChangeText={setNote}
                      maxLength={200}
                    />
                  </View>

                  {/* Confirm Button */}
                  <TouchableOpacity
                    style={styles.confirmButton}
                    onPress={handleConfirmSettlement}
                    disabled={isSubmitting}
                    activeOpacity={0.85}
                  >
                    {isSubmitting ? (
                      <ActivityIndicator color="#FFFFFF" size="small" />
                    ) : (
                      <Text style={styles.confirmButtonText}>
                        {isEditing ? `Save Changes (${settlementCurrency})` : `Record Payment (${settlementCurrency})`}
                      </Text>
                    )}
                  </TouchableOpacity>
                </View>
              )}
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>

    <SettlementSuccessModal
      visible={Boolean(successData)}
      amount={successData?.amount || 0}
      currency={successData?.currency || 'INR'}
      fromName={successData?.fromName || ''}
      toName={successData?.toName || ''}
      note={successData?.note}
      onDismiss={() => {
        setSuccessData(null);
        onDismiss();
        if (onSuccess) onSuccess();
      }}
      onShare={() => {
        if (!successData) return;
        const msg = shareService.buildSettlementShareMessage({
          fromName: successData.fromName,
          toName: successData.toName,
          amount: successData.amount,
          currency: successData.currency,
          date: new Date(),
          note: successData.note,
        });
        shareService.shareWithOptions({
          message: msg,
          title: `Payment Receipt: ${successData.fromName} to ${successData.toName}`,
          dialogTitle: 'Share Payment Receipt',
        });
      }}
    />
  </>
  );
};

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: 'rgba(0,0,0,0.5)',
      padding: 20,
    },
    modalContent: {
      width: '100%',
      maxWidth: 420,
      backgroundColor: colors.surface,
      borderRadius: 16,
      padding: 20,
    },
    headerRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 16,
    },
    modalTitle: {
      fontSize: 18,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    closeButton: {
      width: 32,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyContainer: {
      paddingVertical: 24,
      alignItems: 'center',
    },
    emptyText: {
      fontSize: 15,
      color: colors.textMuted,
      textAlign: 'center',
    },
    selectorContainer: {
      marginBottom: 16,
    },
    sectionSubtitle: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textMuted,
      marginBottom: 8,
    },
    settlementsList: {
      maxHeight: 180,
    },
    settlementChoice: {
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: isDark ? colors.surfaceSecondary : '#F8FAFC',
    },
    settlementChoiceActive: {
      borderColor: colors.primary,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.15)' : '#F0FAF6',
    },
    choiceHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    choiceText: {
      fontSize: 14,
      color: colors.textPrimary,
      flex: 1,
    },
    choiceTextActive: {
      fontWeight: '700',
      color: colors.primary,
    },
    currencyBadge: {
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#E2E8F0',
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 4,
      marginLeft: 6,
    },
    currencyBadgeText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.textSecondary,
    },
    choiceAmount: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.textSecondary,
      marginTop: 2,
    },
    choiceAmountActive: {
      fontWeight: '700',
      color: colors.primary,
    },
    paymentCard: {
      alignItems: 'center',
      paddingVertical: 8,
    },
    avatarTransferRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 20,
      marginBottom: 12,
    },
    avatarCol: {
      alignItems: 'center',
      width: 80,
    },
    avatarName: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textPrimary,
      marginTop: 6,
      textAlign: 'center',
    },
    arrowBox: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.15)' : '#F0FAF6',
      alignItems: 'center',
      justifyContent: 'center',
    },
    transferSummary: {
      fontSize: 14,
      color: colors.textMuted,
      marginBottom: 4,
      textAlign: 'center',
    },
    amountContainer: {
      marginBottom: 14,
      alignItems: 'center',
    },
    amountDisplayRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
    },
    transferAmount: {
      fontSize: 30,
      lineHeight: 38,
      fontWeight: '700',
      color: colors.textPrimary,
      letterSpacing: -0.5,
      fontVariant: ['tabular-nums'],
    },
    currencyBadgeInline: {
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '700',
      color: colors.textMuted,
      marginLeft: 6,
      backgroundColor: colors.surfaceSecondary,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 4,
    },
    editAmountRow: {
      flexDirection: 'row',
      alignItems: 'center',
      borderBottomWidth: 1.5,
      borderBottomColor: colors.primary,
      paddingHorizontal: 8,
    },
    amountCurrencyPrefix: {
      fontSize: 22,
      fontWeight: '700',
      color: colors.primary,
      marginRight: 4,
    },
    amountInput: {
      fontSize: 28,
      fontWeight: '700',
      color: colors.textPrimary,
      minWidth: 90,
      textAlign: 'center',
      paddingVertical: 2,
    },
    currencySuffix: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textMuted,
      marginLeft: 6,
    },
    noteContainer: {
      width: '100%',
      marginBottom: 18,
    },
    noteInput: {
      borderBottomWidth: 1.5,
      borderBottomColor: colors.border,
      paddingVertical: 8,
      fontSize: 14,
      color: colors.textPrimary,
    },
    confirmButton: {
      width: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.primary,
      paddingVertical: 14,
      borderRadius: 10,
    },
    confirmButtonText: {
      color: '#FFFFFF',
      fontSize: 15,
      fontWeight: '700',
    },
  });
