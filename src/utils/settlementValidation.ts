import { isValidFinancialAmount, normalizeCurrencyCode } from './currency';
import { roundToCurrency } from './balanceCalculator';

export interface SettlementTargetValidationInput {
  groupId: string;
  fromUserId: string;
  toUserId: string;
  amount: number;
  currency?: string;
  isPersonalGroup?: boolean;
  groupMemberIds?: string[];
}

/**
 * Pure domain guard for settlement integrity: blocks self-transfers, zero/negative amounts,
 * invalid precision, settlements inside personal workspaces, and non-member participants.
 */
export function validateSettlementTargetAndAmount(
  input: SettlementTargetValidationInput
): { isValid: boolean; normalizedCurrency: string; roundedAmount: number; errorMessage?: string } {
  const normCurrency = normalizeCurrencyCode(input.currency || 'INR');
  if (!input.groupId || !input.fromUserId || !input.toUserId) {
    return {
      isValid: false,
      normalizedCurrency: normCurrency,
      roundedAmount: 0,
      errorMessage: 'Both payer and recipient are required.',
    };
  }
  if (input.fromUserId === input.toUserId) {
    return {
      isValid: false,
      normalizedCurrency: normCurrency,
      roundedAmount: 0,
      errorMessage: 'Payer and recipient cannot be the same member.',
    };
  }
  if (input.isPersonalGroup) {
    return {
      isValid: false,
      normalizedCurrency: normCurrency,
      roundedAmount: 0,
      errorMessage: 'Personal workspaces cannot create shared settlements.',
    };
  }
  if (Array.isArray(input.groupMemberIds) && input.groupMemberIds.length > 0) {
    const memberSet = new Set(input.groupMemberIds);
    if (!memberSet.has(input.fromUserId) || !memberSet.has(input.toUserId)) {
      return {
        isValid: false,
        normalizedCurrency: normCurrency,
        roundedAmount: 0,
        errorMessage: 'Both payer and recipient must belong to the group.',
      };
    }
  }

  const rawValidation = isValidFinancialAmount(input.amount, normCurrency);
  if (!rawValidation.isValid) {
    return {
      isValid: false,
      normalizedCurrency: normCurrency,
      roundedAmount: 0,
      errorMessage: rawValidation.errorMessage || 'Invalid settlement amount.',
    };
  }

  const roundedAmount = roundToCurrency(input.amount, normCurrency);
  const roundedValidation = isValidFinancialAmount(roundedAmount, normCurrency);
  if (!roundedValidation.isValid) {
    return {
      isValid: false,
      normalizedCurrency: normCurrency,
      roundedAmount: 0,
      errorMessage: roundedValidation.errorMessage || 'Invalid settlement amount.',
    };
  }

  return {
    isValid: true,
    normalizedCurrency: normCurrency,
    roundedAmount,
  };
}
