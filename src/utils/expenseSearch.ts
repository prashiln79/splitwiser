import { Expense, Group } from '../types';
import { detectCategory } from '../services/categoryDetector';
import { CATEGORIES_METADATA } from '../services/categoryDetector/categories';
import {
  isSettlementOrTransferExpense,
  ResolvedGroupCategoryProfile,
  resolveEffectiveGroupCategoryProfile,
  resolveGroupExpenseCategory,
} from '../services/categoryDetector/groupTemplates';

export const SETTLEMENT_FILTER_CATEGORY_ID = '__settlement__';

export interface GroupExpenseCategoryOption {
  categoryId: string;
  label: string;
  iconKey: string;
  color: string;
  bgColor: string;
  count: number;
}

type GroupCategoryContext =
  | Pick<Group, 'id' | 'type' | 'icon' | 'isPersonal' | 'settings'>
  | null
  | undefined;

export function resolveExpenseFilterCategoryMeta(
  expense: Expense,
  group?: GroupCategoryContext,
  effectiveProfile?: ResolvedGroupCategoryProfile
): Omit<GroupExpenseCategoryOption, 'count'> {
  if (isSettlementOrTransferExpense(expense)) {
    return {
      categoryId: SETTLEMENT_FILTER_CATEGORY_ID,
      label: 'Settlements',
      iconKey: 'Receipt',
      color: '#059669',
      bgColor: '#ECFDF5',
    };
  }

  const resolved = resolveGroupExpenseCategory(expense, group, {
    effectiveProfile,
    fastBatch: true,
  });

  return {
    categoryId: resolved.categoryId,
    label: resolved.label,
    iconKey: resolved.iconKey,
    color: resolved.color,
    bgColor: resolved.bgColor,
  };
}

/**
 * Extracts distinct categories present in the current group's active expenses,
 * ordered by frequency descending (and alphabetically on ties) for quick chip selection.
 */
export function extractGroupExpenseCategoryOptions(
  expenses: Expense[],
  group?: GroupCategoryContext
): GroupExpenseCategoryOption[] {
  if (!expenses || expenses.length === 0) return [];

  const effectiveProfile = resolveEffectiveGroupCategoryProfile(group);
  const byId = new Map<string, GroupExpenseCategoryOption>();

  for (const expense of expenses) {
    if (expense.isDeleted) continue;
    const meta = resolveExpenseFilterCategoryMeta(expense, group, effectiveProfile);
    const existing = byId.get(meta.categoryId);
    if (existing) {
      existing.count += 1;
    } else {
      byId.set(meta.categoryId, { ...meta, count: 1 });
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    // Keep settlements at the end after regular expense categories
    if (a.categoryId === SETTLEMENT_FILTER_CATEGORY_ID && b.categoryId !== SETTLEMENT_FILTER_CATEGORY_ID) {
      return 1;
    }
    if (b.categoryId === SETTLEMENT_FILTER_CATEGORY_ID && a.categoryId !== SETTLEMENT_FILTER_CATEGORY_ID) {
      return -1;
    }
    return b.count - a.count || a.label.localeCompare(b.label);
  });
}

/**
 * Filters a list of group expenses by a user search query.
 * Supports multi-token partial matching across description, amount, currency,
 * category name/label, payer name, participant names, and notes.
 */
export function filterGroupExpenses(
  expenses: Expense[],
  query: string,
  getMemberName: (userId: string) => string
): Expense[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return expenses;

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return expenses;

  const memberNameCache = new Map<string, string>();
  const resolveMemberName = (uid: string): string => {
    const cached = memberNameCache.get(uid);
    if (cached !== undefined) return cached;
    const name = (getMemberName(uid) || '').toLowerCase();
    memberNameCache.set(uid, name);
    return name;
  };

  return expenses.filter((expense) => {
    const descLower = (expense.description || '').toLowerCase();
    const amountNum = Number(expense.amount) || 0;
    const amountStr = String(expense.amount);
    const amountFixed = amountNum.toFixed(2);
    const currLower = (expense.currency || 'INR').toLowerCase();
    const payerId = expense.paidBy || expense.createdBy;
    const payerName = payerId ? resolveMemberName(payerId) : '';

    let participantNames = '';
    if (expense.splits && expense.splits.length > 0) {
      participantNames = expense.splits.map((s) => resolveMemberName(s.userId)).join(' ');
    }

    let noteText = '';
    if (expense.tags && expense.tags.length > 0) {
      const notes: string[] = [];
      for (const t of expense.tags) {
        if (typeof t === 'string' && t.startsWith('note:')) {
          notes.push(t.slice(5).toLowerCase());
        }
      }
      if (notes.length > 0) noteText = notes.join(' ');
    }

    const fastMatchesAll = tokens.every(
      (token) =>
        descLower.includes(token) ||
        amountStr.includes(token) ||
        amountFixed.includes(token) ||
        currLower.includes(token) ||
        payerName.includes(token) ||
        participantNames.includes(token) ||
        noteText.includes(token)
    );
    if (fastMatchesAll) {
      return true;
    }

    // Only run category inference on rows not already matched by fast text fields
    const category = detectCategory(expense.description, expense.tags);
    const catLower = category.toLowerCase();
    const categoryLabel = (CATEGORIES_METADATA[category]?.label || '').toLowerCase();

    return tokens.every(
      (token) =>
        descLower.includes(token) ||
        amountStr.includes(token) ||
        amountFixed.includes(token) ||
        currLower.includes(token) ||
        payerName.includes(token) ||
        participantNames.includes(token) ||
        noteText.includes(token) ||
        catLower.includes(token) ||
        categoryLabel.includes(token)
    );
  });
}

/**
 * Composes group category chip selection with free-text search cleanly.
 */
export function filterGroupExpensesWithCategory(
  expenses: Expense[],
  query: string,
  selectedCategoryId: string | null,
  getMemberName: (userId: string) => string,
  group?: GroupCategoryContext
): Expense[] {
  let narrowed = expenses;

  if (selectedCategoryId) {
    const effectiveProfile = resolveEffectiveGroupCategoryProfile(group);
    narrowed = expenses.filter(
      (expense) =>
        !expense.isDeleted &&
        resolveExpenseFilterCategoryMeta(expense, group, effectiveProfile).categoryId ===
          selectedCategoryId
    );
  }

  return filterGroupExpenses(narrowed, query, getMemberName);
}
