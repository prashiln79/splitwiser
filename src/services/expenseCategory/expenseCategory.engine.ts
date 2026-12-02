import { CATEGORY_RULES } from '../categoryDetector/rules';
import { INDIAN_VOCAB_RULES } from '../categoryDetector/regionalVocab';
import { MERCHANTS_CONFIG } from '../categoryDetector/merchants';
import { SUBCATEGORY_DEFINITIONS } from '../categoryDetector/hierarchy';
import {
  analyzeExpenseText,
  buildMerchantPreferenceKey,
} from './expenseCategory.normalizer';
import { matchMerchantsHybrid } from './expenseCategory.merchant-matcher';
import { matchDeterministicRules } from './expenseCategory.rules';
import { TfidfClassifier } from './expenseCategory.tfidf';
import { MultinomialNaiveBayes } from './expenseCategory.naive-bayes';
import {
  calibrateHybridCandidates,
  DEFAULT_CONFIDENCE_THRESHOLDS,
  DEFAULT_HYBRID_WEIGHTS,
  normalizeAllowedCategories,
  RawCategoryCandidateSignals,
  resolveSignalToAllowedCategory,
} from './expenseCategory.scoring';
import {
  getCachedUserLearningState,
  recordCategoryCorrectionInState,
} from './expenseCategory.learning';
import {
  ConfidenceThresholds,
  ExpensePrediction,
  ExpensePredictionAlternative,
  ExpensePredictionInput,
  HybridScorerWeights,
  NormalizedCategoryContext,
  TrainingDocument,
  UserLearningState,
} from './expenseCategory.types';

/**
 * Builds the baseline offline training corpus once from Splitwiser's structured rules,
 * regional Indian vocabulary, merchant dictionary, and canonical subcategories.
 */
function buildSeedTrainingCorpus(): TrainingDocument[] {
  const docs: TrainingDocument[] = [];

  for (const rule of MERCHANTS_CONFIG) {
    const aliasText = [rule.brand, ...rule.aliases].join(' ');
    docs.push({ categoryId: rule.defaultCategory, text: aliasText, weight: 1.1 });
    if (rule.contextOverrides) {
      for (const ov of rule.contextOverrides) {
        docs.push({
          categoryId: ov.category,
          text: `${rule.brand} ${ov.matchPatterns.join(' ')}`,
          weight: 1.2,
        });
      }
    }
  }

  for (const rule of CATEGORY_RULES) {
    const chunks = [...(rule.phrases || []), ...(rule.keywords || [])];
    if (chunks.length > 0) {
      // Group chunks cleanly into modest multi-term examples per category
      for (let i = 0; i < chunks.length; i += 6) {
        docs.push({
          categoryId: rule.category,
          text: chunks.slice(i, i + 6).join(' '),
          weight: rule.weight,
        });
      }
    }
  }

  for (const reg of INDIAN_VOCAB_RULES) {
    docs.push({ categoryId: reg.category, text: reg.phrase, weight: reg.confidence });
  }

  for (const sub of SUBCATEGORY_DEFINITIONS) {
    if (sub.keywords && sub.keywords.length > 0) {
      docs.push({
        categoryId: sub.legacyCategory || sub.parentId,
        text: `${sub.label} ${sub.keywords.join(' ')}`,
        weight: 1.0,
      });
    }
  }

  return docs;
}

let cachedSeedCorpus: TrainingDocument[] | null = null;
function getSeedCorpus(): TrainingDocument[] {
  if (!cachedSeedCorpus) {
    cachedSeedCorpus = buildSeedTrainingCorpus();
  }
  return cachedSeedCorpus;
}

interface UserClassifierCacheEntry {
  version: number;
  tfidf: TfidfClassifier;
  naiveBayes: MultinomialNaiveBayes;
}

/**
 * Self-contained local prediction engine managing cached base & per-user classifiers.
 */
export class ExpenseCategoryEngine {
  private readonly weights: HybridScorerWeights;
  private readonly thresholds: ConfidenceThresholds;
  private readonly baseTfidf = new TfidfClassifier();
  private readonly baseNb = new MultinomialNaiveBayes(1.0);
  private baseInitialized = false;
  private userClassifiers = new Map<string, UserClassifierCacheEntry>();

