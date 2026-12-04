import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronUp,
  Edit3,
  Plus,
  RotateCcw,
  Shield,
  Trash2,
  X,
} from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Expense,
  GroupCategoryProfile,
  GroupCustomCategory,
  GroupType,
} from '../../types';
import {
  MainCategoryId,
  addCustomCategoryToProfile,
  archiveCategoryInProfile,
  buildDefaultCategoryProfileForGroupType,
  deleteCustomCategoryFromProfile,
  reorderCategoriesInProfile,
  resolveEffectiveGroupCategoryProfile,
  resolveGroupExpenseCategory,
  toggleCategoryInProfile,
  updateCustomCategoryInProfile,
} from '../../services/categoryDetector';
import { CategoryIcon } from '../common/CategoryIcon';
import {
  CustomCategoryForm,
  CustomCategoryFormSubmitValues,
} from '../expense/CustomCategoryForm';
import { useAppTheme, ThemeColors } from '../../theme';

interface GroupCategoriesModalProps {
  visible: boolean;
  groupId: string;
  groupType?: GroupType;
  groupName?: string;
  profile?: GroupCategoryProfile;
  expenses?: Expense[];
  canEdit: boolean;
  currentUserId?: string;
  onClose: () => void;
  onSaveProfile: (nextProfile: GroupCategoryProfile) => Promise<void>;
}

