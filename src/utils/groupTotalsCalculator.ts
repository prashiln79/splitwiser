import {
  CurrencyConversionRecord,
  Expense,
  GroupMember,
  Settlement,
} from '../types';
import { isSettlementOrTransferExpense } from '../services/categoryDetector/groupTemplates';
import {
  computeNetBalancesByCurrency,
  getCurrencyMinUnit,
  parseExpensePayers,
  roundToCurrency,
} from './balanceCalculator';
import {
  fromMinorUnit,
  normalizeCurrencyCode,
  toMinorUnit,
} from './currency';

export type TotalsExpense = Expense & { isPersonal?: boolean };

export interface GroupCurrencyTotalItem {
  currency: string;
  total: number;
  myPaid: number;
  myShare: number;
  billCount: number;
}

export interface GroupTotalsSummary {
  totalsByCurrency: GroupCurrencyTotalItem[];
  totalExpensesAmount: number;
  myPaidAmount: number;
  myShareAmount: number;
  billCount: number;
}

export interface GroupMemberSpendingBalanceRow {
  userId: string;
  userName: string;
  imageUrl?: string;
  totalPaid: number;
  totalShare: number;
  net: number;
  isMe: boolean;
}

export interface GroupMemberBalancesByCurrencyGroup {
  currency: string;
  members: GroupMemberSpendingBalanceRow[];
  hasActivity: boolean;
}

/**
 * Resolves unique normalized currency codes active in a group, putting the group's
 * default currency first and ignoring soft-deleted records.
 */
export function resolveGroupActiveCurrencies({
  fallbackCurrency = 'INR',
  expenses = [],
  settlements = [],
  conversions = [],
}: {
  fallbackCurrency?: string;
  expenses?: Expense[];
  settlements?: Settlement[];
  conversions?: CurrencyConversionRecord[];
}): string[] {
  const normFallback = normalizeCurrencyCode(fallbackCurrency || 'INR');
  const set = new Set<string>([normFallback]);

  for (const exp of expenses) {
    if (exp.isDeleted) continue;
    set.add(normalizeCurrencyCode(exp.currency || normFallback));
  }
  for (const settlement of settlements) {
    if (settlement.isDeleted) continue;
    set.add(normalizeCurrencyCode(settlement.currency || normFallback));
  }
  for (const conv of conversions) {
    if (conv.isDeleted) continue;
    if (conv.sourceCurrency) set.add(normalizeCurrencyCode(conv.sourceCurrency));
    if (conv.targetCurrency) set.add(normalizeCurrencyCode(conv.targetCurrency));
  }

  return Array.from(set);
}

/**
 * Computes currency-isolated group spending totals (total expenses, bill count,
 * current user paid, and current user fair share) using integer minor units.
 * Excludes soft-deleted items and settlement/transfer pseudo-expenses.
 */
export function computeGroupTotalsSummary(
  expenses: TotalsExpense[],
  options?: {
    userId?: string;
    fallbackCurrency?: string;
    isPersonalGroup?: boolean;
  }
): GroupTotalsSummary {
  const userId = options?.userId;
  const normFallback = normalizeCurrencyCode(options?.fallbackCurrency || 'INR');
  const isPersonalGroup = Boolean(options?.isPersonalGroup);

  const buckets = new Map<
    string,
    { totalMinor: number; myPaidMinor: number; myShareMinor: number; billCount: number }
  >();
  const seenIds = new Set<string>();

  for (const exp of expenses) {
    if (!exp) continue;
    if (exp.id) {
      if (seenIds.has(exp.id)) continue;
      seenIds.add(exp.id);
    }
    if (exp.isDeleted || isSettlementOrTransferExpense(exp)) continue;

    const curr = normalizeCurrencyCode(exp.currency || normFallback);
    const bucket = buckets.get(curr) || {
      totalMinor: 0,
      myPaidMinor: 0,
      myShareMinor: 0,
      billCount: 0,
    };

    const expMinor = toMinorUnit(Number(exp.amount) || 0, curr);
    bucket.totalMinor += expMinor;
    bucket.billCount += 1;

    if (userId) {
      const payers = parseExpensePayers(exp);
      for (const p of payers) {
        if (p.userId === userId) {
          bucket.myPaidMinor += toMinorUnit(Number(p.amount) || 0, curr);
        }
      }

      if (Array.isArray(exp.splits) && exp.splits.length > 0) {
        for (const s of exp.splits) {
          if (s.userId === userId) {
            bucket.myShareMinor += toMinorUnit(Number(s.amount) || 0, curr);
          }
        }
      } else if (isPersonalGroup || Boolean(exp.isPersonal)) {
        bucket.myShareMinor += expMinor;
      }
    }

    buckets.set(curr, bucket);
  }

  // Keep group's primary currency first if present, preserving deterministic order for others
  const orderedEntries = Array.from(buckets.entries()).sort(([currA], [currB]) => {
    if (currA === normFallback && currB !== normFallback) return -1;
    if (currB === normFallback && currA !== normFallback) return 1;
    return 0;
  });

  const totalsByCurrency: GroupCurrencyTotalItem[] = orderedEntries.map(([currency, data]) => ({
    currency,
    total: fromMinorUnit(data.totalMinor, currency),
    myPaid: fromMinorUnit(data.myPaidMinor, currency),
    myShare: fromMinorUnit(data.myShareMinor, currency),
    billCount: data.billCount,
  }));

  const billCount = totalsByCurrency.reduce((sum, item) => sum + item.billCount, 0);
  const primary = totalsByCurrency[0];

  return {
    totalsByCurrency,
    totalExpensesAmount: primary ? primary.total : 0,
    myPaidAmount: primary ? primary.myPaid : 0,
    myShareAmount: primary ? primary.myShare : 0,
    billCount,
  };
}

