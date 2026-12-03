import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Image,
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
  ArrowLeft,
  Camera,
  Gem,
  ImagePlus,
  Pencil,
  SendHorizontal,
  Share2,
  Trash2,
  X,
} from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme, ThemeColors } from '../../theme';
import { Expense, Group } from '../../types';
import { formatCurrency } from '../../utils/currency';
import { parseExpensePayers } from '../../utils/balanceCalculator';
import { shareService } from '../../services/shareService';
import { deleteExpenseLocal } from '../../repositories/expenseRepository';
import {
  addExpenseCommentLocal,
  getExpenseCommentsLocal,
} from '../../repositories/commentRepository';
import { detectCategory, CategoryIcon } from '../common/CategoryIcon';
import { MemberAvatar } from '../common/MemberAvatar';
import { ConfirmationDialog } from '../common/ConfirmationDialog';

interface CommentViewItem {
  id: string;
  author: string;
  text: string;
  time: string;
}

interface ExpenseDetailModalProps {
  expense: Expense | null;
  group: Group | null;
  groupId: string;
  expenses: Expense[];
  currentUserId: string;
  currentUserName: string;
  groupCurrency: string;
  getMemberName: (uid: string) => string;
  memberPhotoMap: Map<string, string | undefined>;
  onClose: () => void;
  onEdit: (expense: Expense) => void;
  onDeleted: () => Promise<void> | void;
  onViewCharts: () => void;
}

