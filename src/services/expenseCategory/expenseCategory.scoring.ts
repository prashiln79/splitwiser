import { getMainCategoryForLegacy, MAIN_CATEGORIES_CONFIG } from '../categoryDetector/hierarchy';
import { CATEGORIES_METADATA } from '../categoryDetector/categories';
import { normalizeText } from '../categoryDetector/normalizer';
import {
  AllowedCategoryOption,
  ConfidenceLevel,
  ConfidenceThresholds,
  HybridScorerWeights,
  NormalizedCategoryContext,
  PredictionMatchedBy,
} from './expenseCategory.types';

export const DEFAULT_HYBRID_WEIGHTS: HybridScorerWeights = {
  userMerchant: 1.35,
  userDescription: 1.15,
  merchantExact: 1.05,
  merchantAlias: 0.96,
  merchantFuzzy: 0.78,
  rules: 0.95,
  tfidf: 0.72,
  naiveBayes: 0.62,
  agreementBonus: 0.14,
};

export const DEFAULT_CONFIDENCE_THRESHOLDS: ConfidenceThresholds = {
  high: 0.78,
  medium: 0.48,
};

const CANONICAL_SYNONYMS: Record<string, string[]> = {
  electronics: ['tech', 'gadgets', 'devices', 'hardware', 'software'],
  tech: ['electronics', 'softwareservices', 'software'],
  softwareservices: ['tech', 'subscriptions', 'software'],
  accommodation: ['travel', 'stay', 'hotel', 'lodging'],
  travel: ['accommodation', 'trip', 'vacation', 'holidays'],
  food: ['dining', 'meals', 'sharedmeals', 'restaurant', 'eatingout', 'fooddrinks', 'coffee', 'drinks'],
  sharedmeals: ['food', 'meals', 'dining'],
  coffee: ['food', 'cafe', 'coffee'],
  drinks: ['food', 'drinks', 'bar'],
  groceries: ['food_groceries', 'supermarket', 'kirana', 'mart'],
  transport: ['travel_flight', 'fuel', 'cab', 'taxi', 'commute', 'transit'],
  fuel: ['transport', 'petrol', 'diesel'],
  utilities: ['homebills', 'housingutilities', 'bills', 'electricity', 'water', 'gas', 'internet', 'mobile'],
  homebills: ['utilities', 'rent'],
  housingutilities: ['utilities', 'rent'],
  rent: ['housingutilities', 'homebills', 'housing'],
  entertainment: ['activities', 'events', 'subscriptions', 'gaming', 'movies'],
  activities: ['entertainment', 'events', 'travel_activities'],
  events: ['entertainment', 'activities', 'teamevents'],
  teamevents: ['party', 'events', 'entertainment'],
  party: ['teamevents', 'celebrations'],
  shopping: ['household', 'furniture', 'clothing', 'apparel'],
  household: ['shopping', 'services'],
  furniture: ['shopping'],
  health: ['personalcare', 'fitness', 'medical', 'pharmacy'],
  personalcare: ['health', 'beauty', 'salon'],
  fitness: ['health', 'sports', 'gym'],
  education: ['kidseducation', 'courses', 'books', 'school'],
  services: ['maintenance', 'officesupplies', 'repairs'],
  maintenance: ['services', 'cleaning'],
  officesupplies: ['services', 'shopping', 'office'],
  gift: ['gifts'],
  gifts: ['gift'],
  general: ['other', 'misc', 'miscellaneous'],
  other: ['general'],
};

function expandKeySynonyms(key: string): string[] {
  const clean = normalizeText(key).replace(/[\s&_-]+/g, '');
  if (!clean) return [];
  const syns = CANONICAL_SYNONYMS[clean] || [];
  return [clean, ...syns];
}

const normalizedArrayCache = new WeakMap<
  object,
  { length: number; signature: string; result: NormalizedCategoryContext[] }
>();
const resolvedSignalCache = new WeakMap<
  NormalizedCategoryContext[],
  Map<string, NormalizedCategoryContext | null>
>();

