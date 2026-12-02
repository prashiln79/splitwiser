import { analyzeExpenseText } from './expenseCategory.normalizer';
import { TrainingDocument } from './expenseCategory.types';

export interface TfidfScoreEntry {
  categoryId: string;
  similarity: number;
}

const BIGRAM_WEIGHT = 1.35;

/**
 * Local TF-IDF + Cosine Similarity classifier over unigrams and bigrams.
 * Precomputes and caches per-category L2-normalized TF-IDF centroids and supports
 * incremental updates without rebuilding the entire matrix on each keystroke.
 */
export class TfidfClassifier {
  private docCount = 0;
  private docFreq = new Map<string, number>();
  private categoryTermWeights = new Map<string, Map<string, number>>();
  private idfCache = new Map<string, number>();
  private normalizedVectors = new Map<string, Map<string, number>>();
  private idfDirty = true;
  private dirtyCategories = new Set<string>();
  private docsSinceIdfRebuild = 0;

  public fit(docs: TrainingDocument[]): void {
    this.docCount = 0;
    this.docFreq.clear();
    this.categoryTermWeights.clear();
    this.idfCache.clear();
    this.normalizedVectors.clear();
    this.dirtyCategories.clear();
    this.idfDirty = true;
    this.docsSinceIdfRebuild = 0;

    for (const doc of docs) {
      this.ingestDocumentInternal(doc.categoryId, doc.text, doc.weight ?? 1);
    }
    this.ensureCacheFresh();
  }

  public addDocument(categoryId: string, text: string, weight: number = 1): void {
    if (!categoryId || !text.trim()) return;
    this.ingestDocumentInternal(categoryId, text, weight);
    this.dirtyCategories.add(categoryId);
    this.docsSinceIdfRebuild += 1;
    // Mark IDF for lazy refresh periodically or when vocabulary grows meaningfully
    if (this.docsSinceIdfRebuild >= Math.max(8, Math.floor(this.docCount * 0.1))) {
      this.idfDirty = true;
      this.docsSinceIdfRebuild = 0;
    }
  }

  private ingestDocumentInternal(categoryId: string, text: string, weight: number): void {
    const analyzed = analyzeExpenseText(text);
    if (analyzed.tokens.length === 0) return;

    this.docCount += 1;
    let catMap = this.categoryTermWeights.get(categoryId);
    if (!catMap) {
      catMap = new Map<string, number>();
      this.categoryTermWeights.set(categoryId, catMap);
    }

    const seenInDoc = new Set<string>();
    const boundedWeight = Math.max(0.25, Math.min(4.0, weight));

    for (const tok of analyzed.tokens) {
      const tokenMultiplier = tok.includes('_') ? BIGRAM_WEIGHT : 1.0;
      catMap.set(tok, (catMap.get(tok) || 0) + boundedWeight * tokenMultiplier);
      if (!seenInDoc.has(tok)) {
        seenInDoc.add(tok);
        this.docFreq.set(tok, (this.docFreq.get(tok) || 0) + 1);
      }
    }
    this.dirtyCategories.add(categoryId);
  }

  private ensureCacheFresh(): void {
    if (this.idfDirty) {
      this.idfCache.clear();
      const total = Math.max(1, this.docCount);
      for (const [term, df] of this.docFreq.entries()) {
        this.idfCache.set(term, Math.log((total + 1) / (df + 1)) + 1);
      }
      this.idfDirty = false;
      for (const catId of this.categoryTermWeights.keys()) {
        this.dirtyCategories.add(catId);
      }
    }

    if (this.dirtyCategories.size === 0) return;

    for (const catId of this.dirtyCategories) {
      const rawWeights = this.categoryTermWeights.get(catId);
      if (!rawWeights) continue;
      const vec = new Map<string, number>();
      let normSq = 0;
      for (const [term, tfSum] of rawWeights.entries()) {
        const tf = 1 + Math.log(tfSum);
        const idf = this.idfCache.get(term) ?? 1.0;
        const tfidf = tf * idf;
        vec.set(term, tfidf);
        normSq += tfidf * tfidf;
      }
      const norm = Math.sqrt(normSq);
      if (norm > 0) {
        for (const [term, val] of vec.entries()) {
          vec.set(term, val / norm);
        }
      }
      this.normalizedVectors.set(catId, vec);
    }
    this.dirtyCategories.clear();
  }

  public score(text: string): TfidfScoreEntry[] {
    const analyzed = analyzeExpenseText(text);
    if (analyzed.tokens.length === 0 || this.docCount === 0) return [];

    this.ensureCacheFresh();

    // Build L2-normalized TF-IDF query vector
    const queryCounts = new Map<string, number>();
    for (const tok of analyzed.tokens) {
      const tokenMultiplier = tok.includes('_') ? BIGRAM_WEIGHT : 1.0;
      queryCounts.set(tok, (queryCounts.get(tok) || 0) + tokenMultiplier);
    }

    const queryVec = new Map<string, number>();
    let qNormSq = 0;
    const defaultUnseenIdf = Math.log((this.docCount + 1) / 1) + 1;

    for (const [term, count] of queryCounts.entries()) {
      const idf = this.idfCache.get(term) ?? defaultUnseenIdf;
      const tf = 1 + Math.log(count);
      const val = tf * idf;
      queryVec.set(term, val);
      qNormSq += val * val;
    }

    const qNorm = Math.sqrt(qNormSq);
    if (qNorm === 0) return [];
    for (const [term, val] of queryVec.entries()) {
      queryVec.set(term, val / qNorm);
    }

    const results: TfidfScoreEntry[] = [];
    for (const [catId, catVec] of this.normalizedVectors.entries()) {
      let dot = 0;
      for (const [term, qVal] of queryVec.entries()) {
        const cVal = catVec.get(term);
        if (cVal) {
          dot += qVal * cVal;
        }
      }
      if (dot > 0) {
        results.push({
          categoryId: catId,
          similarity: Math.min(1, dot),
        });
      }
    }

    return results.sort((a, b) => b.similarity - a.similarity);
  }

  public getDocumentCount(): number {
    return this.docCount;
  }
}
