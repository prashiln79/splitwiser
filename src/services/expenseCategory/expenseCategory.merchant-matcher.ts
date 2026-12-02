import { MERCHANTS_CONFIG } from '../categoryDetector/merchants';
import { normalizeText, containsPhrase, containsWord } from '../categoryDetector/normalizer';
import { MerchantRule } from '../categoryDetector/types';
import { analyzeExpenseText } from './expenseCategory.normalizer';

export type MerchantMatchTier = 'exact' | 'alias' | 'fuzzy';

export interface MerchantCandidate {
  brand: string;
  matchedAlias: string;
  tier: MerchantMatchTier;
  /** Canonical category name (e.g. 'Shopping', 'Groceries', 'Food', 'Tech') */
  canonicalCategory: string;
  /** Raw uncalibrated match score in [0, 1] */
  rawScore: number;
  /** Multi-category merchants (e.g. Amazon) carry alternate plausible canonical categories */
  secondaryCategories?: string[];
  isMultiCategoryBrand?: boolean;
}

const MULTI_CATEGORY_BRANDS = new Map<string, string[]>([
  ['Amazon', ['Tech', 'Groceries', 'Subscriptions']],
  ['Apple', ['Subscriptions', 'Entertainment']],
  ['Google', ['Tech', 'Entertainment']],
  ['Walmart', ['Shopping']],
  ['Costco', ['Shopping', 'Fuel']],
  ['Flipkart', ['Tech', 'Groceries']],
]);

const SECONDARY_ONLY_AFFINITIES = new Map<string, string[]>([
  ['Swiggy', ['Groceries']],
  ['Uber', ['Food']],
  ['Subway', ['Transport']],
]);

// Supplemental high-frequency merchants (without mutating MERCHANTS_CONFIG defaults for legacy tests)
const EXTENDED_MERCHANT_RULES: MerchantRule[] = [
  ...MERCHANTS_CONFIG,
  {
    brand: 'Flipkart',
    aliases: ['flipkart', 'flipkart online', 'flpkrt'],
    defaultCategory: 'Shopping',
    confidence: 0.88,
    contextOverrides: [
      {
        matchPatterns: ['grocery', 'supermart', 'minutes'],
        category: 'Groceries',
        confidence: 0.94,
      },
      {
        matchPatterns: ['laptop', 'mobile', 'phone', 'tablet', 'electronics', 'headphones'],
        category: 'Tech',
        confidence: 0.94,
      },
    ],
  },
  {
    brand: 'Myntra',
    aliases: ['myntra', 'myntra designs'],
    defaultCategory: 'Shopping',
    confidence: 0.94,
  },
  {
    brand: 'Reliance Smart',
    aliases: ['reliance smart', 'reliance fresh', 'jiomart', 'jio mart'],
    defaultCategory: 'Groceries',
    confidence: 0.95,
  },
  {
    brand: 'BookMyShow',
    aliases: ['bookmyshow', 'book my show', 'bms'],
    defaultCategory: 'Entertainment',
    confidence: 0.96,
  },
  {
    brand: 'IRCTC',
    aliases: ['irctc', 'irctc rail'],
    defaultCategory: 'Transport',
    confidence: 0.97,
  },
  {
    brand: 'IndiGo',
    aliases: ['indigo', '6e', 'indigo airlines'],
    defaultCategory: 'Travel',
    confidence: 0.97,
  },
  {
    brand: 'Air India',
    aliases: ['air india', 'airindia'],
    defaultCategory: 'Travel',
    confidence: 0.97,
  },
  {
    brand: 'Indian Oil',
    aliases: ['indian oil', 'indianoil', 'iocl'],
    defaultCategory: 'Fuel',
    confidence: 0.97,
  },
  {
    brand: 'BPCL',
    aliases: ['bpcl', 'bharat petroleum', 'hpcl', 'hindustan petroleum', 'shell'],
    defaultCategory: 'Fuel',
    confidence: 0.96,
  },
  {
    brand: 'BESCOM',
    aliases: ['bescom', 'tata power', 'adani electricity', 'msedcl'],
    defaultCategory: 'Utilities',
    confidence: 0.97,
  },
  {
    brand: 'Airtel',
    aliases: ['airtel', 'bharti airtel'],
    defaultCategory: 'Utilities',
    confidence: 0.92,
  },
  {
    brand: 'Jio',
    aliases: ['jio', 'jiofiber', 'jio fiber', 'reliance jio'],
    defaultCategory: 'Utilities',
    confidence: 0.92,
  },
  {
    brand: 'Apollo Pharmacy',
    aliases: ['apollo pharmacy', 'apollopharmacy', 'pharmeasy', '1mg', 'tata 1mg', 'netmeds', 'medplus'],
    defaultCategory: 'Health',
    confidence: 0.96,
  },
];

