import { normalizeText } from '../categoryDetector/normalizer';

export interface CleanedExpenseText {
  raw: string;
  cleaned: string;
  unigrams: string[];
  bigrams: string[];
  tokens: string[];
  merchantTokens: string[];
  merchantNormalized: string;
  noiseRatio: number;
}

const STOPWORDS = new Set<string>([
  'the',
  'a',
  'an',
  'to',
  'for',
  'at',
  'of',
  'on',
  'in',
  'by',
  'from',
  'with',
  'and',
  'or',
  'via',
  'into',
  'is',
  'was',
  'paid',
  'pay',
  'payment',
  'purchase',
  'purchased',
  'spent',
  'debited',
  'credited',
  'amount',
  'rs',
  'inr',
  'usd',
  'eur',
  'gbp',
  'aed',
  'kwd',
  'bill',
]);

const BANK_NOISE_TOKENS = new Set<string>([
  'upi',
  'imps',
  'neft',
  'rtgs',
  'pos',
  'ecom',
  'ach',
  'nach',
  'txn',
  'txnid',
  'ref',
  'refno',
  'utr',
  'rrn',
  'ord',
  'order',
  'orderid',
  'inv',
  'invoice',
  'receipt',
  'vpa',
  'mandate',
  'autopay',
  'card',
  'debit',
  'credit',
  'bank',
  'hdfc',
  'icici',
  'sbi',
  'axis',
  'kotak',
  'trf',
  'transfer',
  'pvt',
  'ltd',
  'inc',
  'llc',
  'co',
]);

const MERCHANT_NOISE_SUFFIXES = new Set<string>([
  'online',
  'retail',
  'india',
  'store',
  'shop',
  'mart',
  'services',
  'service',
  'technologies',
  'tech',
  'enterprises',
  'trip',
  'order',
  'orders',
  'pay',
  'com',
]);

const KNOWN_MULTIWORD_MERCHANT_TOKENS = new Set<string>([
  'instamart',
  'eats',
  'fresh',
  'prime',
  'video',
  'music',
  'cloud',
  'aws',
]);

/**
 * Extracts useful merchant tokens out of UPI handles (`swiggy@ybl` -> `swiggy`)
 * and removes card masks, long numeric reference codes, currency symbols, and bank noise.
 */
export function stripTransactionNoise(rawInput: string | undefined | null): string {
  if (!rawInput) return '';
  let text = String(rawInput).normalize('NFKC');

  // Extract merchant part from UPI VPA handles like `paytm-123@okicici` or `swiggy@ybl`
  text = text.replace(/([a-zA-Z][a-zA-Z0-9._-]{1,})@[a-zA-Z0-9.-]+/g, ' $1 ');

  // Remove masked card numbers (`XXXX1234`, `XX-9087`, `**1234`)
  text = text.replace(/\b(?:x{2,}|\*{2,})[- ]?\d{2,6}\b/gi, ' ');

  // Remove currency symbols + numeric amounts (`₹1,200.50`, `Rs. 500`, `$19.99`)
  text = text.replace(/[₹$€£¥]\s*[\d,]+(?:\.\d+)?/g, ' ');
  text = text.replace(/\b(?:rs\.?|inr|usd|eur|gbp|kwd|aed)\s*[\d,]+(?:\.\d+)?/gi, ' ');

  // Remove common reference prefixes followed by alphanumeric/digit IDs (`REF 982341`, `TXN-AB1239`)
  text = text.replace(/\b(?:txn|txnid|ref|refno|utr|rrn|id|ord|orderid|inv)[-:#/ ]*[a-z0-9]{4,}\b/gi, ' ');

  // Normalize delimiters (`UPI/SWIGGY/12345` -> spaces)
  text = text.replace(/[/|_]+/g, ' ');

  return normalizeText(text);
}

function isPureNoiseToken(token: string): boolean {
  if (!token) return true;
  if (/^\d+$/.test(token)) return true; // Any standalone number
  // Alphanumeric IDs containing >= 3 digits (e.g. "ab12345", "123a45")
  const digitCount = (token.match(/\d/g) || []).length;
  if (digitCount >= 3 || (token.length >= 6 && digitCount >= 2)) return true;
  if (token.length === 1 && !/\p{L}/u.test(token)) return true;
  return BANK_NOISE_TOKENS.has(token) || STOPWORDS.has(token);
}

const ANALYZE_CACHE_LIMIT = 400;
const analyzeCache = new Map<string, CleanedExpenseText>();

/**
 * Normalizes and tokenizes expense text into unigrams, bigrams, and clean merchant-candidate tokens.
 */
export function analyzeExpenseText(
  ...parts: Array<string | undefined | null>
): CleanedExpenseText {
  const joinedRaw = parts
    .map((p) => (p || '').trim())
    .filter(Boolean)
    .join(' ');

  if (!joinedRaw) {
    return {
      raw: '',
      cleaned: '',
      unigrams: [],
      bigrams: [],
      tokens: [],
      merchantTokens: [],
      merchantNormalized: '',
      noiseRatio: 1,
    };
  }

  const canCache = joinedRaw.length <= 200;
  if (canCache) {
    const cached = analyzeCache.get(joinedRaw);
    if (cached) return cached;
  }

  const normalized = stripTransactionNoise(joinedRaw);
  const rawTokens = normalized
    .split(/[\s,.;:!?()[\]{}"']+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const unigrams: string[] = [];
  let droppedCount = 0;

  for (const tok of rawTokens) {
    // Handle hyphenated brand tokens carefully (e.g., `d-mart` or `t-shirt`)
    const dehyphenated = tok.replace(/-/g, '');
    if (isPureNoiseToken(tok) || (dehyphenated && isPureNoiseToken(dehyphenated))) {
      droppedCount += 1;
      continue;
    }
    if (tok.includes('-') && dehyphenated.length >= 3) {
      unigrams.push(dehyphenated);
    } else if (tok.length >= 2 || /[\u0600-\u06FF\u4E00-\u9FFF\u3040-\u30FF\u0900-\u097F]/.test(tok)) {
      unigrams.push(tok);
    } else {
      droppedCount += 1;
    }
  }

  const bigrams: string[] = [];
  for (let i = 0; i < unigrams.length - 1; i++) {
    bigrams.push(`${unigrams[i]}_${unigrams[i + 1]}`);
  }

  const merchantTokens = unigrams.filter(
    (t) => !MERCHANT_NOISE_SUFFIXES.has(t) || KNOWN_MULTIWORD_MERCHANT_TOKENS.has(t)
  );

  const totalRaw = Math.max(1, rawTokens.length);
  const result: CleanedExpenseText = {
    raw: joinedRaw,
    cleaned: unigrams.join(' '),
    unigrams,
    bigrams,
    tokens: [...unigrams, ...bigrams],
    merchantTokens,
    merchantNormalized: merchantTokens.join(' '),
    noiseRatio: droppedCount / totalRaw,
  };

  if (canCache) {
    if (analyzeCache.size >= ANALYZE_CACHE_LIMIT) {
      analyzeCache.clear();
    }
    analyzeCache.set(joinedRaw, result);
  }

  return result;
}

/**
 * Generates a compact normalized merchant key for user preference indexing & deduplication.
 */
export function buildMerchantPreferenceKey(
  merchantOrDescription: string | undefined | null
): string {
  const analyzed = analyzeExpenseText(merchantOrDescription);
  if (analyzed.merchantTokens.length > 0) {
    return analyzed.merchantTokens.join(' ');
  }
  return analyzed.cleaned;
}
