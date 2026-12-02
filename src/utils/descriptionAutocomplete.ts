import { Expense } from '../types';
import { detectCategory } from '../services/categoryDetector';
import { extractExpenseCategoryMeta } from '../services/categoryDetector/groupTemplates';
import { ExpenseCategory } from '../services/categoryDetector/types';

export interface DescriptionSuggestion {
  description: string;
  normalized: string;
  count: number;
  lastUsedAt: number;
  isCurrentGroup: boolean;
  category: ExpenseCategory;
  categoryId?: string;
  subcategoryId?: string;
  tags?: string[];
}

/**
 * Aggregates historical expense descriptions from local SQLite records,
 * tracking frequency, recency, and whether they belong to the active group.
 */
export function buildDescriptionHistory(
  groupExpenses: Expense[],
  allUserExpenses: Expense[],
  currentGroupId?: string
): DescriptionSuggestion[] {
  const map = new Map<string, DescriptionSuggestion>();

  const ingest = (exp: Expense, forceCurrentGroup: boolean) => {
    if (exp.isDeleted) return;
    const raw = (exp.description || '').trim();
    if (!raw) return;
    const norm = raw.toLowerCase();
    const ts = new Date(exp.createdAt).getTime() || 0;
    const inCurrentGroup = forceCurrentGroup || (Boolean(currentGroupId) && exp.groupId === currentGroupId);

    const extracted = extractExpenseCategoryMeta({
      tags: exp.tags,
      categoryId: exp.categoryId,
      subcategoryId: exp.subcategoryId,
    });
    const existing = map.get(norm);
    if (existing) {
      existing.count += 1;
      if (inCurrentGroup) existing.isCurrentGroup = true;
      if (ts > existing.lastUsedAt) {
        existing.lastUsedAt = ts;
        existing.description = raw;
        existing.category = detectCategory(raw, exp.tags);
        existing.categoryId = extracted.explicitCategoryId;
        existing.subcategoryId = extracted.explicitSubcategoryId;
        existing.tags = exp.tags;
      }
    } else {
      map.set(norm, {
        description: raw,
        normalized: norm,
        count: 1,
        lastUsedAt: ts,
        isCurrentGroup: inCurrentGroup,
        category: detectCategory(raw, exp.tags),
        categoryId: extracted.explicitCategoryId,
        subcategoryId: extracted.explicitSubcategoryId,
        tags: exp.tags,
      });
    }
  };

  groupExpenses.forEach((e) => ingest(e, true));
  allUserExpenses.forEach((e) => {
    // Avoid double counting expenses already ingested from groupExpenses
    if (!currentGroupId || e.groupId !== currentGroupId) {
      ingest(e, false);
    }
  });

  return Array.from(map.values());
}

/**
 * Returns ranked autocomplete suggestions for the current description query.
 * Prioritizes: current group > prefix match > frequency > recency.
 */
export function getDescriptionSuggestions(
  history: DescriptionSuggestion[],
  query: string,
  limit: number = 5
): DescriptionSuggestion[] {
  const trimmed = (query || '').trim().toLowerCase();
  if (history.length === 0) return [];

  const candidates = trimmed
    ? history.filter((item) => {
        if (item.normalized === trimmed) return false;
        return item.normalized.includes(trimmed);
      })
    : history;

  const scored = candidates.map((item) => {
    let score = 0;
    if (item.isCurrentGroup) score += 1000;
    if (trimmed) {
      if (item.normalized.startsWith(trimmed)) score += 500;
      else score += 100;
    }
    score += Math.min(item.count, 50) * 10;
    return { item, score };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.item.lastUsedAt - a.item.lastUsedAt;
  });

  return scored.slice(0, limit).map((s) => s.item);
}
