import { CATEGORY_RULES } from '../categoryDetector/rules';
import { INDIAN_VOCAB_RULES } from '../categoryDetector/regionalVocab';
import { matchMultilingual } from '../categoryDetector/multilingual';
import { containsPhrase, containsWord, normalizeText } from '../categoryDetector/normalizer';
import { NormalizedCategoryContext } from './expenseCategory.types';

const SUPPLEMENTAL_CANONICAL_KEYWORDS: Array<{ id: string; keywords: string[] }> = [
  { id: 'Accommodation', keywords: ['hotel', 'resort', 'hostel', 'homestay', 'airbnb', 'vacation rental', 'stay', 'villa'] },
  { id: 'Activities', keywords: ['sightseeing', 'adventure', 'museum', 'museums', 'excursion', 'ticket', 'events'] },
  { id: 'Events', keywords: ['event', 'concert', 'show', 'match', 'festival', 'tickets'] },
  { id: 'Household', keywords: ['detergent', 'tissue', 'paper towel', 'soap', 'toiletries', 'household', 'supplies'] },
  { id: 'Maintenance', keywords: ['cleaning', 'maid', 'housekeeping', 'plumber', 'electrician', 'repair', 'maintenance'] },
  { id: 'Furniture', keywords: ['furniture', 'appliance', 'fridge', 'washing machine', 'sofa', 'table', 'mattress', 'ikea'] },
  { id: 'SharedMeals', keywords: ['cook', 'shared meal', 'dinner', 'lunch', 'tiffin', 'meal'] },
  { id: 'SoftwareServices', keywords: ['saas', 'software', 'subscription', 'slack', 'figma', 'aws', 'notion', 'cloud', 'license'] },
  { id: 'TeamEvents', keywords: ['offsite', 'team outing', 'team dinner', 'happy hour', 'celebration', 'team event'] },
  { id: 'OfficeSupplies', keywords: ['stationery', 'printer', 'paper', 'desk', 'office', 'supplies', 'monitor'] },
];

export interface RuleSignalMatch {
  categoryKey: string;
  weight: number;
  matchedTerm: string;
  source: 'phrase' | 'regional' | 'keyword' | 'multilingual' | 'context_keyword';
}

/**
 * Evaluates deterministic phrase, regional, keyword, multilingual, and allowed-category custom rules.
 */
export function matchDeterministicRules(params: {
  rawText: string;
  cleanedText: string;
  allowedContexts: NormalizedCategoryContext[];
}): RuleSignalMatch[] {
  const { rawText, cleanedText, allowedContexts } = params;
  const matches: RuleSignalMatch[] = [];
  const normRaw = normalizeText(rawText);
  const scan = cleanedText || normRaw;
  if (!scan && !normRaw) return matches;

  // 1. Custom / Context Category exact label & keyword matches (e.g. "Water Sports", "Plumbing Repairs", "Electronics")
  for (const ctx of allowedContexts) {
    const labelNorm = normalizeText(ctx.option.name);
    if (labelNorm && (containsPhrase(normRaw, labelNorm) || containsWord(scan, labelNorm))) {
      matches.push({
        categoryKey: ctx.option.id,
        weight: 0.94,
        matchedTerm: ctx.option.name,
        source: 'context_keyword',
      });
    }
    if (ctx.option.keywords) {
      for (const kw of ctx.option.keywords) {
        const kwNorm = normalizeText(kw);
        if (!kwNorm) continue;
        if (
          kwNorm.includes(' ')
            ? containsPhrase(normRaw, kwNorm) || containsPhrase(scan, kwNorm)
            : containsWord(scan, kwNorm) || containsWord(normRaw, kwNorm)
        ) {
          matches.push({
            categoryKey: ctx.option.id,
            weight: 0.9,
            matchedTerm: kw,
            source: 'context_keyword',
          });
          break;
        }
      }
    }
    if (ctx.option.subcategories) {
      for (const sub of ctx.option.subcategories) {
        const subLabelNorm = normalizeText(sub.label);
        if (subLabelNorm && (containsPhrase(normRaw, subLabelNorm) || containsWord(scan, subLabelNorm))) {
          matches.push({
            categoryKey: ctx.option.id,
            weight: 0.91,
            matchedTerm: sub.label,
            source: 'context_keyword',
          });
          break;
        }
        if (sub.keywords?.some((kw) => {
          const kNorm = normalizeText(kw);
          return kNorm.includes(' ') ? containsPhrase(normRaw, kNorm) : containsWord(scan, kNorm);
        })) {
          matches.push({
            categoryKey: ctx.option.id,
            weight: 0.88,
            matchedTerm: sub.label,
            source: 'context_keyword',
          });
          break;
        }
      }
    }
  }

  // 2. Regional Indian Vocab
  for (const rule of INDIAN_VOCAB_RULES) {
    const hit =
      rule.phrase.indexOf(' ') !== -1
        ? containsPhrase(normRaw, rule.phrase) || containsPhrase(scan, rule.phrase)
        : containsWord(scan, rule.phrase) || containsWord(normRaw, rule.phrase);
    if (hit) {
      matches.push({
        categoryKey: rule.category,
        weight: rule.confidence,
        matchedTerm: rule.phrase,
        source: 'regional',
      });
    }
  }

  // 3. Canonical phrase & keyword rules (preserving priority & exclusions)
  for (const rule of CATEGORY_RULES) {
    if (
      rule.excludePhrases?.some(
        (excl) => containsPhrase(normRaw, excl) || containsPhrase(scan, excl)
      )
    ) {
      continue;
    }
    if (rule.phrases) {
      for (const phrase of rule.phrases) {
        if (containsPhrase(normRaw, phrase) || containsPhrase(scan, phrase)) {
          matches.push({
            categoryKey: rule.category,
            weight: rule.weight,
            matchedTerm: phrase,
            source: 'phrase',
          });
          break;
        }
      }
    }
    if (rule.keywords) {
      for (const kw of rule.keywords) {
        if (containsWord(scan, kw) || containsWord(normRaw, kw)) {
          matches.push({
            categoryKey: rule.category,
            weight: rule.weight,
            matchedTerm: kw,
            source: 'keyword',
          });
          break;
        }
      }
    }
  }

  // 4. Multilingual terms
  const multi = matchMultilingual(rawText, normRaw);
  if (multi) {
    matches.push({
      categoryKey: multi.category,
      weight: multi.confidence,
      matchedTerm: multi.matchedTerm,
      source: 'multilingual',
    });
  }

  // 5. Extended canonical keywords (Household, Maintenance, OfficeSupplies, SoftwareServices, etc.)
  for (const entry of SUPPLEMENTAL_CANONICAL_KEYWORDS) {
    for (const kw of entry.keywords) {
      const kNorm = normalizeText(kw);
      if (!kNorm) continue;
      const hit =
        kNorm.includes(' ')
          ? containsPhrase(normRaw, kNorm) || containsPhrase(scan, kNorm)
          : containsWord(scan, kNorm) || containsWord(normRaw, kNorm);
      if (hit) {
        matches.push({
          categoryKey: entry.id,
          weight: 0.87,
          matchedTerm: kw,
          source: 'keyword',
        });
        break;
      }
    }
  }

  return matches.sort((a, b) => b.weight - a.weight);
}
