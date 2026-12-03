import { Expense, Group } from '../types';
import { ExpenseCategory } from '../services/categoryDetector/types';
import {
  buildHierarchicalCategoryBreakdown,
  MainCategoryBreakdownItem,
  MainCategoryId,
  SubcategoryBreakdownItem,
} from '../services/categoryDetector/hierarchy';
import {
  buildGroupCategoryBreakdown,
  GroupCategoryBreakdownItem,
  isCategoryClassificationTag,
  isSettlementOrTransferExpense,
} from '../services/categoryDetector/groupTemplates';
import { normalizeCurrencyCode, toMinorUnit, fromMinorUnit } from './currency';

export type {
  MainCategoryBreakdownItem,
  MainCategoryId,
  SubcategoryBreakdownItem,
  GroupCategoryBreakdownItem,
};

export type StatsScopeFilter = 'all' | 'shared' | 'personal';
export type TrendTimeframe = 'daily' | 'weekly' | 'monthly';

export interface ScopedExpense extends Expense {
  groupName?: string;
  category: ExpenseCategory;
  isPersonal?: boolean;
}

export interface CategoryTotal {
  category: string;
  label?: string;
  totalAmount: number;
  yourShare: number;
  count: number;
  percentage: number;
}

export interface GroupSpending {
  groupId: string;
  groupName: string;
  totalAmount: number;
  yourShare: number;
  percentage: number;
}

export interface TrendPoint {
  key: string;
  label: string;
  fullLabel: string;
  amount: number;
  count: number;
  expenses: ScopedExpense[];
}

export interface FinancialInsight {
  id: string;
  title: string;
  value: string;
  detail: string;
  tone: 'neutral' | 'positive' | 'warning';
}

/**
 * Computes how much the given user actually paid for an expense,
 * including multi-payer tags (`payer:<uid>:<amount>`).
 */
export function getUserPaidForExpense(exp: Expense, userId: string): number {
  if (!userId) return 0;
  const payerTags = (exp.tags || []).filter(
    (t) => typeof t === 'string' && t.startsWith('payer:')
  );
  if (payerTags.length > 0) {
    let sum = 0;
    for (const tag of payerTags) {
      const parts = tag.split(':');
      if (parts[1] === userId) {
        const amt = parseFloat(parts[2] || '0');
        if (!isNaN(amt) && amt > 0) sum += amt;
      }
    }
    return sum;
  }
  return exp.paidBy === userId ? exp.amount : 0;
}

/**
 * Computes the user's fair share for an expense without silently counting
 * an entire shared expense when split metadata is missing.
 */
export function getUserShareForExpense(
  exp: Expense & { isPersonal?: boolean },
  userId: string
): number {
  if (!userId) return 0;
  if (exp.splits && exp.splits.length > 0) {
    const found = exp.splits.find((s) => s.userId === userId);
    return found ? found.amount : 0;
  }
  return exp.isPersonal ? exp.amount : 0;
}

function getExpenseTimestampMs(createdAt: Date | string | number): number {
  if (createdAt instanceof Date) return createdAt.getTime();
  if (typeof createdAt === 'number') return createdAt;
  return new Date(createdAt).getTime();
}

export function filterExpensesByScopeAndMonth(
  expenses: ScopedExpense[],
  targetDate: Date,
  scope: StatsScopeFilter
): ScopedExpense[] {
  const targetMonth = targetDate.getMonth();
  const targetYear = targetDate.getFullYear();
  const monthStartMs = new Date(targetYear, targetMonth, 1).getTime();
  const monthEndMs = new Date(targetYear, targetMonth + 1, 1).getTime();

  return expenses.filter((e) => {
    if (e.isDeleted || isSettlementOrTransferExpense(e)) return false;
    if (scope === 'personal' && !e.isPersonal) return false;
    if (scope === 'shared' && e.isPersonal) return false;
    const ts = getExpenseTimestampMs(e.createdAt);
    return ts >= monthStartMs && ts < monthEndMs;
  });
}

