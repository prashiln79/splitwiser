export type ExpensePredictionSource =
  | 'personal'
  | 'group'
  | 'friend'
  | 'import'
  | 'manual'
  | 'edit';

export type ConfidenceLevel = 'high' | 'medium' | 'low';

export type PredictionMatchedBy =
  | 'user_merchant_history'
  | 'user_description_history'
  | 'merchant_exact'
  | 'merchant_alias'
  | 'merchant_fuzzy'
  | 'rules'
  | 'tfidf'
  | 'naive_bayes'
  | 'hybrid'
  | 'fallback';

export interface AllowedSubcategoryOption {
  id: string;
  label: string;
  keywords?: string[];
}

export interface AllowedCategoryOption {
  id: string;
  name: string;
  /** Optional canonical global ID (e.g. 'Food', 'Groceries', 'Travel', 'Tech') used to align rules & priors */
  canonicalId?: string;
  /** Canonical cross-group reporting bucket (e.g. 'Travel' for 'Accommodation') */
  canonicalReportingGroup?: string;
  isCustom?: boolean;
  keywords?: string[];
  subcategories?: AllowedSubcategoryOption[];
}

export interface NormalizedCategoryContext {
  option: AllowedCategoryOption;
  /** Lowercased match keys for matching signals onto this allowed category */
  canonicalKeys: string[];
  matchTokens: string[];
}

export interface UserCategoryPreference {
  categoryId: string;
  categoryName?: string;
  count: number;
  updatedAt: number;
}

export interface UserTrainingExample {
  id: string;
  text: string;
  merchantKey?: string;
  categoryId: string;
  categoryName?: string;
  count: number;
  updatedAt: number;
}

export interface UserLearningState {
  userId: string;
  merchantPreferences: Record<string, UserCategoryPreference>;
  descriptionPreferences: Record<string, UserCategoryPreference>;
  trainingExamples: UserTrainingExample[];
  updatedAt: number;
  syncStatus?: 'pending' | 'synced';
}

export interface ExpensePredictionInput {
  title?: string;
  merchant?: string;
  description?: string;
  notes?: string;
  amount?: number;
  source?: ExpensePredictionSource;
  allowedCategories: Array<AllowedCategoryOption | string>;
  userId?: string;
  /** Optional in-memory learning context; when omitted, cached state for `userId` is used automatically */
  learningContext?: UserLearningState | null;
  /** Optional manual category; if supplied, respected cleanly if needed by UI callers */
  manualCategoryId?: string | null;
}

export interface ExpensePredictionAlternative {
  categoryId: string;
  categoryName: string;
  confidence: number;
  matchedBy: PredictionMatchedBy;
  subcategoryId?: string | null;
}

export interface PredictionSignalBreakdown {
  userMerchantScore: number;
  userDescriptionScore: number;
  merchantScore: number;
  rulesScore: number;
  tfidfScore: number;
  naiveBayesScore: number;
}

export interface ExpensePrediction {
  categoryId: string | null;
  categoryName: string | null;
  subcategoryId?: string | null;
  confidence: number;
  confidenceLevel: ConfidenceLevel;
  shouldAutoSelect: boolean;
  requiresConfirmation: boolean;
  alternatives: ExpensePredictionAlternative[];
  matchedBy: PredictionMatchedBy;
  explanation: string;
  detectedMerchant?: string;
  normalizedText?: string;
  signalBreakdown?: PredictionSignalBreakdown;
}

export interface HybridScorerWeights {
  userMerchant: number;
  userDescription: number;
  merchantExact: number;
  merchantAlias: number;
  merchantFuzzy: number;
  rules: number;
  tfidf: number;
  naiveBayes: number;
  agreementBonus: number;
}

export interface ConfidenceThresholds {
  /** Minimum calibrated confidence to auto-preselect without confirmation */
  high: number;
  /** Minimum calibrated confidence to suggest with optional confirmation */
  medium: number;
}

export interface TrainingDocument {
  id?: string;
  categoryId: string;
  text: string;
  merchantKey?: string;
  weight?: number;
}
