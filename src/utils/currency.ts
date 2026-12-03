import { APP_LIMITS } from '../constants/limits';
import {
  SUPPORTED_CURRENCIES,
  CURRENCY_MAP,
  getCurrencyInfo,
  CurrencyInfo,
} from './currencyData';

export { SUPPORTED_CURRENCIES, CURRENCY_MAP, getCurrencyInfo, CurrencyInfo };

const DEFAULT_CURRENCY = '₹';

let globalDefaultCurrency = 'INR';

/**
 * Sets the active global default currency for the application.
 */
export function setDefaultCurrency(currency?: string | null): void {
  if (currency && typeof currency === 'string') {
    globalDefaultCurrency = normalizeCurrencyCode(currency);
  }
}

/**
 * Gets the active global default currency code.
 */
export function getDefaultCurrency(): string {
  return globalDefaultCurrency;
}

/**
 * Normalizes any currency input (symbol or code) to an ISO code (e.g. '₹' -> 'INR', '$' -> 'USD').
 */
export function normalizeCurrencyCode(currency?: string | null): string {
  if (!currency) return globalDefaultCurrency || 'INR';
  const trimmed = currency.trim();
  if (trimmed === '₹') return 'INR';
  if (trimmed === '$') return 'USD';
  if (trimmed === '€') return 'EUR';
  if (trimmed === '£') return 'GBP';
  return trimmed.toUpperCase();
}

/**
 * Returns the standard symbol or code prefix for a currency.
 */
export function getCurrencySymbol(currency?: string): string {
  const code = normalizeCurrencyCode(currency || globalDefaultCurrency);
  return getCurrencyInfo(code).symbol;
}

/**
 * Returns the English name for a currency.
 */
export function getCurrencyName(currency?: string): string {
  const code = normalizeCurrencyCode(currency || globalDefaultCurrency);
  return getCurrencyInfo(code).name;
}

/**
 * Returns the number of minor-unit decimal places for a currency.
 * Most currencies use 2 (cents/paise), while JPY/KRW/VND/IDR/CLP use 0, and KWD/BHD/OMR/JOD use 3.
 */
export function getCurrencyDecimals(currency?: string): number {
  const code = normalizeCurrencyCode(currency || globalDefaultCurrency);
  return getCurrencyInfo(code).decimals;
}

/**
 * Converts a major unit float amount to an integer minor unit (e.g. 10.50 USD -> 1050 cents, 100 JPY -> 100 yen, 1.250 KWD -> 1250 fils)
 */
export function toMinorUnit(amount: number, currency?: string): number {
  const decimals = getCurrencyDecimals(currency);
  const factor = Math.pow(10, decimals);
  return Math.round((Number(amount) || 0) * factor);
}

/**
 * Converts an integer minor unit to a major unit float.
 */
export function fromMinorUnit(minor: number, currency?: string): number {
  const decimals = getCurrencyDecimals(currency);
  const factor = Math.pow(10, decimals);
  return (Number(minor) || 0) / factor;
}

/**
 * Validates whether a given numeric amount is finite, safe, and within business limits.
 */
export function isValidFinancialAmount(
  amount: any,
  currency = 'INR'
): { isValid: boolean; errorMessage?: string } {
  if (amount === undefined || amount === null || amount === '') {
    return { isValid: false, errorMessage: 'Amount cannot be empty.' };
  }
  const str = typeof amount === 'string' ? amount.trim() : String(amount);
  if (typeof amount === 'string') {
    if (!str || !/^-?(\d+(\.\d+)?|\.\d+)$/.test(str)) {
      return { isValid: false, errorMessage: 'Please enter a valid numeric amount.' };
    }
  }
  const num = typeof amount === 'number' ? amount : Number(str);
  if (isNaN(num) || !isFinite(num)) {
    return { isValid: false, errorMessage: 'Please enter a valid numeric amount.' };
  }
  if (num <= 0) {
    return { isValid: false, errorMessage: 'Amount must be greater than zero.' };
  }
  if (num > APP_LIMITS.EXPENSE.MAX_AMOUNT) {
    const symbol = getCurrencySymbol(currency);
    return {
      isValid: false,
      errorMessage: `Amount exceeds maximum allowed limit (${symbol}${APP_LIMITS.EXPENSE.MAX_AMOUNT.toLocaleString()}).`,
    };
  }

  // Check decimal precision according to currency
  const decimals = getCurrencyDecimals(currency);
  if (str.includes('.')) {
    const decimalPart = str.split('.')[1] || '';
    if (decimalPart.length > decimals) {
      if (decimals === 0) {
        return {
          isValid: false,
          errorMessage: `${currency} does not support decimal fractions.`,
        };
      }
      return {
        isValid: false,
        errorMessage: `${currency} supports at most ${decimals} decimal place${decimals === 1 ? '' : 's'}.`,
      };
    }
  }

  return { isValid: true };
}