export function normalizeAllowedCategories(
  allowedCategories: Array<AllowedCategoryOption | string> | undefined | null
): NormalizedCategoryContext[] {
  if (!Array.isArray(allowedCategories) || allowedCategories.length === 0) {
    return [];
  }

  const len = allowedCategories.length;
  const sig = allowedCategories
    .map((item) => (typeof item === 'string' ? item : `${item.id}:${item.name}`))
    .join('|');
  const cachedArr = normalizedArrayCache.get(allowedCategories);
  if (cachedArr && cachedArr.length === len && cachedArr.signature === sig) {
    return cachedArr.result;
  }

  const seenIds = new Set<string>();
  const result: NormalizedCategoryContext[] = [];

  for (const item of allowedCategories) {
    const option: AllowedCategoryOption =
      typeof item === 'string'
        ? {
            id: item.trim(),
            name:
              CATEGORIES_METADATA[item.trim() as keyof typeof CATEGORIES_METADATA]?.label ||
              MAIN_CATEGORIES_CONFIG[item.trim() as keyof typeof MAIN_CATEGORIES_CONFIG]?.label ||
              item.trim(),
            canonicalId: item.trim(),
            canonicalReportingGroup:
              getMainCategoryForLegacy(item.trim()) !== 'Uncategorized'
                ? getMainCategoryForLegacy(item.trim())
                : undefined,
          }
        : {
            ...item,
            id: (item.id || '').trim(),
            name: (item.name || item.id || '').trim(),
          };

    if (!option.id || seenIds.has(option.id)) continue;
    seenIds.add(option.id);

    const keys = new Set<string>();
    const addKey = (val?: string) => {
      if (!val) return;
      const clean = normalizeText(val).replace(/[\s&_-]+/g, '');
      if (clean) keys.add(clean);
    };

    addKey(option.id);
    addKey(option.name);
    addKey(option.canonicalId);
    const repMain = getMainCategoryForLegacy(option.canonicalId || option.id);
    if (repMain && repMain !== 'Uncategorized') {
      addKey(repMain);
    }

    const matchTokens: string[] = [];
    for (const part of [
      option.name,
      ...(option.keywords || []),
      ...(option.subcategories?.map((s) => s.label) || []),
    ]) {
      const norm = normalizeText(part);
      if (norm) matchTokens.push(norm);
    }

    result.push({
      option,
      canonicalKeys: Array.from(keys),
      matchTokens,
    });
  }

  normalizedArrayCache.set(allowedCategories, {
    length: len,
    signature: sig,
    result,
  });

  return result;
}

/**
 * Resolves any internal canonical/seed category key (e.g. `'Tech'`, `'Subscriptions'`, `'Food'`)
 * strictly into one of the caller's `allowedCategories`.
 * Returns `null` when no category in `allowedCategories` is compatible.
 */
export function resolveSignalToAllowedCategory(
  signalCategory: string | undefined | null,
  allowedContexts: NormalizedCategoryContext[]
): NormalizedCategoryContext | null {
  if (!signalCategory || allowedContexts.length === 0) return null;

  const rawTrimmed = signalCategory.trim();
  if (!rawTrimmed) return null;

  let signalMap = resolvedSignalCache.get(allowedContexts);
  if (!signalMap) {
    signalMap = new Map<string, NormalizedCategoryContext | null>();
    resolvedSignalCache.set(allowedContexts, signalMap);
  } else {
    const cached = signalMap.get(rawTrimmed);
    if (cached !== undefined) return cached;
  }

  const resolved = computeResolveSignalToAllowedCategory(rawTrimmed, allowedContexts);
  signalMap.set(rawTrimmed, resolved);
  return resolved;
}

function computeResolveSignalToAllowedCategory(
  rawTrimmed: string,
  allowedContexts: NormalizedCategoryContext[]
): NormalizedCategoryContext | null {
  const compactSignal = normalizeText(rawTrimmed).replace(/[\s&_-]+/g, '');
  if (!compactSignal) return null;

  // 1. Exact ID or case-insensitive ID match
  const exactId = allowedContexts.find(
    (ctx) =>
      ctx.option.id === rawTrimmed ||
      ctx.option.id.toLowerCase() === rawTrimmed.toLowerCase()
  );
  if (exactId) return exactId;

  // 2. Exact normalized name or canonical key match
  const exactKey = allowedContexts.find(
    (ctx) =>
      ctx.option.canonicalId?.toLowerCase() === rawTrimmed.toLowerCase() ||
      ctx.canonicalKeys.includes(compactSignal)
  );
  if (exactKey) return exactKey;

  // 3. Subcategory parent match (e.g. `'Food_Restaurant'` or `'Utilities_Electricity'`)
  const underscoreIdx = rawTrimmed.indexOf('_');
  if (underscoreIdx > 0) {
    const parentPart = rawTrimmed.slice(0, underscoreIdx);
    const parentCtx = resolveSignalToAllowedCategory(parentPart, allowedContexts);
    if (parentCtx) return parentCtx;
  }

  // 4. Synonym / semantic alias lookup (e.g. 'Tech' <-> 'Electronics', 'General' <-> 'Other')
  const synList = expandKeySynonyms(rawTrimmed);
  for (const syn of synList) {
    const found = allowedContexts.find((ctx) => ctx.canonicalKeys.includes(syn));
    if (found) return found;
  }

  // 5. Canonical reporting group fallback (e.g. 'Coffee' -> 'Food', 'PersonalCare' -> 'Health')
  const legacyMain = getMainCategoryForLegacy(rawTrimmed);
  if (legacyMain && legacyMain !== 'Uncategorized') {
    const mainCompact = normalizeText(legacyMain).replace(/[\s&_-]+/g, '');
    const mainCtx = allowedContexts.find(
      (ctx) =>
        ctx.canonicalKeys.includes(mainCompact) ||
        normalizeText(ctx.option.canonicalReportingGroup || '').replace(/[\s&_-]+/g, '') ===
          mainCompact
    );
    if (mainCtx) return mainCtx;

    // Reverse check: an allowed category whose canonicalReportingGroup matches this main bucket
    const repFallback = allowedContexts.find(
      (ctx) =>
        ctx.option.canonicalReportingGroup?.toLowerCase() === legacyMain.toLowerCase() &&
        !ctx.option.isCustom
    );
    if (repFallback) return repFallback;
  }

  return null;
}

