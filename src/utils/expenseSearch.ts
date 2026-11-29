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

  return expenses.filter((expense) => {
    const category = detectCategory(expense.description, expense.tags);
    const categoryLabel = CATEGORIES_METADATA[category]?.label || '';
    const payerId = expense.paidBy || expense.createdBy;
    const payerName = payerId ? getMemberName(payerId) : '';
    const participantNames = (expense.splits || [])
      .map((s) => getMemberName(s.userId))
      .join(' ');
    const noteText = (expense.tags || [])
      .filter((t) => typeof t === 'string' && t.startsWith('note:'))
      .map((t) => t.slice(5))
      .join(' ');

    const searchable = [
      expense.description || '',
      String(expense.amount),
      expense.amount.toFixed(2),
      expense.currency || 'INR',
      category,
      categoryLabel,
      payerName,
      participantNames,
      noteText,
    ]
      .join(' ')
      .toLowerCase();

    return tokens.every((token) => searchable.includes(token));
  });
}
