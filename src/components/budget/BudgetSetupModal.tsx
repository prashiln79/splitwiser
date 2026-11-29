import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  Bell,
  Calendar,
  Coins,
  Plus,
  Trash2,
  X,
} from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BudgetPeriodType,
  CategoryBudgetAllocation,
  GroupBudget,
} from '../../types';
import {
  MAIN_CATEGORIES_CONFIG,
  MainCategoryId,
} from '../../services/categoryDetector/hierarchy';
import {
  DEFAULT_BUDGET_WARNING_THRESHOLDS,
  validateBudgetInput,
} from '../../utils/budgetCalculator';
import {
  formatCurrency,
  getCurrencyDecimals,
  getCurrencySymbol,
  normalizeCurrencyCode,
  toMinorUnit,
  fromMinorUnit,
} from '../../utils/currency';
import { useAppTheme, ThemeColors } from '../../theme';
import { CategoryIcon } from '../common/CategoryIcon';
import { CurrencySelectorModal } from '../groupSettings/CurrencySelectorModal';

interface BudgetSetupModalProps {
  visible: boolean;
  groupId: string;
  defaultCurrency: string;
  existingBudget?: GroupBudget | null;
  onClose: () => void;
  onSave: (payload: {
    amount: number;
    currency: string;
    periodType: BudgetPeriodType;
    startDate: Date;
    endDate?: Date;
    categoryBudgets: CategoryBudgetAllocation[];
    warningThresholds: number[];
  }) => Promise<void>;
  onDelete?: (budgetId: string) => Promise<void>;
}

const PERIOD_OPTIONS: { key: BudgetPeriodType; label: string; desc: string }[] = [
  { key: 'monthly', label: 'Monthly', desc: 'Resets 1st of month' },
  { key: 'weekly', label: 'Weekly', desc: 'Resets every Monday' },
  { key: 'trip', label: 'Trip / Event', desc: 'Fixed dates' },
  { key: 'custom', label: 'Custom', desc: 'Any date range' },
];

const ALLOCATABLE_MAIN_CATEGORIES: MainCategoryId[] = [
  'Travel',
  'Food',
  'Transport',
  'Groceries',
  'Entertainment',
  'Utilities',
  'Rent',
  'Shopping',
  'Health',
  'Tech',
  'Education',
  'Party',
  'Gift',
  'Pets',
  'Services',
  'General',
];

const THRESHOLD_OPTIONS = [75, 90, 100];

function formatDateInput(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseDateInput(str: string): Date | null {
  const match = str.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10) - 1;
  const day = parseInt(match[3], 10);
  const d = new Date(year, month, day, 12, 0, 0);
  if (d.getFullYear() !== year || d.getMonth() !== month || d.getDate() !== day) {
    return null;
  }
  return d;
}