  constructor(options?: {
    weights?: Partial<HybridScorerWeights>;
    thresholds?: Partial<ConfidenceThresholds>;
  }) {
    this.weights = { ...DEFAULT_HYBRID_WEIGHTS, ...(options?.weights || {}) };
    this.thresholds = {
      ...DEFAULT_CONFIDENCE_THRESHOLDS,
      ...(options?.thresholds || {}),
    };
  }

  private ensureBaseModelsReady(): void {
    if (this.baseInitialized) return;
    const seed = getSeedCorpus();
    this.baseTfidf.fit(seed);
    this.baseNb.fit(seed);
    this.baseInitialized = true;
  }

  /**
   * Returns cached TF-IDF and Naive Bayes classifiers trained on baseline + user examples.
   * Reuses cached models when user learning timestamp hasn't changed, avoiding retraining on every keystroke.
   */
  private getClassifiersForLearningState(
    learningState?: UserLearningState | null
  ): { tfidf: TfidfClassifier; naiveBayes: MultinomialNaiveBayes } {
    this.ensureBaseModelsReady();

    if (!learningState || learningState.trainingExamples.length === 0) {
      return { tfidf: this.baseTfidf, naiveBayes: this.baseNb };
    }

    const userKey = learningState.userId || 'global';
    const version = learningState.updatedAt || learningState.trainingExamples.length;
    const cached = this.userClassifiers.get(userKey);
    if (cached && cached.version === version) {
      return { tfidf: cached.tfidf, naiveBayes: cached.naiveBayes };
    }

    const combinedDocs: TrainingDocument[] = [
      ...getSeedCorpus(),
      ...learningState.trainingExamples.map((ex) => ({
        categoryId: ex.categoryId,
        text: ex.text,
        merchantKey: ex.merchantKey,
        weight: Math.min(3.5, 1.4 + Math.log1p(ex.count)),
      })),
    ];

    const tfidf = new TfidfClassifier();
    tfidf.fit(combinedDocs);
    const naiveBayes = new MultinomialNaiveBayes(1.0);
    naiveBayes.fit(combinedDocs);

    this.userClassifiers.set(userKey, { version, tfidf, naiveBayes });
    return { tfidf, naiveBayes };
  }

  /**
   * Incrementally pushes a newly learned example into an existing user classifier cache
   * without triggering a full seed retrain.
   */
  public notifyIncrementalLearning(
    userId: string,
    exampleText: string,
    categoryId: string,
    updatedAt: number,
    weight: number = 1.6
  ): void {
    this.ensureBaseModelsReady();
    const cached = this.userClassifiers.get(userId);
    if (cached) {
      cached.tfidf.addDocument(categoryId, exampleText, weight);
      cached.naiveBayes.incrementExample(categoryId, exampleText, weight);
      cached.version = updatedAt;
    }
  }

  public hasCachedUserStateVersion(userId: string, version: number): boolean {
    if (!version) return false;
    const cached = this.userClassifiers.get(userId);
    return Boolean(cached && cached.version === version);
  }

  public clearCaches(userId?: string): void {
    if (userId) {
      this.userClassifiers.delete(userId);
    } else {
      this.userClassifiers.clear();
    }
  }

  public trainUserExamples(
    userId: string,
    examples: TrainingDocument[]
  ): void {
    this.ensureBaseModelsReady();
    const tfidf = new TfidfClassifier();
    const naiveBayes = new MultinomialNaiveBayes(1.0);
    const combined = [...getSeedCorpus(), ...examples];
    tfidf.fit(combined);
    naiveBayes.fit(combined);
    this.userClassifiers.set(userId, { version: Date.now(), tfidf, naiveBayes });
  }