/**
 * Optimal string alignment (restricted Damerau-Levenshtein) for typo tolerance
 * without dragging in third-party packages.
 */
export function damerauLevenshtein(a: string, b: string): number {
  const la = a.length;
  const lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;

  const dp: number[][] = Array.from({ length: la + 1 }, () =>
    new Array<number>(lb + 1).fill(0)
  );
  for (let i = 0; i <= la; i++) dp[i][0] = i;
  for (let j = 0; j <= lb; j++) dp[0][j] = j;

  for (let i = 1; i <= la; i++) {
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + cost);
      }
      dp[i][j] = val;
    }
  }
  return dp[la][lb];
}

function similarityRatio(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  return 1 - damerauLevenshtein(a, b) / maxLen;
}

interface IndexedAlias {
  rule: MerchantRule;
  aliasRaw: string;
  aliasNormalized: string;
  aliasCompact: string;
  isPrimaryBrand: boolean;
}

let cachedAliasIndex: IndexedAlias[] | null = null;

function getAliasIndex(): IndexedAlias[] {
  if (cachedAliasIndex) return cachedAliasIndex;
  const items: IndexedAlias[] = [];
  for (const rule of EXTENDED_MERCHANT_RULES) {
    const brandNorm = normalizeText(rule.brand);
    const seen = new Set<string>();
    const allAliases = [rule.brand, ...rule.aliases];
    for (const raw of allAliases) {
      const norm = normalizeText(raw);
      const compact = norm.replace(/[\s-]+/g, '');
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      items.push({
        rule,
        aliasRaw: raw,
        aliasNormalized: norm,
        aliasCompact: compact,
        isPrimaryBrand: norm === brandNorm,
      });
    }
  }
  cachedAliasIndex = items;
  return items;
}

function resolveRuleOverrides(
  rule: MerchantRule,
  normalizedScanText: string
): { category: string; confidence: number; pattern?: string } | null {
  if (!rule.contextOverrides) return null;
  for (const ov of rule.contextOverrides) {
    for (const pat of ov.matchPatterns) {
      const pNorm = normalizeText(pat);
      if (containsPhrase(normalizedScanText, pNorm) || containsWord(normalizedScanText, pNorm)) {
        return { category: ov.category, confidence: ov.confidence, pattern: pat };
      }
    }
  }
  return null;
}

/**
 * Matches merchants across:
 * 1) exact brand/alias match (`SWIGGY`, `DMART`, `ZOMATO`, `UBER`)
 * 2) stripped/compact alias match (`D-MART`, `DMART RETAIL`, `SWIGGY ONLINE`, `UBER TRIP`)
 * 3) bounded fuzzy typo match (`Zomatto`, `Swigy`, `Starbuks`, `Amzon`)
 */
