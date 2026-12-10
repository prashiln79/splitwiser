import { Expense } from '../types';
import { detectCategory } from '../services/categoryDetector';
import { CATEGORIES_METADATA } from '../services/categoryDetector/categories';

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
