import { Expense } from '../types';
import { normalizeCurrencyCode } from './currency';

export interface DuplicateCandidate {
  groupId: string;
  description: string;
  amount: number;
  currency: string;
  paidBy: string;
  createdAt: Date;
  excludeExpenseId?: string;
}

export interface DuplicateMatch {
  existingExpense: Expense;
  reason: string;
  samePayer: boolean;
}

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

function normalizeDesc(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      }
      prev = temp;
    }
  }
  return dp[n];
}

function computeDescriptionSimilarity(a: string, b: string): number {
  const normA = normalizeDesc(a);
  const normB = normalizeDesc(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1.0;

  // Substring containment for meaningful lengths
  if (normA.length >= 4 && normB.length >= 4) {
    if (normA.includes(normB) || normB.includes(normA)) {
      return 0.85;
    }
  }

  // Token overlap (Jaccard)
  const tokensA = new Set(normA.split(' ').filter(Boolean));
  const tokensB = new Set(normB.split(' ').filter(Boolean));
  let intersection = 0;
  tokensA.forEach((t) => {
    if (tokensB.has(t)) intersection++;
  });
  const union = tokensA.size + tokensB.size - intersection;
  const jaccard = union > 0 ? intersection / union : 0;
  if (jaccard >= 0.5) return Math.max(0.75, jaccard);

  // Edit distance similarity for typos
  const maxLen = Math.max(normA.length, normB.length);
  if (maxLen >= 4) {
    const dist = levenshtein(normA, normB);
    const ratio = 1 - dist / maxLen;
    if (ratio >= 0.75) return ratio;
  }

  return 0;
}

/**
 * Checks if a new or edited expense closely matches an existing active expense
 * in the same group, currency, amount, and date window, with corroborating
 * description similarity.
 *
 * Amount + date alone (with different descriptions) will NOT trigger a match.
 */
export function findPotentialDuplicate(
  candidate: DuplicateCandidate,
  existingExpenses: Expense[]
): DuplicateMatch | null {
  const candCurrency = normalizeCurrencyCode(candidate.currency);
  const candTime = candidate.createdAt.getTime();
  const candNormDesc = normalizeDesc(candidate.description);
  if (!candNormDesc || candidate.amount <= 0) return null;

  for (const existing of existingExpenses) {
    if (existing.isDeleted) continue;
    if (candidate.excludeExpenseId && existing.id === candidate.excludeExpenseId) continue;
    if (existing.groupId !== candidate.groupId) continue;

    const existingCurrency = normalizeCurrencyCode(existing.currency || 'INR');
    if (existingCurrency !== candCurrency) continue;

    // Exact amount match (within 1 minor unit tolerance)
    if (Math.abs(existing.amount - candidate.amount) >= 0.01) continue;

    // Date proximity: same calendar day OR within 24 hours
    const existingDate = new Date(existing.createdAt);
    const timeDiff = Math.abs(existingDate.getTime() - candTime);
    if (timeDiff > ONE_DAY_MS && !isSameCalendarDay(existingDate, candidate.createdAt)) {
      continue;
    }

    // Corroborating description similarity required
    const similarity = computeDescriptionSimilarity(candidate.description, existing.description);
    if (similarity < 0.72) continue;

    const existingPayer = existing.paidBy || existing.createdBy;
    const samePayer = existingPayer === candidate.paidBy;

    const reason =
      similarity === 1.0
        ? samePayer
          ? 'Identical description, amount, date, and payer'
          : 'Identical description, amount, and date'
        : 'Similar description, same amount, and date';

    return {
      existingExpense: existing,
      reason,
      samePayer,
    };
  }

  return null;
}
