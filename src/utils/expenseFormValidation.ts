import { Expense, ExpenseSplit, GroupMember } from '../types';
import {
  getCurrencyDecimals,
  hasExcessCurrencyDecimals,
  normalizeCurrencyCode,
} from './currency';
import { fromCents, toCents } from './splitMath';
import { APP_LIMITS } from '../constants/limits';

export interface SplitValidationResult {
  isValid: boolean;
  errorMessage?: string;
}

/**
 * Validates a signed numeric string/number strictly against currency decimal precision.
 * Rejects alphanumeric/malformed inputs (e.g. "500abc", "12.34.56") rather than stripping characters.
 */
export function parseSignedFinancialInput(
  raw: string | number | undefined | null,
  currencyCode: string,
  options?: {
    allowNegative?: boolean;
    allowZero?: boolean;
    fieldLabel?: string;
  }
): { isValid: boolean; value: number; minorUnits: number; errorMessage?: string } {
  const allowNegative = Boolean(options?.allowNegative);
  const allowZero = options?.allowZero !== false;
  const fieldLabel = options?.fieldLabel || 'Amount';
  const normCurrency = normalizeCurrencyCode(currencyCode);
  const decimals = getCurrencyDecimals(normCurrency);

  if (raw === undefined || raw === null) {
    if (allowZero) {
      return { isValid: true, value: 0, minorUnits: 0 };
    }
    return { isValid: false, value: 0, minorUnits: 0, errorMessage: `${fieldLabel} cannot be empty.` };
  }

  const str = typeof raw === 'number' ? String(raw) : String(raw).trim();
  if (str === '') {
    if (allowZero) {
      return { isValid: true, value: 0, minorUnits: 0 };
    }
    return { isValid: false, value: 0, minorUnits: 0, errorMessage: `${fieldLabel} cannot be empty.` };
  }

  const regex = allowNegative ? /^[+-]?(\d+(\.\d+)?|\.\d+)$/ : /^\+?(\d+(\.\d+)?|\.\d+)$/;
  if (!regex.test(str)) {
    return {
      isValid: false,
      value: 0,
      minorUnits: 0,
      errorMessage: `${fieldLabel} must be a valid number.`,
    };
  }

  const num = Number(str);
  if (!Number.isFinite(num) || Number.isNaN(num)) {
    return {
      isValid: false,
      value: 0,
      minorUnits: 0,
      errorMessage: `${fieldLabel} must be a finite number.`,
    };
  }

  if (!allowZero && num <= 0) {
    return {
      isValid: false,
      value: 0,
      minorUnits: 0,
      errorMessage: `${fieldLabel} must be greater than zero.`,
    };
  }

  if (Math.abs(num) > APP_LIMITS.EXPENSE.MAX_AMOUNT) {
    return {
      isValid: false,
      value: 0,
      minorUnits: 0,
      errorMessage: `${fieldLabel} exceeds maximum supported limit.`,
    };
  }

  if (hasExcessCurrencyDecimals(str.replace(/^[+-]/, ''), normCurrency)) {
    return {
      isValid: false,
      value: 0,
      minorUnits: 0,
      errorMessage:
        decimals === 0
          ? `${normCurrency} ${fieldLabel.toLowerCase()} does not support decimal fractions.`
          : `${normCurrency} ${fieldLabel.toLowerCase()} cannot exceed ${decimals} decimal place${decimals === 1 ? '' : 's'}.`,
    };
  }

  return {
    isValid: true,
    value: num,
    minorUnits: toCents(str, normCurrency),
  };
}

/**
 * Validates every entry in a member -> amount map (such as payerAmounts or exactAmounts).
 */
