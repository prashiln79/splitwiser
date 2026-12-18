import React, { useEffect, useState, useMemo, useRef } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  Image,
} from 'react-native';
import {
  Check,
  AlertCircle,
  Users,
  Calendar,
  Camera,
  FileText,
  X,
  ArrowLeft,
  Divide,
  Percent,
  Hash,
  Receipt,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Scale,
  Search,
  ArrowLeftRight,
  Wallet,
  Plus,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { getGroupMembers, getGroupById, updateGroup } from '../services/groups';
import { getLocalGroupById, getLocalGroupMembers } from '../repositories/groupRepository';
import {
  createExpenseLocal,
  updateExpenseLocal,
  getGroupExpensesLocal,
  getAllUserExpensesLocal,
} from '../repositories/expenseRepository';
import { evaluateGroupBudgetAlerts } from '../services/budgetAlertService';
import { getDirectGroupId } from '../repositories/friendRepository';
import { findPotentialDuplicate, DuplicateMatch } from '../utils/duplicateDetector';
import {
  buildDescriptionHistory,
  getDescriptionSuggestions,
  DescriptionSuggestion,
} from '../utils/descriptionAutocomplete';
import { useAuth } from '../context/AuthContext';
import { useAppTheme, ThemeColors } from '../theme';
import { resolveProfilePicture } from '../utils/profilePhotoHelper';
import { MemberAvatar } from '../components/common/MemberAvatar';
import {
  CategoryIcon,
  ExpenseCategory,
} from '../components/common/CategoryIcon';
import {
  addCustomCategoryToProfile,
  predictGroupExpenseCategory,
  encodeExpenseCategoryTags,
  extractExpenseCategoryMeta,
  getGroupPickerCategories,
  resolveEffectiveGroupCategoryProfile,
} from '../services/categoryDetector';
import { expenseCategoryService } from '../services/expenseCategory';
import { GroupMember, ExpenseSplit, SplitType, Group, Expense, GroupSettings } from '../types';
import {
  formatCurrency,
  isValidFinancialAmount,
  getDefaultCurrency,
  normalizeCurrencyCode,
  getCurrencySymbol,
  getCurrencyDecimals,
  hasExcessCurrencyDecimals,
  sanitizeCurrencyInput,
} from '../utils/currency';
import { APP_LIMITS } from '../constants/limits';
import {
  hydrateItemizedEditState,
  validateItemizedInputs,
  validateMemberAmountMap,
} from '../utils/expenseFormValidation';
import { PayerSelectionModal } from '../components/expense/PayerSelectionModal';
import {
  CustomCategoryForm,
  CustomCategoryFormSubmitValues,
} from '../components/expense/CustomCategoryForm';
import {
  SplitConfigurationModal,
  SplitConfigurationData,
} from '../components/expense/SplitConfigurationModal';
import { SUPPORTED_CURRENCIES, CurrencyInfo } from '../utils/currencyData';
import {
  getLastUsedCurrency,
  setLastUsedCurrency,
  getLastUsedSplitMethod,
  setLastUsedSplitMethod,
} from '../services/groupPreferencesService';
import {
  toCents,
  fromCents,
  formatCents,
  distributeCentsEqually,
  distributeCentsByShares,
  distributeCentsByPercentages,
  calculateAdjustmentSplits,
  calculateItemizedSplits,
  inferShareRatiosFromAmounts,
  validatePercentages,
} from '../utils/splitMath';

export const AddExpenseScreen = ({ route, navigation }: any) => {
  const {
    groupId: passedGroupId,
    friendId,
    friendName,
    expenseToEdit,
    initialGroup,
    initialMembers,
  } = route.params || {};
  const isEditing = Boolean(expenseToEdit);
  const { user } = useAuth();
  const { colors, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);

  const isDirectFriendExpense = Boolean(friendId && !passedGroupId);
  const groupId = passedGroupId || (friendId && user ? getDirectGroupId(user.uid, friendId) : '');

  // Extract initial values from expenseToEdit if editing
  const initialCategoryMeta = useMemo(() => {
    if (!expenseToEdit) return { categoryId: null as string | null, subcategoryId: null as string | null };
    const meta = extractExpenseCategoryMeta(expenseToEdit);
    return {
      categoryId: meta.explicitCategoryId || null,
      subcategoryId: meta.explicitSubcategoryId || null,
    };
  }, [expenseToEdit]);
  const initialCategory = initialCategoryMeta.categoryId;
  const initialSubcategory = initialCategoryMeta.subcategoryId;

  const initialNote = useMemo(() => {
    if (!expenseToEdit?.tags) return '';
    const noteTag = expenseToEdit.tags.find((t: string) => t.startsWith('note:'));
    return noteTag ? noteTag.replace(/^note:/, '') : '';
  }, [expenseToEdit]);

  const initialReceipt = useMemo(() => {
    if (!expenseToEdit?.tags) return null;
    const recTag = expenseToEdit.tags.find((t: string) => t.startsWith('receipt:'));
    return recTag ? recTag.replace(/^receipt:/, '') : null;
  }, [expenseToEdit]);

  // Form states
  const descriptionInputRef = useRef<any>(null);
  const amountInputRef = useRef<any>(null);

  const [description, setDescription] = useState(expenseToEdit?.description ?? '');
  const [amount, setAmount] = useState(expenseToEdit ? String(expenseToEdit.amount) : '');
  const [currency, setCurrency] = useState<string>(() => {
    if (expenseToEdit?.currency) return normalizeCurrencyCode(expenseToEdit.currency);
    return user?.currency ? normalizeCurrencyCode(user.currency) : getDefaultCurrency() || 'INR';
  });
  const [manualCategory, setManualCategory] = useState<string | null>(initialCategory);
  const [manualSubcategory, setManualSubcategory] = useState<string | null>(initialSubcategory);
  const [group, setGroup] = useState<Group | null>(initialGroup || null);
  const isPersonal = useMemo(() => Boolean(group?.type === 'personal' || group?.isPersonal), [group]);

  const initialSeedMembers: GroupMember[] = useMemo(() => {
    if (Array.isArray(initialMembers) && initialMembers.length > 0) {
      return initialMembers;
    }
    if (isDirectFriendExpense && user?.uid && friendId) {
      return [
        {
          userId: user.uid,
          userName: user.name || 'You',
          role: 'member',
          joinedAt: new Date(),
        },
        {
          userId: friendId,
          userName: friendName || 'Friend',
          role: 'member',
          joinedAt: new Date(),
        },
      ];
    }
    return [];
  }, [initialMembers, isDirectFriendExpense, user?.uid, user?.name, friendId, friendName]);

  const [members, setMembers] = useState<GroupMember[]>(initialSeedMembers);
  const [isLoading, setIsLoading] = useState(() => !isEditing && initialSeedMembers.length === 0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);
  const hasInitializedMembersRef = useRef(false);
  const initializedMemberIdsRef = useRef<Set<string>>(new Set());

  // Local history for duplicate detection & description autocomplete
  const [groupExpenses, setGroupExpenses] = useState<Expense[]>([]);
  const [descriptionHistory, setDescriptionHistory] = useState<DescriptionSuggestion[]>([]);
  const [isDescriptionFocused, setIsDescriptionFocused] = useState(false);
  const [duplicateMatch, setDuplicateMatch] = useState<DuplicateMatch | null>(null);

  // Split & Payer states
  const [splitMethod, setSplitMethod] = useState<SplitType>(expenseToEdit?.splitType || 'equal');
  const [payerId, setPayerId] = useState<string | null>(
    expenseToEdit?.paidBy || expenseToEdit?.createdBy || null
  );
  const [payerMode, setPayerMode] = useState<'single' | 'multiple'>('single');
  const [payerAmounts, setPayerAmounts] = useState<Record<string, string>>({});
  const [percentages, setPercentages] = useState<Record<string, string>>({});
  const [shares, setShares] = useState<Record<string, string>>({});
  const [exactAmounts, setExactAmounts] = useState<Record<string, string>>({});
  const [selectedMembers, setSelectedMembers] = useState<Record<string, boolean>>({});
  const [adjustments, setAdjustments] = useState<Record<string, string>>({});
  const [itemizedItems, setItemizedItems] = useState<
    { id: string; title: string; amount: string; assignedMemberIds: string[] }[]
  >([]);
  const [itemizedTax, setItemizedTax] = useState<string>('');

  useEffect(() => {
    if (isPersonal && user?.uid) {
      setPayerId(user.uid);
      setSelectedMembers({ [user.uid]: true });
      setSplitMethod('equal');
    }
  }, [isPersonal, user?.uid]);
  const [itemizedTip, setItemizedTip] = useState<string>('');

  // Additional details (date, receipt photo, notes)
  const [expenseDate, setExpenseDate] = useState<Date>(
    expenseToEdit?.createdAt ? new Date(expenseToEdit.createdAt) : new Date()
  );
  const [calendarViewDate, setCalendarViewDate] = useState<Date>(
    expenseToEdit?.createdAt ? new Date(expenseToEdit.createdAt) : new Date()
  );
  const [receiptImage, setReceiptImage] = useState<string | null>(initialReceipt);
  const [notes, setNotes] = useState(initialNote);

  // Contextual modal states
  const [categoryModalVisible, setCategoryModalVisible] = useState(false);
  const [createCategoryOpen, setCreateCategoryOpen] = useState(false);
  const [tempCategory, setTempCategory] = useState<string | null>(null);
  const [tempSubcategory, setTempSubcategory] = useState<string | null>(null);
  const [showAllOtherCategories, setShowAllOtherCategories] = useState(false);
  const [payerModalVisible, setPayerModalVisible] = useState(false);
  const [splitModalVisible, setSplitModalVisible] = useState(false);
  const [currencyModalVisible, setCurrencyModalVisible] = useState(false);
  const [currencySearch, setCurrencySearch] = useState('');
  const [dateModalVisible, setDateModalVisible] = useState(false);
  const [notesModalVisible, setNotesModalVisible] = useState(false);
  const [tempNotes, setTempNotes] = useState('');

  const groupPickerData = useMemo(
    () =>
      getGroupPickerCategories(group, groupExpenses, {
        editingCategoryId: isEditing ? initialCategory : undefined,
      }),
    [group, groupExpenses, isEditing, initialCategory]
  );

  const effectiveProfile = useMemo(
    () => resolveEffectiveGroupCategoryProfile(group),
    [group]
  );

  const canCreateCategory = useMemo(() => {
    if (isPersonal || !group) return true;
    const myMember = members.find((m) => m.userId === user?.uid);
    const isAdmin = myMember?.role === 'admin' || group.createdBy === user?.uid;
    return isAdmin || (group.settings?.memberPermissions ?? 'anyone') !== 'admin_only';
  }, [isPersonal, group, members, user?.uid]);

  const handleCreateCustomCategory = async (values: CustomCategoryFormSubmitValues) => {
    const groupTypeForProfile = group?.type || (isPersonal ? 'personal' : 'other');
    const { profile: nextProfile, customCategory } = addCustomCategoryToProfile(
      group?.settings?.categoryProfile,
      groupId || 'draft',
      groupTypeForProfile,
      {
        ...values,
        createdBy: user?.uid,
      }
    );

    const newSettings: GroupSettings = {
      ...(group?.settings || {}),
      categoryProfile: nextProfile,
    };

    const previousGroup = group;
    const optimisticGroup: Group = group
      ? { ...group, settings: newSettings }
      : {
          id: groupId || 'draft',
          name: isPersonal ? 'Personal Expenses' : friendName || 'Expense',
          type: groupTypeForProfile,
          isPersonal,
          currency: currencyCode,
          joinCode: '',
          createdBy: user?.uid || '',
          createdAt: new Date(),
          memberIds: members.map((m) => m.userId).filter(Boolean),
          settings: newSettings,
        };

    setGroup(optimisticGroup);

    if (!isDirectFriendExpense && groupId) {
      try {
        await updateGroup(groupId, { settings: newSettings });
      } catch (err) {
        setGroup(previousGroup);
        throw err;
      }
    }

    setTempCategory(customCategory.id);
    setTempSubcategory(null);
    setManualCategory(customCategory.id);
    setManualSubcategory(null);
    setCreateCategoryOpen(false);
    setCategoryModalVisible(false);
  };

  // Preload offline user category learning cache after initial paint
  useEffect(() => {
    if (!user?.uid) return;
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const rafId = requestAnimationFrame(() => {
      timerId = setTimeout(() => {
        if (cancelled) return;
        expenseCategoryService.warmupUserLearning(user.uid).catch(() => {});
      }, 30);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (timerId) clearTimeout(timerId);
    };
  }, [user?.uid]);

  // Context-aware hybrid prediction (User History + Merchant Matcher + TF-IDF + Naive Bayes + Rules)
  const expensePrediction = useMemo(() => {
    if (manualCategory || (!description.trim() && !notes.trim())) {
      return {
        categoryId: null,
        categoryName: null,
        confidence: 0,
        confidenceLevel: 'low' as const,
        shouldAutoSelect: false,
        requiresConfirmation: false,
        alternatives: [],
        matchedBy: 'fallback' as const,
        explanation: 'Prediction skipped while manual category is selected or input is empty.',
      };
    }
    return predictGroupExpenseCategory({
      description,
      notes,
      amount: parseFloat(amount) || undefined,
      source: isEditing ? 'edit' : isPersonal ? 'personal' : 'group',
      userId: user?.uid,
      group,
    });
  }, [manualCategory, description, notes, amount, isEditing, isPersonal, user?.uid, group]);

  // Respect explicit user category unconditionally; only auto-preselect when prediction confidence is medium/high
  const predictedFallbackId =
    expensePrediction.shouldAutoSelect || expensePrediction.requiresConfirmation
      ? expensePrediction.categoryId
      : null;
  const activeCategory = manualCategory || predictedFallbackId || 'General';
  const activeSubcategory = manualCategory
    ? manualSubcategory
    : expensePrediction.shouldAutoSelect || expensePrediction.requiresConfirmation
    ? expensePrediction.subcategoryId || null
    : null;
  const isUnconfirmedMediumSuggestion =
    !manualCategory && expensePrediction.requiresConfirmation && Boolean(expensePrediction.categoryId);
  const isLowConfidenceUncertain =
    !manualCategory && expensePrediction.confidenceLevel === 'low' && description.trim().length > 0;
  const activeCategoryItem = useMemo(
    () => effectiveProfile.byId.get(activeCategory),
    [effectiveProfile, activeCategory]
  );
  const tempCategoryItem = useMemo(
    () => effectiveProfile.byId.get(tempCategory || activeCategory),
    [effectiveProfile, tempCategory, activeCategory]
  );

  const descriptionSuggestions = useMemo(
    () => getDescriptionSuggestions(descriptionHistory, description, 5),
    [descriptionHistory, description]
  );

  // Directly focus on description input on new expense mount (skip on edit to keep transition instant)
  useEffect(() => {
    if (isEditing) return;
    const timer = setTimeout(() => {
      descriptionInputRef.current?.focus();
    }, 150);
    return () => clearTimeout(timer);
  }, [isEditing]);

  // Load group history immediately for duplicate checks, and defer full-history autocomplete after transition
  useEffect(() => {
    if (!user?.uid) return;
    let cancelled = false;
    let latestGroupExps: Expense[] = [];

    if (groupId) {
      getGroupExpensesLocal(groupId)
        .then((gExps) => {
          if (cancelled) return;
          latestGroupExps = gExps;
          setGroupExpenses(gExps);
          setDescriptionHistory(buildDescriptionHistory(gExps, [], groupId));
        })
        .catch(() => {});
    }

    let timerId: ReturnType<typeof setTimeout> | null = null;
    const rafId = requestAnimationFrame(() => {
      timerId = setTimeout(() => {
        if (cancelled) return;
        getAllUserExpensesLocal(user.uid)
          .then((allExps) => {
            if (cancelled) return;
            setDescriptionHistory(buildDescriptionHistory(latestGroupExps, allExps, groupId));
          })
          .catch(() => {});
      }, 40);
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (timerId) clearTimeout(timerId);
    };
  }, [groupId, user?.uid]);

  useEffect(() => {
    if (!user) return;

    const initMemberList = (memberList: GroupMember[], onlyIfUninitialized: boolean = false) => {
      const currentUserPhoto = user
        ? resolveProfilePicture(user).displayUrl || user.imageUrl || user.photoURL || user.googlePhotoUrl
        : null;
      const normalizedList = user?.uid
        ? memberList.map((m) =>
            m.userId === user.uid
              ? {
                  ...m,
                  userName: user.name || m.userName,
                  imageUrl: currentUserPhoto || m.imageUrl,
                }
              : m
          )
        : memberList;
      setMembers(normalizedList);

      if (onlyIfUninitialized && hasInitializedMembersRef.current) {
        const addedMembers = normalizedList.filter(
          (m) => !initializedMemberIdsRef.current.has(m.userId)
        );
        if (addedMembers.length === 0 || expenseToEdit) {
          return;
        }
        const defaultInitCurrency = normalizeCurrencyCode(
          currency || user?.currency || 'INR'
        );
        const defaultZeroStr = (0).toFixed(getCurrencyDecimals(defaultInitCurrency));
        const previousSize = initializedMemberIdsRef.current.size;
        normalizedList.forEach((m) => initializedMemberIdsRef.current.add(m.userId));

        setShares((prev) => {
          const next = { ...prev };
          addedMembers.forEach((m) => {
            if (next[m.userId] === undefined) next[m.userId] = '1';
          });
          return next;
        });
        setExactAmounts((prev) => {
          const next = { ...prev };
          addedMembers.forEach((m) => {
            if (next[m.userId] === undefined) next[m.userId] = defaultZeroStr;
          });
          return next;
        });
        setSelectedMembers((prev) => {
          const next = { ...prev };
          addedMembers.forEach((m) => {
            if (next[m.userId] === undefined) next[m.userId] = true;
          });
          return next;
        });
        setPayerAmounts((prev) => {
          const next = { ...prev };
          addedMembers.forEach((m) => {
            if (next[m.userId] === undefined) next[m.userId] = defaultZeroStr;
          });
          return next;
        });
        setAdjustments((prev) => {
          const next = { ...prev };
          addedMembers.forEach((m) => {
            if (next[m.userId] === undefined) next[m.userId] = defaultZeroStr;
          });
          return next;
        });
        if (previousSize <= 1 && normalizedList.length > 1) {
          const basePct = Math.floor(100 / normalizedList.length);
          const rem = 100 - basePct * normalizedList.length;
          const nextPct: Record<string, string> = {};
          normalizedList.forEach((m, index) => {
            nextPct[m.userId] = (basePct + (index < rem ? 1 : 0)).toString();
          });
          setPercentages(nextPct);
        } else {
          setPercentages((prev) => {
            const next = { ...prev };
            addedMembers.forEach((m) => {
              if (next[m.userId] === undefined) next[m.userId] = '0';
            });
            return next;
          });
        }
        return;
      }

      const numMembers = memberList.length;
      if (numMembers === 0) return;
      hasInitializedMembersRef.current = true;
      initializedMemberIdsRef.current = new Set(normalizedList.map((m) => m.userId));

      const basePercentage = Math.floor(100 / numMembers);
      const remainder = 100 - basePercentage * numMembers;

      const initShares: Record<string, string> = {};
      const initPercentages: Record<string, string> = {};
      const initExactAmounts: Record<string, string> = {};
      const initSelected: Record<string, boolean> = {};
      const initPayerAmounts: Record<string, string> = {};
      const initAdjustments: Record<string, string> = {};

      const defaultInitCurrency = normalizeCurrencyCode(
        expenseToEdit?.currency || currency || user?.currency || 'INR'
      );
      const defaultZeroStr = (0).toFixed(getCurrencyDecimals(defaultInitCurrency));
      normalizedList.forEach((m, index) => {
        initShares[m.userId] = '1';
        initPercentages[m.userId] = (
          basePercentage + (index < remainder ? 1 : 0)
        ).toString();
        initExactAmounts[m.userId] = defaultZeroStr;
        initSelected[m.userId] = true;
        initPayerAmounts[m.userId] = defaultZeroStr;
        initAdjustments[m.userId] = defaultZeroStr;
      });

      // Hydrate itemized lines from saved splits on Edit Expense, or default starter item
      setItemizedItems(hydrateItemizedEditState(expenseToEdit, normalizedList, defaultInitCurrency));

      // If editing an existing expense, prefill splits & payers
      if (expenseToEdit && expenseToEdit.splits && expenseToEdit.splits.length > 0) {
        const editCurrency = expenseToEdit.currency
          ? normalizeCurrencyCode(expenseToEdit.currency)
          : currencyCode;
        const editDecimals = getCurrencyDecimals(editCurrency);

        if (expenseToEdit.splitType === 'equal') {
          normalizedList.forEach((m) => {
            initSelected[m.userId] = expenseToEdit.splits.some((s: any) => s.userId === m.userId);
          });
        } else if (expenseToEdit.splitType === 'shares') {
          const minorAmounts = normalizedList.map((m) => {
            const found = expenseToEdit.splits.find((s: any) => s.userId === m.userId);
            return found ? toCents(found.amount, editCurrency) : 0;
          });
          const inferred = inferShareRatiosFromAmounts(minorAmounts);
          normalizedList.forEach((m, idx) => {
            initShares[m.userId] = String(inferred[idx] ?? 0);
          });
        } else if (expenseToEdit.splitType === 'unequal') {
          normalizedList.forEach((m) => {
            const found = expenseToEdit.splits.find((s: any) => s.userId === m.userId);
            initExactAmounts[m.userId] = found ? Number(found.amount).toFixed(editDecimals) : (0).toFixed(editDecimals);
          });
        } else if (expenseToEdit.splitType === 'percentage') {
          normalizedList.forEach((m) => {
            const found = expenseToEdit.splits.find((s: any) => s.userId === m.userId);
            if (found && expenseToEdit.amount > 0) {
              const rawPct = (found.amount / expenseToEdit.amount) * 100;
              initPercentages[m.userId] = String(Number(rawPct.toFixed(2)));
            } else {
              initPercentages[m.userId] = '0';
            }
          });
        } else if (expenseToEdit.splitType === 'adjustment') {
          const splitParticipantIds = new Set(expenseToEdit.splits.map((s: any) => s.userId));
          const activeMembers = normalizedList.filter((m) => splitParticipantIds.has(m.userId));
          const totalEditMinor = toCents(expenseToEdit.amount, editCurrency);
          const baseMinorList = distributeCentsEqually(totalEditMinor, Math.max(1, activeMembers.length));
          let activeIdx = 0;
          normalizedList.forEach((m) => {
            if (!splitParticipantIds.has(m.userId)) {
              initSelected[m.userId] = false;
              initAdjustments[m.userId] = (0).toFixed(editDecimals);
            } else {
              initSelected[m.userId] = true;
              const found = expenseToEdit.splits.find((s: any) => s.userId === m.userId);
              const actualMinor = found ? toCents(found.amount, editCurrency) : 0;
              const diffMinor = actualMinor - (baseMinorList[activeIdx] ?? 0);
              initAdjustments[m.userId] = fromCents(diffMinor, editCurrency).toFixed(editDecimals);
              activeIdx++;
            }
          });
        }
      }

      // Check for multi-payer tags
      const payerTags = expenseToEdit?.tags?.filter((t: string) => t.startsWith('payer:')) || [];
      if (payerTags.length > 0) {
        setPayerMode('multiple');
        setPayerId('__MULTIPLE__');
        payerTags.forEach((pt: string) => {
          const parts = pt.split(':');
          if (parts[1]) initPayerAmounts[parts[1]] = parts[2] || '0.00';
        });
      }

      setShares(initShares);
      setPercentages(initPercentages);
      setExactAmounts(initExactAmounts);
      setSelectedMembers(initSelected);
      setPayerAmounts(initPayerAmounts);
      setAdjustments(initAdjustments);

      if (payerTags.length === 0) {
        if (expenseToEdit?.paidBy || expenseToEdit?.createdBy) {
          setPayerId(expenseToEdit.paidBy || expenseToEdit.createdBy);
        } else {
          const myMembership = normalizedList.find((m) => m.userId === user?.uid);
          setPayerId(myMembership ? user!.uid : normalizedList[0]?.userId ?? null);
        }
      }
    };

    if (isDirectFriendExpense) {
      const directMembers: GroupMember[] = [
        {
          userId: user.uid,
          userName: user.name || 'You',
          role: 'member',
          joinedAt: new Date(),
        },
        {
          userId: friendId,
          userName: friendName || 'Friend',
          role: 'member',
          joinedAt: new Date(),
        },
      ];
      initMemberList(directMembers);
      setIsLoading(false);
      return;
    }

    if (groupId) {
      let hasSavedCurrency = false;
      if (!expenseToEdit && user?.uid) {
        getLastUsedCurrency(groupId, user.uid)
          .then((lastUsed) => {
            if (lastUsed) {
              hasSavedCurrency = true;
              setCurrency(normalizeCurrencyCode(lastUsed));
            }
          })
          .catch(() => {});

        getLastUsedSplitMethod(groupId, user.uid)
          .then((lastSplit) => {
            if (lastSplit) {
              setSplitMethod(lastSplit);
            }
          })
          .catch(() => {});
      }

      const applyGroupCurrencyFallback = (g: Group) => {
        setGroup((prev) => {
          const prevUpdated = prev?.settings?.categoryProfile?.updatedAt || 0;
          const nextUpdated = g?.settings?.categoryProfile?.updatedAt || 0;
          if (prev?.id === g.id && prevUpdated > nextUpdated && prev.settings?.categoryProfile) {
            return {
              ...g,
              settings: {
                ...(g.settings || {}),
                categoryProfile: prev.settings.categoryProfile,
              },
            };
          }
          return g;
        });
        if (!expenseToEdit && g.currency && !hasSavedCurrency) {
          if (user?.uid) {
            getLastUsedCurrency(groupId, user.uid)
              .then((lastUsed) => {
                if (lastUsed) {
                  hasSavedCurrency = true;
                  setCurrency(normalizeCurrencyCode(lastUsed));
                } else {
                  setCurrency(normalizeCurrencyCode(g.currency!));
                }
              })
              .catch(() => {
                setCurrency(normalizeCurrencyCode(g.currency!));
              });
          } else {
            setCurrency(normalizeCurrencyCode(g.currency));
          }
        }
      };

      if (initialSeedMembers.length > 0) {
        initMemberList(initialSeedMembers);
        setIsLoading(false);
      }

      if (initialGroup) {
        applyGroupCurrencyFallback(initialGroup);
      }
      // Also refresh from local SQLite so any recent Group Category customization is reflected
      getLocalGroupById(groupId).then((g) => {
        if (g) applyGroupCurrencyFallback(g);
      });

      getLocalGroupMembers(groupId).then((localMembers) => {
        if (localMembers && localMembers.length > 0) {
          initMemberList(localMembers, initialSeedMembers.length > 0);
          setIsLoading(false);
        }
      });

      let cancelled = false;
      let timerId: ReturnType<typeof setTimeout> | null = null;
      const rafId = requestAnimationFrame(() => {
        timerId = setTimeout(() => {
          if (cancelled) return;
          getGroupById(groupId)
            .then((g) => {
              if (!cancelled && g) applyGroupCurrencyFallback(g);
            })
            .catch(() => {});

          getGroupMembers(groupId)
            .then((memberList) => {
              if (!cancelled && memberList && memberList.length > 0) {
                initMemberList(memberList, true);
              }
            })
            .catch((e) => {
              console.warn('[AddExpenseScreen] Remote members fetch skipped:', e.message);
            })
            .finally(() => {
              if (!cancelled) setIsLoading(false);
            });
        }, 0);
      });

      return () => {
        cancelled = true;
        cancelAnimationFrame(rafId);
        if (timerId) clearTimeout(timerId);
      };
    }
  }, [groupId, user, isDirectFriendExpense, friendId, friendName]);

  const numericAmount = parseFloat(amount) || 0;
  const currencySymbol = useMemo(() => getCurrencySymbol(currency), [currency]);
  const currencyCode = useMemo(() => normalizeCurrencyCode(currency), [currency]);

  // Currencies list matching previous layout: popular first, followed by active and all supported currencies
  const displayCurrencies = useMemo(() => {
    const q = currencySearch.trim().toLowerCase();
    if (q) {
      return SUPPORTED_CURRENCIES.filter(
        (c) =>
          c.code.toLowerCase().includes(q) ||
          c.name.toLowerCase().includes(q) ||
          c.symbol.toLowerCase().includes(q)
      );
    }
    const popularCodes = ['INR', 'USD', 'EUR', 'GBP'];
    const popular = popularCodes
      .map((code) => SUPPORTED_CURRENCIES.find((c) => c.code === code))
      .filter(Boolean) as CurrencyInfo[];

    const activeCurrencyInfo =
      !popularCodes.includes(currencyCode)
        ? SUPPORTED_CURRENCIES.find((c) => c.code === currencyCode)
        : null;

    const remaining = SUPPORTED_CURRENCIES.filter(
      (c) => !popularCodes.includes(c.code) && c.code !== currencyCode
    );

    return [
      ...popular,
      ...(activeCurrencyInfo ? [activeCurrencyInfo] : []),
      ...remaining,
    ];
  }, [currencySearch, currencyCode]);

  // Real-time calculation helpers
  const equalSplitsCount = Object.values(selectedMembers).filter(Boolean).length;
  const equalSharePerPerson =
    equalSplitsCount > 0 ? numericAmount / equalSplitsCount : 0;

  const exactTotal = useMemo(() => {
    return Object.values(exactAmounts).reduce(
      (sum, val) => sum + (parseFloat(val) || 0),
      0
    );
  }, [exactAmounts]);

  const percentageTotal = useMemo(() => {
    return Object.values(percentages).reduce(
      (sum, val) => sum + (parseFloat(val) || 0),
      0
    );
  }, [percentages]);

  const sharesTotal = useMemo(() => {
    return Object.values(shares).reduce(
      (sum, val) => sum + (parseInt(val || '0', 10) || 0),
      0
    );
  }, [shares]);

  const totalPaidAmount = useMemo(() => {
    return Object.values(payerAmounts).reduce(
      (sum, val) => sum + (parseFloat(val || '0') || 0),
      0
    );
  }, [payerAmounts]);

  const handleAmountChange = (text: string) => {
    setAmount(sanitizeCurrencyInput(text, currencyCode));
  };

  const handlePickReceipt = async () => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }

    Alert.alert(
      'Attach Receipt',
      'Receipts are saved locally on this device only and will not be uploaded to the cloud.',
      [
        {
          text: 'Take Photo',
          onPress: async () => {
            try {
              const { status } = await ImagePicker.requestCameraPermissionsAsync();
              if (status !== 'granted') {
                Alert.alert('Permission Required', 'Camera permission is needed to take a receipt photo.');
                return;
              }
              const res = await ImagePicker.launchCameraAsync({
                allowsEditing: true,
                quality: 0.8,
              });
              if (!res.canceled && res.assets && res.assets.length > 0) {
                setReceiptImage(res.assets[0].uri);
              }
            } catch {}
          },
        },
        {
          text: 'Choose from Gallery',
          onPress: async () => {
            try {
              const res = await ImagePicker.launchImageLibraryAsync({
                mediaTypes: ['images'],
                allowsEditing: true,
                quality: 0.8,
              });
              if (!res.canceled && res.assets && res.assets.length > 0) {
                setReceiptImage(res.assets[0].uri);
              }
            } catch {}
          },
        },
        {
          text: 'Cancel',
          style: 'cancel',
        },
      ]
    );
  };

  const handleAddExpense = async (bypassDuplicateCheck: boolean = false) => {
    if (isSubmittingRef.current) return;
    const trimmedDesc = description.trim().replace(/\r?\n+/g, ' ');
    if (!trimmedDesc) {
      Alert.alert('Missing Description', 'Please enter a description for the expense.');
      return;
    }
    if (trimmedDesc.length > APP_LIMITS.EXPENSE.MAX_DESCRIPTION_LENGTH) {
      Alert.alert(
        'Description Too Long',
        `Description must be ${APP_LIMITS.EXPENSE.MAX_DESCRIPTION_LENGTH} characters or less.`
      );
      return;
    }

    const rawAmount = amount.trim();
    const amountValidation = isValidFinancialAmount(rawAmount || numericAmount, currencyCode);
    if (!amountValidation.isValid) {
      Alert.alert('Invalid Amount', amountValidation.errorMessage || 'Please enter a valid amount.');
      return;
    }

    const effectivePayerId = isPersonal ? (user?.uid || payerId) : payerId;
    if (!effectivePayerId) {
      Alert.alert('Payer Required', 'Please select who paid for this expense.');
      return;
    }

    const totalExpenseCents = toCents(numericAmount, currencyCode);

    if (!isPersonal && effectivePayerId === '__MULTIPLE__') {
      const payerValidation = validateMemberAmountMap(payerAmounts, currencyCode, {
        allowNegative: false,
        fieldLabel: 'Payer amount',
        ignoreUntouchedZeroDefault: true,
      });
      if (!payerValidation.isValid) {
        Alert.alert(
          'Invalid Payer Amount',
          payerValidation.errorMessage || `Payer amounts cannot exceed ${getCurrencyDecimals(currencyCode)} decimal places for ${currencyCode}.`
        );
        return;
      }
      const totalPaidCents = Object.values(payerAmounts).reduce(
        (sum, v) => sum + toCents(v, currencyCode),
        0
      );
      if (totalPaidCents !== totalExpenseCents) {
        Alert.alert(
          'Payer Total Mismatch',
          `The amounts entered for each payer sum to ${formatCents(totalPaidCents, currencySymbol, currencyCode)}, but total expense is ${formatCents(totalExpenseCents, currencySymbol, currencyCode)}.`
        );
        return;
      }
    }

    if (isNaN(expenseDate.getTime())) {
      Alert.alert('Invalid Date', 'The selected expense date is invalid.');
      return;
    }
    const currentYear = new Date().getFullYear();
    const expYear = expenseDate.getFullYear();
    if (
      expYear < currentYear - APP_LIMITS.EXPENSE.MAX_PAST_YEARS ||
      expYear > currentYear + APP_LIMITS.EXPENSE.MAX_FUTURE_YEARS
    ) {
      Alert.alert(
        'Date Out of Bounds',
        `Expense date must be between ${currentYear - APP_LIMITS.EXPENSE.MAX_PAST_YEARS} and ${currentYear + APP_LIMITS.EXPENSE.MAX_FUTURE_YEARS}.`
      );
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      let splits: ExpenseSplit[] = [];
      let finalSplitType: SplitType = splitMethod;

      if (isPersonal) {
        finalSplitType = 'equal';
        splits = [
          {
            userId: user?.uid || effectivePayerId,
            amount: numericAmount,
            type: 'equal',
          },
        ];
      } else if (splitMethod === 'equal') {
        const included = Object.keys(selectedMembers).filter((uid) => selectedMembers[uid]);
        if (included.length === 0) throw new Error('Please select at least one member to split with.');

        const distributed = distributeCentsEqually(totalExpenseCents, included.length);
        splits = included.map((uid, i) => ({
          userId: uid,
          amount: fromCents(distributed[i], currencyCode),
          type: 'equal',
        }));
      } else if (splitMethod === 'shares') {
        if (sharesTotal <= 0) {
          throw new Error('Please allocate at least one share.');
        }

        const memberSharesList = members.map((m) => ({
          id: m.userId,
          shares: parseInt(shares[m.userId] || '0', 10) || 0,
        }));
        const distributed = distributeCentsByShares(totalExpenseCents, memberSharesList);
        splits = distributed
          .filter((d) => d.cents > 0)
          .map((d) => ({
            userId: d.id,
            amount: fromCents(d.cents, currencyCode),
            type: 'shares',
          }));
        finalSplitType = 'shares';
      } else if (splitMethod === 'unequal') {
        const exactCheck = validateMemberAmountMap(exactAmounts, currencyCode, {
          allowNegative: false,
          fieldLabel: 'Exact split amount',
          ignoreUntouchedZeroDefault: true,
        });
        if (!exactCheck.isValid) {
          throw new Error(
            exactCheck.errorMessage ||
              `${currencyCode} exact split amounts cannot exceed ${getCurrencyDecimals(currencyCode)} decimal places.`
          );
        }
        const exactSumCents = Object.values(exactAmounts).reduce(
          (sum, v) => sum + toCents(v, currencyCode),
          0
        );
        if (Math.abs(exactSumCents - totalExpenseCents) !== 0) {
          throw new Error(
            `Exact amounts sum to ${formatCents(exactSumCents, currencySymbol, currencyCode)}, but total is ${formatCurrency(numericAmount, currencyCode)}.`
          );
        }
        const invalidNeg = members.some((m) => toCents(exactAmounts[m.userId], currencyCode) < 0);
        if (invalidNeg) {
          throw new Error('Split amounts cannot be negative.');
        }
        splits = members
          .filter((m) => toCents(exactAmounts[m.userId], currencyCode) > 0)
          .map((m) => ({
            userId: m.userId,
            amount: fromCents(toCents(exactAmounts[m.userId], currencyCode), currencyCode),
            type: 'unequal',
          }));
        finalSplitType = 'unequal';
      } else if (splitMethod === 'percentage') {
        const pctList = members.map((m) => ({
          id: m.userId,
          pct: parseFloat(percentages[m.userId] || '0') || 0,
        }));
        const pctValidation = validatePercentages(pctList);
        if (!pctValidation.isValid) {
          throw new Error(pctValidation.errorMessage || 'Percentages must add up to 100%.');
        }
        const distributed = distributeCentsByPercentages(totalExpenseCents, pctList);
        splits = distributed
          .filter((d) => d.cents > 0)
          .map((d) => ({
            userId: d.id,
            amount: fromCents(d.cents, currencyCode),
            type: 'percentage',
          }));
        finalSplitType = 'percentage';
      } else if (splitMethod === 'adjustment') {
        const adjCheck = validateMemberAmountMap(adjustments, currencyCode, {
          allowNegative: true,
          fieldLabel: 'Adjustment amount',
          ignoreUntouchedZeroDefault: true,
        });
        if (!adjCheck.isValid) {
          throw new Error(adjCheck.errorMessage || 'Invalid adjustment amount.');
        }
        const adjMap: Record<string, number> = {};
        members.forEach((m) => {
          adjMap[m.userId] = toCents(adjustments[m.userId] || '0', currencyCode);
        });
        const included = members.filter((m) => selectedMembers[m.userId]).map((m) => m.userId);
        const adjRes = calculateAdjustmentSplits(
          totalExpenseCents,
          included.length > 0 ? included : members.map((m) => m.userId),
          adjMap
        );
        if (!adjRes.isValid) {
          throw new Error(adjRes.errorMessage || 'Adjustments must balance to 0.');
        }
        splits = adjRes.splits
          .filter((s) => s.cents > 0)
          .map((s) => ({
            userId: s.id,
            amount: fromCents(s.cents, currencyCode),
            type: 'adjustment',
          }));
        finalSplitType = 'adjustment';
      } else if (splitMethod === 'itemized') {
        const itemValidation = validateItemizedInputs(
          itemizedItems,
          itemizedTax,
          itemizedTip,
          currencyCode
        );
        if (!itemValidation.isValid) {
          throw new Error(itemValidation.errorMessage || 'Invalid itemized amount.');
        }
        const billItems = itemizedItems.map((it) => ({
          id: it.id,
          title: it.title,
          amountCents: toCents(it.amount, currencyCode),
          assignedMemberIds: it.assignedMemberIds,
        }));
        const itemRes = calculateItemizedSplits(
          billItems,
          toCents(itemizedTax, currencyCode),
          toCents(itemizedTip, currencyCode),
          members.map((m) => m.userId)
        );
        if (!itemRes.isValid) {
          throw new Error(itemRes.errorMessage || 'Itemized items allocation incomplete.');
        }
        if (Math.abs(totalExpenseCents - itemRes.grandTotalCents) !== 0) {
          throw new Error(
            `Itemized total (${formatCents(itemRes.grandTotalCents, currencySymbol, currencyCode)}) must equal expense amount (${formatCurrency(numericAmount, currencyCode)}).`
          );
        }
        splits = members
          .filter((m) => itemRes.memberTotals[m.userId]?.totalCents > 0)
          .map((m) => ({
            userId: m.userId,
            amount: fromCents(itemRes.memberTotals[m.userId].totalCents, currencyCode),
            type: 'itemized',
          }));
        finalSplitType = 'itemized';
      }

      const customCatMatch =
        effectiveProfile.customCategories.find((c) => c.id === activeCategory) || null;
      const otherTags: string[] = [];
      const sanitizedNotes = notes.trim().slice(0, APP_LIMITS.EXPENSE.MAX_NOTES_LENGTH);
      if (sanitizedNotes) otherTags.push(`note:${sanitizedNotes}`);
      if (receiptImage) otherTags.push(`receipt:${receiptImage}`);

      // Encode multiple payer tags if multiple people paid (preserving currency precision)
      const decimals = getCurrencyDecimals(currencyCode);
      if (!isPersonal && payerId === '__MULTIPLE__') {
        Object.entries(payerAmounts).forEach(([uid, val]) => {
          const amt = parseFloat(val || '0');
          if (amt > 0) {
            otherTags.push(`payer:${uid}:${amt.toFixed(decimals)}`);
          }
        });
      }

      const tags = encodeExpenseCategoryTags(otherTags, {
        categoryId: activeCategory,
        subcategoryId: activeSubcategory,
        customCategory: customCatMatch,
      });

      const finalPaidBy = isPersonal
        ? (user?.uid || effectivePayerId)
        : (payerId === '__MULTIPLE__' ? '__MULTIPLE__' : (payerId || user?.uid || ''));

      if (!bypassDuplicateCheck) {
        const dup = findPotentialDuplicate(
          {
            groupId,
            description: trimmedDesc,
            amount: numericAmount,
            currency: currencyCode,
            paidBy: finalPaidBy,
            createdAt: expenseDate,
            excludeExpenseId: isEditing ? expenseToEdit?.id : undefined,
          },
          groupExpenses
        );
        if (dup) {
          setDuplicateMatch(dup);
          return;
        }
      }

      if (isEditing && expenseToEdit) {
        const actorPhoto = user
          ? resolveProfilePicture(user).displayUrl ||
            user.imageUrl ||
            user.photoURL ||
            user.googlePhotoUrl ||
            undefined
          : undefined;
        await updateExpenseLocal(
          groupId,
          expenseToEdit.id,
          {
            description: trimmedDesc,
            amount: numericAmount,
            currency: currencyCode,
            paidBy: finalPaidBy,
            splitType: finalSplitType,
            splits,
            tags,
            categoryId: activeCategory,
            subcategoryId: activeSubcategory || undefined,
            createdAt: expenseDate,
          },
          user?.uid
            ? {
                actorId: user.uid,
                actorName: user.name,
                actorAvatarUrl: actorPhoto,
              }
            : undefined
        );
      } else {
        await createExpenseLocal(groupId, user!.uid, {
          description: trimmedDesc,
          amount: numericAmount,
          currency: currencyCode,
          paidBy: finalPaidBy,
          splitType: finalSplitType,
          splits,
          tags,
          categoryId: activeCategory,
          subcategoryId: activeSubcategory || undefined,
          createdAt: expenseDate,
        });
      }

      // Learn from manual category selection or explicit confirmation (offline-first, deduplicated)
      if (user?.uid && trimmedDesc && (manualCategory !== null || expensePrediction.confidenceLevel !== 'low')) {
        const shouldLearn =
          manualCategory !== null ||
          (expensePrediction.categoryId && activeCategory !== expensePrediction.categoryId);
        if (shouldLearn && activeCategory && activeCategory !== 'Uncategorized') {
          expenseCategoryService
            .recordUserCorrection({
              userId: user.uid,
              description: trimmedDesc,
              notes: sanitizedNotes,
              categoryId: activeCategory,
              categoryName: activeCategoryItem?.label || activeCategory,
            })
            .catch(() => {});
        }
      }

      // Remember last-used currency and split method for this group for the current user
      if (groupId && user?.uid) {
        setLastUsedCurrency(groupId, user.uid, currencyCode).catch(() => {});
        if (!isPersonal) {
          setLastUsedSplitMethod(groupId, user.uid, finalSplitType).catch(() => {});
        }
      }

      // Evaluate shared group budget thresholds non-blockingly after saving expense
      if (groupId && !isPersonal) {
        evaluateGroupBudgetAlerts(groupId)
          .then((alertResult) => {
            if (
              alertResult.triggeredThreshold !== null &&
              alertResult.alertTitle &&
              alertResult.alertMessage
            ) {
              Alert.alert(alertResult.alertTitle, alertResult.alertMessage);
            }
          })
          .catch(() => {});
      }

      if (Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
      navigation.goBack();
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to save expense.');
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const payerMember = members.find((m) => m.userId === payerId);
  const payerDisplayName = useMemo(() => {
    if (payerId === '__MULTIPLE__') return 'multiple people';
    return payerMember
      ? payerMember.userId === user?.uid
        ? 'you'
        : payerMember.userName
      : 'you';
  }, [payerId, payerMember, user]);

  const splitLabel = useMemo(() => {
    if (splitMethod === 'equal') return 'equally';
    if (splitMethod === 'unequal') return 'unequally';
    if (splitMethod === 'percentage') return 'by percentage';
    if (splitMethod === 'shares') return 'by shares';
    if (splitMethod === 'adjustment') return 'by adjustment';
    if (splitMethod === 'itemized') return 'itemized';
    return 'equally';
  }, [splitMethod]);

  const isToday = useMemo(() => {
    const today = new Date();
    return (
      expenseDate.getDate() === today.getDate() &&
      expenseDate.getMonth() === today.getMonth() &&
      expenseDate.getFullYear() === today.getFullYear()
    );
  }, [expenseDate]);

  const isYesterday = useMemo(() => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    return (
      expenseDate.getDate() === yesterday.getDate() &&
      expenseDate.getMonth() === yesterday.getMonth() &&
      expenseDate.getFullYear() === yesterday.getFullYear()
    );
  }, [expenseDate]);

  const formattedDate = useMemo(() => {
    if (isToday) return 'Today';
    if (isYesterday) return 'Yesterday';
    return expenseDate.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: expenseDate.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
    });
  }, [isToday, isYesterday, expenseDate]);

  const openDateModal = () => {
    setCalendarViewDate(new Date(expenseDate));
    setDateModalVisible(true);
  };

  const goToPreviousMonth = () => {
    setCalendarViewDate((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  };

  const goToNextMonth = () => {
    setCalendarViewDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
  };

  const calendarMonthTitle = useMemo(() => {
    return calendarViewDate.toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
  }, [calendarViewDate]);

  const calendarDays = useMemo(() => {
    const year = calendarViewDate.getFullYear();
    const month = calendarViewDate.getMonth();

    const firstDayIndex = new Date(year, month, 1).getDay(); // 0 (Sun) to 6 (Sat)
    const totalDaysInMonth = new Date(year, month + 1, 0).getDate();

    const days: (number | null)[] = [];
    for (let i = 0; i < firstDayIndex; i++) {
      days.push(null);
    }
    for (let d = 1; d <= totalDaysInMonth; d++) {
      days.push(d);
    }
    return days;
  }, [calendarViewDate]);

  const handleSelectCalendarDay = (day: number) => {
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    const newDate = new Date(calendarViewDate.getFullYear(), calendarViewDate.getMonth(), day);
    setExpenseDate(newDate);
    setDateModalVisible(false);
  };

  if (isLoading) {
    return (
      <View style={styles.loaderContainer}>
        <ActivityIndicator size="large" color="#059669" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* 1. Header: Back, Title, Save Checkmark */}
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 12) }]}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.headerBtn}
          accessibilityLabel="Cancel"
          accessibilityRole="button"
        >
          <ArrowLeft size={24} color="#1A1A1A" strokeWidth={2.2} />
        </TouchableOpacity>

        <Text style={styles.headerTitle}>{isEditing ? 'Edit expense' : 'Add expense'}</Text>

        <TouchableOpacity
          onPress={() => handleAddExpense(false)}
          disabled={isSubmitting}
          style={styles.headerBtn}
          accessibilityRole="button"
          accessibilityLabel="Save expense"
        >
          {isSubmitting ? (
            <ActivityIndicator size="small" color="#059669" />
          ) : (
            <Check size={26} color="#059669" strokeWidth={2.6} />
          )}
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom + 24, 48) },
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* 2. Participants context: With you and: [Home budget] */}
          <View style={styles.groupContextRow}>
            <Text style={styles.withYouAndText}>With you and: </Text>
            <View style={styles.groupContextChip}>
              <Users size={14} color="#059669" style={{ marginRight: 6 }} />
              <Text style={styles.groupContextChipText}>
                {isDirectFriendExpense
                  ? (friendName || 'Friend')
                  : `All of ${group?.name || 'Group'}`}
              </Text>
            </View>
          </View>

          {/* 3. Description Row with Category Icon Tile */}
          <View style={styles.formRow}>
            <TouchableOpacity
              style={styles.categoryTile}
              onPress={() => {
                if (Platform.OS !== 'web') {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                }
                setTempCategory(activeCategory);
                setTempSubcategory(activeSubcategory);
                setShowAllOtherCategories(false);
                setCreateCategoryOpen(false);
                setCategoryModalVisible(true);
              }}
              activeOpacity={0.7}
              accessibilityLabel={`Category: ${activeCategoryItem?.label || activeCategory}. Tap to change.`}
              accessibilityRole="button"
            >
              <CategoryIcon
                category={activeSubcategory || activeCategory}
                description={description}
                iconKey={activeCategoryItem?.iconKey}
                color={activeCategoryItem?.color}
                bgColor={activeCategoryItem?.bgColor}
                size={36}
              />
            </TouchableOpacity>

            <View style={styles.descriptionInputWrapper}>
              <TextInput
                ref={descriptionInputRef}
                style={styles.descriptionInput}
                placeholder="e.g. Team Lunch, Flight, Groceries"
                placeholderTextColor="#9CA3AF"
                value={description}
                onChangeText={setDescription}
                autoFocus={!isEditing}
                onFocus={() => setIsDescriptionFocused(true)}
                onBlur={() => setTimeout(() => setIsDescriptionFocused(false), 180)}
                returnKeyType="next"
                maxLength={APP_LIMITS.EXPENSE.MAX_DESCRIPTION_LENGTH}
                onSubmitEditing={() => amountInputRef.current?.focus()}
                accessibilityLabel="Expense description"
              />
            </View>
          </View>

          {/* Context-aware category + fast subcategory quick-picker */}
          <View style={styles.activeCategoryBar}>
            <TouchableOpacity
              style={styles.activeCategoryPill}
              onPress={() => {
                if (Platform.OS !== 'web') {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                }
                setTempCategory(activeCategory);
                setTempSubcategory(activeSubcategory);
                setShowAllOtherCategories(false);
                setCreateCategoryOpen(false);
                setCategoryModalVisible(true);
              }}
              activeOpacity={0.75}
            >
              <Text style={styles.activeCategoryPillText} numberOfLines={1}>
                {isLowConfidenceUncertain
                  ? 'Pick category'
                  : activeCategoryItem?.label || activeCategory}
                {!isLowConfidenceUncertain && activeSubcategory
                  ? ` · ${
                      activeCategoryItem?.subcategories.find((s) => s.id === activeSubcategory)
                        ?.label || activeSubcategory
                    }`
                  : ''}
                {isUnconfirmedMediumSuggestion ? ' · Suggested' : ''}
              </Text>
              <ChevronDown size={13} color={colors.primary} style={{ marginLeft: 4 }} />
            </TouchableOpacity>

            {(isUnconfirmedMediumSuggestion || isLowConfidenceUncertain) &&
            expensePrediction.alternatives.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.quickSubScrollContent}
              >
                {isUnconfirmedMediumSuggestion && expensePrediction.categoryId && (
                  <TouchableOpacity
                    style={[styles.quickSubChip, styles.quickSubChipSelected]}
                    onPress={() => {
                      if (Platform.OS !== 'web') {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                      }
                      setManualCategory(expensePrediction.categoryId);
                      setManualSubcategory(expensePrediction.subcategoryId || null);
                    }}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.quickSubChipText, styles.quickSubChipTextSelected]}>
                      ✓ Confirm {activeCategoryItem?.label || expensePrediction.categoryName || activeCategory}
                    </Text>
                  </TouchableOpacity>
                )}
                {expensePrediction.alternatives.slice(0, 3).map((alt) => (
                  <TouchableOpacity
                    key={alt.categoryId}
                    style={styles.quickSubChip}
                    onPress={() => {
                      if (Platform.OS !== 'web') {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                      }
                      setManualCategory(alt.categoryId);
                      setManualSubcategory(alt.subcategoryId || null);
                    }}
                    activeOpacity={0.75}
                  >
                    <Text style={styles.quickSubChipText}>{alt.categoryName}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : (
              activeCategoryItem &&
              activeCategoryItem.subcategories.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.quickSubScrollContent}
                >
                  {activeCategoryItem.subcategories.map((sub) => {
                    const selected = activeSubcategory === sub.id;
                    return (
                      <TouchableOpacity
                        key={sub.id}
                        style={[
                          styles.quickSubChip,
                          selected && styles.quickSubChipSelected,
                        ]}
                        onPress={() => {
                          if (Platform.OS !== 'web') {
                            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                          }
                          setManualCategory(activeCategory);
                          setManualSubcategory(selected ? null : sub.id);
                        }}
                        activeOpacity={0.75}
                      >
                        <Text
                          style={[
                            styles.quickSubChipText,
                            selected && styles.quickSubChipTextSelected,
                          ]}
                        >
                          {sub.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              )
            )}
          </View>

          {/* Description Autocomplete Suggestions */}
          {isDescriptionFocused && descriptionSuggestions.length > 0 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="always"
              style={styles.autocompleteRow}
              contentContainerStyle={styles.autocompleteRowContent}
            >
              {descriptionSuggestions.map((s) => (
                <TouchableOpacity
                  key={s.normalized}
                  style={styles.autocompleteChip}
                  onPress={() => {
                    if (Platform.OS !== 'web') {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    }
                    setDescription(s.description);
                    if (s.categoryId) {
                      setManualCategory(s.categoryId);
                      setManualSubcategory(s.subcategoryId || null);
                    }
                    setIsDescriptionFocused(false);
                  }}
                  activeOpacity={0.75}
                >
                  <CategoryIcon category={s.subcategoryId || s.categoryId || s.category} description={s.description} tags={s.tags} size={20} />
                  <Text style={styles.autocompleteChipText} numberOfLines={1}>
                    {s.description}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}

          {/* 4. Amount Hero Input with Currency Selector Box */}
          <View style={styles.formRow}>
            <TouchableOpacity
              style={styles.currencyBox}
              onPress={() => {
                if (Platform.OS !== 'web') {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                }
                setCurrencyModalVisible(true);
              }}
              activeOpacity={0.7}
              accessibilityLabel="Select currency"
              accessibilityRole="button"
            >
              <Text style={styles.currencyBoxText}>{currencySymbol}</Text>
            </TouchableOpacity>

            <View style={styles.amountInputWrapper}>
              <TextInput
                ref={amountInputRef}
                style={styles.amountInput}
                value={amount}
                onChangeText={handleAmountChange}
                placeholder="0.00"
                placeholderTextColor="#D1D5DB"
                keyboardType="decimal-pad"
                accessibilityLabel="Expense amount"
              />
            </View>
          </View>

          {/* 5. Paid by [you] and split [equally] */}
          {isPersonal ? (
            <View style={styles.paidByContainer}>
              <View style={styles.paidByRow}>
                <Text style={styles.paidByText}>Tracked as a </Text>
                <View style={[styles.pillButton, { backgroundColor: isDark ? 'rgba(5, 150, 105, 0.2)' : '#ECFDF5' }]}>
                  <Text style={[styles.pillButtonText, { color: '#059669', fontWeight: '700' }]}>Personal expense</Text>
                </View>
              </View>
              <Text style={styles.equalSummaryText}>
                (100% assigned to you · No shared debt)
              </Text>
            </View>
          ) : (
            <View style={styles.paidByContainer}>
              <View style={styles.paidByRow}>
                <Text style={styles.paidByText}>Paid by </Text>

                <TouchableOpacity
                  style={styles.pillButton}
                  onPress={() => {
                    if (Platform.OS !== 'web') {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    }
                    setPayerModalVisible(true);
                  }}
                  activeOpacity={0.8}
                  accessibilityLabel={`Paid by ${payerDisplayName}. Tap to select payer.`}
                  accessibilityRole="button"
                >
                  <Text style={styles.pillButtonText}>{payerDisplayName}</Text>
                </TouchableOpacity>

                <Text style={styles.paidByText}> and split </Text>

                <TouchableOpacity
                  style={styles.pillButton}
                  onPress={() => {
                    if (Platform.OS !== 'web') {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    }
                    setSplitModalVisible(true);
                  }}
                  activeOpacity={0.8}
                  accessibilityLabel={`Split ${splitLabel}. Tap to change split method.`}
                  accessibilityRole="button"
                >
                  <Text style={styles.pillButtonText}>{splitLabel}</Text>
                </TouchableOpacity>
              </View>

              {/* Quick inline context summary */}
              <Text style={styles.equalSummaryText}>
                {splitMethod === 'equal' && numericAmount > 0
                  ? `(${formatCurrency(equalSharePerPerson, currencyCode)}/person · ${equalSplitsCount} included)`
                  : splitMethod === 'unequal'
                  ? `(Exact amounts · ${formatCurrency(exactTotal, currencyCode)} allocated)`
                  : splitMethod === 'percentage'
                  ? `(Percentages · ${percentageTotal.toFixed(0)}% allocated)`
                  : splitMethod === 'shares'
                  ? `(${sharesTotal} total shares)`
                  : splitMethod === 'adjustment'
                  ? `(Adjusted equal shares · ${equalSplitsCount} members)`
                  : `(${itemizedItems.length} items itemized)`}
              </Text>
            </View>
          )}

          {/* 6. Contextual Split Breakdown */}
          {!isPersonal && (
          <View style={styles.splitBreakdownSection}>
            {/* Equal Split Member Checklist */}
            {splitMethod === 'equal' && (
              <View>
                <View style={styles.equalSelectAllRow}>
                  <TouchableOpacity
                    onPress={() => {
                      const allSelected = members.every((m) => selectedMembers[m.userId]);
                      const updated: Record<string, boolean> = {};
                      members.forEach((m) => {
                        updated[m.userId] = !allSelected;
                      });
                      setSelectedMembers(updated);
                    }}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.selectAllBtnText}>
                      {members.every((m) => selectedMembers[m.userId]) ? 'Deselect all' : 'Select all'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {members.map((m) => {
                  const isChecked = !!selectedMembers[m.userId];
                  return (
                    <TouchableOpacity
                      key={m.userId}
                      style={styles.memberCheckRow}
                      onPress={() => {
                        setSelectedMembers((prev) => ({
                          ...prev,
                          [m.userId]: !prev[m.userId],
                        }));
                      }}
                      activeOpacity={0.7}
                    >
                      <View style={styles.memberCheckLeft}>
                        <MemberAvatar name={m.userName} imageUrl={m.imageUrl} size={36} />
                        <Text style={styles.memberName}>
                          {m.userId === user?.uid ? `${m.userName} (You)` : m.userName}
                        </Text>
                      </View>

                      <View style={styles.memberCheckRight}>
                        {isChecked && numericAmount > 0 && (
                          <Text style={styles.memberShareAmount}>
                            {formatCurrency(equalSharePerPerson, currencyCode)}
                          </Text>
                        )}
                        <View
                          style={[
                            styles.checkbox,
                            {
                              backgroundColor: isChecked ? '#059669' : 'transparent',
                              borderColor: isChecked ? '#059669' : '#D1D5DB',
                            },
                          ]}
                        >
                          {isChecked && <Check size={14} color="#FFFFFF" strokeWidth={3} />}
                        </View>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {/* Unequal / Exact Split */}
            {splitMethod === 'unequal' && (
              <View>
                <View style={styles.validationRow}>
                  <Text style={styles.validationText}>
                    {formatCurrency(exactTotal, currencyCode)} of {formatCurrency(numericAmount, currencyCode)}
                  </Text>
                  {toCents(exactTotal, currencyCode) === toCents(numericAmount, currencyCode) ? (
                    <View style={[styles.validPill, styles.validPillSuccess]}>
                      <Check size={12} color={isDark ? '#34D399' : '#059669'} strokeWidth={2.5} />
                      <Text style={[styles.validPillText, styles.validPillSuccessText]}>
                        Balanced
                      </Text>
                    </View>
                  ) : (
                    <View style={[styles.validPill, styles.validPillError]}>
                      <AlertCircle size={12} color={isDark ? '#FB7185' : '#E11D48'} strokeWidth={2.5} />
                      <Text style={[styles.validPillText, styles.validPillErrorText]}>
                        {formatCents(Math.abs(toCents(exactTotal, currencyCode) - toCents(numericAmount, currencyCode)), currencySymbol, currencyCode)} off
                      </Text>
                    </View>
                  )}
                </View>

                {members.map((m) => (
                  <View key={m.userId} style={styles.memberCheckRow}>
                    <View style={styles.memberCheckLeft}>
                      <MemberAvatar name={m.userName} imageUrl={m.imageUrl} size={36} />
                      <Text style={styles.memberName}>
                        {m.userId === user?.uid ? `${m.userName} (You)` : m.userName}
                      </Text>
                    </View>
                    <View style={styles.inputWrapper}>
                      <Text style={styles.currencyPrefix}>{currencySymbol}</Text>
                      <TextInput
                        style={styles.exactInput}
                        value={exactAmounts[m.userId] || ''}
                        onChangeText={(val) =>
                          setExactAmounts((prev) => ({
                            ...prev,
                            [m.userId]: sanitizeCurrencyInput(val, currencyCode),
                          }))
                        }
                        keyboardType={getCurrencyDecimals(currencyCode) === 0 ? 'number-pad' : 'decimal-pad'}
                        placeholder={(0).toFixed(getCurrencyDecimals(currencyCode))}
                        placeholderTextColor="#9CA3AF"
                      />
                    </View>
                  </View>
                ))}
              </View>
            )}

            {/* Percentage Split */}
            {splitMethod === 'percentage' && (
              <View>
                <View style={styles.validationRow}>
                  <Text style={styles.validationText}>
                    {percentageTotal.toFixed(1)}% of 100%
                  </Text>
                  {Math.abs(percentageTotal - 100) <= APP_LIMITS.SPLIT.PERCENTAGE_TOLERANCE ? (
                    <View style={[styles.validPill, styles.validPillSuccess]}>
                      <Check size={12} color={isDark ? '#34D399' : '#059669'} strokeWidth={2.5} />
                      <Text style={[styles.validPillText, styles.validPillSuccessText]}>
                        100%
                      </Text>
                    </View>
                  ) : (
                    <View style={[styles.validPill, styles.validPillError]}>
                      <AlertCircle size={12} color={isDark ? '#FB7185' : '#E11D48'} strokeWidth={2.5} />
                      <Text style={[styles.validPillText, styles.validPillErrorText]}>
                        {percentageTotal < 100
                          ? `${(100 - percentageTotal).toFixed(1)}% left`
                          : `${(percentageTotal - 100).toFixed(1)}% over`}
                      </Text>
                    </View>
                  )}
                </View>

                {members.map((m) => {
                  const pct = parseFloat(percentages[m.userId] || '0') || 0;
                  const calculatedShare = (numericAmount * pct) / 100;
                  return (
                    <View key={m.userId} style={styles.memberCheckRow}>
                      <View style={styles.memberCheckLeft}>
                        <MemberAvatar name={m.userName} imageUrl={m.imageUrl} size={36} />
                        <View>
                          <Text style={styles.memberName}>
                            {m.userId === user?.uid ? `${m.userName} (You)` : m.userName}
                          </Text>
                          <Text style={styles.calcShareText}>
                            {formatCurrency(calculatedShare, currencyCode)}
                          </Text>
                        </View>
                      </View>
                      <View style={styles.inputWrapper}>
                        <TextInput
                          style={styles.pctInput}
                          value={percentages[m.userId] || ''}
                          onChangeText={(val) =>
                            setPercentages((prev) => ({ ...prev, [m.userId]: val }))
                          }
                          keyboardType="decimal-pad"
                          placeholder="0"
                          placeholderTextColor="#9CA3AF"
                        />
                        <Text style={styles.pctSuffix}>%</Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}

            {/* Shares Split */}
            {splitMethod === 'shares' && (
              <View>
                <View style={styles.validationRow}>
                  <Text style={styles.validationText}>
                    {sharesTotal} {sharesTotal === 1 ? 'total share' : 'total shares'}
                  </Text>
                  {sharesTotal > 0 ? (
                    <View style={[styles.validPill, styles.validPillSuccess]}>
                      <Check size={12} color={isDark ? '#34D399' : '#059669'} strokeWidth={2.5} />
                      <Text style={[styles.validPillText, styles.validPillSuccessText]}>
                        {sharesTotal} active
                      </Text>
                    </View>
                  ) : (
                    <View style={[styles.validPill, styles.validPillError]}>
                      <AlertCircle size={12} color={isDark ? '#FB7185' : '#E11D48'} strokeWidth={2.5} />
                      <Text style={[styles.validPillText, styles.validPillErrorText]}>
                        0 shares
                      </Text>
                    </View>
                  )}
                </View>

                {members.map((m) => {
                  const sCount = parseInt(shares[m.userId] || '0', 10);
                  const calculatedShare =
                    sharesTotal > 0 && sCount > 0 ? (numericAmount * sCount) / sharesTotal : 0;

                  return (
                    <View key={m.userId} style={styles.memberCheckRow}>
                      <View style={styles.memberCheckLeft}>
                        <MemberAvatar name={m.userName} imageUrl={m.imageUrl} size={36} />
                        <View>
                          <Text style={styles.memberName}>
                            {m.userId === user?.uid ? `${m.userName} (You)` : m.userName}
                          </Text>
                          <Text style={styles.calcShareText}>
                            {formatCurrency(calculatedShare, currencyCode)}
                          </Text>
                        </View>
                      </View>

                      {/* Stepper controls */}
                      <View style={styles.stepperWrapper}>
                        <TouchableOpacity
                          style={styles.stepperBtn}
                          onPress={() => {
                            const cur = parseInt(shares[m.userId] || '0', 10);
                            const next = Math.max(0, cur - 1);
                            setShares((prev) => ({ ...prev, [m.userId]: String(next) }));
                          }}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.stepperBtnText}>−</Text>
                        </TouchableOpacity>

                        <Text style={styles.stepperValText}>
                          {sCount} {sCount === 1 ? 'share' : 'shares'}
                        </Text>

                        <TouchableOpacity
                          style={styles.stepperBtn}
                          onPress={() => {
                            const cur = parseInt(shares[m.userId] || '0', 10);
                            setShares((prev) => ({ ...prev, [m.userId]: String(cur + 1) }));
                          }}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.stepperBtnText}>+</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}

            {/* Adjustment Split */}
            {splitMethod === 'adjustment' && (
              <View>
                <View style={styles.validationRow}>
                  <Text style={styles.validationText}>
                    Adjusted equal split ({equalSplitsCount} members)
                  </Text>
                  <TouchableOpacity
                    onPress={() => setSplitModalVisible(true)}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.selectAllBtnText}>Modify in options</Text>
                  </TouchableOpacity>
                </View>

                {members.map((m) => {
                  const isMe = m.userId === user?.uid;
                  const isIncluded = equalSplitsCount === 0 || Boolean(selectedMembers[m.userId]);
                  const baseVal = isIncluded ? equalSharePerPerson : 0;
                  const adj = parseFloat(adjustments[m.userId] || '0') || 0;
                  const share = isIncluded ? Math.max(0, baseVal + adj) : 0;
                  return (
                    <View key={m.userId} style={styles.memberCheckRow}>
                      <View style={styles.memberCheckLeft}>
                        <MemberAvatar name={m.userName} size={36} imageUrl={m.imageUrl} />
                        <View>
                          <Text style={styles.memberName}>
                            {isMe ? `${m.userName} (You)` : m.userName}
                          </Text>
                          <Text style={styles.calcShareText}>
                            {isIncluded
                              ? `Base: ${formatCurrency(baseVal, currencyCode)}${
                                  adj !== 0
                                    ? ` (${adj > 0 ? '+' : '-'}${formatCurrency(Math.abs(adj), currencyCode)})`
                                    : ''
                                }`
                              : 'Excluded'}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.memberShareAmount}>
                        {formatCurrency(share, currencyCode)}
                      </Text>
                    </View>
                  );
                })}
              </View>
            )}

            {/* Itemized Split */}
            {splitMethod === 'itemized' && (
              <View>
                <View style={styles.validationRow}>
                  <Text style={styles.validationText}>
                    {itemizedItems.length} itemized {itemizedItems.length === 1 ? 'item' : 'items'}
                  </Text>
                  <TouchableOpacity
                    onPress={() => setSplitModalVisible(true)}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.selectAllBtnText}>Edit in options</Text>
                  </TouchableOpacity>
                </View>

                {members.map((m) => {
                  const isMe = m.userId === user?.uid;
                  return (
                    <View key={m.userId} style={styles.memberCheckRow}>
                      <View style={styles.memberCheckLeft}>
                        <MemberAvatar name={m.userName} size={36} imageUrl={m.imageUrl} />
                        <Text style={styles.memberName}>
                          {isMe ? `${m.userName} (You)` : m.userName}
                        </Text>
                      </View>
                      <TouchableOpacity
                        onPress={() => setSplitModalVisible(true)}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.selectAllBtnText}>View breakdown</Text>
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </View>
            )}
          </View>
          )}

          {/* 7. Bottom Toolbar: Group Context, Date, Camera, Notes */}
          <View style={styles.bottomToolbar}>
            <View style={styles.toolbarLeft}>
              {isPersonal ? (
                <Wallet size={16} color="#059669" style={{ marginRight: 6 }} />
              ) : (
                <Users size={16} color="#059669" style={{ marginRight: 6 }} />
              )}
              <Text style={styles.toolbarGroupText} numberOfLines={1}>
                {isDirectFriendExpense ? (friendName || 'Friend') : (group?.name || 'Group')}
              </Text>
            </View>

            <View style={styles.toolbarRight}>
              {/* Date */}
              <TouchableOpacity
                style={[
                  styles.toolbarActionBtn,
                  !isToday && styles.toolbarActionBtnActive,
                ]}
                onPress={openDateModal}
                accessibilityLabel={`Date: ${formattedDate}`}
                accessibilityRole="button"
              >
                <Calendar
                  size={20}
                  color={!isToday ? '#059669' : '#6B7280'}
                  strokeWidth={2}
                />
              </TouchableOpacity>

              {/* Camera / Receipt */}
              <TouchableOpacity
                style={[
                  styles.toolbarActionBtn,
                  receiptImage && styles.toolbarActionBtnActive,
                ]}
                onPress={handlePickReceipt}
                accessibilityLabel="Attach receipt"
                accessibilityRole="button"
              >
                <Camera
                  size={20}
                  color={receiptImage ? '#059669' : '#6B7280'}
                  strokeWidth={2}
                />
              </TouchableOpacity>

              {/* Notes */}
              <TouchableOpacity
                style={[
                  styles.toolbarActionBtn,
                  notes.trim().length > 0 && styles.toolbarActionBtnActive,
                ]}
                onPress={() => {
                  setTempNotes(notes);
                  setNotesModalVisible(true);
                }}
                accessibilityLabel="Add note"
                accessibilityRole="button"
              >
                <FileText
                  size={20}
                  color={notes.trim().length > 0 ? '#059669' : '#6B7280'}
                  strokeWidth={2}
                />
              </TouchableOpacity>
            </View>
          </View>

          {/* Active Attachments & Metadata Preview (Date, Receipt Image or Notes) */}
          {(!isToday || receiptImage || notes.trim().length > 0) && (
            <View style={styles.attachmentPreviewRow}>
              {!isToday && (
                <View style={styles.attachmentBadge}>
                  <Calendar size={13} color="#059669" style={{ marginRight: 4 }} />
                  <Text style={styles.attachmentBadgeText}>{formattedDate}</Text>
                  <TouchableOpacity
                    onPress={() => setExpenseDate(new Date())}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    accessibilityLabel="Reset to Today"
                  >
                    <X size={14} color="#6B7280" style={{ marginLeft: 6 }} />
                  </TouchableOpacity>
                </View>
              )}
              {receiptImage && (
                <View style={styles.attachmentBadge}>
                  <Camera size={13} color="#059669" style={{ marginRight: 4 }} />
                  <Text style={styles.attachmentBadgeText}>Receipt attached (local only)</Text>
                  <TouchableOpacity
                    onPress={() => setReceiptImage(null)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <X size={14} color="#6B7280" style={{ marginLeft: 6 }} />
                  </TouchableOpacity>
                </View>
              )}
              {notes.trim().length > 0 && (
                <View style={styles.attachmentBadge}>
                  <FileText size={13} color="#059669" style={{ marginRight: 4 }} />
                  <Text style={styles.attachmentBadgeText} numberOfLines={1}>
                    {notes}
                  </Text>
                  <TouchableOpacity
                    onPress={() => setNotes('')}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <X size={14} color="#6B7280" style={{ marginLeft: 6 }} />
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}

          {/* 8. Full-Width Save CTA Button */}
          <TouchableOpacity
            style={styles.saveCtaBtn}
            onPress={() => handleAddExpense(false)}
            disabled={isSubmitting}
            activeOpacity={0.88}
            accessibilityRole="button"
            accessibilityLabel="Save Expense"
          >
            {isSubmitting ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.saveCtaBtnText}>
                {isEditing ? 'Save changes' : 'Save expense'}
                {numericAmount > 0 ? ` · ${formatCurrency(numericAmount, currencyCode)}` : ''}
              </Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* ── Contextual Modal 1: Group-Aware Category & Subcategory Selector ───── */}
      <Modal
        visible={categoryModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (createCategoryOpen) {
            setCreateCategoryOpen(false);
          } else {
            setCategoryModalVisible(false);
          }
        }}
      >
        <KeyboardAvoidingView
          style={styles.categoryModalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <TouchableOpacity
            style={styles.categoryModalBackdrop}
            activeOpacity={1}
            onPress={() => {
              setCreateCategoryOpen(false);
              setCategoryModalVisible(false);
            }}
          />
          <View
            style={[
              styles.categorySheetContainer,
              { paddingBottom: Math.max(insets.bottom + 12, 24) },
            ]}
          >
            <View style={styles.categoryDragHandle} />

            {createCategoryOpen ? (
              <>
                <View style={styles.createCatHeaderRow}>
                  <TouchableOpacity
                    style={styles.createCatBackBtn}
                    onPress={() => setCreateCategoryOpen(false)}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel="Back to categories"
                  >
                    <ArrowLeft size={20} color={colors.textPrimary} />
                  </TouchableOpacity>
                  <Text style={[styles.categorySheetTitle, { marginBottom: 0, flex: 1 }]}>
                    Create category
                  </Text>
                  <TouchableOpacity
                    style={styles.createCatBackBtn}
                    onPress={() => {
                      setCreateCategoryOpen(false);
                      setCategoryModalVisible(false);
                    }}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel="Close category modal"
                  >
                    <X size={20} color={colors.textMuted} />
                  </TouchableOpacity>
                </View>

                <ScrollView
                  style={styles.categorySheetScroll}
                  contentContainerStyle={styles.categoryGridContent}
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  <CustomCategoryForm
                    title={
                      isPersonal
                        ? 'New Personal Category'
                        : group?.name
                        ? `New ${group.name} Category`
                        : 'New Custom Category'
                    }
                    submitLabel="Create & Select"
                    autoFocus
                    onCancel={() => setCreateCategoryOpen(false)}
                    onSubmit={handleCreateCustomCategory}
                  />
                </ScrollView>
              </>
            ) : (
              <>
                <Text style={styles.categorySheetTitle}>Choose a category</Text>
                <Text style={styles.categorySheetSubtitle}>
                  {effectiveProfile.template.title} categories
                  {groupPickerData.recentCategoryIds.length > 0 ? ' · Recent & frequent first' : ''}
                </Text>

                <ScrollView
                  style={styles.categorySheetScroll}
                  contentContainerStyle={styles.categoryGridContent}
                  showsVerticalScrollIndicator={false}
                >
                  <View style={styles.categoryGrid4Col}>
                    {groupPickerData.primaryCategories.map((item) => {
                      const isSelected = (tempCategory || activeCategory) === item.id;
                      return (
                        <TouchableOpacity
                          key={item.id}
                          style={styles.categoryGridCell}
                          activeOpacity={0.7}
                          onPress={() => {
                            if (Platform.OS !== 'web') {
                              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                            }
                            setTempCategory(item.id);
                            if (tempCategory !== item.id) {
                              setTempSubcategory(null);
                            }
                          }}
                        >
                          <View style={styles.categoryCircleWrap}>
                            <CategoryIcon
                              category={item.id}
                              iconKey={item.iconKey}
                              color={item.color}
                              bgColor={item.bgColor}
                              size={54}
                            />
                            {isSelected && (
                              <View style={styles.categoryCheckBadge}>
                                <Check size={11} color="#FFFFFF" strokeWidth={3.5} />
                              </View>
                            )}
                          </View>
                          <Text
                            style={[
                              styles.categoryCellLabel,
                              isSelected && styles.categoryCellLabelSelected,
                            ]}
                            numberOfLines={2}
                            ellipsizeMode="tail"
                          >
                            {item.label}
                          </Text>
                          {item.isCustom ? (
                            <Text style={styles.categoryMetaMiniBadge}>Custom</Text>
                          ) : item.isRecent ? (
                            <Text style={styles.categoryMetaMiniBadge}>Recent</Text>
                          ) : null}
                        </TouchableOpacity>
                      );
                    })}

                    {canCreateCategory && (
                      <TouchableOpacity
                        key="__create_custom_category__"
                        style={styles.categoryGridCell}
                        activeOpacity={0.7}
                        onPress={() => {
                          if (Platform.OS !== 'web') {
                            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                          }
                          setCreateCategoryOpen(true);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel="Create category"
                      >
                        <View style={styles.createCategoryCircle}>
                          <Plus size={22} color={colors.primary} strokeWidth={2.4} />
                        </View>
                        <Text
                          style={[styles.categoryCellLabel, styles.createCategoryCellLabel]}
                          numberOfLines={2}
                          ellipsizeMode="tail"
                        >
                          Create
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  {/* Subcategories for selected category */}
                  {tempCategoryItem && tempCategoryItem.subcategories.length > 0 && (
                    <View style={styles.subcategorySection}>
                      <Text style={styles.subcategorySectionTitle}>
                        Subcategory in {tempCategoryItem.label} (optional)
                      </Text>
                      <View style={styles.subcategoryPillsWrap}>
                        <TouchableOpacity
                          style={[
                            styles.quickSubChip,
                            !tempSubcategory && styles.quickSubChipSelected,
                          ]}
                          onPress={() => setTempSubcategory(null)}
                        >
                          <Text
                            style={[
                              styles.quickSubChipText,
                              !tempSubcategory && styles.quickSubChipTextSelected,
                            ]}
                          >
                            All {tempCategoryItem.label}
                          </Text>
                        </TouchableOpacity>
                        {tempCategoryItem.subcategories.map((sub) => {
                          const subSelected = tempSubcategory === sub.id;
                          return (
                            <TouchableOpacity
                              key={sub.id}
                              style={[
                                styles.quickSubChip,
                                subSelected && styles.quickSubChipSelected,
                              ]}
                              onPress={() => {
                                if (Platform.OS !== 'web') {
                                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                                }
                                setTempSubcategory(subSelected ? null : sub.id);
                              }}
                            >
                              <Text
                                style={[
                                  styles.quickSubChipText,
                                  subSelected && styles.quickSubChipTextSelected,
                                ]}
                              >
                                {sub.label}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>
                  )}

                  {/* Other available global categories */}
                  {groupPickerData.otherCategories.length > 0 && (
                    <View style={styles.otherCategoriesSection}>
                      <TouchableOpacity
                        style={styles.otherCatToggleBtn}
                        onPress={() => setShowAllOtherCategories((prev) => !prev)}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.otherCatToggleText}>
                          {showAllOtherCategories
                            ? 'Hide other categories'
                            : `Other categories (${groupPickerData.otherCategories.length})`}
                        </Text>
                        {showAllOtherCategories ? (
                          <ChevronUp size={15} color={colors.textSecondary} />
                        ) : (
                          <ChevronDown size={15} color={colors.textSecondary} />
                        )}
                      </TouchableOpacity>

                      {showAllOtherCategories && (
                        <View style={[styles.categoryGrid4Col, { marginTop: 12 }]}>
                          {groupPickerData.otherCategories.map((item) => {
                            const isSelected = (tempCategory || activeCategory) === item.id;
                            return (
                              <TouchableOpacity
                                key={item.id}
                                style={styles.categoryGridCell}
                                activeOpacity={0.7}
                                onPress={() => {
                                  setTempCategory(item.id);
                                  setTempSubcategory(null);
                                }}
                              >
                                <View style={styles.categoryCircleWrap}>
                                  <CategoryIcon
                                    category={item.id}
                                    iconKey={item.iconKey}
                                    color={item.color}
                                    bgColor={item.bgColor}
                                    size={48}
                                  />
                                  {isSelected && (
                                    <View style={styles.categoryCheckBadge}>
                                      <Check size={11} color="#FFFFFF" strokeWidth={3.5} />
                                    </View>
                                  )}
                                </View>
                                <Text
                                  style={[
                                    styles.categoryCellLabel,
                                    isSelected && styles.categoryCellLabelSelected,
                                  ]}
                                  numberOfLines={2}
                                >
                                  {item.label}
                                  {item.isArchived ? ' (Archived)' : ''}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      )}
                    </View>
                  )}
                </ScrollView>

                <TouchableOpacity
                  style={styles.categoryDoneBtn}
                  onPress={() => {
                    const chosenCat = tempCategory || activeCategory;
                    setManualCategory(chosenCat);
                    setManualSubcategory(tempSubcategory);
                    setCategoryModalVisible(false);
                  }}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel="Done choosing category"
                >
                  <Text style={styles.categoryDoneBtnText}>Done</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── Contextual Modal 2: Payer Selector (Single & Multiple) ────────── */}
      <PayerSelectionModal
        visible={payerModalVisible}
        onClose={() => setPayerModalVisible(false)}
        members={members}
        currentUserId={user?.uid || ''}
        payerId={payerId}
        payerAmounts={payerAmounts}
        totalAmount={numericAmount}
        currency={currencySymbol}
        currencyCode={currencyCode}
        onSelectSinglePayer={(uid) => {
          setPayerId(uid);
          setPayerMode('single');
        }}
        onConfirmMultiplePayers={(amounts) => {
          setPayerAmounts(amounts);
          setPayerId('__MULTIPLE__');
          setPayerMode('multiple');
        }}
      />

      {/* ── Contextual Modal 3: Split Configuration (6 Methods & Summary) ── */}
      <SplitConfigurationModal
        visible={splitModalVisible}
        onClose={() => setSplitModalVisible(false)}
        members={members}
        currentUserId={user?.uid || ''}
        totalAmount={numericAmount}
        currency={currencySymbol}
        currencyCode={currencyCode}
        initialSplitMethod={splitMethod}
        totalPaidAmount={payerId === '__MULTIPLE__' ? totalPaidAmount : numericAmount}
        initialData={{
          splitMethod,
          selectedMembers,
          exactAmounts,
          percentages,
          shares,
          adjustments,
          itemizedItems,
          itemizedTax,
          itemizedTip,
        }}
        onConfirmSplit={(data, newTotalAmount) => {
          setSplitMethod(data.splitMethod);
          setSelectedMembers(data.selectedMembers);
          setExactAmounts(data.exactAmounts);
          setPercentages(data.percentages);
          setShares(data.shares);
          setAdjustments(data.adjustments);
          setItemizedItems(data.itemizedItems);
          setItemizedTax(data.itemizedTax);
          setItemizedTip(data.itemizedTip);
          if (newTotalAmount !== undefined && newTotalAmount > 0) {
            setAmount(newTotalAmount.toFixed(getCurrencyDecimals(currencyCode)));
          }
        }}
      />

      {/* ── Contextual Modal 4: Currency Picker ────────────────────────────── */}
      <Modal
        visible={currencyModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setCurrencySearch('');
          setCurrencyModalVisible(false);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalBackdrop}
        >
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => {
              setCurrencySearch('');
              setCurrencyModalVisible(false);
            }}
          />
          <View style={[styles.selectionDialog, { maxHeight: '80%' }]}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>Select currency</Text>
              <TouchableOpacity
                onPress={() => {
                  setCurrencySearch('');
                  setCurrencyModalVisible(false);
                }}
                style={styles.modalCloseBtn}
                accessibilityRole="button"
                accessibilityLabel="Close currency modal"
              >
                <X size={20} color="#6B7280" />
              </TouchableOpacity>
            </View>

            <View style={styles.currencySearchBox}>
              <Search size={16} color={colors.textMuted} />
              <TextInput
                style={styles.currencySearchInput}
                placeholder="Search currency..."
                placeholderTextColor={colors.textMuted}
                value={currencySearch}
                onChangeText={setCurrencySearch}
                autoCorrect={false}
              />
              {currencySearch.length > 0 && (
                <TouchableOpacity onPress={() => setCurrencySearch('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <X size={15} color={colors.textMuted} />
                </TouchableOpacity>
              )}
            </View>

            <ScrollView
              style={{ maxHeight: 300 }}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {displayCurrencies.map((c) => {
                const isSelected = currencyCode === c.code;
                return (
                  <TouchableOpacity
                    key={c.code}
                    style={[
                      styles.selectionOptionRow,
                      isSelected && styles.selectionOptionRowSelected,
                    ]}
                    onPress={() => {
                      setCurrency(c.code);
                      setCurrencySearch('');
                      setCurrencyModalVisible(false);
                    }}
                    activeOpacity={0.7}
                  >
                    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 8 }}>
                      <Text style={[styles.selectionOptionText, isSelected && styles.selectionOptionTextSelected]}>
                        {c.code} ({c.symbol.trim()})
                      </Text>
                      <Text style={{ fontSize: 13, color: colors.textMuted }}>
                        {c.name}
                      </Text>
                    </View>
                    {isSelected && (
                      <Check size={20} color="#059669" strokeWidth={2.5} />
                    )}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── Contextual Modal 5: Date Picker ────────────────────────────────── */}
      <Modal
        visible={dateModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setDateModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalBackdrop}
        >
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setDateModalVisible(false)}
          />
          <View style={styles.selectionDialog}>
            <View style={styles.modalHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Calendar size={20} color="#059669" />
                <Text style={styles.modalTitle}>Expense date</Text>
              </View>
              <TouchableOpacity
                onPress={() => setDateModalVisible(false)}
                style={styles.modalCloseBtn}
                accessibilityRole="button"
                accessibilityLabel="Close date modal"
              >
                <X size={20} color="#6B7280" />
              </TouchableOpacity>
            </View>

            {/* Quick Option 1: Today */}
            <TouchableOpacity
              style={[
                styles.selectionOptionRow,
                isToday && styles.selectionOptionRowSelected,
              ]}
              onPress={() => {
                setExpenseDate(new Date());
                setDateModalVisible(false);
              }}
              activeOpacity={0.7}
            >
              <View>
                <Text style={[styles.selectionOptionText, isToday && { fontWeight: '700', color: '#059669' }]}>
                  Today
                </Text>
                <Text style={styles.dateSubtext}>
                  {new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
                </Text>
              </View>
              {isToday && <Check size={18} color="#059669" strokeWidth={2.5} />}
            </TouchableOpacity>

            {/* Quick Option 2: Yesterday */}
            <TouchableOpacity
              style={[
                styles.selectionOptionRow,
                isYesterday && styles.selectionOptionRowSelected,
              ]}
              onPress={() => {
                const y = new Date();
                y.setDate(y.getDate() - 1);
                setExpenseDate(y);
                setDateModalVisible(false);
              }}
              activeOpacity={0.7}
            >
              <View>
                <Text style={[styles.selectionOptionText, isYesterday && { fontWeight: '700', color: '#059669' }]}>
                  Yesterday
                </Text>
                <Text style={styles.dateSubtext}>
                  {(() => {
                    const y = new Date();
                    y.setDate(y.getDate() - 1);
                    return y.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
                  })()}
                </Text>
              </View>
              {isYesterday && <Check size={18} color="#059669" strokeWidth={2.5} />}
            </TouchableOpacity>

            {/* Divider */}
            <View style={styles.dateDividerRow}>
              <View style={styles.dateDividerLine} />
              <Text style={styles.dateDividerText}>OR CHOOSE FROM CALENDAR</Text>
              <View style={styles.dateDividerLine} />
            </View>

            {/* Interactive Calendar */}
            <View style={styles.calendarContainer}>
              {/* Calendar Month & Navigation */}
              <View style={styles.calendarHeader}>
                <TouchableOpacity
                  style={styles.calendarNavBtn}
                  onPress={goToPreviousMonth}
                  accessibilityLabel="Previous month"
                >
                  <ChevronLeft size={18} color={colors.textPrimary} />
                </TouchableOpacity>

                <Text style={styles.calendarMonthText}>{calendarMonthTitle}</Text>

                <TouchableOpacity
                  style={styles.calendarNavBtn}
                  onPress={goToNextMonth}
                  accessibilityLabel="Next month"
                >
                  <ChevronRight size={18} color={colors.textPrimary} />
                </TouchableOpacity>
              </View>

              {/* Weekday Labels (S M T W T F S) */}
              <View style={styles.weekDaysRow}>
                {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((w, idx) => (
                  <Text key={idx} style={styles.weekDayText}>
                    {w}
                  </Text>
                ))}
              </View>

              {/* Days Grid */}
              <View style={styles.daysGrid}>
                {calendarDays.map((dayNum, idx) => {
                  if (dayNum === null) {
                    return <View key={`empty-${idx}`} style={styles.dayCell} />;
                  }

                  const isSelected =
                    expenseDate.getDate() === dayNum &&
                    expenseDate.getMonth() === calendarViewDate.getMonth() &&
                    expenseDate.getFullYear() === calendarViewDate.getFullYear();

                  const isTodayCell =
                    new Date().getDate() === dayNum &&
                    new Date().getMonth() === calendarViewDate.getMonth() &&
                    new Date().getFullYear() === calendarViewDate.getFullYear();

                  return (
                    <TouchableOpacity
                      key={`day-${dayNum}`}
                      style={styles.dayCell}
                      onPress={() => handleSelectCalendarDay(dayNum)}
                      activeOpacity={0.7}
                      accessibilityLabel={`Day ${dayNum}`}
                      accessibilityRole="button"
                    >
                      <View
                        style={[
                          styles.dayCellInner,
                          isSelected && styles.dayCellSelected,
                          isTodayCell && !isSelected && styles.dayCellToday,
                        ]}
                      >
                        <Text
                          style={[
                            styles.dayText,
                            isSelected && styles.dayTextSelected,
                            isTodayCell && !isSelected && styles.dayTextToday,
                          ]}
                        >
                          {dayNum}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── Contextual Modal 6: Notes ──────────────────────────────────────── */}
      <Modal
        visible={notesModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setNotesModalVisible(false)}
      >
        <TouchableOpacity
          style={styles.modalBackdrop}
          activeOpacity={1}
          onPress={() => setNotesModalVisible(false)}
        >
          <View style={styles.selectionDialog}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>Add a note</Text>
              <TouchableOpacity
                onPress={() => setNotesModalVisible(false)}
                style={styles.modalCloseBtn}
              >
                <X size={20} color="#6B7280" />
              </TouchableOpacity>
            </View>

            <TextInput
              style={styles.notesTextInput}
              placeholder="Add optional notes, details, or bill reference..."
              placeholderTextColor="#9CA3AF"
              value={tempNotes}
              onChangeText={setTempNotes}
              multiline
              numberOfLines={4}
              maxLength={APP_LIMITS.EXPENSE.MAX_NOTES_LENGTH}
              autoFocus
            />

            <TouchableOpacity
              style={styles.notesSaveBtn}
              onPress={() => {
                setNotes(tempNotes.trim());
                setNotesModalVisible(false);
              }}
              activeOpacity={0.85}
            >
              <Text style={styles.notesSaveBtnText}>Save note</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Contextual Modal 7: Potential Duplicate Warning ────────────────── */}
      <Modal
        visible={Boolean(duplicateMatch)}
        transparent
        animationType="fade"
        onRequestClose={() => setDuplicateMatch(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.selectionDialog}>
            <View style={styles.modalHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <AlertCircle size={20} color="#D97706" />
                <Text style={styles.modalTitle}>Possible Duplicate</Text>
              </View>
              <TouchableOpacity
                onPress={() => setDuplicateMatch(null)}
                style={styles.modalCloseBtn}
                accessibilityLabel="Close duplicate warning"
              >
                <X size={20} color="#6B7280" />
              </TouchableOpacity>
            </View>

            <Text style={styles.duplicateWarningSubtitle}>
              A similar expense already exists in this group ({duplicateMatch?.reason?.toLowerCase()}):
            </Text>

            {duplicateMatch && (
              <View style={styles.duplicatePreviewCard}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.duplicatePreviewDesc} numberOfLines={1}>
                    {duplicateMatch.existingExpense.description}
                  </Text>
                  <Text style={styles.duplicatePreviewMeta}>
                    {new Date(duplicateMatch.existingExpense.createdAt).toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}{' '}
                    • Paid by{' '}
                    {members.find(
                      (m) =>
                        m.userId ===
                        (duplicateMatch.existingExpense.paidBy ||
                          duplicateMatch.existingExpense.createdBy)
                    )?.userName || 'Member'}
                  </Text>
                </View>
                <Text style={styles.duplicatePreviewAmount}>
                  {formatCurrency(
                    duplicateMatch.existingExpense.amount,
                    duplicateMatch.existingExpense.currency || currencyCode
                  )}
                </Text>
              </View>
            )}

            <View style={styles.duplicateActionRow}>
              <TouchableOpacity
                style={styles.duplicateCancelBtn}
                onPress={() => setDuplicateMatch(null)}
                activeOpacity={0.75}
              >
                <Text style={styles.duplicateCancelBtnText}>Review</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.duplicateProceedBtn}
                onPress={() => {
                  setDuplicateMatch(null);
                  handleAddExpense(true);
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.duplicateProceedBtnText}>Save Anyway</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const createStyles = (colors: ThemeColors, isDark: boolean) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  loaderContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.background,
  },
  autocompleteRow: {
    marginTop: -6,
    marginBottom: 14,
  },
  autocompleteRowContent: {
    gap: 8,
    paddingLeft: 60,
    paddingRight: 8,
  },
  autocompleteChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 6,
    maxWidth: 180,
  },
  autocompleteChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  duplicateWarningSubtitle: {
    fontSize: 14,
    color: colors.textSecondary,
    lineHeight: 20,
    marginBottom: 12,
  },
  duplicatePreviewCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: isDark ? colors.surfaceSecondary : '#FFFBEB',
    borderWidth: 1,
    borderColor: isDark ? colors.border : '#FDE68A',
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
    gap: 12,
  },
  duplicatePreviewDesc: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  duplicatePreviewMeta: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 2,
  },
  duplicatePreviewAmount: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  duplicateActionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  duplicateCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSecondary,
    alignItems: 'center',
  },
  duplicateCancelBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  duplicateProceedBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#059669',
    alignItems: 'center',
  },
  duplicateProceedBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  // 1. Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  headerBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  scrollContent: {
    paddingBottom: 48,
  },
  // 2. Participants context row
  groupContextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  withYouAndText: {
    fontSize: 15,
    color: colors.textMuted,
    fontWeight: '500',
  },
  groupContextChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? colors.surfaceSecondary : '#F0FDF4',
    borderWidth: 1,
    borderColor: isDark ? colors.border : '#DCFCE7',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  groupContextChipText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.primary,
  },
  // 3 & 4. Form rows (Category + Description, Currency + Amount)
  formRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  categoryTile: {
    width: 48,
    height: 48,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  descriptionInputWrapper: {
    flex: 1,
    borderBottomWidth: 1.5,
    borderBottomColor: colors.primary,
    paddingBottom: 4,
  },
  descriptionInput: {
    fontSize: 17,
    fontWeight: '500',
    color: colors.textPrimary,
    paddingVertical: 4,
  },
  currencyBox: {
    width: 48,
    height: 44,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  currencyBoxText: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  currencySearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
    gap: 8,
  },
  currencySearchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.textPrimary,
    padding: 0,
  },
  amountInputWrapper: {
    flex: 1,
    borderBottomWidth: 1.5,
    borderBottomColor: colors.primary,
    paddingBottom: 2,
  },
  amountInput: {
    fontSize: 32,
    fontWeight: '700',
    color: colors.textPrimary,
    paddingVertical: 0,
    letterSpacing: -0.5,
  },
  // 5. Paid by [you] and split [equally]
  paidByContainer: {
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  paidByRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 4,
  },
  paidByText: {
    fontSize: 16,
    color: colors.textPrimary,
    fontWeight: '500',
  },
  pillButton: {
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 2,
  },
  pillButtonText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.primary,
  },
  equalSummaryText: {
    fontSize: 13,
    color: colors.textMuted,
    fontWeight: '500',
    marginTop: 8,
    textAlign: 'center',
  },
  // 6. Split breakdown section
  splitBreakdownSection: {
    paddingHorizontal: 20,
    paddingTop: 10,
  },
  memberCheckRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  memberCheckLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  memberName: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  memberCheckRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  memberShareAmount: {
    fontSize: 14,
    fontWeight: '600',
    color: '#059669',
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  validationRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
    paddingVertical: 4,
  },
  validationText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6B7280',
  },
  validPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 99,
  },
  validPillSuccess: {
    backgroundColor: isDark ? 'rgba(5, 150, 105, 0.2)' : '#ECFDF5',
  },
  validPillSuccessText: {
    color: isDark ? '#34D399' : '#059669',
  },
  validPillError: {
    backgroundColor: isDark ? 'rgba(225, 29, 72, 0.2)' : '#FEF2F2',
  },
  validPillErrorText: {
    color: isDark ? '#FB7185' : '#E11D48',
  },
  validPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  currencyPrefix: {
    fontSize: 14,
    fontWeight: '600',
    color: '#6B7280',
  },
  exactInput: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingHorizontal: 4,
    paddingVertical: 4,
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
    width: 80,
    textAlign: 'right',
  },
  calcShareText: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 1,
  },
  pctInput: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingHorizontal: 4,
    paddingVertical: 4,
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
    width: 56,
    textAlign: 'right',
  },
  pctSuffix: {
    fontSize: 15,
    fontWeight: '600',
    color: '#6B7280',
  },
  // 7. Bottom Toolbar (Splitwise Style)
  bottomToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: isDark ? colors.surfaceSecondary : '#F9FAFB',
    borderRadius: 12,
    marginHorizontal: 20,
    marginTop: 20,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  toolbarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10,
  },
  toolbarGroupText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  toolbarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  toolbarActionBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: isDark ? colors.surfaceSecondary : '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
  },
  toolbarActionBtnActive: {
    borderColor: isDark ? '#059669' : '#A7F3D0',
    backgroundColor: isDark ? 'rgba(5, 150, 105, 0.2)' : '#ECFDF5',
  },
  attachmentPreviewRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginHorizontal: 20,
    marginTop: 10,
  },
  attachmentBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? 'rgba(5, 150, 105, 0.2)' : '#ECFDF5',
    borderWidth: 1,
    borderColor: isDark ? '#059669' : '#A7F3D0',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  attachmentBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#065F46',
    maxWidth: 200,
  },
  // 8. Save CTA Button
  saveCtaBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 15,
    borderRadius: 10,
    backgroundColor: colors.primary,
    marginHorizontal: 20,
    marginTop: 24,
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 3,
  },
  saveCtaBtnText: {
    color: colors.primaryText || '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  // Modals
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  categoryModalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  categoryModalBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
  },
  categorySheetContainer: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingTop: 12,
    maxHeight: '85%',
    width: '100%',
    alignSelf: 'center',
    maxWidth: 520,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 24,
  },
  categoryDragHandle: {
    width: 40,
    height: 4.5,
    borderRadius: 3,
    backgroundColor: isDark ? colors.border : '#E2E8F0',
    alignSelf: 'center',
    marginBottom: 16,
  },
  categorySheetTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'center',
    marginBottom: 4,
  },
  categorySheetSubtitle: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.textMuted,
    textAlign: 'center',
    marginBottom: 14,
  },
  categoryCircleWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryMetaMiniBadge: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.primary,
    marginTop: 2,
  },
  activeCategoryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginTop: -4,
    marginBottom: 14,
    gap: 8,
  },
  activeCategoryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: isDark ? 'rgba(5, 150, 105, 0.18)' : '#ECFDF5',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(5, 150, 105, 0.35)' : '#A7F3D0',
    maxWidth: '62%',
    flexShrink: 1,
  },
  activeCategoryPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
    flexShrink: 1,
  },
  quickSubScrollContent: {
    gap: 6,
    paddingRight: 4,
  },
  quickSubChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  quickSubChipSelected: {
    borderColor: colors.primary,
    backgroundColor: isDark ? 'rgba(5, 150, 105, 0.2)' : '#ECFDF5',
  },
  quickSubChipText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.textSecondary,
  },
  quickSubChipTextSelected: {
    fontWeight: '700',
    color: colors.primary,
  },
  subcategorySection: {
    marginTop: 4,
    marginBottom: 14,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  subcategorySectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
    marginBottom: 8,
  },
  subcategoryPillsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  otherCategoriesSection: {
    marginTop: 6,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  otherCatToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
  },
  otherCatToggleText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  categorySheetScroll: {
    maxHeight: 420,
  },
  categoryGridContent: {
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  categoryGrid4Col: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
  },
  categoryGridCell: {
    width: '25%',
    alignItems: 'center',
    marginBottom: 20,
    paddingHorizontal: 4,
  },
  categoryCircleBadge: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
  },
  categoryCheckBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#0F172A',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
    elevation: 3,
  },
  categoryCellLabel: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: 6,
    width: '100%',
  },
  categoryCellLabelSelected: {
    fontWeight: '700',
    color: colors.textPrimary,
  },
  createCategoryCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.primary,
    backgroundColor: isDark ? 'rgba(5, 150, 105, 0.14)' : '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  createCategoryCellLabel: {
    color: colors.primary,
    fontWeight: '600',
  },
  createCatHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  createCatBackBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryDoneBtn: {
    backgroundColor: colors.primary,
    borderRadius: 24,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: 20,
    marginTop: 10,
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 4,
  },
  categoryDoneBtnText: {
    color: colors.primaryText || '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  selectionDialog: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 20,
    width: '100%',
    maxWidth: 360,
  },
  modalHeaderRow: {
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
  modalCloseBtn: {
    padding: 4,
  },
  selectionOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  selectionOptionRowSelected: {
    backgroundColor: isDark ? colors.surfaceSecondary : '#ECFDF5',
    borderRadius: 8,
  },
  selectionOptionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  selectionOptionText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  selectionOptionTextSelected: {
    color: colors.primary,
  },
  splitMethodOption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 10,
    backgroundColor: colors.surface,
  },
  splitMethodOptionSelected: {
    borderColor: colors.primary,
    backgroundColor: isDark ? colors.surfaceSecondary : '#ECFDF5',
  },
  splitMethodIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: isDark ? colors.surfaceSecondary : '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  splitMethodTextCol: {
    flex: 1,
    marginRight: 8,
  },
  splitMethodTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 2,
  },
  splitMethodSub: {
    fontSize: 12,
    color: colors.textMuted,
    lineHeight: 16,
  },
  notesTextInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    padding: 12,
    fontSize: 15,
    color: colors.textPrimary,
    backgroundColor: colors.inputBackground,
    minHeight: 90,
    textAlignVertical: 'top',
    marginBottom: 16,
  },
  notesSaveBtn: {
    backgroundColor: colors.primary,
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notesSaveBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  dateSubtext: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 2,
  },
  dateDividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 14,
    gap: 8,
  },
  dateDividerLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
  },
  dateDividerText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textMuted,
    letterSpacing: 0.5,
  },
  calendarContainer: {
    backgroundColor: isDark ? colors.surfaceSecondary : '#FAFAFA',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  calendarHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  calendarNavBtn: {
    padding: 6,
    borderRadius: 6,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  calendarMonthText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  weekDaysRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    marginBottom: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    paddingBottom: 6,
  },
  weekDayText: {
    width: 38,
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
  },
  daysGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  dayCell: {
    width: `${100 / 7}%`,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 2,
  },
  dayCellInner: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayCellSelected: {
    backgroundColor: colors.primary,
  },
  dayCellToday: {
    borderWidth: 1.5,
    borderColor: colors.primary,
  },
  dayText: {
    fontSize: 14,
    color: colors.textPrimary,
    fontWeight: '500',
  },
  dayTextSelected: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  dayTextToday: {
    color: colors.primary,
    fontWeight: '700',
  },
  // Splitwise Payer & Shares controls
  equalSelectAllRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingVertical: 6,
    paddingHorizontal: 4,
    marginBottom: 4,
  },
  selectAllBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.primary,
  },
  stepperWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
    borderRadius: 8,
    padding: 3,
    gap: 6,
  },
  stepperBtn: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 1,
    elevation: 1,
  },
  stepperBtnText: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  stepperValText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
    minWidth: 54,
    textAlign: 'center',
  },
  segmentedControl: {
    flexDirection: 'row',
    backgroundColor: isDark ? colors.surfaceSecondary : '#F3F4F6',
    borderRadius: 10,
    padding: 3,
    marginBottom: 12,
  },
  segmentedBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentedBtnActive: {
    backgroundColor: colors.surface,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  segmentedBtnText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.textMuted,
  },
  segmentedBtnTextActive: {
    color: colors.textPrimary,
    fontWeight: '700',
  },
  primaryModalBtn: {
    backgroundColor: colors.primary,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 14,
  },
  primaryModalBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});

export default AddExpenseScreen;
