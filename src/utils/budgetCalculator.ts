import {
  BudgetHealthStatus,
  BudgetPeriodHistoryItem,
  BudgetPeriodType,
  BudgetPeriodWindow,
  CategoryBudgetAllocation,
  CategoryBudgetStatus,
  CurrencyConversionRecord,
  Expense,
  Group,
  GroupBudget,
  GroupBudgetStatusSummary,
  GroupMember,
  OtherCurrencySpending,
} from '../types';
import {
  formatCurrency,
  fromMinorUnit,
  isValidFinancialAmount,
  normalizeCurrencyCode,
  toMinorUnit,
} from './currency';
import {
  MAIN_CATEGORIES_CONFIG,
  MainCategoryId,
  resolveExpenseCategoryHierarchy,
  getMainCategoryForLegacy,
} from '../services/categoryDetector/hierarchy';

export const DEFAULT_BUDGET_WARNING_THRESHOLDS = [75, 90, 100];

// ─── Permission Policy ────────────────────────────────────────────────────────

/**
 * Evaluates whether a user is authorized to create, edit, or delete a shared group budget
 * according to the group's membership and `settings.memberPermissions` policy.
 */
export function canUserManageGroupBudget(
  group: Pick<Group, 'id' | 'createdBy' | 'isPersonal' | 'type' | 'memberIds' | 'settings' | 'isDeleted'> | null | undefined,
  members: GroupMember[],
  userId?: string | null
): { allowed: boolean; reason?: string } {
  if (!userId || !userId.trim()) {
    return { allowed: false, reason: 'You must be signed in to manage a group budget.' };
  }
  if (!group || group.isDeleted) {
    return { allowed: false, reason: 'Group not found.' };
  }
  if (group.isPersonal || group.type === 'personal') {
    return { allowed: false, reason: 'Group budgets are only available for shared groups.' };
  }

  const memberRecord = members.find((m) => m.userId === userId);
  const isMember = Boolean(memberRecord) || (Array.isArray(group.memberIds) && group.memberIds.includes(userId));
  if (!isMember) {
    return { allowed: false, reason: 'Only members of this group can manage its budget.' };
  }

  const permPolicy = group.settings?.memberPermissions || 'anyone';
  if (permPolicy === 'admin_only') {
    const isAdmin = memberRecord?.role === 'admin' || group.createdBy === userId;
    if (!isAdmin) {
      return {
        allowed: false,
        reason: 'Only group admins can create, edit, or delete the budget under current group permissions.',
      };
    }
  }

  return { allowed: true };
}

// ─── Calendar Boundaries ──────────────────────────────────────────────────────

