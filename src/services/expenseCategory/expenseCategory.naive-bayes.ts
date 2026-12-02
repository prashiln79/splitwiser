import { analyzeExpenseText } from './expenseCategory.normalizer';
import { TrainingDocument } from './expenseCategory.types';

export interface NaiveBayesScoreEntry {
  categoryId: string;
  /** Length-normalized discriminative affinity in [0, 1] */
  score: number;
  logOdds: number;
}

/**
 * Lightweight Multinomial Naive Bayes classifier with Laplace smoothing.
 * Designed for real-time local classification with incremental updates and
 * safeguards against overfitting on small datasets or 1-word inputs.
 */
export class MultinomialNaiveBayes {
  private readonly alpha: number;
  private vocabulary = new Set<string>();
  private classDocWeight = new Map<string, number>();
  private classTotalTokenWeight = new Map<string, number>();
  private classTokenCounts = new Map<string, Map<string, number>>();
  private totalDocWeight = 0;

  constructor(alpha: number = 1.0) {
    this.alpha = Math.max(0.1, alpha);
  }

  public fit(docs: TrainingDocument[]): void {
    this.vocabulary.clear();
    this.classDocWeight.clear();
    this.classTotalTokenWeight.clear();
    this.classTokenCounts.clear();
    this.totalDocWeight = 0;

    for (const doc of docs) {
      this.incrementExample(doc.categoryId, doc.text, doc.weight ?? 1);
    }
  }

  public incrementExample(categoryId: string, text: string, weight: number = 1): void {
    if (!categoryId || !text.trim()) return;
    const analyzed = analyzeExpenseText(text);
    if (analyzed.tokens.length === 0) return;

    // Dampen extreme repetition weight to avoid overfitting single user examples
    const effectiveWeight = Math.max(0.25, Math.min(4.0, Math.sqrt(Math.max(1, weight))));
    this.totalDocWeight += effectiveWeight;
    this.classDocWeight.set(
      categoryId,
      (this.classDocWeight.get(categoryId) || 0) + effectiveWeight
    );

    let counts = this.classTokenCounts.get(categoryId);
    if (!counts) {
      counts = new Map<string, number>();
      this.classTokenCounts.set(categoryId, counts);
    }

    let tokenWeightSum = this.classTotalTokenWeight.get(categoryId) || 0;
    for (const tok of analyzed.tokens) {
      this.vocabulary.add(tok);
      const tokW = (tok.includes('_') ? 1.25 : 1.0) * effectiveWeight;
      counts.set(tok, (counts.get(tok) || 0) + tokW);
      tokenWeightSum += tokW;
    }
    this.classTotalTokenWeight.set(categoryId, tokenWeightSum);
  }

  public score(text: string): NaiveBayesScoreEntry[] {
    const analyzed = analyzeExpenseText(text);
    const tokens = analyzed.tokens;
    if (tokens.length === 0 || this.totalDocWeight === 0 || this.classDocWeight.size === 0) {
      return [];
    }

    // Check how many tokens exist in known vocabulary so totally unseen text stays conservative
    const knownCount = tokens.filter((t) => this.vocabulary.has(t)).length;
    if (knownCount === 0) {
      return [];
    }

    const vocabSize = Math.max(1, this.vocabulary.size);
    const numClasses = Math.max(1, this.classDocWeight.size);
    const tokenCoverage = knownCount / tokens.length;

    const rawLogs: Array<{ categoryId: string; logScore: number }> = [];
    for (const [catId, docW] of this.classDocWeight.entries()) {
      const prior = Math.log((docW + 0.5) / (this.totalDocWeight + 0.5 * numClasses));
      const classTotal = this.classTotalTokenWeight.get(catId) || 0;
      const denom = classTotal + this.alpha * vocabSize;
      const counts = this.classTokenCounts.get(catId);

      let likelihoodSum = 0;
      for (const tok of tokens) {
        const tf = counts?.get(tok) || 0;
        likelihoodSum += Math.log((tf + this.alpha) / denom);
      }

      // Length-normalize log likelihood with gentle temperature smoothing so softmax doesn't saturate
      const temperature = Math.max(1.35, Math.sqrt(tokens.length));
      rawLogs.push({
        categoryId: catId,
        logScore: (prior + likelihoodSum) / temperature,
      });
    }

    const maxLog = Math.max(...rawLogs.map((r) => r.logScore));
    const exps = rawLogs.map((r) => ({
      categoryId: r.categoryId,
      logOdds: r.logScore,
      expVal: Math.exp(Math.max(-30, r.logScore - maxLog)),
    }));
    const expSum = exps.reduce((s, e) => s + e.expVal, 0) || 1;

    return exps
      .map((e) => ({
        categoryId: e.categoryId,
        // Discount relative posterior by tokenCoverage to stay humble on partial/unknown inputs
        score: Math.min(1, (e.expVal / expSum) * (0.4 + 0.6 * tokenCoverage)),
        logOdds: e.logOdds,
      }))
      .sort((a, b) => b.score - a.score);
  }

  public getClassCount(): number {
    return this.classDocWeight.size;
  }

  public getVocabularySize(): number {
    return this.vocabulary.size;
  }
}