export function isolateByCurrency(
  expenses: ScopedExpense[],
  currency: string,
  fallbackCurrency: string = 'INR'
): ScopedExpense[] {
  const target = normalizeCurrencyCode(currency);
  return expenses.filter(
    (e) => !e.isDeleted && normalizeCurrencyCode(e.currency || fallbackCurrency) === target
  );
}

export function aggregateMonthlyStats(
  monthlyExpenses: ScopedExpense[],
  userId: string,
  options?: {
    groupsById?: Map<string, Pick<Group, 'id' | 'name' | 'type' | 'icon' | 'isPersonal' | 'settings'>>;
    fallbackCurrency?: string;
  }
): {
  totalSpending: number;
  totalYouPaid: number;
  totalYourShare: number;
  categoryBreakdown: CategoryTotal[];
  hierarchicalCategories: Array<MainCategoryBreakdownItem<ScopedExpense> | GroupCategoryBreakdownItem<ScopedExpense>>;
  groupBreakdown: GroupSpending[];
  topExpenses: ScopedExpense[];
} {
  const validExpenses = monthlyExpenses.filter(
    (e) => !e.isDeleted && !isSettlementOrTransferExpense(e)
  );
  if (!userId || validExpenses.length === 0) {
    return {
      totalSpending: 0,
      totalYouPaid: 0,
      totalYourShare: 0,
      categoryBreakdown: [],
      hierarchicalCategories: [],
      groupBreakdown: [],
      topExpenses: [],
    };
  }

  const targetCurrency = normalizeCurrencyCode(
    validExpenses[0]?.currency || options?.fallbackCurrency || 'INR'
  );
  let totalSpendingMinor = 0;
  let totalYouPaidMinor = 0;
  let totalYourShareMinor = 0;
  let sharedTotalForGroupsMinor = 0;

  let hasExplicitCategoryTag = false;
  const hasGroupsMap = Boolean(options?.groupsById && options.groupsById.size > 0);

  const catMap = hasGroupsMap
    ? null
    : new Map<ExpenseCategory, { totalMinor: number; yourShareMinor: number; count: number }>();
  const grpMap = new Map<string, { groupName: string; totalMinor: number; yourShareMinor: number }>();

  for (const exp of validExpenses) {
    const expCurr = normalizeCurrencyCode(exp.currency || targetCurrency);
    const amtMinor = toMinorUnit(exp.amount || 0, expCurr);
    const paidMinor = toMinorUnit(getUserPaidForExpense(exp, userId), expCurr);
    const shareMinor = toMinorUnit(getUserShareForExpense(exp, userId), expCurr);
    totalSpendingMinor += amtMinor;
    totalYouPaidMinor += paidMinor;
    totalYourShareMinor += shareMinor;

    if (!hasGroupsMap) {
      if (
        !hasExplicitCategoryTag &&
        (Boolean(exp.categoryId) ||
          Boolean(exp.subcategoryId) ||
          (Array.isArray(exp.tags) && exp.tags.some((t) => isCategoryClassificationTag(t))))
      ) {
        hasExplicitCategoryTag = true;
      }
      if (!hasExplicitCategoryTag && catMap) {
        const prevCat = catMap.get(exp.category);
        if (prevCat) {
          prevCat.totalMinor += amtMinor;
          prevCat.yourShareMinor += shareMinor;
          prevCat.count += 1;
        } else {
          catMap.set(exp.category, {
            totalMinor: amtMinor,
            yourShareMinor: shareMinor,
            count: 1,
          });
        }
      }
    }

    // Exclude personal expenses from shared group breakdown
    if (!exp.isPersonal) {
      sharedTotalForGroupsMinor += amtMinor;
      const gId = exp.groupId;
      const prevGrp = grpMap.get(gId);
      if (prevGrp) {
        prevGrp.totalMinor += amtMinor;
        prevGrp.yourShareMinor += shareMinor;
      } else {
        const gName = exp.groupName || options?.groupsById?.get(gId)?.name || 'Group';
        grpMap.set(gId, {
          groupName: gName,
          totalMinor: amtMinor,
          yourShareMinor: shareMinor,
        });
      }
    }
  }

  const totalSpending = fromMinorUnit(totalSpendingMinor, targetCurrency);
  const totalYouPaid = fromMinorUnit(totalYouPaidMinor, targetCurrency);
  const totalYourShare = fromMinorUnit(totalYourShareMinor, targetCurrency);

  const groupBreakdown: GroupSpending[] = Array.from(grpMap.entries())
    .map(([groupId, data]) => ({
      groupId,
      groupName: data.groupName,
      totalAmount: fromMinorUnit(data.totalMinor, targetCurrency),
      yourShare: fromMinorUnit(data.yourShareMinor, targetCurrency),
      percentage:
        sharedTotalForGroupsMinor > 0 ? (data.totalMinor / sharedTotalForGroupsMinor) * 100 : 0,
    }))
    .sort((a, b) => b.totalAmount - a.totalAmount);

  const topExpenses = [...validExpenses]
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 5);

  const hasGroupContextOrExplicitIds = hasGroupsMap || hasExplicitCategoryTag;

  const hierarchicalCategories = hasGroupContextOrExplicitIds
    ? buildGroupCategoryBreakdown(validExpenses, {
        userId,
        currency: validExpenses[0]?.currency,
        fallbackCurrency: options?.fallbackCurrency,
        groupsById: options?.groupsById,
        crossGroupMode: true,
      }).categories
    : buildHierarchicalCategoryBreakdown(validExpenses, {
        userId,
        currency: validExpenses[0]?.currency,
        fallbackCurrency: options?.fallbackCurrency,
      }).categories;

  const categoryBreakdown: CategoryTotal[] = hasGroupContextOrExplicitIds
    ? hierarchicalCategories.map((c) => ({
        category: c.category,
        label: c.label,
        totalAmount: c.totalAmount,
        yourShare: c.yourShare,
        count: c.count,
        percentage: c.percentage,
      }))
    : Array.from((catMap || new Map()).entries())
        .map(([category, data]) => ({
          category,
          label: category,
          totalAmount: fromMinorUnit(data.totalMinor, targetCurrency),
          yourShare: fromMinorUnit(data.yourShareMinor, targetCurrency),
          count: data.count,
          percentage: totalSpendingMinor > 0 ? (data.totalMinor / totalSpendingMinor) * 100 : 0,
        }))
        .sort((a, b) => b.totalAmount - a.totalAmount);

  return {
    totalSpending,
    totalYouPaid,
    totalYourShare,
    categoryBreakdown,
    hierarchicalCategories,
    groupBreakdown,
    topExpenses,
  };
}