export const BudgetSetupModal: React.FC<BudgetSetupModalProps> = ({
  visible,
  defaultCurrency,
  existingBudget,
  onClose,
  onSave,
  onDelete,
}) => {
  const { colors, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);

  const [amountStr, setAmountStr] = useState('');
  const [currency, setCurrency] = useState(normalizeCurrencyCode(defaultCurrency || 'INR'));
  const [periodType, setPeriodType] = useState<BudgetPeriodType>('monthly');
  const [startDateStr, setStartDateStr] = useState(formatDateInput(new Date()));
  const [endDateStr, setEndDateStr] = useState(
    formatDateInput(new Date(Date.now() + 6 * 24 * 60 * 60 * 1000))
  );
  const [allocations, setAllocations] = useState<{ category: MainCategoryId; amountStr: string }[]>([]);
  const [thresholds, setThresholds] = useState<number[]>([...DEFAULT_BUDGET_WARNING_THRESHOLDS]);
  const [currencyPickerVisible, setCurrencyPickerVisible] = useState(false);
  const [categoryPickerVisible, setCategoryPickerVisible] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const decimals = getCurrencyDecimals(currency);

  useEffect(() => {
    if (!visible) return;
    if (existingBudget) {
      const dec = getCurrencyDecimals(existingBudget.currency);
      setCurrency(normalizeCurrencyCode(existingBudget.currency));
      setAmountStr(existingBudget.amount.toFixed(dec));
      setPeriodType(existingBudget.periodType);
      setStartDateStr(formatDateInput(new Date(existingBudget.startDate)));
      setEndDateStr(
        existingBudget.endDate
          ? formatDateInput(new Date(existingBudget.endDate))
          : formatDateInput(new Date(Date.now() + 6 * 24 * 60 * 60 * 1000))
      );
      setAllocations(
        (existingBudget.categoryBudgets || []).map((cb) => ({
          category: cb.category as MainCategoryId,
          amountStr: cb.amount.toFixed(dec),
        }))
      );
      setThresholds(
        existingBudget.warningThresholds?.length
          ? [...existingBudget.warningThresholds]
          : [...DEFAULT_BUDGET_WARNING_THRESHOLDS]
      );
    } else {
      setCurrency(normalizeCurrencyCode(defaultCurrency || 'INR'));
      setAmountStr('');
      setPeriodType('monthly');
      const today = new Date();
      setStartDateStr(formatDateInput(today));
      setEndDateStr(formatDateInput(new Date(today.getTime() + 6 * 24 * 60 * 60 * 1000)));
      setAllocations([]);
      setThresholds([...DEFAULT_BUDGET_WARNING_THRESHOLDS]);
    }
  }, [visible, existingBudget, defaultCurrency]);

  const sanitizeDecimal = (val: string): string => {
    const cleaned = decimals === 0 ? val.replace(/[^0-9]/g, '') : val.replace(/[^0-9.]/g, '');
    const parts = cleaned.split('.');
    if (parts.length > 2) return amountStr;
    if (parts[1] && parts[1].length > decimals) {
      return `${parts[0]}.${parts[1].slice(0, decimals)}`;
    }
    return cleaned;
  };

  const totalBudgetNum = parseFloat(amountStr) || 0;
  const totalBudgetMinor = toMinorUnit(totalBudgetNum, currency);

  const allocatedMinor = useMemo(() => {
    return allocations.reduce((sum, a) => {
      const val = parseFloat(a.amountStr) || 0;
      return sum + (val > 0 ? toMinorUnit(val, currency) : 0);
    }, 0);
  }, [allocations, currency]);

  const unallocatedMinor = totalBudgetMinor - allocatedMinor;
  const isOverAllocated = allocatedMinor > totalBudgetMinor;

  const availableCategoriesToAdd = useMemo(() => {
    const used = new Set(allocations.map((a) => a.category));
    return ALLOCATABLE_MAIN_CATEGORIES.filter((c) => !used.has(c));
  }, [allocations]);

  const applyQuickDuration = (days: number) => {
    const start = parseDateInput(startDateStr) || new Date();
    const end = new Date(start.getTime() + (days - 1) * 24 * 60 * 60 * 1000);
    setStartDateStr(formatDateInput(start));
    setEndDateStr(formatDateInput(end));
  };

  const handleToggleThreshold = (t: number) => {
    setThresholds((prev) => {
      if (prev.includes(t)) {
        const next = prev.filter((x) => x !== t);
        return next.length > 0 ? next : [t];
      }
      return [...prev, t].sort((a, b) => a - b);
    });
  };

  const handleCurrencyChange = (nextCurrency: string) => {
    const norm = normalizeCurrencyCode(nextCurrency);
    const nextDec = getCurrencyDecimals(norm);
    setCurrency(norm);
    // Keep nominal text stripped to destination precision without implicit FX conversion
    if (amountStr.includes('.') && nextDec === 0) {
      setAmountStr(String(Math.round(parseFloat(amountStr) || 0)));
    }
    setCurrencyPickerVisible(false);
  };

  const handleSubmit = async () => {
    if (isSaving) return;

    const parsedAmount = parseFloat(amountStr);
    let parsedStart = new Date();
    let parsedEnd: Date | undefined = undefined;

    if (periodType === 'trip' || periodType === 'custom') {
      const s = parseDateInput(startDateStr);
      const e = parseDateInput(endDateStr);
      if (!s || !e) {
        Alert.alert('Invalid Dates', 'Enter start and end dates in YYYY-MM-DD format.');
        return;
      }
      parsedStart = s;
      parsedEnd = e;
    }

    const parsedCategoryBudgets: CategoryBudgetAllocation[] = [];
    for (const row of allocations) {
      const amt = parseFloat(row.amountStr);
      if (!amt || amt <= 0) {
        Alert.alert(
          'Invalid Category Budget',
          `Enter a positive amount for ${MAIN_CATEGORIES_CONFIG[row.category]?.label || row.category} or remove it.`
        );
        return;
      }
      parsedCategoryBudgets.push({ category: row.category, amount: amt });
    }

    const check = validateBudgetInput({
      amount: parsedAmount,
      currency,
      periodType,
      startDate: parsedStart,
      endDate: parsedEnd,
      categoryBudgets: parsedCategoryBudgets,
      warningThresholds: thresholds,
    });

    if (!check.isValid) {
      Alert.alert('Check Budget Details', check.errorMessage || 'Invalid budget values.');
      return;
    }

    setIsSaving(true);
    try {
      await onSave({
        amount: parsedAmount,
        currency,
        periodType,
        startDate: parsedStart,
        endDate: parsedEnd,
        categoryBudgets: parsedCategoryBudgets,
        warningThresholds: thresholds,
      });
      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
      onClose();
    } catch (err: any) {
      Alert.alert('Cannot Save Budget', err?.message || 'Failed to save group budget.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeletePress = () => {
    if (!existingBudget || !onDelete || isSaving) return;
    Alert.alert(
      'Remove Group Budget?',
      'Expenses in this group will not be affected, and you can create a new budget anytime.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            setIsSaving(true);
            try {
              await onDelete(existingBudget.id);
              onClose();
            } catch (err: any) {
              Alert.alert('Error', err?.message || 'Failed to delete group budget.');
            } finally {
              setIsSaving(false);
            }
          },
        },
      ]
    );
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          <View style={styles.dragHandle} />
          <View style={styles.headerRow}>
            <Text style={styles.headerTitle}>
              {existingBudget ? 'Edit Group Budget' : 'Set Group Budget'}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              {existingBudget && onDelete && (
                <TouchableOpacity
                  onPress={handleDeletePress}
                  style={styles.deleteIconBtn}
                  accessibilityLabel="Delete budget"
                >
                  <Trash2 size={18} color="#EF4444" />
                </TouchableOpacity>
              )}
              <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
                <X size={20} color={colors.textMuted} />
              </TouchableOpacity>
            </View>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.scrollBody}
          >
            {/* 1. Overall Budget Amount & Explicit Currency */}
            <Text style={styles.sectionLabel}>Spending Limit & Currency</Text>
            <View style={styles.amountCurrencyRow}>
              <TouchableOpacity
                style={styles.currencyBtn}
                onPress={() => setCurrencyPickerVisible(true)}
                activeOpacity={0.75}
              >
                <Coins size={15} color={colors.primary} />
                <Text style={styles.currencyCodeText}>{currency}</Text>
                <Text style={styles.currencySymText}>({getCurrencySymbol(currency)})</Text>
              </TouchableOpacity>

              <View style={styles.amountInputWrap}>
                <Text style={styles.currencyPrefix}>{getCurrencySymbol(currency)}</Text>
                <TextInput
                  style={styles.amountInput}
                  value={amountStr}
                  onChangeText={(v) => setAmountStr(sanitizeDecimal(v))}
                  keyboardType={decimals === 0 ? 'number-pad' : 'decimal-pad'}
                  placeholder={decimals === 0 ? '50000' : decimals === 3 ? '500.000' : '50000.00'}
                  placeholderTextColor={colors.textMuted}
                />
              </View>
            </View>

            {/* 2. Budget Period */}
            <Text style={styles.sectionLabel}>Budget Period</Text>
            <View style={styles.periodGrid}>
              {PERIOD_OPTIONS.map((opt) => {
                const active = periodType === opt.key;
                return (
                  <TouchableOpacity
                    key={opt.key}
                    style={[styles.periodCard, active && styles.periodCardActive]}
                    onPress={() => setPeriodType(opt.key)}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.periodTitle, active && styles.periodTitleActive]}>
                      {opt.label}
                    </Text>
                    <Text style={styles.periodDesc}>{opt.desc}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {(periodType === 'trip' || periodType === 'custom') && (
              <View style={styles.dateSectionBox}>
                <View style={styles.dateInputsRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.dateLabel}>Start Date</Text>
                    <View style={styles.dateInputWrap}>
                      <Calendar size={14} color={colors.textMuted} />
                      <TextInput
                        style={styles.dateInput}
                        value={startDateStr}
                        onChangeText={setStartDateStr}
                        placeholder="YYYY-MM-DD"
                        placeholderTextColor={colors.textMuted}
                      />
                    </View>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.dateLabel}>End Date</Text>
                    <View style={styles.dateInputWrap}>
                      <Calendar size={14} color={colors.textMuted} />
                      <TextInput
                        style={styles.dateInput}
                        value={endDateStr}
                        onChangeText={setEndDateStr}
                        placeholder="YYYY-MM-DD"
                        placeholderTextColor={colors.textMuted}
                      />
                    </View>
                  </View>
                </View>

                <View style={styles.quickDaysRow}>
                  {[3, 7, 14, 30].map((d) => (
                    <TouchableOpacity
                      key={`qday-${d}`}
                      style={styles.quickDayChip}
                      onPress={() => applyQuickDuration(d)}
                    >
                      <Text style={styles.quickDayText}>{d} days</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )}

            {/* 3. Warning Thresholds */}
            <Text style={styles.sectionLabel}>Alert Thresholds (In-App Warnings)</Text>
            <View style={styles.thresholdRow}>
              {THRESHOLD_OPTIONS.map((t) => {
                const active = thresholds.includes(t);
                return (
                  <TouchableOpacity
                    key={`thr-${t}`}
                    style={[styles.thresholdChip, active && styles.thresholdChipActive]}
                    onPress={() => handleToggleThreshold(t)}
                  >
                    <Bell size={13} color={active ? colors.primary : colors.textMuted} />
                    <Text style={[styles.thresholdText, active && styles.thresholdTextActive]}>
                      {t}%
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* 4. Optional Category Allocations */}
            <View style={styles.catHeaderRow}>
              <Text style={[styles.sectionLabel, { marginTop: 0 }]}>
                Category Budgets (Optional)
              </Text>
              {totalBudgetNum > 0 && (
                <Text
                  style={[
                    styles.unallocatedPillText,
                    isOverAllocated && { color: '#EF4444' },
                  ]}
                >
                  {isOverAllocated
                    ? `Over by ${formatCurrency(fromMinorUnit(-unallocatedMinor, currency), currency)}`
                    : `${formatCurrency(fromMinorUnit(unallocatedMinor, currency), currency)} unallocated`}
                </Text>
              )}
            </View>

            {allocations.map((alloc) => {
              const cfg = MAIN_CATEGORIES_CONFIG[alloc.category];
              return (
                <View key={`alloc-${alloc.category}`} style={styles.allocRow}>
                  <View style={styles.allocLeft}>
                    <CategoryIcon category={alloc.category} size={30} />
                    <Text style={styles.allocName} numberOfLines={1}>
                      {cfg?.label || alloc.category}
                    </Text>
                  </View>
                  <View style={styles.allocInputWrap}>
                    <Text style={styles.currencyPrefixSmall}>{getCurrencySymbol(currency)}</Text>
                    <TextInput
                      style={styles.allocInput}
                      value={alloc.amountStr}
                      onChangeText={(val) => {
                        const cleaned = decimals === 0 ? val.replace(/[^0-9]/g, '') : val.replace(/[^0-9.]/g, '');
                        const parts = cleaned.split('.');
                        if (parts.length > 2) return;
                        if (parts[1] && parts[1].length > decimals) return;
                        setAllocations((prev) =>
                          prev.map((a) =>
                            a.category === alloc.category ? { ...a, amountStr: cleaned } : a
                          )
                        );
                      }}
                      keyboardType={decimals === 0 ? 'number-pad' : 'decimal-pad'}
                      placeholder="0"
                      placeholderTextColor={colors.textMuted}
                    />
                  </View>
                  <TouchableOpacity
                    onPress={() =>
                      setAllocations((prev) => prev.filter((a) => a.category !== alloc.category))
                    }
                    style={styles.removeAllocBtn}
                  >
                    <X size={15} color={colors.textMuted} />
                  </TouchableOpacity>
                </View>
              );
            })}

            {availableCategoriesToAdd.length > 0 && (
              <View>
                <TouchableOpacity
                  style={styles.addCatBtn}
                  onPress={() => setCategoryPickerVisible((p) => !p)}
                >
                  <Plus size={15} color={colors.primary} />
                  <Text style={styles.addCatText}>Add category budget</Text>
                </TouchableOpacity>

                {categoryPickerVisible && (
                  <View style={styles.catChipsWrap}>
                    {availableCategoriesToAdd.map((catId) => {
                      const cfg = MAIN_CATEGORIES_CONFIG[catId];
                      return (
                        <TouchableOpacity
                          key={`pick-${catId}`}
                          style={styles.catChip}
                          onPress={() => {
                            setAllocations((prev) => [...prev, { category: catId, amountStr: '' }]);
                            setCategoryPickerVisible(false);
                          }}
                        >
                          <CategoryIcon category={catId} size={22} />
                          <Text style={styles.catChipText}>{cfg.label}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              </View>
            )}
          </ScrollView>

          <TouchableOpacity
            style={[
              styles.saveBtn,
              (isSaving || totalBudgetNum <= 0 || isOverAllocated) && styles.saveBtnDisabled,
            ]}
            onPress={handleSubmit}
            disabled={isSaving}
          >
            {isSaving ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.saveBtnText}>
                {existingBudget ? 'Save Changes' : 'Create Group Budget'}
              </Text>
            )}
          </TouchableOpacity>
        </View>

        <CurrencySelectorModal
          visible={currencyPickerVisible}
          currentCurrency={currency}
          isAdmin
          title="Budget Currency"
          requireConfirmation={false}
          onClose={() => setCurrencyPickerVisible(false)}
          onSelect={handleCurrencyChange}
        />
      </KeyboardAvoidingView>
    </Modal>
  );
};

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.48)',
      justifyContent: 'flex-end',
    },
    sheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingTop: 10,
      paddingHorizontal: 18,
      maxHeight: '88%',
    },
    dragHandle: {
      width: 38,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.border,
      alignSelf: 'center',
      marginBottom: 12,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    headerTitle: {
      fontSize: 18,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    deleteIconBtn: {
      padding: 6,
      borderRadius: 14,
      backgroundColor: isDark ? 'rgba(239,68,68,0.16)' : '#FEF2F2',
    },
    closeBtn: {
      padding: 6,
      borderRadius: 16,
      backgroundColor: colors.surfaceSecondary,
    },
    scrollBody: {
      paddingTop: 14,
      paddingBottom: 16,
    },
    sectionLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.textMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
      marginTop: 16,
      marginBottom: 8,
    },
    amountCurrencyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    currencyBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 12,
      paddingVertical: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surfaceSecondary,
    },
    currencyCodeText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    currencySymText: {
      fontSize: 13,
      color: colors.textMuted,
    },
    amountInputWrap: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.inputBackground,
      height: 46,
    },
    currencyPrefix: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.textMuted,
      marginRight: 6,
    },
    amountInput: {
      flex: 1,
      fontSize: 17,
      fontWeight: '700',
      color: colors.textPrimary,
      fontVariant: ['tabular-nums'],
    },
    periodGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    periodCard: {
      width: '48.6%',
      padding: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surfaceSecondary,
    },
    periodCardActive: {
      borderColor: colors.primary,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.16)' : '#ECFDF5',
    },
    periodTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    periodTitleActive: {
      color: colors.primary,
    },
    periodDesc: {
      fontSize: 11,
      color: colors.textMuted,
      marginTop: 2,
    },
    dateSectionBox: {
      marginTop: 10,
      padding: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surfaceSecondary,
      gap: 10,
    },
    dateInputsRow: {
      flexDirection: 'row',
      gap: 10,
    },
    dateLabel: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.textMuted,
      marginBottom: 4,
    },
    dateInputWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      paddingHorizontal: 10,
      height: 38,
    },
    dateInput: {
      flex: 1,
      fontSize: 13,
      fontWeight: '600',
      color: colors.textPrimary,
      fontVariant: ['tabular-nums'],
    },
    quickDaysRow: {
      flexDirection: 'row',
      gap: 8,
    },
    quickDayChip: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 10,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    quickDayText: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    thresholdRow: {
      flexDirection: 'row',
      gap: 10,
    },
    thresholdChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surfaceSecondary,
    },
    thresholdChipActive: {
      borderColor: colors.primary,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.16)' : '#ECFDF5',
    },
    thresholdText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    thresholdTextActive: {
      color: colors.primary,
      fontWeight: '700',
    },
    catHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 18,
      marginBottom: 8,
    },
    unallocatedPillText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.primary,
    },
    allocRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 8,
      gap: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    allocLeft: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    allocName: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.textPrimary,
      flex: 1,
    },
    allocInputWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      backgroundColor: colors.inputBackground,
      paddingHorizontal: 8,
      width: 110,
      height: 36,
    },
    currencyPrefixSmall: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textMuted,
      marginRight: 3,
    },
    allocInput: {
      flex: 1,
      fontSize: 14,
      fontWeight: '700',
      color: colors.textPrimary,
      textAlign: 'right',
      fontVariant: ['tabular-nums'],
    },
    removeAllocBtn: {
      padding: 6,
    },
    addCatBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      marginTop: 10,
      paddingVertical: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: colors.primary,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.08)' : '#F0FDF4',
    },
    addCatText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.primary,
    },
    catChipsWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginTop: 10,
    },
    catChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surfaceSecondary,
    },
    catChipText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.textPrimary,
    },
    saveBtn: {
      backgroundColor: colors.primary,
      borderRadius: 14,
      paddingVertical: 14,
      alignItems: 'center',
      marginTop: 8,
    },
    saveBtnDisabled: {
      opacity: 0.55,
    },
    saveBtnText: {
      fontSize: 15,
      fontWeight: '700',
      color: '#FFFFFF',
    },
  });
