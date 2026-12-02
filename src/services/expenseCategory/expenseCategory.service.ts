import {
  sharedExpenseCategoryEngine,
  ExpenseCategoryEngine,
} from './expenseCategory.engine';
import {
  clearCachedUserLearningState,
  getCachedUserLearningState,
  loadUserLearningState,
  persistUserLearningState,
  recordCategoryCorrectionInState,
} from './expenseCategory.learning';
import {
  AllowedCategoryOption,
  ExpensePrediction,
  ExpensePredictionInput,
  UserLearningState,
} from './expenseCategory.types';

/**
 * Application-level service wrapping the pure ExpenseCategoryEngine with local offline
 * persistence, lazy user cache loading, and feedback recording.
 */
export class ExpenseCategoryService {
  private readonly engine: ExpenseCategoryEngine;

  constructor(engine: ExpenseCategoryEngine = sharedExpenseCategoryEngine) {
    this.engine = engine;
  }

  public async warmupUserLearning(userId: string): Promise<UserLearningState> {
    const state = await loadUserLearningState(userId);
    const version = state.updatedAt || state.trainingExamples.length;
    if (version > 0 && !this.engine.hasCachedUserStateVersion(userId, version)) {
      this.engine.clearCaches(userId);
    }
    return state;
  }

  public predict(input: ExpensePredictionInput): ExpensePrediction {
    const learningContext =
      input.learningContext !== undefined
        ? input.learningContext
        : input.userId
        ? getCachedUserLearningState(input.userId)
        : undefined;

    return this.engine.predictExpenseCategory({
      ...input,
      learningContext,
    });
  }

  /**
   * Records a user category selection/correction into in-memory cache, offline storage,
   * incremental TF-IDF/Naive Bayes caches, and background sync queue (never blocking UI).
   */
  public async recordUserCorrection(params: {
    userId: string;
    merchant?: string | null;
    title?: string | null;
    description?: string | null;
    notes?: string | null;
    categoryId: string;
    categoryName?: string;
    syncRemote?: boolean;
  }): Promise<UserLearningState> {
    const current = getCachedUserLearningState(params.userId);
    const { nextState, addedExample } = recordCategoryCorrectionInState(current, {
      userId: params.userId,
      merchant: params.merchant,
      title: params.title,
      description: params.description,
      notes: params.notes,
      categoryId: params.categoryId,
      categoryName: params.categoryName,
    });

    if (addedExample) {
      this.engine.notifyIncrementalLearning(
        nextState.userId,
        addedExample.text,
        addedExample.categoryId,
        nextState.updatedAt,
        Math.min(3.5, 1.4 + Math.log1p(addedExample.count))
      );
    }

    await persistUserLearningState(nextState, {
      syncRemote: params.syncRemote,
    });
    return nextState;
  }

  public clearUserCache(userId?: string): void {
    clearCachedUserLearningState(userId);
    this.engine.clearCaches();
  }
}

export const expenseCategoryService = new ExpenseCategoryService();

export function toAllowedCategoriesFromGroupItems(
  items: Array<{
    id: string;
    label: string;
    canonicalReportingGroup?: string;
    isCustom?: boolean;
    subcategories?: Array<{ id: string; label: string; keywords?: string[] }>;
  }>
): AllowedCategoryOption[] {
  return items.map((item) => ({
    id: item.id,
    name: item.label,
    canonicalId: item.isCustom ? undefined : item.id,
    canonicalReportingGroup: item.canonicalReportingGroup,
    isCustom: item.isCustom,
    subcategories: item.subcategories?.map((s) => ({
      id: s.id,
      label: s.label,
      keywords: s.keywords,
    })),
  }));
}