export function validateMemberAmountMap(
  amountMap: Record<string, string>,
  currencyCode: string,
  options?: {
    allowNegative?: boolean;
    fieldLabel?: string;
    ignoreUntouchedZeroDefault?: boolean;
  }
): SplitValidationResult {
  const fieldLabel = options?.fieldLabel || 'Amount';
  const decimals = getCurrencyDecimals(currencyCode);

  for (const raw of Object.values(amountMap)) {
    const trimmed = (raw ?? '').trim();
    if (!trimmed) continue;
    // Allow placeholder default '0.00' when numeric value is literally 0 after currency switch to JPY
    if (options?.ignoreUntouchedZeroDefault && /^0(\.0+)?$/.test(trimmed)) {
      continue;
    }
    const check = parseSignedFinancialInput(trimmed, currencyCode, {
      allowNegative: Boolean(options?.allowNegative),
      allowZero: true,
      fieldLabel,
    });
    if (!check.isValid) {
      return { isValid: false, errorMessage: check.errorMessage };
    }
  }

  // Re-verify precision consistency when currency allows fewer decimals (if non-zero)
  for (const raw of Object.values(amountMap)) {
    const trimmed = (raw ?? '').trim().replace(/^[+-]/, '');
    if (!trimmed || /^0(\.0+)?$/.test(trimmed)) continue;
    if (hasExcessCurrencyDecimals(trimmed, currencyCode)) {
      return {
        isValid: false,
        errorMessage: `${fieldLabel} cannot exceed ${decimals} decimal places for ${normalizeCurrencyCode(currencyCode)}.`,
      };
    }
  }

  return { isValid: true };
}

/**
 * Validates itemized line items, tax, and tip inputs strictly against currency precision.
 */
export function validateItemizedInputs(
  items: { id: string; title: string; amount: string; assignedMemberIds: string[] }[],
  tax: string,
  tip: string,
  currencyCode: string
): SplitValidationResult {
  if (!items || items.length === 0) {
    return { isValid: false, errorMessage: 'Add at least one itemized entry.' };
  }
  for (const item of items) {
    const res = parseSignedFinancialInput(item.amount, currencyCode, {
      allowNegative: false,
      allowZero: true,
      fieldLabel: item.title?.trim() ? `Item "${item.title.trim()}"` : 'Item amount',
    });
    if (!res.isValid) {
      return { isValid: false, errorMessage: res.errorMessage };
    }
  }
  const taxCheck = parseSignedFinancialInput(tax, currencyCode, {
    allowNegative: false,
    allowZero: true,
    fieldLabel: 'Tax',
  });
  if (!taxCheck.isValid) {
    return { isValid: false, errorMessage: taxCheck.errorMessage };
  }
  const tipCheck = parseSignedFinancialInput(tip, currencyCode, {
    allowNegative: false,
    allowZero: true,
    fieldLabel: 'Tip',
  });
  if (!tipCheck.isValid) {
    return { isValid: false, errorMessage: tipCheck.errorMessage };
  }
  return { isValid: true };
}

/**
 * Reconstructs editable itemized line items when editing an existing `itemized` expense
 * so opening Edit Expense and saving preserves per-member itemized totals rather than resetting equal splits.
 */
export function hydrateItemizedEditState(
  expenseToEdit: Pick<Expense, 'amount' | 'currency' | 'splitType' | 'splits'> | null | undefined,
  members: GroupMember[],
  fallbackCurrency: string
): { id: string; title: string; amount: string; assignedMemberIds: string[] }[] {
  const memberIds = members.map((m) => m.userId);
  if (!expenseToEdit || expenseToEdit.splitType !== 'itemized' || !Array.isArray(expenseToEdit.splits) || expenseToEdit.splits.length === 0) {
    return [
      {
        id: '1',
        title: 'Item 1',
        amount: expenseToEdit ? String(expenseToEdit.amount) : '',
        assignedMemberIds: memberIds,
      },
    ];
  }

  const editCurrency = normalizeCurrencyCode(expenseToEdit.currency || fallbackCurrency);
  const decimals = getCurrencyDecimals(editCurrency);
  const memberNameMap = new Map(members.map((m) => [m.userId, m.userName]));
  const positiveSplits = expenseToEdit.splits.filter((s) => (Number(s.amount) || 0) > 0);

  if (positiveSplits.length === 0) {
    return [
      {
        id: '1',
        title: 'Item 1',
        amount: Number(expenseToEdit.amount || 0).toFixed(decimals),
        assignedMemberIds: memberIds,
      },
    ];
  }

  return positiveSplits.map((s: ExpenseSplit, idx: number) => ({
    id: `edit-item-${idx + 1}`,
    title: `${memberNameMap.get(s.userId) || 'Member'} share`,
    amount: fromCents(toCents(s.amount, editCurrency), editCurrency).toFixed(decimals),
    assignedMemberIds: [s.userId],
  }));
}