/**
 * Computes per-currency member spending summary (cash paid, fair share) and
 * reconciled net balance (from expenses, recorded settlements, and currency conversions).
 */
export function computeGroupMemberTotalsByCurrency({
  activeCurrencies,
  members,
  expenses,
  settlements = [],
  conversions = [],
  fallbackCurrency = 'INR',
  currentUser = null,
  isPersonalGroup = false,
}: {
  activeCurrencies?: string[];
  members: GroupMember[];
  expenses: TotalsExpense[];
  settlements?: Settlement[];
  conversions?: CurrencyConversionRecord[];
  fallbackCurrency?: string;
  currentUser?: {
    uid?: string;
    name?: string | null;
    resolvedPhotoUrl?: string | null;
  } | null;
  isPersonalGroup?: boolean;
}): GroupMemberBalancesByCurrencyGroup[] {
  const normFallback = normalizeCurrencyCode(fallbackCurrency || 'INR');

  // Pre-normalize expense and settlement currencies so net balance engine matches totals currency buckets
  const normalizedExpenses: TotalsExpense[] = expenses
    .filter((e) => e && !e.isDeleted)
    .map((e) => ({
      ...e,
      currency: normalizeCurrencyCode(e.currency || normFallback),
    }));

  const normalizedSettlements: Settlement[] = settlements
    .filter((s) => s && !s.isDeleted)
    .map((s) => ({
      ...s,
      currency: normalizeCurrencyCode(s.currency || normFallback),
    }));

  const activeConversions = conversions.filter((c) => c && !c.isDeleted);

  const canonicalNetByCurrency = computeNetBalancesByCurrency(
    normalizedExpenses,
    members,
    normalizedSettlements,
    activeConversions
  );

  const resolvedCurrencies =
    activeCurrencies && activeCurrencies.length > 0
      ? Array.from(new Set(activeCurrencies.map((c) => normalizeCurrencyCode(c || normFallback))))
      : resolveGroupActiveCurrencies({
          fallbackCurrency: normFallback,
          expenses: normalizedExpenses,
          settlements: normalizedSettlements,
          conversions: activeConversions,
        });

  return resolvedCurrencies
    .map((curr) => {
      const paidMinorMap = new Map<string, number>();
      const shareMinorMap = new Map<string, number>();
      members.forEach((m) => {
        paidMinorMap.set(m.userId, 0);
        shareMinorMap.set(m.userId, 0);
      });

      const seenExpenseIds = new Set<string>();
      for (const exp of normalizedExpenses) {
        if (exp.id) {
          if (seenExpenseIds.has(exp.id)) continue;
          seenExpenseIds.add(exp.id);
        }
        if (isSettlementOrTransferExpense(exp)) continue;
        if (normalizeCurrencyCode(exp.currency || normFallback) !== curr) continue;

        const payers = parseExpensePayers(exp);
        for (const p of payers) {
          paidMinorMap.set(
            p.userId,
            (paidMinorMap.get(p.userId) || 0) + toMinorUnit(Number(p.amount) || 0, curr)
          );
        }

        if (Array.isArray(exp.splits) && exp.splits.length > 0) {
          for (const s of exp.splits) {
            shareMinorMap.set(
              s.userId,
              (shareMinorMap.get(s.userId) || 0) + toMinorUnit(Number(s.amount) || 0, curr)
            );
          }
        } else if (isPersonalGroup || Boolean(exp.isPersonal)) {
          const targetUserId = currentUser?.uid || payers[0]?.userId || exp.createdBy;
          if (targetUserId) {
            shareMinorMap.set(
              targetUserId,
              (shareMinorMap.get(targetUserId) || 0) + toMinorUnit(Number(exp.amount) || 0, curr)
            );
          }
        }
      }

      const netMap = canonicalNetByCurrency.get(curr);
      const memberRows: GroupMemberSpendingBalanceRow[] = members.map((m) => {
        const totalPaid = fromMinorUnit(paidMinorMap.get(m.userId) || 0, curr);
        const totalShare = fromMinorUnit(shareMinorMap.get(m.userId) || 0, curr);
        const rawNet = netMap ? netMap.get(m.userId) || 0 : 0;
        const net = roundToCurrency(rawNet, curr);

        const isMe = Boolean(currentUser?.uid && m.userId === currentUser.uid);
        const userName = isMe && currentUser?.name ? currentUser.name : m.userName;
        const imageUrl = isMe ? currentUser?.resolvedPhotoUrl || m.imageUrl : m.imageUrl;

        return {
          userId: m.userId,
          userName,
          imageUrl,
          totalPaid,
          totalShare,
          net,
          isMe,
        };
      });

      const minUnit = getCurrencyMinUnit(curr);
      const hasActivity = memberRows.some(
        (m) => Math.abs(m.net) >= minUnit || m.totalPaid >= minUnit || m.totalShare >= minUnit
      );

      return {
        currency: curr,
        members: memberRows,
        hasActivity,
      };
    })
    .filter((grp) => grp.hasActivity);
}