export const GroupCategoriesModal: React.FC<GroupCategoriesModalProps> = ({
  visible,
  groupId,
  groupType = 'other',
  groupName = 'Group',
  profile,
  expenses = [],
  canEdit,
  currentUserId,
  onClose,
  onSaveProfile,
}) => {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);

  const bottomPadding = useMemo(() => {
    const bottomInset = Math.max(insets.bottom, Platform.OS === 'android' ? 24 : 16);
    return bottomInset + 16;
  }, [insets.bottom]);

  const [draftProfile, setDraftProfile] = useState<GroupCategoryProfile>(() =>
    profile || buildDefaultCategoryProfileForGroupType(groupType)
  );
  const [saving, setSaving] = useState(false);

  // Add / Edit Custom Category form state
  const [customFormOpen, setCustomFormOpen] = useState(false);
  const [editingCustomCategory, setEditingCustomCategory] = useState<GroupCustomCategory | null>(null);
  const [showOtherAvailable, setShowOtherAvailable] = useState(false);

  useEffect(() => {
    if (visible) {
      setDraftProfile(
        profile
          ? {
              ...buildDefaultCategoryProfileForGroupType(profile.templateGroupType || groupType),
              ...profile,
            }
          : buildDefaultCategoryProfileForGroupType(groupType)
      );
      setCustomFormOpen(false);
      setEditingCustomCategory(null);
    }
  }, [visible, profile, groupType]);

  const effective = useMemo(
    () =>
      resolveEffectiveGroupCategoryProfile({
        id: groupId,
        type: groupType,
        settings: { categoryProfile: draftProfile },
      }),
    [groupId, groupType, draftProfile]
  );

  // Historical usage counts per category ID inside this group
  const usageByCategoryId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const exp of expenses) {
      if (exp.isDeleted) continue;
      const res = resolveGroupExpenseCategory(exp, {
        id: groupId,
        type: groupType,
        settings: { categoryProfile: draftProfile },
      });
      counts.set(res.categoryId, (counts.get(res.categoryId) || 0) + 1);
    }
    return counts;
  }, [expenses, groupId, groupType, draftProfile]);

  const triggerHaptic = () => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  };

  const handleOpenAddCustom = () => {
    if (!canEdit) return;
    triggerHaptic();
    setEditingCustomCategory(null);
    setCustomFormOpen(true);
  };

  const handleOpenEditCustom = (catId: string) => {
    if (!canEdit) return;
    const found = effective.customCategories.find((c) => c.id === catId);
    if (!found) return;
    triggerHaptic();
    setEditingCustomCategory(found);
    setCustomFormOpen(true);
  };

  const handleSaveCustomCategory = (values: CustomCategoryFormSubmitValues) => {
    if (editingCustomCategory) {
      const next = updateCustomCategoryInProfile(
        draftProfile,
        groupType,
        editingCustomCategory.id,
        values
      );
      setDraftProfile(next);
    } else {
      const { profile: next } = addCustomCategoryToProfile(
        draftProfile,
        groupId || 'draft',
        groupType,
        {
          ...values,
          createdBy: currentUserId,
        }
      );
      setDraftProfile(next);
    }
    triggerHaptic();
    setCustomFormOpen(false);
    setEditingCustomCategory(null);
  };

  const handleMove = (categoryId: string, direction: 'up' | 'down') => {
    if (!canEdit) return;
    const ids = effective.enabledItems.map((i) => i.id);
    const idx = ids.indexOf(categoryId);
    if (idx < 0) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= ids.length) return;
    triggerHaptic();
    const swapped = [...ids];
    [swapped[idx], swapped[targetIdx]] = [swapped[targetIdx], swapped[idx]];
    setDraftProfile((prev) => reorderCategoriesInProfile(prev, groupType, swapped));
  };

  const handleToggle = (categoryId: string, enabled: boolean) => {
    if (!canEdit) return;
    if (!enabled && effective.enabledItems.length <= 1) {
      Alert.alert('Minimum Required', 'At least one category must remain enabled for the group.');
      return;
    }
    triggerHaptic();
    setDraftProfile((prev) => toggleCategoryInProfile(prev, groupType, categoryId, enabled));
  };

  const handleArchiveToggle = (categoryId: string, archived: boolean) => {
    if (!canEdit) return;
    if (archived && effective.enabledItems.length <= 1) {
      Alert.alert('Minimum Required', 'At least one category must remain enabled for the group.');
      return;
    }
    triggerHaptic();
    setDraftProfile((prev) => archiveCategoryInProfile(prev, groupType, categoryId, archived));
  };

  const handleDeleteCustom = (categoryId: string, label: string) => {
    if (!canEdit) return;
    const usageCount = usageByCategoryId.get(categoryId) || 0;
    const doRemove = () => {
      const res = deleteCustomCategoryFromProfile(draftProfile, groupType, categoryId, usageCount > 0);
      setDraftProfile(res.profile);
      if (res.action === 'archived') {
        Alert.alert(
          'Archived to Preserve History',
          `"${label}" is used in ${usageCount} historical expense${usageCount === 1 ? '' : 's'}, so it was archived instead of deleted.`
        );
      }
    };

    if (usageCount > 0) {
      doRemove();
    } else {
      Alert.alert(
        'Remove Custom Category',
        `Remove "${label}" from ${groupName}?`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Remove', style: 'destructive', onPress: doRemove },
        ]
      );
    }
  };

  const handleResetTemplate = () => {
    if (!canEdit) return;
    Alert.alert(
      'Reset to Default Template',
      `Restore the default "${effective.template.title}" categories for future expenses? Historical expenses and your custom categories remain untouched.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          onPress: () => {
            triggerHaptic();
            setDraftProfile((prev) =>
              buildDefaultCategoryProfileForGroupType(groupType, prev.customCategories || [])
            );
          },
        },
      ]
    );
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveProfile({
        ...draftProfile,
        updatedAt: Date.now(),
      });
      onClose();
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Failed to save category settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: bottomPadding }]}>
          <View style={styles.handle} />

          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Group Categories</Text>
              <Text style={styles.subtitle}>
                {effective.template.title} template · {effective.enabledItems.length} active
              </Text>
            </View>
            {canEdit && (
              <TouchableOpacity
                style={styles.resetBtn}
                onPress={handleResetTemplate}
                activeOpacity={0.7}
                accessibilityLabel="Reset categories to template defaults"
              >
                <RotateCcw size={14} color={colors.textSecondary} />
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
              <X size={20} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>

          {!canEdit && (
            <View style={styles.permissionNotice}>
              <Shield size={15} color="#B45309" />
              <Text style={styles.permissionNoticeText}>
                Only group admins can modify categories (read-only view).
              </Text>
            </View>
          )}

          <ScrollView showsVerticalScrollIndicator={false} style={styles.scroll}>
            {/* Add Custom Category Trigger or Form */}
            {canEdit && !customFormOpen && (
              <TouchableOpacity
                style={styles.addCustomBanner}
                onPress={handleOpenAddCustom}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel="Add custom category"
              >
                <Plus size={16} color={colors.primary} strokeWidth={2.4} />
                <Text style={styles.addCustomBannerText}>
                  Add Custom Category for {groupName}
                </Text>
              </TouchableOpacity>
            )}

            {canEdit && customFormOpen && (
              <CustomCategoryForm
                title={
                  editingCustomCategory ? 'Edit Custom Category' : `New ${groupName} Category`
                }
                submitLabel={editingCustomCategory ? 'Update Category' : 'Add to Group'}
                initialValues={
                  editingCustomCategory
                    ? {
                        label: editingCustomCategory.label,
                        iconKey: editingCustomCategory.iconKey,
                        color: editingCustomCategory.color,
                        canonicalReportingGroup:
                          (editingCustomCategory.canonicalReportingGroup as MainCategoryId) ||
                          'General',
                      }
                    : undefined
                }
                onCancel={() => {
                  setCustomFormOpen(false);
                  setEditingCustomCategory(null);
                }}
                onSubmit={handleSaveCustomCategory}
              />
            )}

            {/* Enabled Categories */}
            <Text style={styles.sectionLabel}>Enabled Categories (Order Shown First)</Text>
            {effective.enabledItems.map((item, idx) => {
              const histCount = usageByCategoryId.get(item.id) || 0;
              return (
                <View key={item.id} style={styles.catRow}>
                  <CategoryIcon
                    category={item.id}
                    iconKey={item.iconKey}
                    color={item.color}
                    bgColor={item.bgColor}
                    size={36}
                  />
                  <View style={styles.catInfoCol}>
                    <View style={styles.catTitleRow}>
                      <Text style={styles.catTitle} numberOfLines={1}>
                        {item.label}
                      </Text>
                      {item.isCustom && (
                        <View style={styles.customBadge}>
                          <Text style={styles.customBadgeText}>Custom</Text>
                        </View>
                      )}
                    </View>
                    {item.subcategories.length > 0 ? (
                      <Text style={styles.catSubtext} numberOfLines={1}>
                        {item.subcategories.map((s) => s.label).join(' · ')}
                      </Text>
                    ) : histCount > 0 ? (
                      <Text style={styles.catSubtext}>
                        {histCount} {histCount === 1 ? 'expense' : 'expenses'} recorded
                      </Text>
                    ) : null}
                  </View>

                  {canEdit && (
                    <View style={styles.catActions}>
                      <TouchableOpacity
                        style={[styles.iconSmallBtn, idx === 0 && { opacity: 0.35 }]}
                        disabled={idx === 0}
                        onPress={() => handleMove(item.id, 'up')}
                        accessibilityLabel={`Move ${item.label} up`}
                      >
                        <ChevronUp size={16} color={colors.textSecondary} />
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          styles.iconSmallBtn,
                          idx === effective.enabledItems.length - 1 && { opacity: 0.35 },
                        ]}
                        disabled={idx === effective.enabledItems.length - 1}
                        onPress={() => handleMove(item.id, 'down')}
                        accessibilityLabel={`Move ${item.label} down`}
                      >
                        <ChevronDown size={16} color={colors.textSecondary} />
                      </TouchableOpacity>
                      {item.isCustom && (
                        <TouchableOpacity
                          style={styles.iconSmallBtn}
                          onPress={() => handleOpenEditCustom(item.id)}
                          accessibilityLabel={`Edit ${item.label}`}
                        >
                          <Edit3 size={14} color={colors.textSecondary} />
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        style={styles.iconSmallBtn}
                        onPress={() => handleArchiveToggle(item.id, true)}
                        accessibilityLabel={`Archive ${item.label}`}
                      >
                        <Archive size={14} color={colors.textMuted} />
                      </TouchableOpacity>
                      <Switch
                        value={item.isEnabled}
                        onValueChange={(v) => handleToggle(item.id, v)}
                        trackColor={{ false: '#D1D5DB', true: '#059669' }}
                        thumbColor="#FFFFFF"
                      />
                    </View>
                  )}
                </View>
              );
            })}

            {/* Disabled / Other Canonical Library Categories */}
            {effective.otherCanonicalItems.length > 0 && (
              <View style={{ marginTop: 14 }}>
                <TouchableOpacity
                  style={styles.collapseToggle}
                  onPress={() => setShowOtherAvailable((p) => !p)}
                  activeOpacity={0.7}
                >
                  <Text style={styles.sectionLabel}>
                    Other Library Categories ({effective.otherCanonicalItems.length})
                  </Text>
                  {showOtherAvailable ? (
                    <ChevronUp size={16} color={colors.textMuted} />
                  ) : (
                    <ChevronDown size={16} color={colors.textMuted} />
                  )}
                </TouchableOpacity>

                {showOtherAvailable &&
                  effective.otherCanonicalItems.map((item) => {
                    const histCount = usageByCategoryId.get(item.id) || 0;
                    return (
                      <View key={item.id} style={styles.catRow}>
                        <CategoryIcon
                          category={item.id}
                          iconKey={item.iconKey}
                          color={item.color}
                          bgColor={item.bgColor}
                          size={34}
                        />
                        <View style={styles.catInfoCol}>
                          <Text style={styles.catTitle} numberOfLines={1}>
                            {item.label}
                          </Text>
                          {histCount > 0 && (
                            <Text style={styles.catSubtext}>
                              {histCount} historical {histCount === 1 ? 'expense' : 'expenses'} preserved
                            </Text>
                          )}
                        </View>
                        {canEdit && (
                          <Switch
                            value={false}
                            onValueChange={(v) => handleToggle(item.id, v)}
                            trackColor={{ false: '#D1D5DB', true: '#059669' }}
                            thumbColor="#FFFFFF"
                          />
                        )}
                      </View>
                    );
                  })}
              </View>
            )}

            {/* Archived Categories */}
            {effective.archivedItems.length > 0 && (
              <View style={{ marginTop: 14 }}>
                <Text style={styles.sectionLabel}>
                  Archived Categories ({effective.archivedItems.length})
                </Text>
                <Text style={styles.archivedHint}>
                  Hidden from new expense pickers while preserving all past expenses in charts & history.
                </Text>
                {effective.archivedItems.map((item) => {
                  const histCount = usageByCategoryId.get(item.id) || 0;
                  return (
                    <View key={item.id} style={[styles.catRow, { opacity: 0.78 }]}>
                      <CategoryIcon
                        category={item.id}
                        iconKey={item.iconKey}
                        color={item.color}
                        bgColor={item.bgColor}
                        size={34}
                      />
                      <View style={styles.catInfoCol}>
                        <Text style={styles.catTitle} numberOfLines={1}>
                          {item.label}
                        </Text>
                        <Text style={styles.catSubtext}>
                          Archived · {histCount} historical {histCount === 1 ? 'expense' : 'expenses'}
                        </Text>
                      </View>
                      {canEdit && (
                        <View style={styles.catActions}>
                          <TouchableOpacity
                            style={styles.iconSmallBtn}
                            onPress={() => handleArchiveToggle(item.id, false)}
                            accessibilityLabel={`Restore ${item.label}`}
                          >
                            <ArchiveRestore size={16} color={colors.primary} />
                          </TouchableOpacity>
                          {item.isCustom && histCount === 0 && (
                            <TouchableOpacity
                              style={styles.iconSmallBtn}
                              onPress={() => handleDeleteCustom(item.id, item.label)}
                              accessibilityLabel={`Delete ${item.label}`}
                            >
                              <Trash2 size={15} color="#EF4444" />
                            </TouchableOpacity>
                          )}
                        </View>
                      )}
                    </View>
                  );
                })}
              </View>
            )}

            <View style={{ height: 16 }} />
          </ScrollView>

          {canEdit && (
            <TouchableOpacity
              style={[styles.saveBtn, saving && { opacity: 0.6 }]}
              onPress={handleSave}
              disabled={saving}
              activeOpacity={0.85}
            >
              <Text style={styles.saveBtnText}>{saving ? 'Saving...' : 'Save Category Settings'}</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </Modal>
  );
};

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.48)',
      justifyContent: 'flex-end',
    },
    sheet: {
      backgroundColor: colors.card,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingTop: 10,
      paddingHorizontal: 18,
      maxHeight: '88%',
    },
    handle: {
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.border,
      alignSelf: 'center',
      marginBottom: 12,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: 12,
      gap: 8,
    },
    title: {
      fontSize: 18,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    subtitle: {
      fontSize: 12,
      color: colors.textMuted,
      marginTop: 2,
    },
    resetBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: isDark ? colors.surface : '#F3F4F6',
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: isDark ? colors.surface : '#F3F4F6',
      alignItems: 'center',
      justifyContent: 'center',
    },
    permissionNotice: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDark ? 'rgba(217, 119, 6, 0.16)' : '#FEF3C7',
      padding: 10,
      borderRadius: 10,
      marginBottom: 10,
      gap: 8,
    },
    permissionNoticeText: {
      flex: 1,
      fontSize: 12,
      color: isDark ? '#FCD34D' : '#92400E',
      fontWeight: '500',
    },
    scroll: {
      flexGrow: 0,
    },
    addCustomBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingVertical: 11,
      borderRadius: 12,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: colors.primary,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.12)' : '#ECFDF5',
      marginBottom: 14,
    },
    addCustomBannerText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.primary,
    },
    sectionLabel: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.textMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.6,
      marginBottom: 8,
    },
    archivedHint: {
      fontSize: 11,
      color: colors.textMuted,
      marginBottom: 8,
    },
    collapseToggle: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 4,
    },
    catRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 9,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
      gap: 10,
    },
    catInfoCol: {
      flex: 1,
      minWidth: 0,
    },
    catTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    catTitle: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.textPrimary,
      flexShrink: 1,
    },
    customBadge: {
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: isDark ? 'rgba(8, 145, 178, 0.22)' : '#CFFAFE',
    },
    customBadgeText: {
      fontSize: 10,
      fontWeight: '700',
      color: '#0891B2',
    },
    catSubtext: {
      fontSize: 11,
      color: colors.textMuted,
      marginTop: 2,
    },
    catActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    iconSmallBtn: {
      padding: 5,
      borderRadius: 6,
    },
    saveBtn: {
      marginTop: 10,
      backgroundColor: colors.primary,
      borderRadius: 12,
      paddingVertical: 13,
      alignItems: 'center',
    },
    saveBtnText: {
      color: '#FFFFFF',
      fontSize: 15,
      fontWeight: '700',
    },
  });
