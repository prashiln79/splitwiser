import { APP_LIMITS } from '../constants/limits';
import { getCurrencyDecimals } from './currency';

/**
 * Financial calculation engine using minor currency units (integer cents/paise/yen/fils)
 * to guarantee exact reconciliation with zero floating-point arithmetic drift.
 */

function getFactor(currency?: string): number {
  const decimals = currency ? getCurrencyDecimals(currency) : 2;
  return Math.pow(10, decimals);
}

export const toCents = (val: number | string | undefined | null, currency?: string): number => {
  if (val === undefined || val === null || val === '') return 0;
  const factor = getFactor(currency);
  if (typeof val === 'number') {
    if (isNaN(val) || !isFinite(val)) return 0;
    const rounded = Math.round(val * factor);
    return Number.isSafeInteger(rounded) ? rounded : 0;
  }
  const clean = String(val).replace(/[^0-9.-]/g, '');
  const parsed = parseFloat(clean);
  if (isNaN(parsed) || !isFinite(parsed)) return 0;
  const rounded = Math.round(parsed * factor);
  return Number.isSafeInteger(rounded) ? rounded : 0;
};

export const fromCents = (cents: number, currency?: string): number => {
  if (isNaN(cents) || !isFinite(cents)) return 0;
  const factor = getFactor(currency);
  return Math.round(cents) / factor;
};

export const formatCents = (cents: number, currencyPrefix: string = '₹', currencyCode?: string): string => {
  const decimals = currencyCode ? getCurrencyDecimals(currencyCode) : 2;
  const factor = Math.pow(10, decimals);
  if (isNaN(cents) || !isFinite(cents)) return `${currencyPrefix}${(0).toFixed(decimals)}`;
  const isNegative = cents < 0;
  const abs = Math.abs(cents);
  const formatted = (abs / factor).toFixed(decimals);
  return `${isNegative ? '-' : ''}${currencyPrefix}${formatted}`;
};

/**
 * Distribute total cents equally across N participants.
 * Distributes remainder pennies 1-by-1 to the first remainder participants.
 */
export const distributeCentsEqually = (totalCents: number, count: number): number[] => {
  if (count <= 0) return [];
  const base = Math.floor(totalCents / count);
  let remainder = totalCents - base * count;
  const result: number[] = [];
  for (let i = 0; i < count; i++) {
    result.push(base + (i < remainder ? 1 : 0));
  }
  return result;
};

/**
 * Proportional share allocation by integer weights/shares.
 * Any remainder pennies are allocated to active share participants.
 */
export const distributeCentsByShares = (
  totalCents: number,
  participants: { id: string; shares: number }[]
): { id: string; cents: number }[] => {
  const sanitized = participants.map((p) => ({
    id: p.id,
    shares: Math.min(Math.max(0, Math.floor(p.shares || 0)), APP_LIMITS.SPLIT.MAX_SHARES_PER_PERSON),
  }));
  const totalShares = sanitized.reduce((acc, p) => acc + p.shares, 0);
  if (totalShares <= 0 || totalCents <= 0) {
    return sanitized.map((p) => ({ id: p.id, cents: 0 }));
  }

  let distributed = 0;
  const result = sanitized.map((p) => {
    if (p.shares <= 0) return { id: p.id, cents: 0 };
    const shareCents = Math.floor((totalCents * p.shares) / totalShares);
    distributed += shareCents;
    return { id: p.id, cents: shareCents };
  });

  let remainder = totalCents - distributed;
  for (let i = 0; i < result.length && remainder > 0; i++) {
    if (sanitized[i].shares > 0) {
      result[i].cents += 1;
      remainder -= 1;
    }
  }

  return result;
};

/**
 * Proportional allocation by percentage (0 - 100%).
 * Any 1-cent rounding difference is adjusted across active participants.
 */