/**
 * Builds interactive trend points for Daily, Weekly, or 6-Month Monthly views.
 * Always currency-isolated and scoped.
 */
export function buildSpendingTrend(
  allExpenses: ScopedExpense[],
  monthlyExpenses: ScopedExpense[],
  selectedDate: Date,
  scope: StatsScopeFilter,
  currency: string,
  timeframe: TrendTimeframe,
  fallbackCurrency: string = 'INR'
): TrendPoint[] {
  const year = selectedDate.getFullYear();
  const month = selectedDate.getMonth();
  const monthShort = selectedDate.toLocaleDateString('en-US', { month: 'short' });

  if (timeframe === 'daily') {
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const buckets: TrendPoint[] = Array.from({ length: daysInMonth }, (_, i) => {
      const day = i + 1;
      return {
        key: `day-${day}`,
        label: String(day),
        fullLabel: `${monthShort} ${day}, ${year}`,
        amount: 0,
        count: 0,
        expenses: [],
      };
    });

    for (const exp of monthlyExpenses) {
      const d = new Date(exp.createdAt);
      const dayIdx = d.getDate() - 1;
      if (dayIdx >= 0 && dayIdx < buckets.length) {
        buckets[dayIdx].amount += exp.amount;
        buckets[dayIdx].count += 1;
        buckets[dayIdx].expenses.push(exp);
      }
    }
    return buckets;
  }

  if (timeframe === 'weekly') {
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const weekRanges = [
      { label: 'W1', start: 1, end: 7 },
      { label: 'W2', start: 8, end: 14 },
      { label: 'W3', start: 15, end: 21 },
      { label: 'W4', start: 22, end: 28 },
    ];
    if (daysInMonth > 28) {
      weekRanges.push({ label: 'W5', start: 29, end: daysInMonth });
    }

    const buckets: TrendPoint[] = weekRanges.map((w) => ({
      key: `week-${w.label}`,
      label: w.label,
      fullLabel: `${monthShort} ${w.start}–${w.end}`,
      amount: 0,
      count: 0,
      expenses: [],
    }));

    for (const exp of monthlyExpenses) {
      const day = new Date(exp.createdAt).getDate();
      const idx = Math.min(Math.floor((day - 1) / 7), buckets.length - 1);
      if (idx >= 0) {
        buckets[idx].amount += exp.amount;
        buckets[idx].count += 1;
        buckets[idx].expenses.push(exp);
      }
    }
    return buckets;
  }

  // Monthly: last 6 months ending at selectedDate — single pass over allExpenses
  const targetCurrency = normalizeCurrencyCode(currency);
  const buckets: TrendPoint[] = [];
  const monthBounds: { startMs: number; endMs: number }[] = [];
  for (let i = 5; i >= 0; i--) {
    const start = new Date(year, month - i, 1);
    const end = new Date(year, month - i + 1, 1);
    const mShort = start.toLocaleDateString('en-US', { month: 'short' });
    buckets.push({
      key: `month-${start.getFullYear()}-${start.getMonth()}`,
      label: mShort,
      fullLabel: `${mShort} ${start.getFullYear()}`,
      amount: 0,
      count: 0,
      expenses: [],
    });
    monthBounds.push({ startMs: start.getTime(), endMs: end.getTime() });
  }

  const windowStartMs = monthBounds[0].startMs;
  const windowEndMs = monthBounds[5].endMs;

  for (const exp of allExpenses) {
    if (exp.isDeleted || isSettlementOrTransferExpense(exp)) continue;
    if (scope === 'personal' && !exp.isPersonal) continue;
    if (scope === 'shared' && exp.isPersonal) continue;
    if (normalizeCurrencyCode(exp.currency || fallbackCurrency) !== targetCurrency) continue;

    const ts = getExpenseTimestampMs(exp.createdAt);
    if (ts < windowStartMs || ts >= windowEndMs) continue;

    for (let idx = 0; idx < 6; idx++) {
      if (ts >= monthBounds[idx].startMs && ts < monthBounds[idx].endMs) {
        buckets[idx].amount += exp.amount;
        buckets[idx].count += 1;
        buckets[idx].expenses.push(exp);
        break;
      }
    }
  }
  return buckets;
}