  public predictExpenseCategory(
    input: ExpensePredictionInput
  ): ExpensePrediction {
    const allowedContexts = normalizeAllowedCategories(input.allowedCategories);
    if (allowedContexts.length === 0) {
      return {
        categoryId: null,
        categoryName: null,
        confidence: 0,
        confidenceLevel: 'low',
        shouldAutoSelect: false,
        requiresConfirmation: false,
        alternatives: [],
        matchedBy: 'fallback',
        explanation: 'No allowed categories available for current context.',
      };
    }

    const learningState =
      input.learningContext !== undefined
        ? input.learningContext
        : input.userId
        ? getCachedUserLearningState(input.userId)
        : null;

    const rawTextParts = [
      input.merchant,
      input.title,
      input.description,
      input.notes,
    ]
      .map((p) => (p || '').trim())
      .filter(Boolean);
    const combinedRawText = rawTextParts.join(' ');
    const analyzed = analyzeExpenseText(
      input.merchant,
      input.title,
      input.description,
      input.notes
    );

    if (analyzed.unigrams.length === 0) {
      const fallbackOpt =
        resolveSignalToAllowedCategory('General', allowedContexts) ||
        allowedContexts[allowedContexts.length - 1];
      return {
        categoryId: fallbackOpt.option.id,
        categoryName: fallbackOpt.option.name,
        confidence: 0.1,
        confidenceLevel: 'low',
        shouldAutoSelect: false,
        requiresConfirmation: false,
        alternatives: [],
        matchedBy: 'fallback',
        explanation: 'Insufficient descriptive tokens for reliable prediction.',
        normalizedText: analyzed.cleaned,
      };
    }

    const signalsByAllowedId = new Map<string, RawCategoryCandidateSignals>();
    const ensureBucket = (
      ctx: NormalizedCategoryContext
    ): RawCategoryCandidateSignals => {
      let bucket = signalsByAllowedId.get(ctx.option.id);
      if (!bucket) {
        bucket = {
          context: ctx,
          userMerchantScore: 0,
          userDescriptionScore: 0,
          merchantScore: 0,
          rulesScore: 0,
          tfidfScore: 0,
          naiveBayesScore: 0,
          reasons: [],
        };
        signalsByAllowedId.set(ctx.option.id, bucket);
      }
      return bucket;
    };

    // 1. User-specific merchant & description history
    const explicitMerchantKey = input.merchant
      ? buildMerchantPreferenceKey(input.merchant)
      : '';
    const inferredMerchantKey = buildMerchantPreferenceKey(
      input.title || input.description || ''
    );
    const descKey = analyzed.cleaned;

    if (learningState) {
      const mPref =
        (explicitMerchantKey && learningState.merchantPreferences[explicitMerchantKey]) ||
        (inferredMerchantKey && learningState.merchantPreferences[inferredMerchantKey]) ||
        undefined;
      if (mPref) {
        const target = resolveSignalToAllowedCategory(
          mPref.categoryName || mPref.categoryId,
          allowedContexts
        ) || resolveSignalToAllowedCategory(mPref.categoryId, allowedContexts);
        if (target) {
          const b = ensureBucket(target);
          // Even a single explicit user correction (`count === 1`) gets high weight (~0.88)
          const strength =
            mPref.count >= 3 ? 0.98 : mPref.count === 2 ? 0.93 : 0.88;
          b.userMerchantScore = Math.max(b.userMerchantScore, strength);
          b.reasons.push(`Learned preference for merchant "${explicitMerchantKey || inferredMerchantKey}"`);
        }
      }

      const dPref = descKey ? learningState.descriptionPreferences[descKey] : undefined;
      if (dPref) {
        const target =
          resolveSignalToAllowedCategory(dPref.categoryId, allowedContexts) ||
          resolveSignalToAllowedCategory(dPref.categoryName, allowedContexts);
        if (target) {
          const b = ensureBucket(target);
          const strength =
            dPref.count >= 3 ? 0.98 : dPref.count === 2 ? 0.94 : 0.90;
          b.userDescriptionScore = Math.max(b.userDescriptionScore, strength);
          b.reasons.push(`Learned from previous "${descKey}" selection`);
        }
      }
    }

    // 2. Hybrid merchant matcher (exact, alias, fuzzy)
    const merchantMatches = matchMerchantsHybrid({
      merchant: input.merchant,
      title: input.title,
      description: input.description,
      notes: input.notes,
    });
    const topDetectedMerchant = merchantMatches[0]?.brand;

    for (const mm of merchantMatches) {
      const target = resolveSignalToAllowedCategory(
        mm.canonicalCategory,
        allowedContexts
      );
      if (target) {
        const b = ensureBucket(target);
        if (mm.rawScore > b.merchantScore) {
          b.merchantScore = mm.rawScore;
          b.merchantTier = mm.tier;
          b.merchantIsMultiBrand = mm.isMultiCategoryBrand;
          b.reasons.push(`Merchant match (${mm.tier}): ${mm.matchedAlias}`);
        }
      }
      // Register alternate plausible categories for multi-category brands (e.g. Amazon)
      if (mm.secondaryCategories) {
        for (const altCat of mm.secondaryCategories) {
          const altTarget = resolveSignalToAllowedCategory(altCat, allowedContexts);
          if (altTarget && altTarget.option.id !== target?.option.id) {
            const b = ensureBucket(altTarget);
            const secScore = mm.rawScore * 0.56;
            if (secScore > b.merchantScore) {
              b.merchantScore = secScore;
              b.merchantTier = mm.tier;
              b.merchantIsMultiBrand = true;
              b.reasons.push(`Alternate merchant affinity for ${mm.brand}`);
            }
          }
        }
      }
    }

    // 3. Deterministic phrases, regional vocab, custom keywords & multilingual rules
    const ruleHits = matchDeterministicRules({
      rawText: combinedRawText,
      cleanedText: analyzed.cleaned,
      allowedContexts,
    });
    for (const hit of ruleHits) {
      const target = resolveSignalToAllowedCategory(hit.categoryKey, allowedContexts);
      if (target) {
        const b = ensureBucket(target);
        if (hit.weight > b.rulesScore) {
          b.rulesScore = hit.weight;
          b.reasons.push(`Keyword/rule match: "${hit.matchedTerm}"`);
        }
      }
    }

    // Subcategory matching inside allowed category options
    for (const ctx of allowedContexts) {
      if (!ctx.option.subcategories || ctx.option.subcategories.length === 0) continue;
      for (const sub of ctx.option.subcategories) {
        if (sub.keywords?.some((kw) => analyzed.cleaned.includes(kw.toLowerCase()))) {
          const b = ensureBucket(ctx);
          b.subcategoryId = sub.id;
          break;
        }
      }
    }

    // 4. Local TF-IDF + Cosine Similarity & 5. Multinomial Naive Bayes
    const { tfidf, naiveBayes } = this.getClassifiersForLearningState(learningState);
    const tfidfScores = tfidf.score(analyzed.cleaned);
    for (const entry of tfidfScores) {
      const target = resolveSignalToAllowedCategory(
        entry.categoryId,
        allowedContexts
      );
      if (target) {
        const b = ensureBucket(target);
        const scaled = Math.min(1, entry.similarity * 1.15);
        if (scaled > b.tfidfScore) {
          b.tfidfScore = scaled;
          if (entry.similarity >= 0.28) {
            b.reasons.push(`Text similarity match (${Math.round(entry.similarity * 100)}%)`);
          }
        }
      }
    }

    const nbScores = naiveBayes.score(analyzed.cleaned);
    for (const entry of nbScores) {
      const target = resolveSignalToAllowedCategory(
        entry.categoryId,
        allowedContexts
      );
      if (target) {
        const b = ensureBucket(target);
        if (entry.score > b.naiveBayesScore) {
          b.naiveBayesScore = entry.score;
          if (entry.score >= 0.35) {
            b.reasons.push(`Classifier affinity (${Math.round(entry.score * 100)}%)`);
          }
        }
      }
    }

    // Also include fallback general/other category if nothing scored strongly
    if (signalsByAllowedId.size === 0) {
      const fallbackOpt =
        resolveSignalToAllowedCategory('General', allowedContexts) ||
        allowedContexts[allowedContexts.length - 1];
      return {
        categoryId: fallbackOpt.option.id,
        categoryName: fallbackOpt.option.name,
        confidence: 0.15,
        confidenceLevel: 'low',
        shouldAutoSelect: false,
        requiresConfirmation: false,
        alternatives: allowedContexts
          .filter((c) => c.option.id !== fallbackOpt.option.id)
          .slice(0, 3)
          .map((c) => ({
            categoryId: c.option.id,
            categoryName: c.option.name,
            confidence: 0.1,
            matchedBy: 'fallback' as const,
          })),
        matchedBy: 'fallback',
        explanation: 'No matching merchant, keyword, or learned pattern found.',
        normalizedText: analyzed.cleaned,
        detectedMerchant: topDetectedMerchant,
      };
    }

    // 6. Calibrated Hybrid Scoring
    const calibrated = calibrateHybridCandidates(
      Array.from(signalsByAllowedId.values()),
      {
        tokenCount: analyzed.unigrams.length,
        noiseRatio: analyzed.noiseRatio,
        weights: this.weights,
        thresholds: this.thresholds,
      }
    );

    const top = calibrated[0];
    const confidenceLevel =
      top.confidence >= this.thresholds.high
        ? 'high'
        : top.confidence >= this.thresholds.medium
        ? 'medium'
        : 'low';

    const alternatives: ExpensePredictionAlternative[] = calibrated
      .slice(1, 4)
      .filter((c) => c.confidence >= 0.12)
      .map((c) => ({
        categoryId: c.categoryId,
        categoryName: c.categoryName,
        confidence: c.confidence,
        matchedBy: c.matchedBy,
        subcategoryId: c.subcategoryId,
      }));

    const summaryReason =
      top.reasons[0] ||
      (confidenceLevel === 'low'
        ? 'Low confidence prediction; user selection recommended.'
        : 'Combined hybrid signals');

    return {
      categoryId: top.categoryId,
      categoryName: top.categoryName,
      subcategoryId: top.subcategoryId || null,
      confidence: top.confidence,
      confidenceLevel,
      shouldAutoSelect: confidenceLevel === 'high',
      requiresConfirmation: confidenceLevel === 'medium',
      alternatives,
      matchedBy: top.matchedBy,
      explanation: summaryReason,
      detectedMerchant: topDetectedMerchant,
      normalizedText: analyzed.cleaned,
      signalBreakdown: {
        userMerchantScore: Number(top.signals.userMerchantScore.toFixed(3)),
        userDescriptionScore: Number(top.signals.userDescriptionScore.toFixed(3)),
        merchantScore: Number(top.signals.merchantScore.toFixed(3)),
        rulesScore: Number(top.signals.rulesScore.toFixed(3)),
        tfidfScore: Number(top.signals.tfidfScore.toFixed(3)),
        naiveBayesScore: Number(top.signals.naiveBayesScore.toFixed(3)),
      },
    };
  }

  /**
   * Convenience pure helper combining state recording + incremental cache update.
   */
  public learnCorrection(
    learningState: UserLearningState | undefined,
    params: {
      userId?: string;
      merchant?: string | null;
      title?: string | null;
      description?: string | null;
      notes?: string | null;
      categoryId: string;
      categoryName?: string;
    }
  ): UserLearningState {
    const { nextState, addedExample } = recordCategoryCorrectionInState(
      learningState,
      params
    );
    if (addedExample) {
      this.notifyIncrementalLearning(
        nextState.userId,
        addedExample.text,
        addedExample.categoryId,
        nextState.updatedAt,
        Math.min(3.5, 1.4 + Math.log1p(addedExample.count))
      );
    }
    return nextState;
  }
}

export const sharedExpenseCategoryEngine = new ExpenseCategoryEngine();

/**
 * Primary standalone local prediction API.
 * Predicts category within supplied `allowedCategories`, zero network or framework dependency.
 */
export function predictExpenseCategory(
  input: ExpensePredictionInput
): ExpensePrediction {
  return sharedExpenseCategoryEngine.predictExpenseCategory(input);
}