/**
 * Sanitizes text typed into a currency amount input according to currency precision.
 */
export function sanitizeCurrencyInput(text: string, currency = 'INR'): string {
  const allowedDecimals = getCurrencyDecimals(currency);
  if (allowedDecimals === 0) {
    return text.replace(/[^0-9]/g, '');
  }
  const cleaned = text.replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.');
  if (parts.length <= 1) return cleaned;
  const intPart = parts[0];
  const fracPart = parts.slice(1).join('').slice(0, allowedDecimals);
  return `${intPart}.${fracPart}`;
}

/**
 * Returns true when a raw numeric string has more fractional digits than the currency permits.
 */
export function hasExcessCurrencyDecimals(raw: string, currency = 'INR'): boolean {
  const trimmed = raw.trim();
  if (!trimmed.includes('.')) return false;
  const decimals = getCurrencyDecimals(currency);
  const frac = trimmed.split('.')[1] || '';
  return frac.length > decimals;
}

/**
 * Strictly parses and validates a user-entered monetary string or number.
 */
export function parseStrictFinancialAmount(
  raw: string | number,
  currency = 'INR'
): { isValid: boolean; value: number; errorMessage?: string } {
  const validation = isValidFinancialAmount(raw, currency);
  if (!validation.isValid) {
    return { isValid: false, value: 0, errorMessage: validation.errorMessage };
  }
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  return { isValid: true, value: num };
}

/**
 * Checks whether an integer minor units value (cents) is within safe JS bounds.
 */
export function isSafeMinorUnit(cents: number): boolean {
  return Number.isSafeInteger(cents) && Math.abs(cents) <= Number.MAX_SAFE_INTEGER;
}

/**
 * Formats a numeric value with locale-aware thousands grouping and fixed decimal precision.
 * Uses Indian numbering (1,25,000.00) for INR and standard international grouping (1,250.00) otherwise.
 */
function formatGroupedNumber(absAmount: number, currencyCode: string, decimals: number): string {
  const locale = currencyCode === 'INR' ? 'en-IN' : 'en-US';
  try {
    return new Intl.NumberFormat(locale, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: true,
    }).format(absAmount);
  } catch {
    const fixed = absAmount.toFixed(decimals);
    const [intPart, decPart] = fixed.split('.');
    const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return decPart !== undefined ? `${groupedInt}.${decPart}` : groupedInt;
  }
}

/**
 * Formats a monetary amount into a clean currency string with grouping separators.
 * Preserves the exact currency decimal precision and handles NaN/infinite edge cases safely.
 */
export function formatCurrency(amount: number, currency?: string): string {
  const curr = currency ? normalizeCurrencyCode(currency) : globalDefaultCurrency;
  const symbol = getCurrencySymbol(curr);
  const decimals = getCurrencyDecimals(curr);
  if (isNaN(amount) || !isFinite(amount)) {
    return `${symbol}${(0).toFixed(decimals)}`;
  }
  return `${symbol}${formatGroupedNumber(Math.abs(amount), curr, decimals)}`;
}

/**
 * Formats a signed monetary amount with the sign placed before the currency symbol
 * (e.g., "-₹450.00" or "+₹2,500.00").
 */
export function formatSignedCurrency(
  amount: number,
  currency?: string,
  showPlus = true
): string {
  const formatted = formatCurrency(amount, currency);
  if (isNaN(amount) || !isFinite(amount) || amount === 0) {
    return formatted;
  }
  if (amount < 0) return `-${formatted}`;
  return showPlus ? `+${formatted}` : formatted;
}