/**
 * Generates factual, currency-isolated financial insights from real expense data.
 * Accounts for incomplete current-month pacing when comparing against the previous month.
 */
export function generateFinancialInsights({
  allExpenses,
  monthlyExpenses,
  selectedDate,
  isCurrentMonth,
  scope,
  currency,
  categoryBreakdown,
  groupBreakdown,
  formatAmount,
  fallbackCurrency = 'INR',
}: {
  allExpenses: ScopedExpense[];
  monthlyExpenses: ScopedExpense[];
  selectedDate: Date;
  isCurrentMonth: boolean;
  scope: StatsScopeFilter;
  currency: string;
  categoryBreakdown: CategoryTotal[];
  groupBreakdown: GroupSpending[];
  formatAmount: (amt: number, curr?: string) => string;
  fallbackCurrency?: string;
}): FinancialInsight[] {
  if (monthlyExpenses.length === 0) return [];

  const insights: FinancialInsight[] = [];
  const totalSpending = monthlyExpenses.reduce((s, e) => s + e.amount, 0);
  const year = selectedDate.getFullYear();
  const month = selectedDate.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const activeDays = isCurrentMonth
    ? Math.max(1, Math.min(new Date().getDate(), daysInMonth))
    : daysInMonth;

  // 1. Month-over-Month pacing comparison (single pass using timestamp bounds)
  const prevMonthDate = new Date(year, month - 1, 1);
  const prevYear = prevMonthDate.getFullYear();
  const prevMonth = prevMonthDate.getMonth();
  const prevDaysInMonth = new Date(prevYear, prevMonth + 1, 0).getDate();
  const prevCutoffDay = isCurrentMonth
    ? Math.min(activeDays, prevDaysInMonth)
    : prevDaysInMonth;

  const prevStartMs = prevMonthDate.getTime();
  const prevCutoffEndMs = new Date(prevYear, prevMonth, prevCutoffDay + 1).getTime();
  const targetCurrency = normalizeCurrencyCode(currency);

  let prevComparableTotal = 0;
  for (const e of allExpenses) {
    if (e.isDeleted || isSettlementOrTransferExpense(e)) continue;
    if (scope === 'personal' && !e.isPersonal) continue;
    if (scope === 'shared' && e.isPersonal) continue;
    if (normalizeCurrencyCode(e.currency || fallbackCurrency) !== targetCurrency) continue;
    const ts = getExpenseTimestampMs(e.createdAt);
    if (ts >= prevStartMs && ts < prevCutoffEndMs) {
      prevComparableTotal += e.amount;
    }
  }

  if (prevComparableTotal > 0 && totalSpending > 0) {
    const pctChange = ((totalSpending - prevComparableTotal) / prevComparableTotal) * 100;
    const prevShort = prevMonthDate.toLocaleDateString('en-US', { month: 'short' });
    const currShort = selectedDate.toLocaleDateString('en-US', { month: 'short' });
    const periodNote = isCurrentMonth
      ? `${currShort} 1–${activeDays} vs ${prevShort} 1–${prevCutoffDay}`
      : `${currShort} vs ${prevShort}`;

    const absPct = Math.abs(pctChange).toFixed(0);
    insights.push({
      id: 'mom-change',
      title: pctChange > 2 ? 'Spending Up' : pctChange < -2 ? 'Spending Down' : 'Steady Pace',
      value: `${pctChange >= 0 ? '+' : '-'}${absPct}%`,
      detail: `${periodNote} (${formatAmount(prevComparableTotal, currency)} prior)`,
      tone: pctChange > 10 ? 'warning' : pctChange < -5 ? 'positive' : 'neutral',
    });
  }

  // 2. Highest Spending Category
  if (categoryBreakdown.length > 0) {
    const topCat = categoryBreakdown[0];
    insights.push({
      id: 'top-category',
      title: 'Top Category',
      value: topCat.label || topCat.category,
      detail: `${formatAmount(topCat.totalAmount, currency)} (${topCat.percentage.toFixed(0)}% of spend)`,
      tone: 'neutral',
    });
  }

  // 3. Average Daily Spending
  const avgDaily = totalSpending / activeDays;
  insights.push({
    id: 'avg-daily',
    title: 'Daily Average',
    value: formatAmount(avgDaily, currency),
    detail: `Across ${activeDays} ${activeDays === 1 ? 'day' : 'days'} in ${selectedDate.toLocaleDateString('en-US', { month: 'short' })}`,
    tone: 'neutral',
  });

  // 4. Highest Spending Day (when >= 2 distinct days have transactions)
  const dayTotals = new Map<number, number>();
  for (const exp of monthlyExpenses) {
    const day = new Date(exp.createdAt).getDate();
    dayTotals.set(day, (dayTotals.get(day) || 0) + exp.amount);
  }
  if (dayTotals.size >= 2) {
    let peakDay = 1;
    let peakAmt = 0;
    dayTotals.forEach((amt, day) => {
      if (amt > peakAmt) {
        peakAmt = amt;
        peakDay = day;
      }
    });
    const mShort = selectedDate.toLocaleDateString('en-US', { month: 'short' });
    insights.push({
      id: 'peak-day',
      title: 'Peak Day',
      value: `${mShort} ${peakDay}`,
      detail: `${formatAmount(peakAmt, currency)} recorded`,
      tone: 'neutral',
    });
  }

  // 5. Highest Spending Shared Group (if >1 shared group)
  if (scope !== 'personal' && groupBreakdown.length > 1) {
    const topGrp = groupBreakdown[0];
    insights.push({
      id: 'top-group',
      title: 'Top Group',
      value: topGrp.groupName,
      detail: `${formatAmount(topGrp.totalAmount, currency)} (${topGrp.percentage.toFixed(0)}%)`,
      tone: 'neutral',
    });
  }

  return insights;
}