export const distributeCentsByPercentages = (
  totalCents: number,
  participants: { id: string; pct: number }[]
): { id: string; cents: number }[] => {
  let distributed = 0;
  const result = participants.map((p) => {
    if (p.pct <= 0) return { id: p.id, cents: 0 };
    const shareCents = Math.floor((totalCents * p.pct) / 100);
    distributed += shareCents;
    return { id: p.id, cents: shareCents };
  });

  let remainder = totalCents - distributed;
  for (let i = 0; i < result.length && remainder > 0; i++) {
    if (participants[i].pct > 0) {
      result[i].cents += 1;
      remainder -= 1;
    }
  }

  return result;
};

/**
 * Adjustment split: base equal split + individual +/- adjustments.
 * Requirements: sum of adjustments must equal 0, and no member's final share can be negative.
 */
export const calculateAdjustmentSplits = (
  totalCents: number,
  participantIds: string[],
  adjustmentsInCents: Record<string, number>
): {
  splits: { id: string; cents: number; baseCents: number; adjustmentCents: number }[];
  netAdjustmentCents: number;
  isValid: boolean;
  errorMessage?: string;
} => {
  const count = participantIds.length;
  if (count === 0) {
    return { splits: [], netAdjustmentCents: 0, isValid: false, errorMessage: 'No participants selected.' };
  }

  const baseCentsList = distributeCentsEqually(totalCents, count);
  let netAdjustment = 0;
  let hasNegative = false;

  const splits = participantIds.map((id, index) => {
    const baseCents = baseCentsList[index];
    const adj = adjustmentsInCents[id] || 0;
    netAdjustment += adj;
    const finalCents = baseCents + adj;
    if (finalCents < 0) hasNegative = true;
    return {
      id,
      cents: Math.max(0, finalCents),
      baseCents,
      adjustmentCents: adj,
    };
  });

  if (hasNegative) {
    return {
      splits,
      netAdjustmentCents: netAdjustment,
      isValid: false,
      errorMessage: 'Individual adjusted shares cannot be negative.',
    };
  }

  if (netAdjustment !== 0) {
    return {
      splits,
      netAdjustmentCents: netAdjustment,
      isValid: false,
      errorMessage: `Adjustments must net to 0. Currently off by ${formatCents(Math.abs(netAdjustment))}.`,
    };
  }

  return { splits, netAdjustmentCents: netAdjustment, isValid: true };
};

export interface ItemizedBillItem {
  id: string;
  title: string;
  amountCents: number;
  assignedMemberIds: string[];
}

/**
 * Itemized bill calculation: distributes each line item equally among assigned participants,
 * and distributes tax + tip proportionally based on item subtotals.
 */
export const calculateItemizedSplits = (
  items: ItemizedBillItem[],
  taxCents: number,
  tipCents: number,
  allMemberIds: string[]
): {
  memberTotals: Record<string, { itemCents: number; taxTipCents: number; totalCents: number }>;
  itemsSubtotalCents: number;
  grandTotalCents: number;
  isValid: boolean;
  errorMessage?: string;
} => {
  const memberTotals: Record<string, { itemCents: number; taxTipCents: number; totalCents: number }> = {};
  allMemberIds.forEach((uid) => {
    memberTotals[uid] = { itemCents: 0, taxTipCents: 0, totalCents: 0 };
  });

  let itemsSubtotalCents = 0;

  for (const item of items) {
    itemsSubtotalCents += item.amountCents;
    const assigned = item.assignedMemberIds.filter((uid) => allMemberIds.includes(uid));
    if (assigned.length === 0) continue;

    const distributed = distributeCentsEqually(item.amountCents, assigned.length);
    assigned.forEach((uid, idx) => {
      if (!memberTotals[uid]) {
        memberTotals[uid] = { itemCents: 0, taxTipCents: 0, totalCents: 0 };
      }
      memberTotals[uid].itemCents += distributed[idx];
    });
  }

  const taxTipTotalCents = Math.max(0, taxCents) + Math.max(0, tipCents);
  const grandTotalCents = itemsSubtotalCents + taxTipTotalCents;

  if (taxTipTotalCents > 0 && itemsSubtotalCents > 0) {
    const taxTipParticipants = allMemberIds.map((uid) => ({
      id: uid,
      shares: memberTotals[uid]?.itemCents || 0,
    }));
    const taxTipSplits = distributeCentsByShares(taxTipTotalCents, taxTipParticipants);
    taxTipSplits.forEach((tts) => {
      if (memberTotals[tts.id]) {
        memberTotals[tts.id].taxTipCents = tts.cents;
      }
    });
  }

  allMemberIds.forEach((uid) => {
    const m = memberTotals[uid];
    m.totalCents = m.itemCents + m.taxTipCents;
  });

  const unassignedItems = items.filter((it) => it.assignedMemberIds.length === 0 && it.amountCents > 0);
  if (unassignedItems.length > 0) {
    return {
      memberTotals,
      itemsSubtotalCents,
      grandTotalCents,
      isValid: false,
      errorMessage: `"${unassignedItems[0].title || 'An item'}" has no assigned participants.`,
    };
  }

  return {
    memberTotals,
    itemsSubtotalCents,
    grandTotalCents,
    isValid: true,
  };
};

