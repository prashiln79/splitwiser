import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Check, Tag, X } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import {
  CUSTOM_CATEGORY_COLOR_OPTIONS,
  CUSTOM_CATEGORY_ICON_OPTIONS,
  MainCategoryId,
} from '../../services/categoryDetector';
import { CategoryIcon, ICON_KEY_MAP } from '../common/CategoryIcon';
import { useAppTheme, ThemeColors } from '../../theme';

export const REPORTING_GROUP_OPTIONS: { id: MainCategoryId; label: string }[] = [
  { id: 'General', label: 'Other' },
  { id: 'Food', label: 'Food' },
  { id: 'Travel', label: 'Travel' },
  { id: 'Transport', label: 'Transport' },
  { id: 'Entertainment', label: 'Activities' },
  { id: 'Shopping', label: 'Shopping' },
  { id: 'Services', label: 'Services' },
  { id: 'Utilities', label: 'Bills' },
];

export interface CustomCategoryFormSubmitValues {
  label: string;
  iconKey: string;
  color: string;
  bgColor: string;
  canonicalReportingGroup: MainCategoryId;
}

interface CustomCategoryFormProps {
  title: string;
  submitLabel: string;
  initialValues?: {
    label?: string;
    iconKey?: string;
    color?: string;
    canonicalReportingGroup?: MainCategoryId;
  };
  autoFocus?: boolean;
  onCancel: () => void;
  onSubmit: (values: CustomCategoryFormSubmitValues) => Promise<void> | void;
}