export const ExpenseDetailModal: React.FC<ExpenseDetailModalProps> = React.memo(
  ({
    expense,
    group,
    groupId,
    expenses,
    currentUserId,
    currentUserName,
    groupCurrency,
    getMemberName,
    memberPhotoMap,
    onClose,
    onEdit,
    onDeleted,
    onViewCharts,
  }) => {
    const { colors, isDark } = useAppTheme();
    const insets = useSafeAreaInsets();
    const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);

    const [commentText, setCommentText] = useState('');
    const [expenseComments, setExpenseComments] = useState<
      Record<string, CommentViewItem[]>
    >({});
    const [isDeletingExpense, setIsDeletingExpense] = useState(false);
    const [confirmDeleteVisible, setConfirmDeleteVisible] = useState(false);
    const [viewReceiptVisible, setViewReceiptVisible] = useState(false);

    const formatAmount = useCallback(
      (amt: number, curr?: string) => formatCurrency(amt, curr || groupCurrency),
      [groupCurrency]
    );

    const receiptUri = useMemo(() => {
      if (!expense?.tags) return null;
      const tag = expense.tags.find((t) => t.startsWith('receipt:'));
      return tag ? tag.replace(/^receipt:/, '') : null;
    }, [expense]);

    // Defer local SQLite comments read until modal slide transition starts
    useEffect(() => {
      if (!expense?.id) return;
      let cancelled = false;
      const targetId = expense.id;
      const rafId = requestAnimationFrame(() => {
        if (cancelled) return;
        getExpenseCommentsLocal(targetId)
          .then((comments) => {
            if (cancelled) return;
            setExpenseComments((prev) => ({
              ...prev,
              [targetId]: comments.map((c) => ({
                id: c.id,
                author: c.userName,
                text: c.text,
                time: c.createdAt.toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                }),
              })),
            }));
          })
          .catch((err) =>
            console.warn('[ExpenseDetailModal] load comments failed:', err)
          );
      });
      return () => {
        cancelled = true;
        cancelAnimationFrame(rafId);
      };
    }, [expense?.id]);

    // Reset sub-modals and draft comment when switching or closing expense
    useEffect(() => {
      setViewReceiptVisible(false);
      setConfirmDeleteVisible(false);
      setCommentText('');
    }, [expense?.id]);

    // Pre-filter dates inside the 3-month window before calling category detection
    const categoryTrends = useMemo(() => {
      if (!expense) return { categoryName: 'General', data: [] };
      const cat = detectCategory(expense.description, expense.tags);

      const expDate = new Date(expense.createdAt);
      const windowStartMs = new Date(
        expDate.getFullYear(),
        expDate.getMonth() - 2,
        1
      ).getTime();
      const windowEndMs = new Date(
        expDate.getFullYear(),
        expDate.getMonth() + 1,
        1
      ).getTime();

      const months: {
        monthLabel: string;
        year: number;
        monthIdx: number;
        total: number;
      }[] = [];

      for (let i = 2; i >= 0; i--) {
        const d = new Date(expDate.getFullYear(), expDate.getMonth() - i, 1);
        months.push({
          monthLabel: d.toLocaleDateString('en-US', { month: 'short' }),
          year: d.getFullYear(),
          monthIdx: d.getMonth(),
          total: 0,
        });
      }

      for (let i = 0; i < expenses.length; i++) {
        const e = expenses[i];
        if (e.isDeleted) continue;
        const ts =
          e.createdAt instanceof Date
            ? e.createdAt.getTime()
            : new Date(e.createdAt).getTime();
        if (ts < windowStartMs || ts >= windowEndMs) continue;
        const eCat = detectCategory(e.description, e.tags);
        if (eCat === cat) {
          const d = new Date(ts);
          const yr = d.getFullYear();
          const mo = d.getMonth();
          for (let j = 0; j < months.length; j++) {
            if (months[j].monthIdx === mo && months[j].year === yr) {
              months[j].total += e.amount || 0;
              break;
            }
          }
        }
      }

      const maxSpend = Math.max(...months.map((m) => m.total), 1);

      return {
        categoryName: cat,
        data: months.map((m) => ({
          ...m,
          percentage: Math.max(0, Math.min(100, (m.total / maxSpend) * 100)),
        })),
      };
    }, [expense, expenses]);

    const handleAddComment = useCallback(async () => {
      if (!commentText.trim() || !expense) return;
      const author = currentUserName || 'You';
      const trimmed = commentText.trim();
      try {
        const saved = await addExpenseCommentLocal(
          expense.id,
          currentUserId || 'guest',
          author,
          trimmed
        );
        const newComment: CommentViewItem = {
          id: saved.id,
          author: saved.userName,
          text: saved.text,
          time: saved.createdAt.toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
        };
        setExpenseComments((prev) => ({
          ...prev,
          [expense.id]: [...(prev[expense.id] || []), newComment],
        }));
        setCommentText('');
        if (Platform.OS !== 'web') {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        }
      } catch (err) {
        console.warn('[ExpenseDetailModal] save comment failed:', err);
      }
    }, [commentText, expense, currentUserId, currentUserName]);

    const handleShareExpense = useCallback(async () => {
      if (!expense || !group) return;
      if (Platform.OS !== 'web') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }
      const selectedPayers = parseExpensePayers(expense);
      const payerName =
        selectedPayers.length > 1
          ? selectedPayers
              .map(
                (p) =>
                  `${p.userId === currentUserId ? 'You' : getMemberName(p.userId)} (${formatAmount(
                    p.amount,
                    expense.currency
                  )})`
              )
              .join(', ')
          : (selectedPayers[0]?.userId || expense.createdBy) === currentUserId
          ? 'You'
          : getMemberName(selectedPayers[0]?.userId || expense.createdBy);

      const message = shareService.buildExpenseShareMessage({
        groupName: group.name,
        description: expense.description,
        amount: expense.amount,
        currency: expense.currency,
        paidByName: payerName,
        date: expense.createdAt,
        splitCount: expense.splits?.length || 1,
      });

      await shareService.shareWithOptions({
        message,
        title: `Expense: ${expense.description}`,
        dialogTitle: 'Share Expense Details',
      });
    }, [expense, group, currentUserId, getMemberName, formatAmount]);

    const handleDeleteExpense = useCallback(async () => {
      if (!expense) return;
      setIsDeletingExpense(true);
      try {
        await deleteExpenseLocal(groupId, expense.id);
        await onDeleted();
        if (Platform.OS !== 'web') {
          Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success
          ).catch(() => {});
        }
        setConfirmDeleteVisible(false);
        onClose();
      } catch (e: any) {
        Alert.alert('Error', e.message || 'Failed to delete expense.');
      } finally {
        setIsDeletingExpense(false);
      }
    }, [expense, groupId, onDeleted, onClose]);

    if (!expense) return null;

    const detailPayers = parseExpensePayers(expense);
    const creatorId = expense.createdBy || detailPayers[0]?.userId || '';
    const commentsForExpense = expenseComments[expense.id];

    return (
      <>
        <Modal
          visible={!!expense}
          animationType="slide"
          presentationStyle="fullScreen"
          onRequestClose={onClose}
        >
          <KeyboardAvoidingView
            style={{ flex: 1, backgroundColor: colors.background }}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            {/* Top Mint Header Bar */}
            <View
              style={[
                styles.expDetailTopBar,
                {
                  paddingTop: insets.top + 8,
                  backgroundColor: isDark
                    ? colors.surfaceSecondary
                    : '#DCEDE2',
                },
              ]}
            >
              <View style={styles.expDetailNavRow}>
                <TouchableOpacity
                  onPress={onClose}
                  style={styles.expDetailIconBtn}
                  activeOpacity={0.7}
                  accessibilityLabel="Back"
                >
                  <ArrowLeft
                    size={22}
                    color={colors.textPrimary}
                    strokeWidth={2.4}
                  />
                </TouchableOpacity>

                <View style={styles.expDetailRightActions}>
                  <TouchableOpacity
                    onPress={handleShareExpense}
                    style={styles.expDetailIconBtn}
                    activeOpacity={0.7}
                    accessibilityLabel="Share expense"
                  >
                    <Share2
                      size={22}
                      color={colors.textPrimary}
                      strokeWidth={2.2}
                    />
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => {
                      if (receiptUri) {
                        setViewReceiptVisible(true);
                      } else {
                        Alert.alert(
                          'No Receipt Attached',
                          'You can edit this expense to attach a receipt photo.',
                          [
                            { text: 'Cancel', style: 'cancel' },
                            {
                              text: 'Edit Expense',
                              onPress: () => onEdit(expense),
                            },
                          ]
                        );
                      }
                    }}
                    style={styles.expDetailIconBtn}
                    activeOpacity={0.7}
                    accessibilityLabel="Receipt photo"
                  >
                    <ImagePlus
                      size={22}
                      color={colors.textPrimary}
                      strokeWidth={2.2}
                    />
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setConfirmDeleteVisible(true)}
                    style={styles.expDetailIconBtn}
                    activeOpacity={0.7}
                    accessibilityLabel="Delete expense"
                  >
                    <Trash2
                      size={22}
                      color={colors.textPrimary}
                      strokeWidth={2.2}
                    />
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => onEdit(expense)}
                    style={styles.expDetailIconBtn}
                    activeOpacity={0.7}
                    accessibilityLabel="Edit expense"
                  >
                    <Pencil
                      size={22}
                      color={colors.textPrimary}
                      strokeWidth={2.2}
                    />
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.expDetailHeaderIconRow}>
                <CategoryIcon
                  category={expense.subcategoryId || expense.categoryId}
                  description={expense.description}
                  tags={expense.tags}
                  size={46}
                />
              </View>
            </View>

            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={[
                styles.expDetailScrollContent,
                { paddingBottom: Math.max(insets.bottom + 80, 100) },
              ]}
              showsVerticalScrollIndicator={false}
            >
              {/* Title, Amount & Date */}
              <View
                style={[
                  styles.expDetailHeroSection,
                  { backgroundColor: colors.surface },
                ]}
              >
                <Text
                  style={[
                    styles.expDetailTitleText,
                    { color: colors.textPrimary },
                  ]}
                >
                  {expense.description}
                </Text>
                <Text
                  style={[
                    styles.expDetailAmountText,
                    { color: colors.textPrimary },
                  ]}
                >
                  {formatAmount(expense.amount, expense.currency)}
                </Text>
                <Text
                  style={[styles.expDetailAddedDate, { color: colors.textMuted }]}
                >
                  Added by{' '}
                  {creatorId === currentUserId
                    ? 'you'
                    : getMemberName(creatorId)}{' '}
                  on{' '}
                  {new Date(expense.createdAt).toLocaleDateString('en-GB', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  })}
                </Text>
              </View>

              {/* Payer and Tree Splits Breakdown */}
              <View
                style={[
                  styles.expDetailTreeSection,
                  { borderTopColor: colors.border },
                ]}
              >
                {detailPayers.length > 1 ? (
                  detailPayers.map((p) => (
                    <View
                      key={`payer-row-${p.userId}`}
                      style={styles.treePayerRow}
                    >
                      <MemberAvatar
                        name={getMemberName(p.userId)}
                        imageUrl={memberPhotoMap.get(p.userId)}
                        size={42}
                      />
                      <Text
                        style={[
                          styles.treePayerText,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {p.userId === currentUserId
                          ? 'You'
                          : getMemberName(p.userId)}{' '}
                        paid {formatAmount(p.amount, expense.currency)}
                      </Text>
                    </View>
                  ))
                ) : (
                  <View style={styles.treePayerRow}>
                    <MemberAvatar
                      name={getMemberName(
                        detailPayers[0]?.userId || expense.createdBy
                      )}
                      imageUrl={memberPhotoMap.get(
                        detailPayers[0]?.userId || expense.createdBy
                      )}
                      size={42}
                    />
                    <Text
                      style={[
                        styles.treePayerText,
                        { color: colors.textPrimary },
                      ]}
                    >
                      {(detailPayers[0]?.userId || expense.createdBy) ===
                      currentUserId
                        ? 'You'
                        : getMemberName(
                            detailPayers[0]?.userId || expense.createdBy
                          )}{' '}
                      paid {formatAmount(expense.amount, expense.currency)}
                    </Text>
                  </View>
                )}

                <View style={styles.treeBranchesContainer}>
                  {expense.splits.map((s, idx) => {
                    const isMe = s.userId === currentUserId;
                    const memberName = getMemberName(s.userId);
                    const isLast = idx === expense.splits.length - 1;

                    return (
                      <View key={s.userId} style={styles.treeBranchRow}>
                        <View style={styles.treeBranchLines}>
                          <View
                            style={[
                              styles.treeVerticalLine,
                              { backgroundColor: colors.border },
                              isLast && { height: 16 },
                            ]}
                          />
                          <View
                            style={[
                              styles.treeHorizontalLine,
                              { backgroundColor: colors.border },
                            ]}
                          />
                        </View>
                        <Text
                          style={[
                            styles.treeSplitText,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {isMe ? 'You owe' : `${memberName} owes`}{' '}
                          <Text style={{ fontWeight: '600' }}>
                            {formatAmount(s.amount, expense.currency)}
                          </Text>
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>

              {/* Spending Trends Section */}
              <View
                style={[
                  styles.spendingTrendsSection,
                  { borderTopColor: colors.border },
                ]}
              >
                <Text
                  style={[
                    styles.spendingTrendsTitle,
                    { color: colors.textPrimary },
                  ]}
                >
                  Spending trends for {group?.name || 'Group'} ::{' '}
                  {categoryTrends.categoryName}
                </Text>

                <View style={styles.trendsChartCard}>
                  {categoryTrends.data.map((m, idx) => (
                    <View
                      key={`trend-${m.monthLabel}-${idx}`}
                      style={styles.trendMonthRow}
                    >
                      <Text
                        style={[
                          styles.trendMonthLabel,
                          { color: colors.textMuted },
                        ]}
                      >
                        {m.monthLabel}
                      </Text>
                      <View
                        style={[
                          styles.trendAxisLine,
                          { backgroundColor: colors.border },
                        ]}
                      />
                      <View style={styles.trendBarContainer}>
                        <View
                          style={[
                            styles.trendBarFill,
                            isDark && {
                              backgroundColor: colors.surfaceSecondary,
                            },
                            {
                              width: `${Math.min(
                                100,
                                Math.max(m.total > 0 ? 8 : 0, m.percentage)
                              )}%`,
                            },
                          ]}
                        />
                      </View>
                      <Text
                        style={[
                          styles.trendMonthAmount,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {formatAmount(m.total)}
                      </Text>
                    </View>
                  ))}
                </View>

                <TouchableOpacity
                  style={styles.viewMoreChartsBtn}
                  onPress={() => {
                    onClose();
                    onViewCharts();
                  }}
                  activeOpacity={0.85}
                >
                  <Gem
                    size={15}
                    color="#FFFFFF"
                    strokeWidth={2.2}
                    style={{ marginRight: 8 }}
                  />
                  <Text style={styles.viewMoreChartsBtnText}>
                    View more charts
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Comments Display */}
              {commentsForExpense && commentsForExpense.length > 0 && (
                <View
                  style={[
                    styles.commentsListSection,
                    { borderTopColor: colors.border },
                  ]}
                >
                  <Text
                    style={[
                      styles.commentsSectionHeader,
                      { color: colors.textPrimary },
                    ]}
                  >
                    Comments
                  </Text>
                  {commentsForExpense.map((c) => (
                    <View
                      key={c.id}
                      style={[
                        styles.commentItem,
                        {
                          backgroundColor: colors.surfaceSecondary,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <View style={styles.commentHeaderRow}>
                        <Text
                          style={[
                            styles.commentAuthor,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {c.author}
                        </Text>
                        <Text
                          style={[styles.commentTime, { color: colors.textMuted }]}
                        >
                          {c.time}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.commentText,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {c.text}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </ScrollView>

            {/* Bottom Add Comment Bar */}
            <View
              style={[
                styles.bottomCommentBar,
                {
                  backgroundColor: colors.surface,
                  borderTopColor: colors.border,
                  paddingBottom:
                    Math.max(
                      insets.bottom,
                      Platform.OS === 'android' ? 24 : 16
                    ) + 8,
                },
              ]}
            >
              <View
                style={[
                  styles.commentInputWrapper,
                  {
                    backgroundColor: colors.inputBackground,
                    borderColor: colors.border,
                  },
                ]}
              >
                <TextInput
                  style={[styles.commentInput, { color: colors.textPrimary }]}
                  placeholder="Add a comment"
                  placeholderTextColor={colors.textMuted}
                  value={commentText}
                  onChangeText={setCommentText}
                  onSubmitEditing={handleAddComment}
                />
                <TouchableOpacity
                  onPress={handleAddComment}
                  style={styles.commentSendBtn}
                  activeOpacity={0.7}
                  disabled={!commentText.trim()}
                >
                  <SendHorizontal
                    size={20}
                    color={
                      commentText.trim() ? colors.primary : colors.textMuted
                    }
                    strokeWidth={2.2}
                  />
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {receiptUri && (
          <Modal
            visible={viewReceiptVisible}
            transparent
            animationType="fade"
            onRequestClose={() => setViewReceiptVisible(false)}
          >
            <View style={styles.modalBackdrop}>
              <View style={[styles.modalDialog, { maxHeight: '85%' }]}>
                <View style={styles.modalHeaderRow}>
                  <View
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
                  >
                    <Camera size={20} color="#059669" />
                    <Text
                      style={{
                        fontSize: 16,
                        fontWeight: '700',
                        color: colors.textPrimary,
                      }}
                    >
                      Receipt Photo
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => setViewReceiptVisible(false)}
                    style={styles.closeBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Close receipt photo"
                  >
                    <X size={20} color="#6B6B6B" />
                  </TouchableOpacity>
                </View>

                <Image
                  source={{ uri: receiptUri }}
                  style={styles.receiptFullImage}
                  resizeMode="contain"
                />
                <Text style={styles.receiptLocalNotice}>
                  Stored locally on this device only (not uploaded to cloud)
                </Text>
              </View>
            </View>
          </Modal>
        )}

        <ConfirmationDialog
          visible={confirmDeleteVisible}
          onDismiss={() => setConfirmDeleteVisible(false)}
          onConfirm={handleDeleteExpense}
          title="Delete Expense?"
          message="Are you sure you want to delete this expense? Balances will be recalculated."
          confirmLabel="Delete"
          isDestructive
          isLoading={isDeletingExpense}
          icon="trash"
        />
      </>
    );
  }
);

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    modalBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.45)',
      justifyContent: 'center',
      alignItems: 'center',
      padding: 20,
    },
    modalDialog: {
      backgroundColor: colors.surface,
      borderRadius: 24,
      padding: 20,
      width: '100%',
      maxWidth: 420,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.15,
      shadowRadius: 12,
      elevation: 8,
    },
    modalHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 16,
    },
    closeBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
      alignItems: 'center',
      justifyContent: 'center',
    },
    receiptFullImage: {
      width: '100%',
      height: 360,
      borderRadius: 12,
      backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
      marginVertical: 12,
    },
    receiptLocalNotice: {
      fontSize: 11,
      color: '#9CA3AF',
      textAlign: 'center',
    },
    expDetailTopBar: {
      backgroundColor: isDark ? colors.surfaceSecondary : '#DCEDE2',
      paddingHorizontal: 16,
      paddingBottom: 16,
    },
    expDetailNavRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    expDetailIconBtn: {
      width: 38,
      height: 38,
      alignItems: 'center',
      justifyContent: 'center',
    },
    expDetailRightActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    expDetailHeaderIconRow: {
      paddingTop: 12,
      paddingHorizontal: 4,
    },
    expDetailScrollContent: {
      paddingBottom: 24,
    },
    expDetailHeroSection: {
      paddingHorizontal: 20,
      paddingTop: 18,
      paddingBottom: 20,
      backgroundColor: colors.surface,
    },
    expDetailTitleText: {
      fontSize: 26,
      lineHeight: 32,
      fontWeight: '700',
      color: colors.textPrimary,
      letterSpacing: -0.3,
    },
    expDetailAmountText: {
      fontSize: 34,
      lineHeight: 42,
      fontWeight: '700',
      color: colors.textPrimary,
      marginTop: 2,
      marginBottom: 6,
      fontVariant: ['tabular-nums'],
    },
    expDetailAddedDate: {
      fontSize: 13,
      color: colors.textMuted,
      fontWeight: '400',
    },
    expDetailTreeSection: {
      paddingHorizontal: 20,
      paddingVertical: 18,
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    treePayerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    treePayerText: {
      fontSize: 16,
      fontWeight: '600',
      color: colors.textPrimary,
    },
    treeBranchesContainer: {
      marginTop: 4,
    },
    treeBranchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 34,
    },
    treeBranchLines: {
      width: 42,
      height: 34,
      position: 'relative',
      justifyContent: 'center',
    },
    treeVerticalLine: {
      position: 'absolute',
      left: 20,
      top: 0,
      bottom: 0,
      width: 1.5,
      backgroundColor: colors.border,
    },
    treeHorizontalLine: {
      position: 'absolute',
      left: 20,
      top: 16,
      width: 18,
      height: 1.5,
      backgroundColor: colors.border,
    },
    treeSplitText: {
      fontSize: 14,
      color: colors.textSecondary,
    },
    spendingTrendsSection: {
      paddingHorizontal: 20,
      paddingTop: 24,
      paddingBottom: 20,
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    spendingTrendsTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.textPrimary,
      marginBottom: 16,
    },
    trendsChartCard: {
      marginBottom: 8,
    },
    trendMonthRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: 10,
    },
    trendMonthLabel: {
      width: 38,
      fontSize: 13,
      color: colors.textSecondary,
      fontWeight: '500',
    },
    trendAxisLine: {
      width: 1.5,
      height: 24,
      backgroundColor: colors.border,
      marginRight: 10,
    },
    trendBarContainer: {
      flex: 1,
      height: 22,
      justifyContent: 'center',
      marginRight: 12,
    },
    trendBarFill: {
      height: 20,
      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.3)' : '#D1FAE5',
      borderRadius: 4,
    },
    trendMonthAmount: {
      minWidth: 70,
      textAlign: 'right',
      fontSize: 13,
      color: colors.textSecondary,
      fontWeight: '600',
    },
    viewMoreChartsBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: '#6D28D9',
      paddingVertical: 11,
      paddingHorizontal: 22,
      borderRadius: 8,
      alignSelf: 'center',
      marginTop: 20,
      shadowColor: '#6D28D9',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.25,
      shadowRadius: 4,
      elevation: 3,
    },
    viewMoreChartsBtnText: {
      fontSize: 14,
      fontWeight: '700',
      color: '#FFFFFF',
    },
    commentsListSection: {
      paddingHorizontal: 20,
      paddingTop: 16,
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    commentsSectionHeader: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.textPrimary,
      marginBottom: 10,
    },
    commentItem: {
      backgroundColor: isDark ? colors.surfaceSecondary : '#F9FAFB',
      borderRadius: 12,
      padding: 10,
      marginBottom: 8,
      borderWidth: 1,
      borderColor: colors.border,
    },
    commentHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: 3,
    },
    commentAuthor: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    commentTime: {
      fontSize: 10,
      color: colors.textMuted,
    },
    commentText: {
      fontSize: 13,
      color: colors.textSecondary,
    },
    bottomCommentBar: {
      backgroundColor: colors.surface,
      paddingHorizontal: 16,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    commentInputWrapper: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDark ? colors.surfaceSecondary : '#FFFFFF',
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 24,
      paddingHorizontal: 16,
      paddingVertical: Platform.OS === 'ios' ? 8 : 4,
    },
    commentInput: {
      flex: 1,
      fontSize: 14,
      color: colors.textPrimary,
      paddingVertical: 4,
    },
    commentSendBtn: {
      padding: 6,
    },
  });