export function normalizeDateStart(d: Date | number | string): Date {
  const date = new Date(d);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

export function normalizeDateEnd(d: Date | number | string): Date {
  const date = new Date(d);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

function toIsoDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export interface BudgetLineSummary {
  text: string;
  status: BudgetHealthStatus;
}

export function isBudgetAboutToBreach(
  summary?: GroupBudgetStatusSummary | null
): boolean {
  if (!summary) return false;
  return (
    summary.status === 'approaching' ||
    summary.status === 'reached' ||
    summary.status === 'over'
  );
}

/**
 * Formats a compact single-line budget status summary (remaining-first)
 * shared across Home screen cards and Group Details header.
 */
export function formatGroupBudgetLine(
  summary?: GroupBudgetStatusSummary | null
): BudgetLineSummary | null {
  if (!summary) return null;
  if (summary.status === 'over') {
    return {
      text: `Over budget by ${formatCurrency(summary.overBudgetAmount, summary.currency)}`,
      status: summary.status,
    };
  }
  if (summary.status === 'reached') {
    return {
      text: `Budget reached (${formatCurrency(summary.budgetAmount, summary.currency)})`,
      status: summary.status,
    };
  }
  return {
    text: `Budget: ${formatCurrency(Math.max(0, summary.remainingAmount), summary.currency)} left of ${formatCurrency(summary.budgetAmount, summary.currency)}`,
    status: summary.status,
  };
}

/**
 * Computes the calendar window `[startDate, endDate]` for a budget at `referenceDate`.
 * - Weekly uses Monday 00:00 -> Sunday 23:59:59.999 local calendar weeks.
 * - Monthly uses 1st -> last day of the calendar month.
 * - Trip / Custom use the explicit configured start & end dates (inclusive full days).
 */
export function getBudgetPeriodWindow(
  budget: Pick<GroupBudget, 'periodType' | 'startDate' | 'endDate'>,
  referenceDate: Date = new Date()
): BudgetPeriodWindow {
  const ref = new Date(referenceDate);

  if (budget.periodType === 'weekly') {
    const dayOfWeek = ref.getDay(); // 0=Sun, 1=Mon...
    const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + diffToMon, 0, 0, 0, 0);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6, 23, 59, 59, 999);

    const startLabel = monday.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const endLabel = sunday.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return {
      periodType: 'weekly',
      periodKey: `W_${toIsoDateStr(monday)}`,
      label: `Week of ${startLabel} – ${endLabel}`,
      startDate: monday,
      endDate: sunday,
      isCompleted: ref.getTime() > sunday.getTime(),
      isUpcoming: ref.getTime() < monday.getTime(),
    };
  }

  if (budget.periodType === 'monthly') {
    const monthStart = new Date(ref.getFullYear(), ref.getMonth(), 1, 0, 0, 0, 0);
    const monthEnd = new Date(ref.getFullYear(), ref.getMonth() + 1, 0, 23, 59, 59, 999);
    const ym = `${ref.getFullYear()}-${String(ref.getMonth() + 1).padStart(2, '0')}`;
    const label = monthStart.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    return {
      periodType: 'monthly',
      periodKey: `M_${ym}`,
      label,
      startDate: monthStart,
      endDate: monthEnd,
      isCompleted: ref.getTime() > monthEnd.getTime(),
      isUpcoming: ref.getTime() < monthStart.getTime(),
    };
  }

  // Trip or Custom: explicit bounded window
  const start = normalizeDateStart(budget.startDate);
  const end = normalizeDateEnd(budget.endDate || budget.startDate);
  const startLabel = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const endLabel = end.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: start.getFullYear() !== end.getFullYear() ? 'numeric' : undefined,
  });
  const prefix = budget.periodType === 'trip' ? 'Trip' : 'Custom';
  return {
    periodType: budget.periodType,
    periodKey: `${budget.periodType.toUpperCase()}_${toIsoDateStr(start)}_${toIsoDateStr(end)}`,
    label: `${prefix}: ${startLabel} – ${endLabel}`,
    startDate: start,
    endDate: end,
    isCompleted: ref.getTime() > end.getTime(),
    isUpcoming: ref.getTime() < start.getTime(),
  };
}

// ─── Validation ───────────────────────────────────────────────────────────────

export interface BudgetValidationInput {
  amount: number;
  currency: string;
  periodType: BudgetPeriodType;
  startDate: Date;
  endDate?: Date;
  categoryBudgets?: CategoryBudgetAllocation[];
  warningThresholds?: number[];
}

export function validateBudgetInput(input: BudgetValidationInput): {
  isValid: boolean;
  errorMessage?: string;
} {
  const normCurr = normalizeCurrencyCode(input.currency);
  const amountCheck = isValidFinancialAmount(input.amount, normCurr);
  if (!amountCheck.isValid) {
    return {
      isValid: false,
      errorMessage: amountCheck.errorMessage || 'Please enter a valid positive budget amount.',
    };
  }

  if (!['weekly', 'monthly', 'trip', 'custom'].includes(input.periodType)) {
    return { isValid: false, errorMessage: 'Invalid budget period type.' };
  }

  if (input.periodType === 'trip' || input.periodType === 'custom') {
    const s = new Date(input.startDate);
    const e = input.endDate ? new Date(input.endDate) : null;
    if (isNaN(s.getTime()) || !e || isNaN(e.getTime())) {
      return {
        isValid: false,
        errorMessage: 'Please specify valid start and end dates for this budget period.',
      };
    }
    if (normalizeDateEnd(e).getTime() < normalizeDateStart(s).getTime()) {
      return {
        isValid: false,
        errorMessage: 'End date cannot be earlier than the start date.',
      };
    }
  }

  const budgetMinor = toMinorUnit(input.amount, normCurr);
  const allocations = input.categoryBudgets || [];
  let allocatedMinor = 0;
  const seenCats = new Set<string>();

  for (const alloc of allocations) {
    const mainCat = getMainCategoryForLegacy(alloc.category);
    if (seenCats.has(mainCat)) {
      return {
        isValid: false,
        errorMessage: `Duplicate category allocation for ${MAIN_CATEGORIES_CONFIG[mainCat]?.label || mainCat}.`,
      };
    }
    seenCats.add(mainCat);

    const catCheck = isValidFinancialAmount(alloc.amount, normCurr);
    if (!catCheck.isValid) {
      return {
        isValid: false,
        errorMessage:
          catCheck.errorMessage ||
          `Category budget for ${MAIN_CATEGORIES_CONFIG[mainCat]?.label || mainCat} must be greater than zero.`,
      };
    }
    allocatedMinor += toMinorUnit(alloc.amount, normCurr);
  }

  if (allocatedMinor > budgetMinor) {
    const excess = fromMinorUnit(allocatedMinor - budgetMinor, normCurr);
    return {
      isValid: false,
      errorMessage: `Category budget allocations exceed the overall budget by ${excess} ${normCurr}. Reduce category allocations or increase the total budget.`,
    };
  }

  return { isValid: true };
}