export const CustomCategoryForm: React.FC<CustomCategoryFormProps> = ({
  title,
  submitLabel,
  initialValues,
  autoFocus = false,
  onCancel,
  onSubmit,
}) => {
  const { colors, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);

  const [label, setLabel] = useState(initialValues?.label ?? '');
  const [iconKey, setIconKey] = useState(initialValues?.iconKey || 'Tag');
  const [colorIdx, setColorIdx] = useState(() => {
    if (!initialValues?.color) return 0;
    const idx = CUSTOM_CATEGORY_COLOR_OPTIONS.findIndex((o) => o.color === initialValues.color);
    return idx >= 0 ? idx : 0;
  });
  const [reportingGroup, setReportingGroup] = useState<MainCategoryId>(
    initialValues?.canonicalReportingGroup || 'General'
  );
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    setLabel(initialValues?.label ?? '');
    setIconKey(initialValues?.iconKey || 'Tag');
    const idx = initialValues?.color
      ? CUSTOM_CATEGORY_COLOR_OPTIONS.findIndex((o) => o.color === initialValues.color)
      : 0;
    setColorIdx(idx >= 0 ? idx : 0);
    setReportingGroup(initialValues?.canonicalReportingGroup || 'General');
    setFormError('');
  }, [
    initialValues?.label,
    initialValues?.iconKey,
    initialValues?.color,
    initialValues?.canonicalReportingGroup,
  ]);

  const activeColor = CUSTOM_CATEGORY_COLOR_OPTIONS[colorIdx] || CUSTOM_CATEGORY_COLOR_OPTIONS[0];

  const handleSave = async () => {
    if (isSubmitting) return;
    const trimmed = label.trim();
    if (!trimmed) {
      setFormError('Custom category name cannot be empty.');
      return;
    }
    setIsSubmitting(true);
    setFormError('');
    try {
      await onSubmit({
        label: trimmed,
        iconKey,
        color: activeColor.color,
        bgColor: activeColor.bgColor,
        canonicalReportingGroup: reportingGroup,
      });
      if (Platform.OS !== 'web') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }
    } catch (e: any) {
      setFormError(e?.message || 'Could not save custom category.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <View style={styles.customFormCard}>
      <View style={styles.customFormHeader}>
        <Text style={styles.customFormTitle}>{title}</Text>
        <TouchableOpacity
          onPress={onCancel}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel="Cancel custom category"
        >
          <X size={16} color={colors.textMuted} />
        </TouchableOpacity>
      </View>

      <View style={styles.previewInputRow}>
        <CategoryIcon
          category={iconKey}
          iconKey={iconKey}
          color={activeColor.color}
          bgColor={activeColor.bgColor}
          size={42}
        />
        <TextInput
          style={styles.customInput}
          placeholder="e.g. Water Sports, Repairs, Client Lunch"
          placeholderTextColor={colors.textMuted}
          value={label}
          onChangeText={(txt) => {
            setLabel(txt);
            if (formError) setFormError('');
          }}
          maxLength={40}
          autoFocus={autoFocus}
          returnKeyType="done"
          accessibilityLabel="Custom category name"
        />
      </View>

      {formError ? <Text style={styles.errorText}>{formError}</Text> : null}

      <Text style={styles.miniLabel}>Icon</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={{ marginBottom: 10 }}
      >
        {CUSTOM_CATEGORY_ICON_OPTIONS.map((opt) => {
          const IconComp = ICON_KEY_MAP[opt.key] || Tag;
          const active = iconKey === opt.key;
          return (
            <TouchableOpacity
              key={opt.key}
              style={[
                styles.iconPickBtn,
                active && { borderColor: activeColor.color, backgroundColor: activeColor.bgColor },
              ]}
              onPress={() => setIconKey(opt.key)}
              accessibilityRole="button"
              accessibilityLabel={`Icon: ${opt.label}`}
            >
              <IconComp
                size={18}
                color={active ? activeColor.color : colors.textSecondary}
                strokeWidth={2}
              />
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <Text style={styles.miniLabel}>Color</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={{ marginBottom: 10 }}
      >
        {CUSTOM_CATEGORY_COLOR_OPTIONS.map((opt, idx) => {
          const active = idx === colorIdx;
          return (
            <TouchableOpacity
              key={opt.color}
              style={[
                styles.colorSwatch,
                { backgroundColor: opt.color },
                active && styles.colorSwatchActive,
              ]}
              onPress={() => setColorIdx(idx)}
              accessibilityRole="button"
              accessibilityLabel={`Color option ${idx + 1}`}
            >
              {active && <Check size={14} color="#FFFFFF" strokeWidth={3} />}
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <Text style={styles.miniLabel}>Reports under in Cross-Group Stats</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={{ marginBottom: 12 }}
      >
        {REPORTING_GROUP_OPTIONS.map((rg) => {
          const selected = reportingGroup === rg.id;
          return (
            <TouchableOpacity
              key={rg.id}
              style={[styles.repPill, selected && styles.repPillSelected]}
              onPress={() => setReportingGroup(rg.id)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
            >
              <Text style={[styles.repPillText, selected && styles.repPillTextSelected]}>
                {rg.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <TouchableOpacity
        style={[styles.saveCustomBtn, (!label.trim() || isSubmitting) && styles.saveCustomBtnDisabled]}
        onPress={handleSave}
        disabled={isSubmitting}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={submitLabel}
      >
        {isSubmitting ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <Text style={styles.saveCustomBtnText}>{submitLabel}</Text>
        )}
      </TouchableOpacity>
    </View>
  );
};

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    customFormCard: {
      backgroundColor: isDark ? colors.surfaceSecondary : '#F8FAFC',
      borderRadius: 14,
      padding: 14,
      marginBottom: 14,
      borderWidth: 1,
      borderColor: colors.border,
    },
    customFormHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 10,
    },
    customFormTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    previewInputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginBottom: 10,
    },
    customInput: {
      flex: 1,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 9,
      fontSize: 14,
      color: colors.textPrimary,
    },
    errorText: {
      fontSize: 12,
      color: '#EF4444',
      marginBottom: 8,
      fontWeight: '600',
    },
    miniLabel: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.textMuted,
      marginBottom: 6,
    },
    iconPickBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 8,
      borderWidth: 1.5,
      borderColor: colors.border,
      backgroundColor: colors.card,
    },
    colorSwatch: {
      width: 28,
      height: 28,
      borderRadius: 14,
      marginRight: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    colorSwatchActive: {
      borderWidth: 2,
      borderColor: '#FFFFFF',
    },
    repPill: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      marginRight: 8,
      backgroundColor: colors.card,
    },
    repPillSelected: {
      borderColor: colors.primary,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.18)' : '#ECFDF5',
    },
    repPillText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    repPillTextSelected: {
      color: colors.primary,
    },
    saveCustomBtn: {
      backgroundColor: colors.primary,
      borderRadius: 10,
      paddingVertical: 11,
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 40,
    },
    saveCustomBtnDisabled: {
      opacity: 0.72,
    },
    saveCustomBtnText: {
      color: '#FFFFFF',
      fontSize: 13,
      fontWeight: '700',
    },
  });