export function matchMerchantsHybrid(params: {
  merchant?: string | null;
  title?: string | null;
  description?: string | null;
  notes?: string | null;
}): MerchantCandidate[] {
  const explicitMerchant = normalizeText(params.merchant);
  const fullAnalysis = analyzeExpenseText(
    params.merchant,
    params.title,
    params.description,
    params.notes
  );
  const scanText = fullAnalysis.cleaned;
  const merchantText = explicitMerchant || fullAnalysis.merchantNormalized || scanText;
  if (!scanText && !merchantText) return [];

  const scanCompact = (merchantText || scanText).replace(/[\s-]+/g, '');
  const index = getAliasIndex();
  const candidatesByBrand = new Map<string, MerchantCandidate>();

  const recordCandidate = (c: MerchantCandidate) => {
    const existing = candidatesByBrand.get(c.brand);
    if (!existing || c.rawScore > existing.rawScore) {
      candidatesByBrand.set(c.brand, c);
    }
  };

  // Tier 1 & Tier 2: exact + normalized/compact alias matching
  for (const entry of index) {
    const { rule, aliasNormalized, aliasCompact, isPrimaryBrand } = entry;
    const isExactExplicit =
      Boolean(explicitMerchant) &&
      (explicitMerchant === aliasNormalized || explicitMerchant.replace(/[\s-]+/g, '') === aliasCompact);
    const hasPhraseInText =
      containsPhrase(scanText, aliasNormalized) ||
      containsPhrase(merchantText, aliasNormalized) ||
      (aliasNormalized.indexOf(' ') === -1 &&
        (containsWord(scanText, aliasNormalized) || containsWord(merchantText, aliasNormalized)));
    const hasCompactMatch =
      aliasCompact.length >= 4 &&
      (fullAnalysis.unigrams.some((u) => u.replace(/-/g, '') === aliasCompact) ||
        scanCompact.includes(aliasCompact) && explicitMerchant.length > 0);

    if (!isExactExplicit && !hasPhraseInText && !hasCompactMatch) continue;

    const ov = resolveRuleOverrides(rule, `${merchantText} ${scanText}`);
    const multiCats = MULTI_CATEGORY_BRANDS.get(rule.brand);
    const secondaryAff = multiCats || SECONDARY_ONLY_AFFINITIES.get(rule.brand);
    const isMultiBrand = Boolean(multiCats && multiCats.length > 0 && !ov);

    let tier: MerchantMatchTier = isExactExplicit || (isPrimaryBrand && hasPhraseInText)
      ? 'exact'
      : 'alias';
    // Treat normalized/dehyphenated (`d-mart` -> `dmart`) or stripped suffixes cleanly
    if (explicitMerchant && explicitMerchant !== aliasNormalized && !isExactExplicit) {
      tier = 'alias';
    }

    const chosenCategory = ov ? ov.category : rule.defaultCategory;
    const baseConfidence = ov ? ov.confidence : rule.confidence;
    // Slightly soften bare multi-category brands (e.g. plain "Amazon") so context / user history can outweigh
    const scoreAdjust = isMultiBrand ? Math.min(baseConfidence, 0.80) : baseConfidence;

    recordCandidate({
      brand: rule.brand,
      matchedAlias: ov ? `${rule.brand} (${ov.pattern})` : entry.aliasRaw,
      tier,
      canonicalCategory: chosenCategory,
      rawScore: tier === 'exact' ? scoreAdjust : scoreAdjust * 0.96,
      secondaryCategories: ov ? undefined : secondaryAff,
      isMultiCategoryBrand: isMultiBrand,
    });
  }

  // Tier 3: fuzzy typo matching when no exact/alias match was found for a brand
  if (candidatesByBrand.size === 0) {
    const candidateTokens = [...fullAnalysis.merchantTokens];
    // Add adjacent concatenated bigrams (`d mart` -> `dmart`, `big basket` -> `bigbasket`)
    for (let i = 0; i < fullAnalysis.merchantTokens.length - 1; i++) {
      candidateTokens.push(`${fullAnalysis.merchantTokens[i]}${fullAnalysis.merchantTokens[i + 1]}`);
      candidateTokens.push(`${fullAnalysis.merchantTokens[i]} ${fullAnalysis.merchantTokens[i + 1]}`);
    }
    if (explicitMerchant) candidateTokens.unshift(explicitMerchant);

    for (const token of candidateTokens) {
      const cleanTok = token.replace(/[\s-]+/g, '');
      if (cleanTok.length < 4) continue;

      for (const entry of index) {
        if (entry.aliasCompact.length < 4) continue;
        // Quick length-difference bailout
        const lenDiff = Math.abs(cleanTok.length - entry.aliasCompact.length);
        if (lenDiff > 2) continue;
        // Require same starting character for len 4 words to avoid false positives
        if (cleanTok.length === 4 && cleanTok[0] !== entry.aliasCompact[0]) continue;

        const dist = damerauLevenshtein(cleanTok, entry.aliasCompact);
        const maxAllowed = cleanTok.length <= 6 ? 1 : 2;
        if (dist > maxAllowed) continue;

        const ratio = similarityRatio(cleanTok, entry.aliasCompact);
        if (ratio < 0.75) continue;

        const ov = resolveRuleOverrides(entry.rule, scanText);
        const chosenCategory = ov ? ov.category : entry.rule.defaultCategory;
        const fuzzyScore = Math.max(0.62, Math.min(0.84, ratio * 0.86));

        recordCandidate({
          brand: entry.rule.brand,
          matchedAlias: `${entry.rule.brand}~${token}`,
          tier: 'fuzzy',
          canonicalCategory: chosenCategory,
          rawScore: fuzzyScore,
          secondaryCategories: ov ? undefined : MULTI_CATEGORY_BRANDS.get(entry.rule.brand),
          isMultiCategoryBrand: Boolean(MULTI_CATEGORY_BRANDS.has(entry.rule.brand) && !ov),
        });
      }
    }
  }

  return Array.from(candidatesByBrand.values()).sort((a, b) => b.rawScore - a.rawScore);
}
