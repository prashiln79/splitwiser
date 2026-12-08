import { Expense, GroupMember } from '../types';
import { isSettlementOrTransferExpense } from '../services/categoryDetector/groupTemplates';
import { parseExpensePayers } from './balanceCalculator';
import {
  fromMinorUnit,
  normalizeCurrencyCode,
  toMinorUnit,
} from './currency';
import { parseOptionalFirestoreDate } from './firestoreDate';

export type GroupChartTimeframe = '1M' | '3M' | 'ALL';

export interface GroupChartMonthTrendItem {
  monthLabel: string;
  year: number;
  monthIdx: number;
  total: number;
  count: number;
}

export interface GroupChartMemberSpendingItem {
  userId: string;
  userName: string;
  imageUrl?: string;
  totalPaid: number;
  totalShare: number;
  net: number;
  percentage: number;
  isMe: boolean;
}

/**
 * Resolves calendar boundaries for Group Charts timeframes using month-start arithmetic
 * so day-of-month (e.g. 31st) never overflows shorter months and '1M' ("This month")
 * aligns strictly with the current calendar month.
 */
export function filterExpensesByChartTimeframe<T extends Expense>(
  expenses: T[],
  timeframe: GroupChartTimeframe,
  referenceDate: Date = new Date()
): T[] {
  const active = expenses.filter((e) => !e.isDeleted && !isSettlementOrTransferExpense(e));
  if (timeframe === 'ALL') return active;

  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth();
  const nextMonthStartMs = new Date(year, month + 1, 1).getTime();
  const rangeStartMs =
    timeframe === '1M'
      ? new Date(year, month, 1).getTime()
      : new Date(year, month - 2, 1).getTime();

  return active.filter((e) => {
    const parsed = parseOptionalFirestoreDate(e.createdAt);
    if (!parsed) return false;
    const ts = parsed.getTime();
    return ts >= rangeStartMs && ts < nextMonthStartMs;
  });
}

/**
 * Builds the 6-month spending series for Group Charts, isolated by currency,
 * excluding soft-deleted records, settlements, and currency conversions.
 */
export function computeGroupMonthlyTrends(
  expenses: Expense[],
  chartCurrency: string,
  fallbackCurrency: string = 'INR',
  referenceDate: Date = new Date()
): GroupChartMonthTrendItem[] {
  const normalizedTarget = normalizeCurrencyCode(chartCurrency);
  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth();

  const buckets = Array.from({ length: 6 }, (_, index) => {
    const offset = 5 - index;
    const d = new Date(year, month - offset, 1);
    return {
      monthLabel: d.toLocaleDateString('en-US', { month: 'short' }),
      year: d.getFullYear(),
      monthIdx: d.getMonth(),
      minorTotal: 0,
      count: 0,
    };
  });

  for (const exp of expenses) {
    if (exp.isDeleted || isSettlementOrTransferExpense(exp)) continue;
    const expCurr = normalizeCurrencyCode(exp.currency || fallbackCurrency);
    if (expCurr !== normalizedTarget) continue;

    const parsed = parseOptionalFirestoreDate(exp.createdAt);
    if (!parsed) continue;

    const match = buckets.find(
      (b) => b.monthIdx === parsed.getMonth() && b.year === parsed.getFullYear()
    );
    if (match) {
      match.minorTotal += toMinorUnit(exp.amount || 0, normalizedTarget);
      match.count += 1;
    }
  }

  return buckets.map(({ minorTotal, monthLabel, year: bYear, monthIdx, count }) => ({
    monthLabel,
    year: bYear,
    monthIdx,
    total: fromMinorUnit(minorTotal, normalizedTarget),
    count,
  }));
}

/**
 * Calculates the current user's fair share across filtered chart expenses in minor units,
 * falling back to full expense amount for personal expenses without explicit splits.
 */
export function computeUserChartFairShare(
  chartCurrencyExpenses: Array<Expense & { isPersonal?: boolean }>,
  userId: string | undefined,
  currency: string,
  isPersonalGroup: boolean
): number {
  if (!userId) return 0;
  let totalMinor = 0;

  for (const exp of chartCurrencyExpenses) {
    if (exp.isDeleted || isSettlementOrTransferExpense(exp)) continue;
    let share = 0;
    if (exp.splits && exp.splits.length > 0) {
      const mySplit = exp.splits.find((s) => s.userId === userId);
      share = mySplit ? mySplit.amount || 0 : 0;
    } else if (isPersonalGroup || exp.isPersonal) {
      share = exp.amount || 0;
    }
    totalMinor += toMinorUnit(share, currency);
  }

  return fromMinorUnit(totalMinor, currency);
}

/**
 * Computes member-by-member cash paid vs fair share across filtered chart expenses.
 */
export function computeMemberChartSpending(
  chartCurrencyExpenses: Array<Expense & { isPersonal?: boolean }>,
  members: GroupMember[],
  totalSpendingAmount: number,
  currency: string,
  currentUser: {
    uid?: string;
    name?: string | null;
    resolvedPhotoUrl?: string | null;
  } | null,
  isPersonalGroup: boolean
): GroupChartMemberSpendingItem[] {
  const paidMinorMap = new Map<string, number>();
  const shareMinorMap = new Map<string, number>();

  members.forEach((m) => {
    paidMinorMap.set(m.userId, 0);
    shareMinorMap.set(m.userId, 0);
  });

  for (const exp of chartCurrencyExpenses) {
    if (exp.isDeleted || isSettlementOrTransferExpense(exp)) continue;

    const payers = parseExpensePayers(exp);
    for (const payer of payers) {
      paidMinorMap.set(
        payer.userId,
        (paidMinorMap.get(payer.userId) || 0) + toMinorUnit(payer.amount || 0, currency)
      );
    }

    if (exp.splits && exp.splits.length > 0) {
      for (const split of exp.splits) {
        shareMinorMap.set(
          split.userId,
          (shareMinorMap.get(split.userId) || 0) + toMinorUnit(split.amount || 0, currency)
        );
      }
    } else if ((isPersonalGroup || exp.isPersonal) && payers[0]?.userId) {
      const targetUserId = currentUser?.uid || payers[0].userId;
      shareMinorMap.set(
        targetUserId,
        (shareMinorMap.get(targetUserId) || 0) + toMinorUnit(exp.amount || 0, currency)
      );
    }
  }

  return members.map((m) => {
    const paidMinor = paidMinorMap.get(m.userId) || 0;
    const shareMinor = shareMinorMap.get(m.userId) || 0;
    const totalPaid = fromMinorUnit(paidMinor, currency);
    const totalShare = fromMinorUnit(shareMinor, currency);
    const net = fromMinorUnit(paidMinor - shareMinor, currency);
    const percentage = totalSpendingAmount > 0 ? (totalPaid / totalSpendingAmount) * 100 : 0;
    const isMe = Boolean(currentUser?.uid && m.userId === currentUser.uid);
    const name = isMe && currentUser?.name ? currentUser.name : m.userName;
    const photo = isMe ? currentUser?.resolvedPhotoUrl || m.imageUrl : m.imageUrl;

    return {
      userId: m.userId,
      userName: name,
      imageUrl: photo,
      totalPaid,
      totalShare,
      net,
      percentage,
      isMe,
    };
  });
}