export function classifyConfidenceLevel(
  confidence: number,
  thresholds: ConfidenceThresholds = DEFAULT_CONFIDENCE_THRESHOLDS
): ConfidenceLevel {
  if (confidence >= thresholds.high) return 'high';
  if (confidence >= thresholds.medium) return 'medium';
  return 'low';
}

export interface RawCategoryCandidateSignals {
  context: NormalizedCategoryContext;
  userMerchantScore: number;
  userDescriptionScore: number;
  merchantScore: number;
  merchantTier?: 'exact' | 'alias' | 'fuzzy';
  merchantIsMultiBrand?: boolean;
  rulesScore: number;
  tfidfScore: number;
  naiveBayesScore: number;
  subcategoryId?: string | null;
  reasons: string[];
  primarySource?: PredictionMatchedBy;
}

export interface ScoredCategoryCandidate {
  categoryId: string;
  categoryName: string;
  subcategoryId?: string | null;
  rawScore: number;
  confidence: number;
  matchedBy: PredictionMatchedBy;
  reasons: string[];
  signals: RawCategoryCandidateSignals;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/**
 * Calibrates raw hybrid evidence scores into well-behaved [0, 1] confidence estimates.
 * Unlike raw cosine similarity or naive weighted sums, calibration explicitly incorporates:
 * 1) top-2 separability margin (ambiguity penalty)
 * 2) multi-signal agreement (corroboration boost)
 * 3) strong anchor presence vs weak statistical-only evidence caps
 * 4) text noise / coverage gating
 */
export function calibrateHybridCandidates(
  candidates: RawCategoryCandidateSignals[],
  options: {
    tokenCount: number;
    noiseRatio: number;
    weights?: HybridScorerWeights;
    thresholds?: ConfidenceThresholds;
  }
): ScoredCategoryCandidate[] {
  if (candidates.length === 0) return [];
  const w = options.weights || DEFAULT_HYBRID_WEIGHTS;

  const scored = candidates.map((sig) => {
    const merchantWeight =
      sig.merchantTier === 'exact'
        ? w.merchantExact
        : sig.merchantTier === 'alias'
        ? w.merchantAlias
        : w.merchantFuzzy;

    const contribUserM = sig.userMerchantScore * w.userMerchant;
    const contribUserD = sig.userDescriptionScore * w.userDescription;
    const contribMerchant = sig.merchantScore * merchantWeight;
    const contribRules = sig.rulesScore * w.rules;
    const contribTfidf = sig.tfidfScore * w.tfidf;
    const contribNb = sig.naiveBayesScore * w.naiveBayes;

    const strongSignals = [
      sig.userMerchantScore > 0.35,
      sig.userDescriptionScore > 0.35,
      sig.merchantScore > 0.35,
      sig.rulesScore > 0.35,
      sig.tfidfScore > 0.42,
      sig.naiveBayesScore > 0.48,
    ].filter(Boolean).length;

    const multiAgreementBonus =
      strongSignals >= 2 ? Math.min(0.28, (strongSignals - 1) * w.agreementBonus) : 0;

    // Max-plus combination so a single strong anchor isn't diluted just because unrelated signals are 0,
    // while statistical agreement meaningfully breaks ties & boosts certainty.
    const dominantAnchor = Math.max(contribUserM, contribUserD, contribMerchant, contribRules);
    const secondarySupport =
      0.32 * contribTfidf +
      0.28 * contribNb +
      0.25 *
        Math.min(contribMerchant, Math.max(contribRules, contribUserM, contribUserD));

    const rawScore = dominantAnchor + secondarySupport + multiAgreementBonus;

    // Identify leading attribution source
    let matchedBy: PredictionMatchedBy = sig.primarySource || 'fallback';
    const pairs: Array<[number, PredictionMatchedBy]> = [
      [contribUserM * 1.15, 'user_merchant_history'],
      [contribUserD * 1.1, 'user_description_history'],
      [
        contribMerchant,
        sig.merchantTier === 'exact'
          ? 'merchant_exact'
          : sig.merchantTier === 'alias'
          ? 'merchant_alias'
          : 'merchant_fuzzy',
      ],
      [contribRules, 'rules'],
      [contribTfidf, 'tfidf'],
      [contribNb, 'naive_bayes'],
    ];
    pairs.sort((a, b) => b[0] - a[0]);
    if (pairs[0][0] > 0) {
      matchedBy = pairs[0][1];
      if (strongSignals >= 2 && pairs[0][0] - pairs[1][0] < 0.25 && dominantAnchor < 0.85) {
        matchedBy = 'hybrid';
      }
    }

    return {
      sig,
      rawScore,
      strongSignals,
      matchedBy,
      hasStrongAnchor:
        sig.userMerchantScore >= 0.7 ||
        sig.userDescriptionScore >= 0.7 ||
        sig.merchantScore >= 0.78 ||
        sig.rulesScore >= 0.78,
    };
  });

  scored.sort((a, b) => b.rawScore - a.rawScore);

  const secondBestRaw = scored.length > 1 ? scored[1].rawScore : 0;
  const topBestRaw = scored[0].rawScore;

  return scored.map((entry, idx) => {
    const margin =
      idx === 0 ? topBestRaw - secondBestRaw : entry.rawScore - topBestRaw;

    // Piecewise logistic calibration around inflection x0 = 0.66
    const baseLogit = 4.6 * (entry.rawScore - 0.66);
    const marginAdj =
      idx === 0
        ? Math.min(0.85, Math.max(-0.55, margin * 2.1))
        : Math.max(-2.4, margin * 1.5);
    const tokenPenalty = options.tokenCount === 0 ? -3.0 : 0;
    const noisePenalty =
      options.noiseRatio > 0.75 && !entry.hasStrongAnchor ? -0.45 : 0;

    let calibrated =
      1 / (1 + Math.exp(-(baseLogit + marginAdj + tokenPenalty + noisePenalty)));

    // Guardrails for well-calibrated Medium vs High boundaries:
    // 1. Bare multi-category brand without user override or corroboration should stay cautious unless exact/clear
    if (
      entry.sig.merchantIsMultiBrand &&
      entry.sig.userMerchantScore === 0 &&
      entry.sig.userDescriptionScore === 0 &&
      entry.sig.rulesScore < 0.5 &&
      options.tokenCount <= 2
    ) {
      calibrated = Math.min(calibrated, 0.75);
    }

    // 2. Fuzzy typo without additional rules/history corroboration stays in Medium band for confirmation
    if (
      entry.matchedBy === 'merchant_fuzzy' &&
      entry.sig.userMerchantScore === 0 &&
      entry.sig.rulesScore < 0.5
    ) {
      calibrated = Math.min(calibrated, 0.74);
    }

    // 3. Close top-2 tie (< 0.08 raw margin) without an explicit user history win cannot auto-select
    if (
      idx === 0 &&
      scored.length > 1 &&
      margin < 0.08 &&
      entry.sig.userMerchantScore < 0.75 &&
      entry.sig.userDescriptionScore < 0.75
    ) {
      calibrated = Math.min(calibrated, 0.72);
    }

    // 4. Statistical-only matches (TF-IDF + NB without merchant/rule/user-history anchor) require strong margin & coverage for High
    if (!entry.hasStrongAnchor && entry.strongSignals < 2) {
      calibrated = Math.min(calibrated, 0.68);
    }

    // 5. No usable tokens -> always Low
    if (options.tokenCount === 0) {
      calibrated = Math.min(calibrated, 0.15);
    }

    return {
      categoryId: entry.sig.context.option.id,
      categoryName: entry.sig.context.option.name,
      subcategoryId: entry.sig.subcategoryId || null,
      rawScore: entry.rawScore,
      confidence: Number(clamp01(calibrated).toFixed(4)),
      matchedBy: entry.matchedBy,
      reasons: entry.sig.reasons,
      signals: entry.sig,
    };
  });
}