/**
 * Validates that percentage shares are non-negative, <= 100%, and sum to 100% within allowed tolerance.
 */
export const validatePercentages = (
  participants: { id: string; pct: number }[]
): { isValid: boolean; totalPct: number; errorMessage?: string } => {
  for (const p of participants) {
    if (isNaN(p.pct) || p.pct < 0 || p.pct > 100) {
      return {
        isValid: false,
        totalPct: participants.reduce((acc, item) => acc + (item.pct || 0), 0),
        errorMessage: 'Individual percentages must be between 0% and 100%.',
      };
    }
  }
  const totalPct = participants.reduce((acc, p) => acc + (p.pct || 0), 0);
  const diffPct = Math.abs(100 - totalPct);
  if (diffPct > APP_LIMITS.SPLIT.PERCENTAGE_TOLERANCE) {
    return {
      isValid: false,
      totalPct,
      errorMessage: `Percentages must total 100% (currently ${totalPct.toFixed(1)}%).`,
    };
  }
  return { isValid: true, totalPct };
};

/**
 * Validates that custom exact amounts are non-negative and sum exactly to the total expense amount.
 */
export const validateExactSplits = (
  totalCents: number,
  exactCentsList: { id: string; cents: number }[],
  currencyPrefix: string = '₹',
  currencyCode?: string
): { isValid: boolean; allocatedCents: number; diffCents: number; errorMessage?: string } => {
  if (exactCentsList.some((p) => (p.cents || 0) < 0)) {
    return {
      isValid: false,
      allocatedCents: 0,
      diffCents: totalCents,
      errorMessage: 'Split amounts cannot be negative.',
    };
  }
  const allocatedCents = exactCentsList.reduce((acc, p) => acc + (p.cents || 0), 0);
  const diffCents = totalCents - allocatedCents;
  if (diffCents !== 0) {
    return {
      isValid: false,
      allocatedCents,
      diffCents,
      errorMessage: `Exact total differs by ${formatCents(Math.abs(diffCents), currencyPrefix, currencyCode)}.`,
    };
  }
  return { isValid: true, allocatedCents, diffCents: 0 };
};

/**
 * Infers simplified integer share ratios from stored split amounts (used when reopening Edit Expense).
 */
export const inferShareRatiosFromAmounts = (
  minorAmounts: number[]
): number[] => {
  const positives = minorAmounts.filter((a) => a > 0);
  if (positives.length === 0) return minorAmounts.map(() => 1);
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  let divisor = positives[0];
  for (let i = 1; i < positives.length; i++) {
    divisor = gcd(divisor, positives[i]);
  }
  const candidate = minorAmounts.map((a) => (a > 0 ? Math.round(a / divisor) : 0));
  const maxRatio = Math.max(...candidate, 0);
  if (maxRatio <= 100) return candidate;
  // Normalize down if remainder-penny rounding prevented an exact small GCD
  const minPos = Math.min(...positives);
  return minorAmounts.map((a) => (a > 0 ? Math.max(1, Math.round(a / minPos)) : 0));
};