// ─── Health & Calculation Engine ──────────────────────────────────────────────

export function resolveBudgetHealthStatus(
  spentMinor: number,
  budgetMinor: number,
  approachingThresholdPct: number = 75
): BudgetHealthStatus {
  if (budgetMinor <= 0) return spentMinor > 0 ? 'over' : 'within';
  if (spentMinor > budgetMinor) return 'over';
  if (spentMinor === budgetMinor) return 'reached';
  const pct = (spentMinor / budgetMinor) * 100;
  if (pct >= approachingThresholdPct) return 'approaching';
  return 'within';
}

function isSettlementPseudoExpense(e: Expense): boolean {
  if (!e) return true;
  if (Array.isArray(e.tags) && e.tags.some((t) => typeof t === 'string' && t.toLowerCase() === 'settlement')) {
    return true;
  }
  return false;
}

/**
 * Pure group budget calculation engine.
 * - Uses FULL expense amount (not split share) for group consumption.
 * - Strictly excludes deleted, personal, out-of-window, wrong-group expenses, and settlements.
 * - Strictly isolates currencies: never subtracts foreign-currency expenses from `budget.currency`.
 */
export function calculateGroupBudgetStatus(
  budget: GroupBudget,
  expenses: Expense[],
  referenceDate: Date = new Date(),
  conversions: CurrencyConversionRecord[] = [],
  options?: { isPersonalGroup?: boolean }
): GroupBudgetStatusSummary {
  const budgetCurr = normalizeCurrencyCode(budget.currency || 'INR');
  const window = getBudgetPeriodWindow(budget, referenceDate);
  const startMs = window.startDate.getTime();
  const endMs = window.endDate.getTime();
  const budgetMinor = toMinorUnit(budget.amount, budgetCurr);
  const thresholds =
    Array.isArray(budget.warningThresholds) && budget.warningThresholds.length > 0
      ? [...budget.warningThresholds].filter((n) => n > 0).sort((a, b) => a - b)
      : [...DEFAULT_BUDGET_WARNING_THRESHOLDS];
  const lowestThreshold = thresholds[0] ?? 75;

  if (options?.isPersonalGroup || budget.isDeleted) {
    return {
      budget,
      currency: budgetCurr,
      window,
      budgetAmount: fromMinorUnit(budgetMinor, budgetCurr),
      totalSpent: 0,
      remainingAmount: fromMinorUnit(budgetMinor, budgetCurr),
      overBudgetAmount: 0,
      percentageConsumed: 0,
      status: 'within',
      allocatedBudgetTotal: 0,
      unallocatedBudget: fromMinorUnit(budgetMinor, budgetCurr),
      unallocatedSpent: 0,
      eligibleExpenses: [],
      categoryStatuses: [],
      otherCurrencySpending: [],
      crossedThresholds: [],
      highestCrossedThreshold: null,
    };
  }

  // Deduplicate eligible expenses by ID just in case caller merged remote + local lists
  const seenIds = new Set<string>();
  const eligibleSameCurrency: Expense[] = [];
  const otherCurrMap = new Map<string, { minorSum: number; count: number }>();

  for (const exp of expenses) {
    if (!exp || !exp.id) continue;
    if (seenIds.has(exp.id)) continue;
    seenIds.add(exp.id);

    if (exp.isDeleted) continue;
    if (exp.groupId !== budget.groupId) continue;
    if ((exp as any).isPersonal) continue;
    if (isSettlementPseudoExpense(exp)) continue;

    const expTime = new Date(exp.createdAt).getTime();
    if (isNaN(expTime) || expTime < startMs || expTime > endMs) continue;

    const expCurr = normalizeCurrencyCode(exp.currency || budgetCurr);
    if (expCurr === budgetCurr) {
      eligibleSameCurrency.push(exp);
    } else {
      const prev = otherCurrMap.get(expCurr) || { minorSum: 0, count: 0 };
      prev.minorSum += toMinorUnit(exp.amount || 0, expCurr);
      prev.count += 1;
      otherCurrMap.set(expCurr, prev);
    }
  }

  // Sort eligible expenses newest-first for UI inspection
  eligibleSameCurrency.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  // Sum full expense amounts in integer minor units
  let totalSpentMinor = 0;
  const spentByCategoryMinor = new Map<MainCategoryId, { minor: number; expenses: Expense[] }>();

  for (const exp of eligibleSameCurrency) {
    const amtMinor = toMinorUnit(exp.amount || 0, budgetCurr);
    totalSpentMinor += amtMinor;

    const resolvedCat = resolveExpenseCategoryHierarchy(exp).mainCategory;
    const prevCat = spentByCategoryMinor.get(resolvedCat) || { minor: 0, expenses: [] };
    prevCat.minor += amtMinor;
    prevCat.expenses.push(exp);
    spentByCategoryMinor.set(resolvedCat, prevCat);
  }

  // Map normalized category allocations
  const allocMapMinor = new Map<MainCategoryId, number>();
  let allocatedMinorTotal = 0;
  for (const alloc of budget.categoryBudgets || []) {
    const mainCat = getMainCategoryForLegacy(alloc.category);
    const allocMinor = toMinorUnit(alloc.amount, budgetCurr);
    if (allocMinor > 0) {
      allocMapMinor.set(mainCat, (allocMapMinor.get(mainCat) || 0) + allocMinor);
      allocatedMinorTotal += allocMinor;
    }
  }

  const allCategoryKeys = new Set<MainCategoryId>([
    ...allocMapMinor.keys(),
    ...spentByCategoryMinor.keys(),
  ]);

  let unallocatedSpentMinor = 0;
  const categoryStatuses: CategoryBudgetStatus[] = [];

  for (const mainCat of allCategoryKeys) {
    const cfg = MAIN_CATEGORIES_CONFIG[mainCat] || MAIN_CATEGORIES_CONFIG.Uncategorized;
    const catBudgetMinor = allocMapMinor.get(mainCat) || 0;
    const catSpend = spentByCategoryMinor.get(mainCat);
    const catSpentMinor = catSpend ? catSpend.minor : 0;
    const catExpenses = catSpend ? catSpend.expenses : [];
    const isAllocated = catBudgetMinor > 0;

    if (!isAllocated) {
      unallocatedSpentMinor += catSpentMinor;
    }

    const catBudgetDec = isAllocated ? fromMinorUnit(catBudgetMinor, budgetCurr) : null;
    const catSpentDec = fromMinorUnit(catSpentMinor, budgetCurr);
    const catRemainingDec = isAllocated
      ? fromMinorUnit(catBudgetMinor - catSpentMinor, budgetCurr)
      : null;
    const catPctOfAlloc = isAllocated
      ? (catSpentMinor / catBudgetMinor) * 100
      : null;
    const catPctOfTotal = totalSpentMinor > 0 ? (catSpentMinor / totalSpentMinor) * 100 : 0;

    categoryStatuses.push({
      category: mainCat,
      label: cfg.label,
      color: cfg.color,
      bgColor: cfg.bgColor,
      isAllocated,
      budgetedAmount: catBudgetDec,
      spentAmount: catSpentDec,
      remainingAmount: catRemainingDec,
      percentageOfCategoryBudget: catPctOfAlloc,
      percentageOfTotalSpent: catPctOfTotal,
      count: catExpenses.length,
      status: isAllocated
        ? resolveBudgetHealthStatus(catSpentMinor, catBudgetMinor, lowestThreshold)
        : 'unallocated',
      expenses: catExpenses,
    });
  }

  // Sort: allocated budgets first (highest % consumed / spent), then unallocated categories by spent desc
  categoryStatuses.sort((a, b) => {
    if (a.isAllocated !== b.isAllocated) return a.isAllocated ? -1 : 1;
    return b.spentAmount - a.spentAmount;
  });

  // Explicit conversion totals for other currencies (never mixed with unconverted spending)
  const convertedMapMinor = new Map<string, number>();
  for (const conv of conversions) {
    if (conv.isDeleted || conv.groupId !== budget.groupId) continue;
    const convTime = new Date(conv.createdAt).getTime();
    if (isNaN(convTime) || convTime < startMs || convTime > endMs) continue;
    if (normalizeCurrencyCode(conv.targetCurrency) === budgetCurr) {
      const srcCurr = normalizeCurrencyCode(conv.sourceCurrency);
      convertedMapMinor.set(
        srcCurr,
        (convertedMapMinor.get(srcCurr) || 0) + conv.targetAmountMinor
      );
    }
  }

  const otherCurrencySpending: OtherCurrencySpending[] = Array.from(otherCurrMap.entries())
    .map(([curr, info]) => {
      const explicitConvMinor = convertedMapMinor.get(curr);
      return {
        currency: curr,
        amount: fromMinorUnit(info.minorSum, curr),
        count: info.count,
        explicitConvertedAmount:
          explicitConvMinor !== undefined
            ? fromMinorUnit(explicitConvMinor, budgetCurr)
            : undefined,
      };
    })
    .sort((a, b) => b.amount - a.amount);

  const totalSpent = fromMinorUnit(totalSpentMinor, budgetCurr);
  const budgetAmount = fromMinorUnit(budgetMinor, budgetCurr);
  const remainingAmount = fromMinorUnit(budgetMinor - totalSpentMinor, budgetCurr);
  const overBudgetAmount = totalSpentMinor > budgetMinor ? fromMinorUnit(totalSpentMinor - budgetMinor, budgetCurr) : 0;
  const percentageConsumed = budgetMinor > 0 ? (totalSpentMinor / budgetMinor) * 100 : 0;
  const status = resolveBudgetHealthStatus(totalSpentMinor, budgetMinor, lowestThreshold);

  const crossedThresholds = thresholds.filter((t) => percentageConsumed >= t);
  const highestCrossedThreshold =
    crossedThresholds.length > 0 ? crossedThresholds[crossedThresholds.length - 1] : null;

  return {
    budget,
    currency: budgetCurr,
    window,
    budgetAmount,
    totalSpent,
    remainingAmount,
    overBudgetAmount,
    percentageConsumed,
    status,
    allocatedBudgetTotal: fromMinorUnit(allocatedMinorTotal, budgetCurr),
    unallocatedBudget: fromMinorUnit(Math.max(0, budgetMinor - allocatedMinorTotal), budgetCurr),
    unallocatedSpent: fromMinorUnit(unallocatedSpentMinor, budgetCurr),
    eligibleExpenses: eligibleSameCurrency,
    categoryStatuses,
    otherCurrencySpending,
    crossedThresholds,
    highestCrossedThreshold,
  };
}

/**
 * Generates completed past period summaries for recurring budgets (`weekly` / `monthly`)
 * or completed fixed-date (`trip` / `custom`) budgets.
 */
export function getCompletedBudgetPeriods(
  budget: GroupBudget,
  expenses: Expense[],
  referenceDate: Date = new Date(),
  maxPeriods: number = 6,
  options?: { isPersonalGroup?: boolean }
): BudgetPeriodHistoryItem[] {
  if (budget.isDeleted || options?.isPersonalGroup) return [];

  if (budget.periodType === 'trip' || budget.periodType === 'custom') {
    const window = getBudgetPeriodWindow(budget, referenceDate);
    if (!window.isCompleted) return [];
    const summary = calculateGroupBudgetStatus(budget, expenses, window.endDate, [], options);
    return [
      {
        window,
        budgetAmount: summary.budgetAmount,
        totalSpent: summary.totalSpent,
        remainingAmount: summary.remainingAmount,
        percentageConsumed: summary.percentageConsumed,
        status: summary.status,
        expenseCount: summary.eligibleExpenses.length,
      },
    ];
  }

  const history: BudgetPeriodHistoryItem[] = [];
  const budgetStartMs = normalizeDateStart(budget.startDate || budget.createdAt).getTime();

  for (let i = 1; i <= maxPeriods; i++) {
    const ref = new Date(referenceDate);
    if (budget.periodType === 'monthly') {
      ref.setDate(1);
      ref.setMonth(ref.getMonth() - i);
    } else {
      ref.setDate(ref.getDate() - i * 7);
    }

    const window = getBudgetPeriodWindow(budget, ref);
    const summary = calculateGroupBudgetStatus(budget, expenses, window.startDate, [], options);

    // Include period if budget already existed in that period OR if historical expenses exist there
    if (window.endDate.getTime() < budgetStartMs && summary.eligibleExpenses.length === 0) {
      continue;
    }

    history.push({
      window,
      budgetAmount: summary.budgetAmount,
      totalSpent: summary.totalSpent,
      remainingAmount: summary.remainingAmount,
      percentageConsumed: summary.percentageConsumed,
      status: summary.status,
      expenseCount: summary.eligibleExpenses.length,
    });
  }

  return history;
}
