import {
  Expense,
  Group,
  GroupCategoryProfile,
  GroupCustomCategory,
  GroupSettings,
  GroupType,
} from '../../types';
import { toMinorUnit, fromMinorUnit, normalizeCurrencyCode } from '../../utils/currency';
import {
  MAIN_CATEGORIES_CONFIG,
  SUBCATEGORY_DEFINITIONS,
  MainCategoryBreakdownItem,
  MainCategoryConfig,
  MainCategoryId,
  SubcategoryBreakdownItem,
  SubcategoryDefinition,
  getMainCategoryForLegacy,
  resolveExpenseCategoryHierarchy,
} from './hierarchy';
import { detectCategory } from './detector';
import { normalizeText } from './normalizer';
import { ExpenseCategory } from './types';
import { expenseCategoryService, toAllowedCategoriesFromGroupItems } from '../expenseCategory/expenseCategory.service';
import { ExpensePrediction, ExpensePredictionSource } from '../expenseCategory/expenseCategory.types';

export const CUSTOM_CATEGORY_PREFIX = 'custom_';
export const CATEGORY_TAG_PREFIX = 'category:';
export const SUBCATEGORY_TAG_PREFIX = 'subcategory:';
export const CUSTOM_META_TAG_PREFIX = 'catmeta:';

export interface CanonicalCategoryEntry {
  id: string;
  label: string;
  localizationKey: string;
  iconKey: string;
  color: string;
  bgColor: string;
  parentId?: string;
  defaultVisibility: boolean;
  canonicalReportingGroup: MainCategoryId;
  hasSubcategories?: boolean;
  keywords?: string[];
  legacyCategory?: ExpenseCategory;
  isFallback?: boolean;
}

export interface GroupTemplateSubcategoryEntry {
  id: string;
  label: string;
  localizationKey: string;
  iconKey: string;
  color: string;
  bgColor: string;
  keywords?: string[];
  isFallback?: boolean;
}

export interface GroupTemplateCategoryEntry {
  categoryId: string;
  displayName: string;
  localizationKey: string;
  iconKey: string;
  color: string;
  bgColor: string;
  canonicalReportingGroup: MainCategoryId;
  subcategories: GroupTemplateSubcategoryEntry[];
}

export interface GroupCategoryTemplate {
  groupType: GroupType;
  title: string;
  localizationKey: string;
  description: string;
  categories: GroupTemplateCategoryEntry[];
}

export const CUSTOM_CATEGORY_ICON_OPTIONS: { key: string; label: string }[] = [
  { key: 'Tag', label: 'Tag' },
  { key: 'Waves', label: 'Water Sports' },
  { key: 'Wrench', label: 'Repairs' },
  { key: 'Briefcase', label: 'Client / Work' },
  { key: 'Compass', label: 'Activities' },
  { key: 'BedDouble', label: 'Stay' },
  { key: 'Utensils', label: 'Dining' },
  { key: 'Coffee', label: 'Cafe' },
  { key: 'Car', label: 'Ride' },
  { key: 'Plane', label: 'Flight' },
  { key: 'ShoppingCart', label: 'Groceries' },
  { key: 'ShoppingBag', label: 'Shopping' },
  { key: 'Home', label: 'Home' },
  { key: 'Zap', label: 'Utilities' },
  { key: 'Gift', label: 'Gifts' },
  { key: 'PartyPopper', label: 'Events' },
  { key: 'Heart', label: 'Health' },
  { key: 'GraduationCap', label: 'Kids / Edu' },
  { key: 'Laptop', label: 'Software' },
  { key: 'Sparkles', label: 'Cleaning' },
];

export const CUSTOM_CATEGORY_COLOR_OPTIONS: { color: string; bgColor: string }[] = [
  { color: '#0891B2', bgColor: '#CFFAFE' },
  { color: '#059669', bgColor: '#D1FAE5' },
  { color: '#EA580C', bgColor: '#FFEDD5' },
  { color: '#4F46E5', bgColor: '#E0E7FF' },
  { color: '#DB2777', bgColor: '#FCE7F3' },
  { color: '#CA8A04', bgColor: '#FEF9C3' },
  { color: '#7C3AED', bgColor: '#EDE9FE' },
  { color: '#DC2626', bgColor: '#FEE2E2' },
  { color: '#0D9488', bgColor: '#CCFBF1' },
  { color: '#4B5563', bgColor: '#F3F4F6' },
];

// ─── Global Canonical Category Library ────────────────────────────────────────

export const CANONICAL_CATEGORY_LIBRARY: CanonicalCategoryEntry[] = [
  // Existing 17 core reporting categories
  {
    id: 'Food',
    label: 'Food & Dining',
    localizationKey: 'categories.canonical.food',
    iconKey: 'Utensils',
    color: '#EA580C',
    bgColor: '#FFEDD5',
    defaultVisibility: true,
    canonicalReportingGroup: 'Food',
    hasSubcategories: true,
    legacyCategory: 'Food',
  },
  {
    id: 'Groceries',
    label: 'Groceries',
    localizationKey: 'categories.canonical.groceries',
    iconKey: 'ShoppingCart',
    color: '#059669',
    bgColor: '#D1FAE5',
    defaultVisibility: true,
    canonicalReportingGroup: 'Groceries',
    hasSubcategories: true,
    legacyCategory: 'Groceries',
  },
  {
    id: 'Transport',
    label: 'Transport',
    localizationKey: 'categories.canonical.transport',
    iconKey: 'Car',
    color: '#0284C7',
    bgColor: '#E0F2FE',
    defaultVisibility: true,
    canonicalReportingGroup: 'Transport',
    hasSubcategories: true,
    legacyCategory: 'Transport',
  },
  {
    id: 'Travel',
    label: 'Travel & Trips',
    localizationKey: 'categories.canonical.travel',
    iconKey: 'Plane',
    color: '#0891B2',
    bgColor: '#CFFAFE',
    defaultVisibility: true,
    canonicalReportingGroup: 'Travel',
    hasSubcategories: true,
    legacyCategory: 'Travel',
  },
  {
    id: 'Accommodation',
    label: 'Accommodation',
    localizationKey: 'categories.canonical.accommodation',
    iconKey: 'BedDouble',
    color: '#0E7490',
    bgColor: '#CFFAFE',
    defaultVisibility: false,
    canonicalReportingGroup: 'Travel',
    hasSubcategories: true,
    keywords: ['hotel', 'resort', 'hostel', 'homestay', 'airbnb', 'vacation rental', 'stay', 'villa'],
  },
  {
    id: 'Activities',
    label: 'Activities & Tickets',
    localizationKey: 'categories.canonical.activities',
    iconKey: 'Compass',
    color: '#06B6D4',
    bgColor: '#CFFAFE',
    defaultVisibility: false,
    canonicalReportingGroup: 'Entertainment',
    hasSubcategories: true,
    keywords: ['sightseeing', 'adventure', 'museum', 'museums', 'excursion', 'ticket', 'events'],
  },
  {
    id: 'Entertainment',
    label: 'Entertainment',
    localizationKey: 'categories.canonical.entertainment',
    iconKey: 'Film',
    color: '#7C3AED',
    bgColor: '#EDE9FE',
    defaultVisibility: true,
    canonicalReportingGroup: 'Entertainment',
    hasSubcategories: true,
    legacyCategory: 'Entertainment',
  },
  {
    id: 'Events',
    label: 'Events & Tickets',
    localizationKey: 'categories.canonical.events',
    iconKey: 'Ticket',
    color: '#9333EA',
    bgColor: '#F3E8FF',
    defaultVisibility: false,
    canonicalReportingGroup: 'Entertainment',
    hasSubcategories: true,
    keywords: ['event', 'concert', 'show', 'match', 'festival', 'tickets'],
  },
  {
    id: 'Rent',
    label: 'Rent & Housing',
    localizationKey: 'categories.canonical.rent',
    iconKey: 'Home',
    color: '#4F46E5',
    bgColor: '#E0E7FF',
    defaultVisibility: true,
    canonicalReportingGroup: 'Rent',
    hasSubcategories: true,
    legacyCategory: 'Rent',
  },
  {
    id: 'Utilities',
    label: 'Bills & Utilities',
    localizationKey: 'categories.canonical.utilities',
    iconKey: 'Zap',
    color: '#CA8A04',
    bgColor: '#FEF9C3',
    defaultVisibility: true,
    canonicalReportingGroup: 'Utilities',
    hasSubcategories: true,
    legacyCategory: 'Utilities',
  },
  {
    id: 'HomeBills',
    label: 'Home & Bills',
    localizationKey: 'categories.canonical.home_bills',
    iconKey: 'Home',
    color: '#4F46E5',
    bgColor: '#E0E7FF',
    defaultVisibility: false,
    canonicalReportingGroup: 'Utilities',
    hasSubcategories: true,
    keywords: ['rent', 'utility', 'electricity', 'wifi', 'maintenance', 'home bill'],
  },
  {
    id: 'HousingUtilities',
    label: 'Housing & Utilities',
    localizationKey: 'categories.canonical.housing_utilities',
    iconKey: 'Home',
    color: '#CA8A04',
    bgColor: '#FEF9C3',
    defaultVisibility: false,
    canonicalReportingGroup: 'Utilities',
    hasSubcategories: true,
    keywords: ['rent', 'mortgage', 'electricity', 'water', 'gas', 'internet'],
  },
  {
    id: 'Household',
    label: 'Household Supplies',
    localizationKey: 'categories.canonical.household',
    iconKey: 'Package',
    color: '#10B981',
    bgColor: '#D1FAE5',
    defaultVisibility: false,
    canonicalReportingGroup: 'Shopping',
    hasSubcategories: false,
    keywords: ['detergent', 'tissue', 'paper towel', 'soap', 'toiletries', 'household', 'supplies'],
  },
  {
    id: 'Maintenance',
    label: 'Cleaning & Maintenance',
    localizationKey: 'categories.canonical.maintenance',
    iconKey: 'Sparkles',
    color: '#4B5563',
    bgColor: '#F3F4F6',
    defaultVisibility: false,
    canonicalReportingGroup: 'Services',
    hasSubcategories: false,
    keywords: ['cleaning', 'maid', 'housekeeping', 'plumber', 'electrician', 'repair', 'maintenance'],
  },
  {
    id: 'Furniture',
    label: 'Furniture & Appliances',
    localizationKey: 'categories.canonical.furniture',
    iconKey: 'Armchair',
    color: '#7C3AED',
    bgColor: '#EDE9FE',
    defaultVisibility: false,
    canonicalReportingGroup: 'Shopping',
    hasSubcategories: false,
    keywords: ['furniture', 'appliance', 'fridge', 'washing machine', 'sofa', 'table', 'mattress', 'ikea'],
  },
  {
    id: 'SharedMeals',
    label: 'Shared Meals',
    localizationKey: 'categories.canonical.shared_meals',
    iconKey: 'Utensils',
    color: '#EA580C',
    bgColor: '#FFEDD5',
    defaultVisibility: false,
    canonicalReportingGroup: 'Food',
    hasSubcategories: false,
    keywords: ['cook', 'shared meal', 'dinner', 'lunch', 'tiffin', 'meal'],
  },
  {
    id: 'Shopping',
    label: 'Shopping',
    localizationKey: 'categories.canonical.shopping',
    iconKey: 'ShoppingBag',
    color: '#DB2777',
    bgColor: '#FCE7F3',
    defaultVisibility: true,
    canonicalReportingGroup: 'Shopping',
    hasSubcategories: true,
    legacyCategory: 'Shopping',
  },
  {
    id: 'Health',
    label: 'Health & Medical',
    localizationKey: 'categories.canonical.health',
    iconKey: 'Heart',
    color: '#DC2626',
    bgColor: '#FEE2E2',
    defaultVisibility: true,
    canonicalReportingGroup: 'Health',
    hasSubcategories: true,
    legacyCategory: 'Health',
  },
  {
    id: 'PersonalCare',
    label: 'Health & Personal Care',
    localizationKey: 'categories.canonical.personal_care',
    iconKey: 'Sparkles',
    color: '#BE185D',
    bgColor: '#FCE7F3',
    defaultVisibility: false,
    canonicalReportingGroup: 'Health',
    hasSubcategories: true,
    legacyCategory: 'PersonalCare',
  },
  {
    id: 'Tech',
    label: 'Electronics & Tech',
    localizationKey: 'categories.canonical.tech',
    iconKey: 'Laptop',
    color: '#0D9488',
    bgColor: '#CCFBF1',
    defaultVisibility: true,
    canonicalReportingGroup: 'Tech',
    hasSubcategories: true,
    legacyCategory: 'Tech',
  },
  {
    id: 'SoftwareServices',
    label: 'Software & Services',
    localizationKey: 'categories.canonical.software_services',
    iconKey: 'Laptop',
    color: '#0D9488',
    bgColor: '#CCFBF1',
    defaultVisibility: false,
    canonicalReportingGroup: 'Tech',
    hasSubcategories: false,
    keywords: ['saas', 'software', 'subscription', 'slack', 'figma', 'aws', 'notion', 'cloud', 'license'],
  },
  {
    id: 'Education',
    label: 'Education & Courses',
    localizationKey: 'categories.canonical.education',
    iconKey: 'GraduationCap',
    color: '#2563EB',
    bgColor: '#DBEAFE',
    defaultVisibility: true,
    canonicalReportingGroup: 'Education',
    hasSubcategories: true,
    legacyCategory: 'Education',
  },
  {
    id: 'Party',
    label: 'Celebrations & Party',
    localizationKey: 'categories.canonical.party',
    iconKey: 'PartyPopper',
    color: '#F43F5E',
    bgColor: '#FFE4E6',
    defaultVisibility: true,
    canonicalReportingGroup: 'Party',
    hasSubcategories: false,
    legacyCategory: 'Party',
  },
  {
    id: 'TeamEvents',
    label: 'Team Events',
    localizationKey: 'categories.canonical.team_events',
    iconKey: 'PartyPopper',
    color: '#F43F5E',
    bgColor: '#FFE4E6',
    defaultVisibility: false,
    canonicalReportingGroup: 'Party',
    hasSubcategories: false,
    keywords: ['offsite', 'team outing', 'team dinner', 'happy hour', 'celebration', 'team event'],
  },
  {
    id: 'Gift',
    label: 'Gifts',
    localizationKey: 'categories.canonical.gift',
    iconKey: 'Gift',
    color: '#C026D3',
    bgColor: '#FAE8FF',
    defaultVisibility: true,
    canonicalReportingGroup: 'Gift',
    hasSubcategories: false,
    legacyCategory: 'Gift',
  },
  {
    id: 'Pets',
    label: 'Pets & Animals',
    localizationKey: 'categories.canonical.pets',
    iconKey: 'PawPrint',
    color: '#B45309',
    bgColor: '#FEF3C7',
    defaultVisibility: true,
    canonicalReportingGroup: 'Pets',
    hasSubcategories: false,
    legacyCategory: 'Pets',
  },
  {
    id: 'Services',
    label: 'Repairs & Services',
    localizationKey: 'categories.canonical.services',
    iconKey: 'Wrench',
    color: '#4B5563',
    bgColor: '#F3F4F6',
    defaultVisibility: true,
    canonicalReportingGroup: 'Services',
    hasSubcategories: false,
    legacyCategory: 'Services',
  },
  {
    id: 'OfficeSupplies',
    label: 'Office Supplies',
    localizationKey: 'categories.canonical.office_supplies',
    iconKey: 'Briefcase',
    color: '#4B5563',
    bgColor: '#F3F4F6',
    defaultVisibility: false,
    canonicalReportingGroup: 'Services',
    hasSubcategories: false,
    keywords: ['stationery', 'printer', 'paper', 'desk', 'office', 'supplies', 'monitor'],
  },
  {
    id: 'General',
    label: 'Other',
    localizationKey: 'categories.canonical.general',
    iconKey: 'Receipt',
    color: '#475569',
    bgColor: '#E2E8F0',
    defaultVisibility: true,
    canonicalReportingGroup: 'General',
    hasSubcategories: false,
    legacyCategory: 'General',
  },
  {
    id: 'Uncategorized',
    label: 'Uncategorized',
    localizationKey: 'categories.canonical.uncategorized',
    iconKey: 'Tag',
    color: '#64748B',
    bgColor: '#F1F5F9',
    defaultVisibility: false,
    canonicalReportingGroup: 'Uncategorized',
    hasSubcategories: false,
  },
];

export const CANONICAL_SUBCATEGORY_ENTRIES: CanonicalCategoryEntry[] = [
  // Accommodation subcategories
  {
    id: 'Acc_Hotel',
    label: 'Hotel',
    localizationKey: 'categories.sub.acc_hotel',
    iconKey: 'BedDouble',
    color: '#0E7490',
    bgColor: '#CFFAFE',
    parentId: 'Accommodation',
    defaultVisibility: true,
    canonicalReportingGroup: 'Travel',
    keywords: ['hotel', 'marriott', 'hilton', 'hyatt', 'taj', 'itc', 'oyo', 'room booking'],
  },
  {
    id: 'Acc_Resort',
    label: 'Resort',
    localizationKey: 'categories.sub.acc_resort',
    iconKey: 'BedDouble',
    color: '#0891B2',
    bgColor: '#CFFAFE',
    parentId: 'Accommodation',
    defaultVisibility: true,
    canonicalReportingGroup: 'Travel',
    keywords: ['resort', 'beach resort', 'spa resort'],
  },
  {
    id: 'Acc_Hostel',
    label: 'Hostel',
    localizationKey: 'categories.sub.acc_hostel',
    iconKey: 'BedDouble',
    color: '#06B6D4',
    bgColor: '#CFFAFE',
    parentId: 'Accommodation',
    defaultVisibility: true,
    canonicalReportingGroup: 'Travel',
    keywords: ['hostel', 'zostel', 'dorm', 'bunk'],
  },
  {
    id: 'Acc_Homestay',
    label: 'Homestay',
    localizationKey: 'categories.sub.acc_homestay',
    iconKey: 'Home',
    color: '#0D9488',
    bgColor: '#CCFBF1',
    parentId: 'Accommodation',
    defaultVisibility: true,
    canonicalReportingGroup: 'Travel',
    keywords: ['homestay', 'guest house', 'guesthouse', 'cottage'],
  },
  {
    id: 'Acc_Airbnb',
    label: 'Airbnb / Vacation Rental',
    localizationKey: 'categories.sub.acc_airbnb',
    iconKey: 'Home',
    color: '#0E7490',
    bgColor: '#CFFAFE',
    parentId: 'Accommodation',
    defaultVisibility: true,
    canonicalReportingGroup: 'Travel',
    keywords: ['airbnb', 'vrbo', 'vacation rental', 'villa', 'stay'],
  },

  // Food & Dining granular subcategories
  {
    id: 'Food_Restaurant',
    label: 'Restaurant',
    localizationKey: 'categories.sub.food_restaurant',
    iconKey: 'Utensils',
    color: '#EA580C',
    bgColor: '#FFEDD5',
    parentId: 'Food',
    defaultVisibility: true,
    canonicalReportingGroup: 'Food',
    keywords: ['restaurant', 'dinner', 'lunch', 'breakfast', 'brunch', 'dhaba', 'bistro', 'thali', 'buffet'],
  },
  {
    id: 'Food_Delivery',
    label: 'Food Delivery',
    localizationKey: 'categories.sub.food_delivery',
    iconKey: 'Utensils',
    color: '#F97316',
    bgColor: '#FFEDD5',
    parentId: 'Food',
    defaultVisibility: true,
    canonicalReportingGroup: 'Food',
    keywords: ['swiggy', 'zomato', 'ubereats', 'doordash', 'delivery', 'takeout', 'takeaway'],
  },
  {
    id: 'Food_Snacks',
    label: 'Snacks',
    localizationKey: 'categories.sub.food_snacks',
    iconKey: 'Coffee',
    color: '#FB923C',
    bgColor: '#FFEDD5',
    parentId: 'Food',
    defaultVisibility: true,
    canonicalReportingGroup: 'Food',
    keywords: ['snack', 'snacks', 'bakery', 'pastry', 'ice cream', 'dessert', 'chaat', 'chips'],
  },
  {
    id: 'Food_Groceries',
    label: 'Groceries',
    localizationKey: 'categories.sub.food_groceries',
    iconKey: 'ShoppingCart',
    color: '#059669',
    bgColor: '#D1FAE5',
    parentId: 'Food',
    defaultVisibility: false,
    canonicalReportingGroup: 'Groceries',
    keywords: ['groceries', 'grocery', 'supermarket', 'fruits', 'water bottle', 'blinkit', 'zepto'],
  },

  // Activities & Tickets subcategories
  {
    id: 'Act_Sightseeing',
    label: 'Sightseeing',
    localizationKey: 'categories.sub.act_sightseeing',
    iconKey: 'Compass',
    color: '#0891B2',
    bgColor: '#CFFAFE',
    parentId: 'Activities',
    defaultVisibility: true,
    canonicalReportingGroup: 'Entertainment',
    keywords: ['sightseeing', 'city tour', 'fort', 'palace', 'monument', 'viewpoint', 'guide'],
  },
  {
    id: 'Act_Adventure',
    label: 'Adventure',
    localizationKey: 'categories.sub.act_adventure',
    iconKey: 'Compass',
    color: '#06B6D4',
    bgColor: '#CFFAFE',
    parentId: 'Activities',
    defaultVisibility: true,
    canonicalReportingGroup: 'Entertainment',
    keywords: ['adventure', 'scuba', 'trek', 'hiking', 'rafting', 'paragliding', 'safari', 'kayak', 'zipline'],
  },
  {
    id: 'Act_Museums',
    label: 'Museums',
    localizationKey: 'categories.sub.act_museums',
    iconKey: 'GraduationCap',
    color: '#4F46E5',
    bgColor: '#E0E7FF',
    parentId: 'Activities',
    defaultVisibility: true,
    canonicalReportingGroup: 'Entertainment',
    keywords: ['museum', 'museums', 'gallery', 'exhibition', 'art'],
  },
  {
    id: 'Act_Events',
    label: 'Events',
    localizationKey: 'categories.sub.act_events',
    iconKey: 'Ticket',
    color: '#7C3AED',
    bgColor: '#EDE9FE',
    parentId: 'Activities',
    defaultVisibility: true,
    canonicalReportingGroup: 'Entertainment',
    keywords: ['event', 'events', 'concert', 'festival', 'show', 'entry ticket', 'park ticket'],
  },

  // Utilities split Water & Gas cleanly alongside existing Utilities_WaterGas
  {
    id: 'Utilities_Water',
    label: 'Water',
    localizationKey: 'categories.sub.utilities_water',
    iconKey: 'Droplets',
    color: '#0EA5E9',
    bgColor: '#E0F2FE',
    parentId: 'Utilities',
    defaultVisibility: true,
    canonicalReportingGroup: 'Utilities',
    keywords: ['water', 'water bill', 'tanker', 'drinking water', 'bisleri'],
  },
  {
    id: 'Utilities_Gas',
    label: 'Gas',
    localizationKey: 'categories.sub.utilities_gas',
    iconKey: 'Zap',
    color: '#F59E0B',
    bgColor: '#FEF3C7',
    parentId: 'Utilities',
    defaultVisibility: true,
    canonicalReportingGroup: 'Utilities',
    keywords: ['gas', 'lpg', 'cylinder', 'indane', 'hp gas', 'bharat gas', 'piped gas'],
  },

  // Mirror all base SUBCATEGORY_DEFINITIONS
  ...SUBCATEGORY_DEFINITIONS.map((sub) => ({
    id: sub.id,
    label: sub.label,
    localizationKey: `categories.sub.${sub.id.toLowerCase()}`,
    iconKey: sub.id,
    color: sub.color,
    bgColor: sub.bgColor,
    parentId: sub.parentId,
    defaultVisibility: true,
    canonicalReportingGroup: sub.parentId,
    keywords: sub.keywords,
    legacyCategory: sub.legacyCategory,
    isFallback: sub.isFallback,
  })),
];

const CANONICAL_CATEGORY_BY_ID = new Map<string, CanonicalCategoryEntry>(
  CANONICAL_CATEGORY_LIBRARY.map((c) => [c.id, c])
);
const CANONICAL_CATEGORY_LOWER = new Map<string, CanonicalCategoryEntry>(
  CANONICAL_CATEGORY_LIBRARY.map((c) => [c.id.toLowerCase(), c])
);

const CANONICAL_SUBCATEGORY_BY_ID = new Map<string, CanonicalCategoryEntry>();
for (const entry of CANONICAL_SUBCATEGORY_ENTRIES) {
  if (!CANONICAL_SUBCATEGORY_BY_ID.has(entry.id)) {
    CANONICAL_SUBCATEGORY_BY_ID.set(entry.id, entry);
  }
}
const CANONICAL_SUBCATEGORY_LOWER = new Map<string, CanonicalCategoryEntry>();
for (const entry of CANONICAL_SUBCATEGORY_BY_ID.values()) {
  CANONICAL_SUBCATEGORY_LOWER.set(entry.id.toLowerCase(), entry);
}

function makeSub(id: string, displayOverride?: string): GroupTemplateSubcategoryEntry {
  const found = CANONICAL_SUBCATEGORY_BY_ID.get(id) || CANONICAL_CATEGORY_BY_ID.get(id);
  if (found) {
    return {
      id: found.id,
      label: displayOverride || found.label,
      localizationKey: found.localizationKey,
      iconKey: found.iconKey,
      color: found.color,
      bgColor: found.bgColor,
      keywords: found.keywords,
      isFallback: found.isFallback,
    };
  }
  return {
    id,
    label: displayOverride || id,
    localizationKey: `categories.sub.${id.toLowerCase()}`,
    iconKey: 'Tag',
    color: '#475569',
    bgColor: '#E2E8F0',
  };
}

function makeCat(
  categoryId: string,
  subIds: Array<string | { id: string; label?: string }>,
  overrides?: {
    displayName?: string;
    localizationKey?: string;
    iconKey?: string;
    color?: string;
    bgColor?: string;
  }
): GroupTemplateCategoryEntry {
  const base = CANONICAL_CATEGORY_BY_ID.get(categoryId) || CANONICAL_CATEGORY_BY_ID.get('General')!;
  return {
    categoryId: base.id,
    displayName: overrides?.displayName || base.label,
    localizationKey: overrides?.localizationKey || base.localizationKey,
    iconKey: overrides?.iconKey || base.iconKey,
    color: overrides?.color || base.color,
    bgColor: overrides?.bgColor || base.bgColor,
    canonicalReportingGroup: base.canonicalReportingGroup,
    subcategories: subIds.map((item) =>
      typeof item === 'string' ? makeSub(item) : makeSub(item.id, item.label)
    ),
  };
}

// ─── Group Type Category Templates (Phase 2) ──────────────────────────────────

export const GROUP_CATEGORY_TEMPLATES: Record<GroupType, GroupCategoryTemplate> = {
  trip: {
    groupType: 'trip',
    title: 'Trip / Travel',
    localizationKey: 'categories.templates.trip.title',
    description: 'Stays, flights & local transit, dining, sightseeing & souvenirs',
    categories: [
      makeCat('Accommodation', ['Acc_Hotel', 'Acc_Resort', 'Acc_Hostel', 'Acc_Homestay', 'Acc_Airbnb']),
      makeCat('Transport', [
        'Transport_Train',
        'Transport_Metro',
        'Transport_Bus',
        'Transport_Taxi',
        'Travel_Flight',
        'Fuel',
        { id: 'Transport_Parking', label: 'Parking' },
      ]),
      makeCat('Food', ['Food_Restaurant', { id: 'Coffee', label: 'Cafe' }, 'Food_Delivery', 'Food_Snacks', 'Food_Groceries'], {
        displayName: 'Food & Dining',
      }),
      makeCat('Activities', ['Act_Sightseeing', 'Act_Adventure', 'Act_Museums', 'Act_Events'], {
        displayName: 'Activities & Tickets',
      }),
      makeCat('Shopping', ['Shopping_Online', 'Shopping_Apparel', 'Shopping_Other'], {
        displayName: 'Shopping & Souvenirs',
      }),
      makeCat('General', [], { displayName: 'Other' }),
    ],
  },

  home: {
    groupType: 'home',
    title: 'Home / Roommates',
    localizationKey: 'categories.templates.home.title',
    description: 'Rent, utilities, shared groceries, household supplies & chores',
    categories: [
      makeCat('Rent', ['Rent_Rent', 'Rent_Maintenance'], { displayName: 'Rent & Housing' }),
      makeCat(
        'Utilities',
        [
          'Utilities_Electricity',
          'Utilities_Water',
          'Utilities_Gas',
          { id: 'Utilities_Internet', label: 'Internet' },
          { id: 'Utilities_Mobile', label: 'Mobile' },
        ],
        { displayName: 'Bills & Utilities' }
      ),
      makeCat('Groceries', ['Groceries_Supermarket', 'Groceries_Produce', 'Groceries_Quick'], {
        displayName: 'Groceries',
      }),
      makeCat('Household', [], { displayName: 'Household Supplies' }),
      makeCat('Maintenance', [], { displayName: 'Cleaning & Maintenance' }),
      makeCat('Furniture', [], { displayName: 'Furniture & Appliances' }),
      makeCat('SharedMeals', [], { displayName: 'Shared Meals' }),
      makeCat('General', [], { displayName: 'Other' }),
    ],
  },

  couple: {
    groupType: 'couple',
    title: 'Couple',
    localizationKey: 'categories.templates.couple.title',
    description: 'Groceries, dining & dates, home bills, travel, gifts & care',
    categories: [
      makeCat('Groceries', ['Groceries_Supermarket', 'Groceries_Produce', 'Groceries_Quick'], {
        displayName: 'Groceries',
      }),
      makeCat('Food', ['Food_Restaurant', { id: 'Coffee', label: 'Cafe' }, 'Food_Delivery', 'Drinks'], {
        displayName: 'Dining & Dates',
      }),
      makeCat('HomeBills', ['Rent_Rent', 'Utilities_Electricity', 'Utilities_Internet', 'Utilities_WaterGas'], {
        displayName: 'Home & Bills',
      }),
      makeCat('Transport', ['Transport_Taxi', 'Fuel', 'Transport_Metro', 'Transport_Train', 'Transport_Parking'], {
        displayName: 'Transport',
      }),
      makeCat('Travel', ['Travel_Accommodation', 'Travel_Flight', 'Travel_Activities'], {
        displayName: 'Travel',
      }),
      makeCat('Entertainment', ['Entertainment_Movies', 'Subscriptions', 'Gaming'], {
        displayName: 'Entertainment',
      }),
      makeCat('Shopping', ['Shopping_Apparel', 'Shopping_Online', 'Shopping_Home'], {
        displayName: 'Shopping',
      }),
      makeCat('Gift', [], { displayName: 'Gifts' }),
      makeCat('Health', ['Health_Medical', 'PersonalCare', 'Fitness'], {
        displayName: 'Health & Personal Care',
      }),
      makeCat('General', [], { displayName: 'Other' }),
    ],
  },

  family: {
    groupType: 'family',
    title: 'Family',
    localizationKey: 'categories.templates.family.title',
    description: 'Groceries, home utilities, kids & education, healthcare & outings',
    categories: [
      makeCat('Groceries', ['Groceries_Supermarket', 'Groceries_Produce', 'Groceries_Quick'], {
        displayName: 'Groceries',
      }),
      makeCat('HousingUtilities', ['Rent_Rent', 'Utilities_Electricity', 'Utilities_Water', 'Utilities_Gas', 'Utilities_Internet'], {
        displayName: 'Housing & Utilities',
      }),
      makeCat('Household', [], { displayName: 'Household Supplies' }),
      makeCat('Education', ['Education_Tuition', 'Education_Books'], {
        displayName: 'Kids & Education',
      }),
      makeCat('Health', ['Health_Medical', 'Fitness', 'PersonalCare'], {
        displayName: 'Health & Medical',
      }),
      makeCat('Transport', ['Fuel', 'Transport_Taxi', 'Transport_Bus', 'Transport_Train'], {
        displayName: 'Transport',
      }),
      makeCat('Activities', ['Act_Sightseeing', 'Entertainment_Movies', 'Act_Events'], {
        displayName: 'Family Activities',
      }),
      makeCat('Travel', ['Travel_Accommodation', 'Travel_Flight'], {
        displayName: 'Travel',
      }),
      makeCat('General', [], { displayName: 'Other' }),
    ],
  },

  friends: {
    groupType: 'friends',
    title: 'Friends',
    localizationKey: 'categories.templates.friends.title',
    description: 'Food & drinks, rides, weekend outings, events & trips',
    categories: [
      makeCat('Food', ['Food_Restaurant', { id: 'Coffee', label: 'Cafe' }, 'Drinks', 'Food_Delivery', 'Food_Snacks'], {
        displayName: 'Food & Drinks',
      }),
      makeCat('Transport', ['Transport_Taxi', 'Fuel', 'Transport_Metro', 'Transport_Train', 'Transport_Bus'], {
        displayName: 'Transport',
      }),
      makeCat('Activities', ['Act_Adventure', 'Act_Sightseeing', 'Gaming'], {
        displayName: 'Outings & Activities',
      }),
      makeCat('Travel', ['Travel_Flight', 'Travel_Accommodation'], {
        displayName: 'Travel',
      }),
      makeCat('Accommodation', ['Acc_Hotel', 'Acc_Hostel', 'Acc_Airbnb'], {
        displayName: 'Accommodation',
      }),
      makeCat('Events', ['Act_Events', 'Entertainment_Movies'], {
        displayName: 'Events & Tickets',
      }),
      makeCat('Shopping', ['Shopping_Apparel', 'Shopping_Online'], {
        displayName: 'Shopping',
      }),
      makeCat('General', [], { displayName: 'Other' }),
    ],
  },

  office: {
    groupType: 'office',
    title: 'Work / Team',
    localizationKey: 'categories.templates.office.title',
    description: 'Meals, business travel, commute, office supplies & software',
    categories: [
      makeCat('Food', ['Food_Restaurant', { id: 'Coffee', label: 'Cafe' }, 'Food_Delivery', 'Food_Snacks'], {
        displayName: 'Meals',
      }),
      makeCat('Travel', ['Acc_Hotel', 'Travel_Flight'], {
        displayName: 'Travel & Accommodation',
      }),
      makeCat('Transport', ['Transport_Taxi', 'Transport_Train', 'Transport_Metro', 'Fuel', 'Transport_Parking'], {
        displayName: 'Transport',
      }),
      makeCat('OfficeSupplies', [], { displayName: 'Office Supplies' }),
      makeCat('TeamEvents', [], { displayName: 'Team Events' }),
      makeCat('SoftwareServices', [], { displayName: 'Software & Services' }),
      makeCat('General', [], { displayName: 'Other' }),
    ],
  },

  other: {
    groupType: 'other',
    title: 'Other / General',
    localizationKey: 'categories.templates.other.title',
    description: 'Balanced general-purpose categories ready to customize',
    categories: [
      makeCat('Food', ['Food_Restaurant', 'Coffee', 'Drinks', 'Food_Delivery', 'Food_Snacks']),
      makeCat('Groceries', ['Groceries_Supermarket', 'Groceries_Quick', 'Groceries_Produce']),
      makeCat('Transport', ['Transport_Taxi', 'Transport_Metro', 'Transport_Train', 'Fuel', 'Transport_Bus']),
      makeCat('Travel', ['Travel_Accommodation', 'Travel_Flight', 'Travel_Activities']),
      makeCat('Utilities', ['Utilities_Electricity', 'Utilities_Internet', 'Utilities_Mobile', 'Utilities_WaterGas']),
      makeCat('Rent', ['Rent_Rent', 'Rent_Maintenance']),
      makeCat('Shopping', ['Shopping_Online', 'Shopping_Apparel', 'Shopping_Home']),
      makeCat('Entertainment', ['Entertainment_Movies', 'Subscriptions', 'Gaming']),
      makeCat('Health', ['Health_Medical', 'Fitness', 'PersonalCare']),
      makeCat('Tech', ['Tech_Devices', 'Tech_Software']),
      makeCat('Education', ['Education_Tuition', 'Education_Books']),
      makeCat('Party', []),
      makeCat('Gift', []),
      makeCat('Pets', []),
      makeCat('Services', []),
      makeCat('General', [], { displayName: 'Other' }),
    ],
  },

  personal: {
    groupType: 'personal',
    title: 'Personal',
    localizationKey: 'categories.templates.personal.title',
    description: 'General-purpose categories for personal expense tracking',
    categories: [
      makeCat('Food', ['Food_Restaurant', 'Coffee', 'Drinks', 'Food_Delivery', 'Food_Snacks']),
      makeCat('Groceries', ['Groceries_Supermarket', 'Groceries_Quick', 'Groceries_Produce']),
      makeCat('Transport', ['Transport_Taxi', 'Transport_Metro', 'Transport_Train', 'Fuel', 'Transport_Bus']),
      makeCat('Utilities', ['Utilities_Electricity', 'Utilities_Internet', 'Utilities_Mobile', 'Utilities_WaterGas']),
      makeCat('Rent', ['Rent_Rent', 'Rent_Maintenance']),
      makeCat('Shopping', ['Shopping_Online', 'Shopping_Apparel', 'Shopping_Home']),
      makeCat('Entertainment', ['Entertainment_Movies', 'Subscriptions', 'Gaming']),
      makeCat('Health', ['Health_Medical', 'Fitness', 'PersonalCare']),
      makeCat('Travel', ['Travel_Accommodation', 'Travel_Flight', 'Travel_Activities']),
      makeCat('Tech', ['Tech_Devices', 'Tech_Software']),
      makeCat('Education', ['Education_Tuition', 'Education_Books']),
      makeCat('Gift', []),
      makeCat('Pets', []),
      makeCat('Services', []),
      makeCat('General', [], { displayName: 'Other' }),
    ],
  },
};

export function normalizeGroupTypeForTemplate(rawType?: string | null): GroupType {
  const lower = (rawType || 'other').toString().trim().toLowerCase();
  if (lower in GROUP_CATEGORY_TEMPLATES) {
    return lower as GroupType;
  }
  return 'other';
}

export function getGroupCategoryTemplate(groupType?: string | null): GroupCategoryTemplate {
  return GROUP_CATEGORY_TEMPLATES[normalizeGroupTypeForTemplate(groupType)];
}

export function getCanonicalCategoryEntry(id?: string | null): CanonicalCategoryEntry | undefined {
  if (!id) return undefined;
  return (
    CANONICAL_CATEGORY_BY_ID.get(id) ||
    CANONICAL_CATEGORY_LOWER.get(id.trim().toLowerCase())
  );
}

export function getCanonicalSubcategoryEntry(id?: string | null): CanonicalCategoryEntry | undefined {
  if (!id) return undefined;
  return (
    CANONICAL_SUBCATEGORY_BY_ID.get(id) ||
    CANONICAL_SUBCATEGORY_LOWER.get(id.trim().toLowerCase())
  );
}

export function isCustomCategoryId(categoryId?: string | null): boolean {
  return Boolean(categoryId && categoryId.startsWith(CUSTOM_CATEGORY_PREFIX));
}

// ─── Group Category Profile Construction & Mutation ───────────────────────────

export function buildDefaultCategoryProfileForGroupType(
  groupType?: string | null,
  existingCustomCategories?: GroupCustomCategory[]
): GroupCategoryProfile {
  const normalizedType = normalizeGroupTypeForTemplate(groupType);
  const template = GROUP_CATEGORY_TEMPLATES[normalizedType];
  const baseIds = template.categories.map((c) => c.categoryId);
  const customActiveIds = (existingCustomCategories || [])
    .filter((c) => !c.isArchived)
    .map((c) => c.id);

  return {
    templateGroupType: normalizedType,
    enabledCategoryIds: [...baseIds, ...customActiveIds],
    categoryOrder: [...baseIds, ...customActiveIds],
    preferredCategoryIds: baseIds.slice(0, 4),
    customCategories: existingCustomCategories ? [...existingCustomCategories] : [],
    archivedCategoryIds: [],
    updatedAt: Date.now(),
  };
}

export function mergeInitialCategorySettings(
  existingSettings: GroupSettings | undefined,
  groupType?: string | null,
  customProfile?: GroupCategoryProfile
): GroupSettings {
  const profile =
    customProfile ||
    existingSettings?.categoryProfile ||
    buildDefaultCategoryProfileForGroupType(groupType);
  return {
    ...(existingSettings || {}),
    categoryProfile: profile,
  };
}

export interface EffectiveGroupCategoryItem {
  id: string;
  label: string;
  localizationKey?: string;
  iconKey: string;
  color: string;
  bgColor: string;
  canonicalReportingGroup: MainCategoryId;
  subcategories: GroupTemplateSubcategoryEntry[];
  isCustom: boolean;
  isEnabled: boolean;
  isArchived: boolean;
  isPreferred: boolean;
  fromTemplate: boolean;
  orderIndex: number;
}

export interface ResolvedGroupCategoryProfile {
  templateGroupType: GroupType;
  template: GroupCategoryTemplate;
  enabledCategoryIds: string[];
  categoryOrder: string[];
  preferredCategoryIds: string[];
  customCategories: GroupCustomCategory[];
  archivedCategoryIds: string[];
  labelOverrides: Record<string, string>;
  enabledItems: EffectiveGroupCategoryItem[];
  otherCanonicalItems: EffectiveGroupCategoryItem[];
  archivedItems: EffectiveGroupCategoryItem[];
  byId: Map<string, EffectiveGroupCategoryItem>;
}

const profileStringCache = new Map<string, ResolvedGroupCategoryProfile>();
const profileObjectCache = new WeakMap<
  object,
  { sig: string; profileRef: unknown; result: ResolvedGroupCategoryProfile }
>();

export function resolveEffectiveGroupCategoryProfile(
  groupOrType?:
    | Pick<Group, 'id' | 'type' | 'icon' | 'isPersonal' | 'settings'>
    | { id?: string; type?: string; settings?: GroupSettings }
    | null
): ResolvedGroupCategoryProfile {
  const storedProfile = groupOrType?.settings?.categoryProfile;
  const fallbackType =
    (groupOrType as Group)?.isPersonal || groupOrType?.type === 'personal'
      ? 'personal'
      : (groupOrType?.type || (groupOrType as Group)?.icon || 'other');

  if (!groupOrType || typeof groupOrType !== 'object') {
    const strKey = String(fallbackType || 'other');
    const cachedStr = profileStringCache.get(strKey);
    if (cachedStr) return cachedStr;
  } else {
    const sig = `${fallbackType}|${storedProfile?.templateGroupType || ''}|${storedProfile?.updatedAt || 0}|${storedProfile?.enabledCategoryIds?.length ?? -1}|${storedProfile?.customCategories?.length ?? 0}|${storedProfile?.archivedCategoryIds?.length ?? 0}`;
    const cachedObj = profileObjectCache.get(groupOrType);
    if (cachedObj && cachedObj.profileRef === storedProfile && cachedObj.sig === sig) {
      return cachedObj.result;
    }
  }
  const templateGroupType = normalizeGroupTypeForTemplate(
    storedProfile?.templateGroupType || fallbackType
  );
  const template = GROUP_CATEGORY_TEMPLATES[templateGroupType];
  const labelOverrides = storedProfile?.labelOverrides || {};

  const templateMap = new Map<string, GroupTemplateCategoryEntry>(
    template.categories.map((c) => [c.categoryId, c])
  );

  const customCategories = storedProfile?.customCategories || [];
  const customMap = new Map<string, GroupCustomCategory>(
    customCategories.map((c) => [c.id, c])
  );
  const archivedSet = new Set<string>(storedProfile?.archivedCategoryIds || []);
  for (const c of customCategories) {
    if (c.isArchived) archivedSet.add(c.id);
  }

  const defaultOrder = [
    ...template.categories.map((c) => c.categoryId),
    ...customCategories.filter((c) => !c.isArchived).map((c) => c.id),
  ];

  const categoryOrder =
    storedProfile?.categoryOrder && storedProfile.categoryOrder.length > 0
      ? [
          ...storedProfile.categoryOrder,
          ...defaultOrder.filter((id) => !storedProfile.categoryOrder!.includes(id)),
        ]
      : defaultOrder;

  const enabledIdList =
    storedProfile?.enabledCategoryIds !== undefined
      ? storedProfile.enabledCategoryIds
      : [
          ...template.categories.map((c) => c.categoryId),
          ...customCategories.filter((c) => !c.isArchived).map((c) => c.id),
        ];
  const enabledSet = new Set(enabledIdList.filter((id) => !archivedSet.has(id)));
  const preferredSet = new Set(
    storedProfile?.preferredCategoryIds || template.categories.slice(0, 4).map((c) => c.categoryId)
  );

  const buildItem = (id: string, idx: number): EffectiveGroupCategoryItem | null => {
    const custom = customMap.get(id);
    if (custom) {
      const archived = Boolean(custom.isArchived || archivedSet.has(id));
      const repGroup = getMainCategoryForLegacy(custom.canonicalReportingGroup || 'General');
      return {
        id: custom.id,
        label: labelOverrides[custom.id] || custom.label,
        iconKey: custom.iconKey || 'Tag',
        color: custom.color || '#0891B2',
        bgColor: custom.bgColor || '#CFFAFE',
        canonicalReportingGroup: repGroup === 'Uncategorized' ? 'General' : repGroup,
        subcategories: [],
        isCustom: true,
        isEnabled: !archived && enabledSet.has(custom.id),
        isArchived: archived,
        isPreferred: preferredSet.has(custom.id),
        fromTemplate: false,
        orderIndex: idx,
      };
    }

    const tmplEntry = templateMap.get(id);
    if (tmplEntry) {
      const archived = archivedSet.has(id);
      return {
        id: tmplEntry.categoryId,
        label: labelOverrides[tmplEntry.categoryId] || tmplEntry.displayName,
        localizationKey: tmplEntry.localizationKey,
        iconKey: tmplEntry.iconKey,
        color: tmplEntry.color,
        bgColor: tmplEntry.bgColor,
        canonicalReportingGroup: tmplEntry.canonicalReportingGroup,
        subcategories: tmplEntry.subcategories,
        isCustom: false,
        isEnabled: !archived && enabledSet.has(tmplEntry.categoryId),
        isArchived: archived,
        isPreferred: preferredSet.has(tmplEntry.categoryId),
        fromTemplate: true,
        orderIndex: idx,
      };
    }

    const canonical = getCanonicalCategoryEntry(id);
    if (canonical && canonical.id !== 'Uncategorized') {
      const archived = archivedSet.has(canonical.id);
      const canonicalSubs = SUBCATEGORY_DEFINITIONS.filter((s) => s.parentId === canonical.id).map(
        (s) => makeSub(s.id)
      );
      return {
        id: canonical.id,
        label: labelOverrides[canonical.id] || canonical.label,
        localizationKey: canonical.localizationKey,
        iconKey: canonical.iconKey,
        color: canonical.color,
        bgColor: canonical.bgColor,
        canonicalReportingGroup: canonical.canonicalReportingGroup,
        subcategories: canonicalSubs,
        isCustom: false,
        isEnabled: !archived && enabledSet.has(canonical.id),
        isArchived: archived,
        isPreferred: preferredSet.has(canonical.id),
        fromTemplate: false,
        orderIndex: idx,
      };
    }

    return null;
  };

  const byId = new Map<string, EffectiveGroupCategoryItem>();
  const allSeenOrder = Array.from(
    new Set([...categoryOrder, ...enabledIdList, ...customCategories.map((c) => c.id), ...archivedSet])
  );

  allSeenOrder.forEach((id, idx) => {
    const item = buildItem(id, idx);
    if (item) byId.set(item.id, item);
  });

  // Add remaining canonical library entries not currently enabled in this group
  const otherCanonicalItems: EffectiveGroupCategoryItem[] = [];
  for (const canonical of CANONICAL_CATEGORY_LIBRARY) {
    if (canonical.id === 'Uncategorized') continue;
    // Skip specialized contextual aliases unless already selected or part of general defaults
    if (!canonical.defaultVisibility && !byId.has(canonical.id)) continue;
    if (!byId.has(canonical.id)) {
      const item = buildItem(canonical.id, 999);
      if (item) {
        otherCanonicalItems.push(item);
        byId.set(item.id, item);
      }
    } else {
      const existing = byId.get(canonical.id)!;
      if (!existing.isEnabled && !existing.isArchived) {
        otherCanonicalItems.push(existing);
      }
    }
  }

  const enabledItems = Array.from(byId.values())
    .filter((item) => item.isEnabled && !item.isArchived)
    .sort((a, b) => a.orderIndex - b.orderIndex);

  const archivedItems = Array.from(byId.values())
    .filter((item) => item.isArchived)
    .sort((a, b) => a.orderIndex - b.orderIndex);

  const result: ResolvedGroupCategoryProfile = {
    templateGroupType,
    template,
    enabledCategoryIds: enabledItems.map((i) => i.id),
    categoryOrder: allSeenOrder,
    preferredCategoryIds: Array.from(preferredSet),
    customCategories: [...customCategories],
    archivedCategoryIds: Array.from(archivedSet),
    labelOverrides,
    enabledItems,
    otherCanonicalItems,
    archivedItems,
    byId,
  };

  if (!groupOrType || typeof groupOrType !== 'object') {
    profileStringCache.set(String(fallbackType || 'other'), result);
  } else {
    const sig = `${fallbackType}|${storedProfile?.templateGroupType || ''}|${storedProfile?.updatedAt || 0}|${storedProfile?.enabledCategoryIds?.length ?? -1}|${storedProfile?.customCategories?.length ?? 0}|${storedProfile?.archivedCategoryIds?.length ?? 0}`;
    profileObjectCache.set(groupOrType, {
      sig,
      profileRef: storedProfile,
      result,
    });
  }

  return result;
}

export function generateCustomCategoryId(groupId: string, label: string): string {
  const safeGroup = (groupId || 'grp')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 16) || 'grp';
  const safeLabel = (label || 'cat')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20) || 'cat';
  const rand = Math.random().toString(36).slice(2, 6);
  const ts = Date.now().toString(36).slice(-4);
  return `${CUSTOM_CATEGORY_PREFIX}${safeGroup}_${safeLabel}_${ts}${rand}`;
}

export function addCustomCategoryToProfile(
  profile: GroupCategoryProfile | undefined,
  groupId: string,
  groupType: string | undefined,
  input: {
    label: string;
    iconKey?: string;
    color?: string;
    bgColor?: string;
    canonicalReportingGroup?: MainCategoryId;
    createdBy?: string;
  }
): { profile: GroupCategoryProfile; customCategory: GroupCustomCategory } {
  const trimmed = input.label.trim();
  if (!trimmed) {
    throw new Error('Custom category name cannot be empty.');
  }

  const base = profile
    ? {
        ...buildDefaultCategoryProfileForGroupType(profile.templateGroupType || groupType),
        ...profile,
      }
    : buildDefaultCategoryProfileForGroupType(groupType);

  const existingCustoms = base.customCategories || [];
  const duplicateActive = existingCustoms.find(
    (c) => !c.isArchived && c.label.trim().toLowerCase() === trimmed.toLowerCase()
  );
  if (duplicateActive) {
    throw new Error(`"${trimmed}" already exists in this group.`);
  }

  const colorOpt =
    CUSTOM_CATEGORY_COLOR_OPTIONS.find((c) => c.color === input.color) ||
    CUSTOM_CATEGORY_COLOR_OPTIONS[0];

  const customCategory: GroupCustomCategory = {
    id: generateCustomCategoryId(groupId, trimmed),
    label: trimmed.slice(0, 40),
    iconKey: input.iconKey || 'Tag',
    color: input.color || colorOpt.color,
    bgColor: input.bgColor || colorOpt.bgColor,
    canonicalReportingGroup: input.canonicalReportingGroup || 'General',
    isArchived: false,
    createdAt: Date.now(),
    createdBy: input.createdBy,
  };

  const currentOrder = [...(base.categoryOrder || [])];
  const otherIdx = currentOrder.indexOf('General');
  if (otherIdx >= 0) {
    currentOrder.splice(otherIdx, 0, customCategory.id);
  } else {
    currentOrder.push(customCategory.id);
  }

  const enabled = [...(base.enabledCategoryIds || [])];
  if (!enabled.includes(customCategory.id)) {
    const genIdx = enabled.indexOf('General');
    if (genIdx >= 0) {
      enabled.splice(genIdx, 0, customCategory.id);
    } else {
      enabled.push(customCategory.id);
    }
  }

  return {
    customCategory,
    profile: {
      ...base,
      customCategories: [...existingCustoms, customCategory],
      enabledCategoryIds: enabled,
      categoryOrder: currentOrder,
      updatedAt: Date.now(),
    },
  };
}

export function updateCustomCategoryInProfile(
  profile: GroupCategoryProfile | undefined,
  groupType: string | undefined,
  customId: string,
  updates: Partial<Pick<GroupCustomCategory, 'label' | 'iconKey' | 'color' | 'bgColor' | 'canonicalReportingGroup'>>
): GroupCategoryProfile {
  const base = profile
    ? { ...buildDefaultCategoryProfileForGroupType(profile.templateGroupType || groupType), ...profile }
    : buildDefaultCategoryProfileForGroupType(groupType);
  const existingCustoms = base.customCategories || [];
  const nextLabel = updates.label !== undefined ? updates.label.trim() : undefined;
  if (nextLabel !== undefined) {
    if (!nextLabel) throw new Error('Category name cannot be empty.');
    const dup = existingCustoms.find(
      (c) => c.id !== customId && !c.isArchived && c.label.trim().toLowerCase() === nextLabel.toLowerCase()
    );
    if (dup) throw new Error(`"${nextLabel}" already exists in this group.`);
  }

  const nextCustoms = existingCustoms.map((c) => {
    if (c.id !== customId) return c;
    return {
      ...c,
      ...(nextLabel !== undefined ? { label: nextLabel.slice(0, 40) } : {}),
      ...(updates.iconKey !== undefined ? { iconKey: updates.iconKey } : {}),
      ...(updates.color !== undefined ? { color: updates.color } : {}),
      ...(updates.bgColor !== undefined ? { bgColor: updates.bgColor } : {}),
      ...(updates.canonicalReportingGroup !== undefined
        ? { canonicalReportingGroup: updates.canonicalReportingGroup }
        : {}),
    };
  });

  return {
    ...base,
    customCategories: nextCustoms,
    updatedAt: Date.now(),
  };
}

export function toggleCategoryInProfile(
  profile: GroupCategoryProfile | undefined,
  groupType: string | undefined,
  categoryId: string,
  enabled: boolean
): GroupCategoryProfile {
  const base = profile
    ? { ...buildDefaultCategoryProfileForGroupType(profile.templateGroupType || groupType), ...profile }
    : buildDefaultCategoryProfileForGroupType(groupType);

  const enabledList = [...(base.enabledCategoryIds || [])];
  const archivedList = [...(base.archivedCategoryIds || [])];
  const orderList = [...(base.categoryOrder || [])];

  if (enabled) {
    if (!enabledList.includes(categoryId)) enabledList.push(categoryId);
    if (!orderList.includes(categoryId)) orderList.push(categoryId);
    const nextArchived = archivedList.filter((id) => id !== categoryId);
    const nextCustoms = (base.customCategories || []).map((c) =>
      c.id === categoryId ? { ...c, isArchived: false } : c
    );
    return {
      ...base,
      enabledCategoryIds: enabledList,
      archivedCategoryIds: nextArchived,
      categoryOrder: orderList,
      customCategories: nextCustoms,
      updatedAt: Date.now(),
    };
  } else {
    const nextEnabled = enabledList.filter((id) => id !== categoryId);
    return {
      ...base,
      enabledCategoryIds: nextEnabled,
      updatedAt: Date.now(),
    };
  }
}

export function archiveCategoryInProfile(
  profile: GroupCategoryProfile | undefined,
  groupType: string | undefined,
  categoryId: string,
  archived: boolean
): GroupCategoryProfile {
  const base = profile
    ? { ...buildDefaultCategoryProfileForGroupType(profile.templateGroupType || groupType), ...profile }
    : buildDefaultCategoryProfileForGroupType(groupType);

  const archivedSet = new Set(base.archivedCategoryIds || []);
  let enabledList = [...(base.enabledCategoryIds || [])];

  if (archived) {
    archivedSet.add(categoryId);
    enabledList = enabledList.filter((id) => id !== categoryId);
  } else {
    archivedSet.delete(categoryId);
    if (!enabledList.includes(categoryId)) enabledList.push(categoryId);
  }

  const nextCustoms = (base.customCategories || []).map((c) =>
    c.id === categoryId ? { ...c, isArchived: archived } : c
  );

  return {
    ...base,
    enabledCategoryIds: enabledList,
    archivedCategoryIds: Array.from(archivedSet),
    customCategories: nextCustoms,
    updatedAt: Date.now(),
  };
}

export function deleteCustomCategoryFromProfile(
  profile: GroupCategoryProfile | undefined,
  groupType: string | undefined,
  customId: string,
  hasHistoricalExpenses: boolean
): { profile: GroupCategoryProfile; action: 'archived' | 'deleted' } {
  if (hasHistoricalExpenses) {
    return {
      profile: archiveCategoryInProfile(profile, groupType, customId, true),
      action: 'archived',
    };
  }
  const base = profile
    ? { ...buildDefaultCategoryProfileForGroupType(profile.templateGroupType || groupType), ...profile }
    : buildDefaultCategoryProfileForGroupType(groupType);

  return {
    action: 'deleted',
    profile: {
      ...base,
      customCategories: (base.customCategories || []).filter((c) => c.id !== customId),
      enabledCategoryIds: (base.enabledCategoryIds || []).filter((id) => id !== customId),
      categoryOrder: (base.categoryOrder || []).filter((id) => id !== customId),
      archivedCategoryIds: (base.archivedCategoryIds || []).filter((id) => id !== customId),
      preferredCategoryIds: (base.preferredCategoryIds || []).filter((id) => id !== customId),
      updatedAt: Date.now(),
    },
  };
}

export function reorderCategoriesInProfile(
  profile: GroupCategoryProfile | undefined,
  groupType: string | undefined,
  orderedIds: string[]
): GroupCategoryProfile {
  const base = profile
    ? { ...buildDefaultCategoryProfileForGroupType(profile.templateGroupType || groupType), ...profile }
    : buildDefaultCategoryProfileForGroupType(groupType);

  const uniqueOrdered = Array.from(new Set(orderedIds));
  const remaining = (base.categoryOrder || []).filter((id) => !uniqueOrdered.includes(id));
  const fullOrder = [...uniqueOrdered, ...remaining];

  return {
    ...base,
    categoryOrder: fullOrder,
    preferredCategoryIds: uniqueOrdered.slice(0, 4),
    updatedAt: Date.now(),
  };
}

export function switchGroupTemplateType(
  existingProfile: GroupCategoryProfile | undefined,
  newGroupType: GroupType,
  mode: 'apply_template' | 'keep_current' = 'apply_template'
): GroupCategoryProfile {
  const customs = existingProfile?.customCategories ? [...existingProfile.customCategories] : [];
  if (mode === 'keep_current' && existingProfile) {
    return {
      ...existingProfile,
      templateGroupType: normalizeGroupTypeForTemplate(newGroupType),
      updatedAt: Date.now(),
    };
  }
  return buildDefaultCategoryProfileForGroupType(newGroupType, customs);
}

// ─── Expense Tag Encoding, Decoding & Contextual Resolution ───────────────────

export interface EncodedCustomMeta {
  id: string;
  label: string;
  iconKey: string;
  color: string;
}

export function encodeCustomCategoryMetaTag(meta: EncodedCustomMeta): string {
  const safeLabel = encodeURIComponent(meta.label.trim());
  const safeIcon = encodeURIComponent(meta.iconKey || 'Tag');
  const safeColor = encodeURIComponent(meta.color || '#0891B2');
  return `${CUSTOM_META_TAG_PREFIX}${meta.id}|${safeLabel}|${safeIcon}|${safeColor}`;
}

export function parseCustomCategoryMetaTag(tag: string): EncodedCustomMeta | null {
  if (typeof tag !== 'string' || !tag.startsWith(CUSTOM_META_TAG_PREFIX)) return null;
  const raw = tag.slice(CUSTOM_META_TAG_PREFIX.length);
  const parts = raw.split('|');
  if (parts.length < 2 || !parts[0]) return null;
  try {
    return {
      id: parts[0],
      label: decodeURIComponent(parts[1] || parts[0]),
      iconKey: decodeURIComponent(parts[2] || 'Tag'),
      color: decodeURIComponent(parts[3] || '#0891B2'),
    };
  } catch {
    return {
      id: parts[0],
      label: parts[1] || parts[0],
      iconKey: parts[2] || 'Tag',
      color: parts[3] || '#0891B2',
    };
  }
}

export function isNonCategoryMetadataTag(tag: string): boolean {
  if (typeof tag !== 'string') return true;
  const lower = tag.trim().toLowerCase();
  return (
    !lower ||
    lower.startsWith('note:') ||
    lower.startsWith('receipt:') ||
    lower.startsWith('payer:')
  );
}

export function isCategoryClassificationTag(tag: string): boolean {
  if (typeof tag !== 'string') return false;
  const lower = tag.trim().toLowerCase();
  return (
    lower.startsWith(CATEGORY_TAG_PREFIX) ||
    lower.startsWith(SUBCATEGORY_TAG_PREFIX) ||
    lower.startsWith(CUSTOM_META_TAG_PREFIX) ||
    lower === 'uncategorized'
  );
}

export function encodeExpenseCategoryTags(
  existingTags: string[] | undefined,
  selection: {
    categoryId: string;
    subcategoryId?: string | null;
    customCategory?: GroupCustomCategory | null;
  }
): string[] {
  const preservedOtherTags = (existingTags || []).filter((t) => {
    if (typeof t !== 'string') return false;
    if (isCategoryClassificationTag(t)) return false;
    // Strip old plain category tokens when rewriting category
    const trimmed = t.trim();
    if (getCanonicalCategoryEntry(trimmed) || isCustomCategoryId(trimmed)) {
      return false;
    }
    return true;
  });

  const result: string[] = [];
  if (!selection.categoryId || selection.categoryId === 'Uncategorized') {
    result.push('uncategorized');
  } else {
    result.push(`${CATEGORY_TAG_PREFIX}${selection.categoryId}`);
    if (selection.subcategoryId) {
      result.push(`${SUBCATEGORY_TAG_PREFIX}${selection.subcategoryId}`);
    }
    if (selection.customCategory && selection.customCategory.id === selection.categoryId) {
      result.push(
        encodeCustomCategoryMetaTag({
          id: selection.customCategory.id,
          label: selection.customCategory.label,
          iconKey: selection.customCategory.iconKey,
          color: selection.customCategory.color,
        })
      );
    }
  }

  return [...result, ...preservedOtherTags];
}

export interface ExtractedExpenseCategoryMeta {
  explicitCategoryId?: string;
  explicitSubcategoryId?: string;
  customMeta?: EncodedCustomMeta;
  isExplicitUncategorized?: boolean;
}

export function extractExpenseCategoryMeta(
  expense: Pick<Expense, 'tags'> & {
    categoryId?: string | null;
    subcategoryId?: string | null;
    category?: string | null;
    subcategory?: string | null;
  }
): ExtractedExpenseCategoryMeta {
  const tags = Array.isArray(expense.tags) ? expense.tags : [];
  let customMeta: EncodedCustomMeta | undefined;
  let tagCategory: string | undefined;
  let tagSubcategory: string | undefined;
  let tagUncategorized = false;

  for (const tag of tags) {
    if (typeof tag !== 'string') continue;
    const trimmed = tag.trim();
    const lower = trimmed.toLowerCase();
    if (lower.startsWith(CUSTOM_META_TAG_PREFIX)) {
      customMeta = parseCustomCategoryMetaTag(trimmed) || customMeta;
    } else if (lower.startsWith(SUBCATEGORY_TAG_PREFIX)) {
      tagSubcategory = trimmed.slice(SUBCATEGORY_TAG_PREFIX.length).trim();
    } else if (lower.startsWith(CATEGORY_TAG_PREFIX)) {
      const val = trimmed.slice(CATEGORY_TAG_PREFIX.length).trim();
      if (val.toLowerCase() === 'uncategorized' || !val) {
        tagUncategorized = true;
      } else {
        tagCategory = val;
      }
    } else if (lower === 'uncategorized') {
      tagUncategorized = true;
    } else if (
      !isNonCategoryMetadataTag(trimmed) &&
      !tagCategory &&
      (isCustomCategoryId(trimmed) || Boolean(getCanonicalCategoryEntry(trimmed)))
    ) {
      tagCategory = trimmed;
    }
  }

  const rawExplicitCat =
    expense.categoryId ??
    expense.category ??
    (tagUncategorized ? 'Uncategorized' : tagCategory);
  const rawExplicitSub = expense.subcategoryId ?? expense.subcategory ?? tagSubcategory;

  const trimmedCat = rawExplicitCat !== undefined && rawExplicitCat !== null
    ? rawExplicitCat.trim()
    : undefined;

  if (trimmedCat !== undefined && (!trimmedCat || trimmedCat.toLowerCase() === 'uncategorized')) {
    return {
      explicitCategoryId: 'Uncategorized',
      explicitSubcategoryId: undefined,
      customMeta,
      isExplicitUncategorized: true,
    };
  }

  return {
    explicitCategoryId: trimmedCat,
    explicitSubcategoryId: rawExplicitSub ? rawExplicitSub.trim() : undefined,
    customMeta,
    isExplicitUncategorized: tagUncategorized,
  };
}

export interface ResolvedGroupCategoryResult {
  categoryId: string;
  label: string;
  iconKey: string;
  color: string;
  bgColor: string;
  subcategoryId: string | null;
  subcategoryLabel: string | null;
  subcategoryColor?: string;
  subcategoryBgColor?: string;
  canonicalReportingGroup: MainCategoryId;
  isCustom: boolean;
  isArchived: boolean;
  isDisabledInGroup: boolean;
  groupId?: string;
}

export function resolveGroupExpenseCategory(
  expense: Pick<Expense, 'groupId' | 'description' | 'tags'> & {
    categoryId?: string | null;
    subcategoryId?: string | null;
    category?: string | null;
    subcategory?: string | null;
  },
  groupOrProfile?:
    | Pick<Group, 'id' | 'type' | 'icon' | 'isPersonal' | 'settings'>
    | { id?: string; type?: string; settings?: GroupSettings }
    | null,
  options?: {
    effectiveProfile?: ResolvedGroupCategoryProfile;
    fastBatch?: boolean;
  }
): ResolvedGroupCategoryResult {
  const effective = options?.effectiveProfile || resolveEffectiveGroupCategoryProfile(groupOrProfile);
  const meta = extractExpenseCategoryMeta(expense);
  const desc = (expense.description || '').trim();

  // 1. Explicit Uncategorized or empty legacy untagged record
  if (
    meta.isExplicitUncategorized ||
    (meta.explicitCategoryId === undefined && !desc && (!expense.tags || expense.tags.every(isNonCategoryMetadataTag))) ||
    (meta.explicitCategoryId?.toLowerCase() === 'general' && !desc && (!expense.tags || expense.tags.every(isNonCategoryMetadataTag)))
  ) {
    const uncat = CANONICAL_CATEGORY_BY_ID.get('Uncategorized')!;
    return {
      categoryId: 'Uncategorized',
      label: uncat.label,
      iconKey: uncat.iconKey,
      color: uncat.color,
      bgColor: uncat.bgColor,
      subcategoryId: null,
      subcategoryLabel: null,
      canonicalReportingGroup: 'Uncategorized',
      isCustom: false,
      isArchived: false,
      isDisabledInGroup: false,
      groupId: expense.groupId,
    };
  }

  // 2. Custom category (live profile entry takes precedence, fallback to catmeta tag)
  const customId =
    (meta.explicitCategoryId && isCustomCategoryId(meta.explicitCategoryId)
      ? meta.explicitCategoryId
      : undefined) || meta.customMeta?.id;
  if (customId) {
    const profileCustom = effective.customCategories.find((c) => c.id === customId);
    const label =
      profileCustom?.label ||
      meta.customMeta?.label ||
      'Custom Category';
    const iconKey = profileCustom?.iconKey || meta.customMeta?.iconKey || 'Tag';
    const color = profileCustom?.color || meta.customMeta?.color || '#0891B2';
    const bgColor = profileCustom?.bgColor || '#CFFAFE';
    const repGroup = getMainCategoryForLegacy(
      profileCustom?.canonicalReportingGroup || 'General'
    );
    const isArchived = Boolean(
      profileCustom?.isArchived ||
      effective.archivedCategoryIds.includes(customId)
    );
    const isEnabled = effective.enabledCategoryIds.includes(customId) && !isArchived;

    return {
      categoryId: customId,
      label,
      iconKey,
      color,
      bgColor,
      subcategoryId: null,
      subcategoryLabel: null,
      canonicalReportingGroup: repGroup === 'Uncategorized' ? 'General' : repGroup,
      isCustom: true,
      isArchived,
      isDisabledInGroup: !isEnabled && !isArchived,
      groupId: expense.groupId,
    };
  }

  // 3. Explicit canonical category or contextual category
  let resolvedCatId = meta.explicitCategoryId;
  let resolvedSubId = meta.explicitSubcategoryId || null;

  if (resolvedCatId) {
    const canonicalCat = getCanonicalCategoryEntry(resolvedCatId);
    if (canonicalCat) {
      resolvedCatId = canonicalCat.id;
    } else {
      const legacyMain = getMainCategoryForLegacy(resolvedCatId);
      if (legacyMain !== 'Uncategorized') {
        // Check if resolvedCatId itself was a legacy subcategory alias like Fuel, Coffee, Drinks
        const asSub = getCanonicalSubcategoryEntry(resolvedCatId);
        if (asSub && !resolvedSubId) {
          resolvedSubId = asSub.id;
        }
        resolvedCatId = legacyMain;
      }
    }
  }

  // If still no explicit category, run context-aware detection (matching description)
  if (!resolvedCatId) {
    const detected = detectGroupCategory(
      desc,
      groupOrProfile,
      undefined,
      expense.tags,
      undefined,
      {
        effectiveProfile: effective,
        fastBatch: options?.fastBatch,
      }
    );
    resolvedCatId = detected.categoryId;
    if (!resolvedSubId && detected.subcategoryId) {
      resolvedSubId = detected.subcategoryId;
    }
  }

  // Normalize Travel_Accommodation -> Accommodation if group template uses Accommodation and doesn't use Travel
  if (
    resolvedCatId === 'Travel' &&
    effective.template.categories.some((c) => c.categoryId === 'Accommodation') &&
    !effective.template.categories.some((c) => c.categoryId === 'Travel') &&
    (!resolvedSubId || resolvedSubId === 'Travel_Accommodation' || resolvedSubId.startsWith('Acc_'))
  ) {
    resolvedCatId = 'Accommodation';
  }

  const groupItem = effective.byId.get(resolvedCatId);
  const canonicalEntry = getCanonicalCategoryEntry(resolvedCatId) || CANONICAL_CATEGORY_BY_ID.get('General')!;

  const label = groupItem?.label || effective.labelOverrides[canonicalEntry.id] || canonicalEntry.label;
  const iconKey = groupItem?.iconKey || canonicalEntry.iconKey;
  const color = groupItem?.color || canonicalEntry.color;
  const bgColor = groupItem?.bgColor || canonicalEntry.bgColor;
  const isArchived = effective.archivedCategoryIds.includes(canonicalEntry.id);
  const isEnabled = effective.enabledCategoryIds.includes(canonicalEntry.id) && !isArchived;

  // Resolve subcategory label within group first, then canonical subcategory catalog
  let subLabel: string | null = null;
  let subColor: string | undefined;
  let subBgColor: string | undefined;
  if (resolvedSubId) {
    const groupSub = groupItem?.subcategories.find(
      (s) => s.id.toLowerCase() === resolvedSubId!.toLowerCase()
    );
    const canonicalSub = getCanonicalSubcategoryEntry(resolvedSubId);
    if (groupSub) {
      resolvedSubId = groupSub.id;
      subLabel = groupSub.label;
      subColor = groupSub.color;
      subBgColor = groupSub.bgColor;
    } else if (canonicalSub) {
      resolvedSubId = canonicalSub.id;
      subLabel = canonicalSub.label;
      subColor = canonicalSub.color;
      subBgColor = canonicalSub.bgColor;
    } else {
      resolvedSubId = null;
    }
  }

  return {
    categoryId: canonicalEntry.id,
    label,
    iconKey,
    color,
    bgColor,
    subcategoryId: resolvedSubId,
    subcategoryLabel: subLabel,
    subcategoryColor: subColor,
    subcategoryBgColor: subBgColor,
    canonicalReportingGroup: canonicalEntry.canonicalReportingGroup,
    isCustom: false,
    isArchived,
    isDisabledInGroup: !isEnabled && !isArchived,
    groupId: expense.groupId,
  };
}

// ─── Context-Aware Auto-Detection & Picker Helpers (Phase 5) ──────────────────

function matchNormalizedKeyword(normalizedDesc: string, token: string): boolean {
  const normToken = normalizeText(token);
  if (!normToken) return false;
  const escaped = normToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`, 'i');
  return re.test(normalizedDesc) || normalizedDesc.includes(normToken);
}

const allowedCategoriesByEnabledItems = new WeakMap<
  EffectiveGroupCategoryItem[],
  ReturnType<typeof toAllowedCategoriesFromGroupItems>
>();

function getCachedAllowedCategories(effective: ResolvedGroupCategoryProfile) {
  let cached = allowedCategoriesByEnabledItems.get(effective.enabledItems);
  if (!cached) {
    cached = toAllowedCategoriesFromGroupItems(effective.enabledItems);
    allowedCategoriesByEnabledItems.set(effective.enabledItems, cached);
  }
  return cached;
}

export function predictGroupExpenseCategory(params: {
  description?: string;
  notes?: string;
  merchant?: string;
  amount?: number;
  source?: ExpensePredictionSource;
  userId?: string;
  tags?: string[];
  group?:
    | Pick<Group, 'id' | 'type' | 'icon' | 'isPersonal' | 'settings'>
    | { id?: string; type?: string; settings?: GroupSettings }
    | null;
}): ExpensePrediction {
  const effective = resolveEffectiveGroupCategoryProfile(params.group);
  const allowedCategories = getCachedAllowedCategories(effective);
  return expenseCategoryService.predict({
    description: params.description,
    notes: params.notes,
    merchant: params.merchant,
    amount: params.amount,
    source:
      params.source ||
      ((params.group as Group)?.isPersonal || params.group?.type === 'personal'
        ? 'personal'
        : 'group'),
    allowedCategories,
    userId: params.userId,
  });
}

export function detectGroupCategory(
  description: string,
  groupOrProfile?:
    | Pick<Group, 'id' | 'type' | 'icon' | 'isPersonal' | 'settings'>
    | { id?: string; type?: string; settings?: GroupSettings }
    | null,
  userId?: string,
  tags?: string[],
  notes?: string,
  options?: {
    effectiveProfile?: ResolvedGroupCategoryProfile;
    fastBatch?: boolean;
  }
): { categoryId: string; subcategoryId: string | null; isCustom: boolean } {
  const effective = options?.effectiveProfile || resolveEffectiveGroupCategoryProfile(groupOrProfile);
  const normDesc = normalizeText(description || '');

  // If explicit description matches custom group category or template subcategory directly, preserve exact subcategory resolution
  if (normDesc) {
    for (const item of effective.enabledItems) {
      if (item.isCustom && matchNormalizedKeyword(normDesc, item.label)) {
        return { categoryId: item.id, subcategoryId: null, isCustom: true };
      }
    }

    for (const item of effective.enabledItems) {
      if (item.isCustom) continue;
      for (const sub of item.subcategories) {
        if (sub.isFallback || !sub.keywords) continue;
        if (sub.keywords.some((kw) => matchNormalizedKeyword(normDesc, kw))) {
          return { categoryId: item.id, subcategoryId: sub.id, isCustom: false };
        }
      }
    }

    for (const item of effective.enabledItems) {
      if (item.isCustom) continue;
      const canonical = getCanonicalCategoryEntry(item.id);
      if (canonical?.keywords?.some((kw) => matchNormalizedKeyword(normDesc, kw))) {
        return { categoryId: item.id, subcategoryId: null, isCustom: false };
      }
    }
  }

  // Fast batch path for bulk chart/picker aggregation: map deterministic rule detection into active group template without full ML training
  if (options?.fastBatch) {
    const legacy = detectCategory(description, tags);
    const hierarchy = resolveExpenseCategoryHierarchy({
      description,
      tags: tags || [],
      category: legacy,
    });
    const candidates = [
      legacy,
      hierarchy.mainCategory,
      getMainCategoryForLegacy(legacy),
      'General',
    ].filter(Boolean);
    for (const cand of candidates) {
      const matchedItem = effective.byId.get(cand);
      if (matchedItem && !matchedItem.isArchived) {
        const subId =
          hierarchy.subcategoryId &&
          matchedItem.subcategories.some((s) => s.id === hierarchy.subcategoryId)
            ? hierarchy.subcategoryId
            : null;
        return {
          categoryId: matchedItem.id,
          subcategoryId: subId,
          isCustom: Boolean(matchedItem.isCustom),
        };
      }
    }
    return {
      categoryId: 'General',
      subcategoryId: null,
      isCustom: false,
    };
  }

  // Delegate hybrid scoring, user learning, TF-IDF, Naive Bayes & calibrated classification to shared engine
  const prediction = predictGroupExpenseCategory({
    description,
    notes,
    userId,
    tags,
    group: groupOrProfile,
  });

  if (prediction.categoryId) {
    const matchedItem = effective.byId.get(prediction.categoryId);
    let resolvedSubId = prediction.subcategoryId || null;
    if (!resolvedSubId) {
      const hierarchy = resolveExpenseCategoryHierarchy({
        description,
        tags: tags || [],
        category: detectCategory(description, tags),
      });
      if (
        hierarchy.subcategoryId &&
        matchedItem?.subcategories.some((s) => s.id === hierarchy.subcategoryId)
      ) {
        resolvedSubId = hierarchy.subcategoryId;
      }
    }
    return {
      categoryId: prediction.categoryId,
      subcategoryId: resolvedSubId,
      isCustom: Boolean(matchedItem?.isCustom),
    };
  }

  return {
    categoryId: 'General',
    subcategoryId: null,
    isCustom: false,
  };
}

export interface GroupPickerCategoryOption extends EffectiveGroupCategoryItem {
  usageCount: number;
  lastUsedAt: number;
  isRecent: boolean;
}

export interface GroupPickerData {
  primaryCategories: GroupPickerCategoryOption[];
  otherCategories: GroupPickerCategoryOption[];
  recentCategoryIds: string[];
  templateGroupType: GroupType;
}

export function getGroupPickerCategories(
  groupOrProfile?:
    | Pick<Group, 'id' | 'type' | 'icon' | 'isPersonal' | 'settings'>
    | { id?: string; type?: string; settings?: GroupSettings }
    | null,
  groupExpenses: Expense[] = [],
  options?: { editingCategoryId?: string | null }
): GroupPickerData {
  const effective = resolveEffectiveGroupCategoryProfile(groupOrProfile);
  const statsMap = new Map<string, { count: number; lastUsedAt: number }>();

  for (const exp of groupExpenses) {
    if (exp.isDeleted) continue;
    const resolved = resolveGroupExpenseCategory(exp, groupOrProfile, {
      effectiveProfile: effective,
      fastBatch: true,
    });
    if (resolved.categoryId === 'Uncategorized') continue;
    const ts = exp.createdAt ? new Date(exp.createdAt).getTime() : 0;
    const prev = statsMap.get(resolved.categoryId) || { count: 0, lastUsedAt: 0 };
    statsMap.set(resolved.categoryId, {
      count: prev.count + 1,
      lastUsedAt: Math.max(prev.lastUsedAt, ts),
    });
  }

  const recentEntries = Array.from(statsMap.entries())
    .sort((a, b) => b[1].lastUsedAt - a[1].lastUsedAt)
    .slice(0, 4);
  const recentSet = new Set(recentEntries.map(([id]) => id));

  const decorate = (item: EffectiveGroupCategoryItem): GroupPickerCategoryOption => {
    const stat = statsMap.get(item.id);
    return {
      ...item,
      usageCount: stat?.count || 0,
      lastUsedAt: stat?.lastUsedAt || 0,
      isRecent: recentSet.has(item.id),
    };
  };

  // Prioritize frequently & recently used categories within this group while keeping "Other" at the end
  const primaryCategories = effective.enabledItems
    .map(decorate)
    .sort((a, b) => {
      // Keep General ("Other") at the very end unless actively recent? Actually keep General last so users see real categories first
      if ((a.id === 'General') !== (b.id === 'General')) {
        return a.id === 'General' ? 1 : -1;
      }
      const aScore = a.usageCount * 2 + (a.isRecent ? 5 : 0);
      const bScore = b.usageCount * 2 + (b.isRecent ? 5 : 0);
      if (aScore !== bScore) return bScore - aScore;
      return a.orderIndex - b.orderIndex;
    });

  // If editing an archived/disabled historical category, surface it cleanly in otherCategories so manual editing preserves it
  const otherList = [...effective.otherCanonicalItems];
  if (options?.editingCategoryId) {
    const editId = options.editingCategoryId;
    if (!primaryCategories.some((c) => c.id === editId)) {
      const archivedOrDisabled = effective.byId.get(editId);
      if (archivedOrDisabled && !otherList.some((c) => c.id === editId)) {
        otherList.unshift(archivedOrDisabled);
      }
    }
  }

  return {
    primaryCategories,
    otherCategories: otherList.map(decorate),
    recentCategoryIds: recentEntries.map(([id]) => id),
    templateGroupType: effective.templateGroupType,
  };
}

// ─── Group-Aware & Cross-Group Breakdown Aggregation (Phases 6 & 8) ──────────

export function isSettlementOrTransferExpense(e: Expense): boolean {
  if (!e) return true;
  if (!Array.isArray(e.tags)) return false;
  return e.tags.some((t) => {
    if (typeof t !== 'string') return false;
    const lower = t.trim().toLowerCase();
    return lower === 'settlement' || lower === 'transfer' || lower === 'repayment';
  });
}

export interface GroupCategoryBreakdownItem<T extends Expense = Expense>
  extends Omit<MainCategoryBreakdownItem<T>, 'category'> {
  category: string;
  iconKey?: string;
  canonicalReportingGroup: MainCategoryId;
  isCustom?: boolean;
  isArchived?: boolean;
  isDisabledInGroup?: boolean;
  directExpenses?: T[];
  groupId?: string;
  groupName?: string;
}

export interface GroupCategorySummary<T extends Expense = Expense> {
  currency: string;
  totalSpending: number;
  categories: GroupCategoryBreakdownItem<T>[];
}

export function buildGroupCategoryBreakdown<
  T extends Expense & { category?: string | null; subcategory?: string | null; isPersonal?: boolean }
>(
  expenses: T[],
  options?: {
    group?: Pick<Group, 'id' | 'name' | 'type' | 'icon' | 'isPersonal' | 'settings'> | null;
    groupsById?: Map<string, Pick<Group, 'id' | 'name' | 'type' | 'icon' | 'isPersonal' | 'settings'>>;
    userId?: string;
    currency?: string;
    fallbackCurrency?: string;
    crossGroupMode?: boolean;
  }
): GroupCategorySummary<T> {
  const activeNonTransfer = expenses.filter(
    (e) => !e.isDeleted && !isSettlementOrTransferExpense(e)
  );
  const targetCurrency = normalizeCurrencyCode(
    options?.currency ||
      activeNonTransfer[0]?.currency ||
      options?.fallbackCurrency ||
      'INR'
  );
  const fallbackCurr = normalizeCurrencyCode(options?.fallbackCurrency || targetCurrency);
  const userId = options?.userId || '';

  const matching = activeNonTransfer.filter(
    (e) => normalizeCurrencyCode(e.currency || fallbackCurr) === targetCurrency
  );

  type SubAcc = {
    id: string;
    label: string;
    iconKey?: string;
    color: string;
    bgColor: string;
    isFallback?: boolean;
    totalMinor: number;
    shareMinor: number;
    expenses: T[];
  };

  type MainAcc = {
    category: string;
    label: string;
    iconKey?: string;
    color: string;
    bgColor: string;
    canonicalReportingGroup: MainCategoryId;
    hasDefinedSubcategories: boolean;
    isCustom: boolean;
    isArchived: boolean;
    isDisabledInGroup: boolean;
    orderWeight: number;
    totalMinor: number;
    directMinor: number;
    shareMinor: number;
    directCount: number;
    directExpenses: T[];
    expenses: T[];
    subs: Map<string, SubAcc>;
    groupId?: string;
    groupName?: string;
  };

  let overallMinor = 0;
  const mainMap = new Map<string, MainAcc>();
  const singleGroupProfile = options?.group
    ? resolveEffectiveGroupCategoryProfile(options.group)
    : null;

  for (const exp of matching) {
    const groupObj = options?.group || options?.groupsById?.get(exp.groupId) || null;
    const resolved = resolveGroupExpenseCategory(exp, groupObj, {
      effectiveProfile: singleGroupProfile || undefined,
      fastBatch: true,
    });

    const amtMinor = toMinorUnit(exp.amount || 0, targetCurrency);
    let shareDecimal = 0;
    if (userId) {
      if (exp.splits && exp.splits.length > 0) {
        const mySplit = exp.splits.find((s) => s.userId === userId);
        shareDecimal = mySplit ? mySplit.amount : 0;
      } else if (exp.isPersonal) {
        shareDecimal = exp.amount || 0;
      }
    }
    const shareMinor = toMinorUnit(shareDecimal, targetCurrency);
    overallMinor += amtMinor;

    // Cross-group Statistics key rule (Phase 8):
    // - Shared canonical categories aggregate by canonicalReportingGroup
    // - Group-specific custom categories stay keyed strictly by unique custom category ID (NEVER display name alone!)
    let key: string;
    let bucketLabel: string;
    let bucketIconKey: string;
    let bucketColor: string;
    let bucketBgColor: string;
    let repGroup: MainCategoryId;

    if (options?.crossGroupMode) {
      if (resolved.isCustom) {
        key = resolved.categoryId; // guaranteed unique per group
        bucketLabel = resolved.label;
        bucketIconKey = resolved.iconKey;
        bucketColor = resolved.color;
        bucketBgColor = resolved.bgColor;
        repGroup = resolved.canonicalReportingGroup;
      } else {
        repGroup = resolved.canonicalReportingGroup;
        key = repGroup;
        const globalCfg = MAIN_CATEGORIES_CONFIG[repGroup] || MAIN_CATEGORIES_CONFIG.Uncategorized;
        const canonicalEntry = getCanonicalCategoryEntry(repGroup);
        bucketLabel = globalCfg.label;
        bucketIconKey = canonicalEntry?.iconKey || repGroup;
        bucketColor = globalCfg.color;
        bucketBgColor = globalCfg.bgColor;
      }
    } else {
      key = resolved.categoryId;
      bucketLabel = resolved.label;
      bucketIconKey = resolved.iconKey;
      bucketColor = resolved.color;
      bucketBgColor = resolved.bgColor;
      repGroup = resolved.canonicalReportingGroup;
    }

    let acc = mainMap.get(key);
    if (!acc) {
      const orderWeight = singleGroupProfile?.byId.get(key)?.orderIndex ?? 999;
      const hasSubDefs =
        (singleGroupProfile?.byId.get(key)?.subcategories.length ?? 0) > 0 ||
        (MAIN_CATEGORIES_CONFIG[repGroup]?.hasSubcategories ?? false);

      acc = {
        category: key,
        label: bucketLabel,
        iconKey: bucketIconKey,
        color: bucketColor,
        bgColor: bucketBgColor,
        canonicalReportingGroup: repGroup,
        hasDefinedSubcategories: !resolved.isCustom && hasSubDefs,
        isCustom: resolved.isCustom,
        isArchived: resolved.isArchived,
        isDisabledInGroup: resolved.isDisabledInGroup,
        orderWeight,
        totalMinor: 0,
        directMinor: 0,
        shareMinor: 0,
        directCount: 0,
        directExpenses: [],
        expenses: [],
        subs: new Map(),
        groupId: resolved.isCustom ? exp.groupId : undefined,
        groupName: resolved.isCustom ? groupObj?.name : undefined,
      };
      mainMap.set(key, acc);
    }

    acc.totalMinor += amtMinor;
    acc.shareMinor += shareMinor;
    acc.expenses.push(exp);

    if (resolved.subcategoryId && resolved.subcategoryLabel) {
      let subAcc = acc.subs.get(resolved.subcategoryId);
      if (!subAcc) {
        subAcc = {
          id: resolved.subcategoryId,
          label: resolved.subcategoryLabel,
          iconKey: resolved.subcategoryId,
          color: resolved.subcategoryColor || acc.color,
          bgColor: resolved.subcategoryBgColor || acc.bgColor,
          totalMinor: 0,
          shareMinor: 0,
          expenses: [],
        };
        acc.subs.set(resolved.subcategoryId, subAcc);
      }
      subAcc.totalMinor += amtMinor;
      subAcc.shareMinor += shareMinor;
      subAcc.expenses.push(exp);
    } else {
      acc.directMinor += amtMinor;
      acc.directCount += 1;
      acc.directExpenses.push(exp);
    }
  }

  // Disambiguate custom categories that happen to share identical display names in cross-group Statistics
  if (options?.crossGroupMode) {
    const nameCounts = new Map<string, number>();
    for (const acc of mainMap.values()) {
      const lowerName = acc.label.trim().toLowerCase();
      nameCounts.set(lowerName, (nameCounts.get(lowerName) || 0) + 1);
    }
    for (const acc of mainMap.values()) {
      if (acc.isCustom && acc.groupName) {
        const lowerName = acc.label.trim().toLowerCase();
        if ((nameCounts.get(lowerName) || 0) > 1) {
          acc.label = `${acc.label} (${acc.groupName})`;
        }
      }
    }
  }

  const totalSpending = fromMinorUnit(overallMinor, targetCurrency);
  const denomMinor = overallMinor > 0 ? overallMinor : 0;

  const categories: GroupCategoryBreakdownItem<T>[] = Array.from(mainMap.values())
    .filter((acc) => acc.expenses.length > 0)
    .map((acc) => {
      const parentTotal = fromMinorUnit(acc.totalMinor, targetCurrency);
      const subcategories: SubcategoryBreakdownItem<T>[] = Array.from(acc.subs.values())
        .map((sub) => ({
          id: sub.id,
          parentId: acc.canonicalReportingGroup,
          label: sub.label,
          color: sub.color,
          bgColor: sub.bgColor,
          totalAmount: fromMinorUnit(sub.totalMinor, targetCurrency),
          yourShare: fromMinorUnit(sub.shareMinor, targetCurrency),
          count: sub.expenses.length,
          percentageOfParent: acc.totalMinor > 0 ? (sub.totalMinor / acc.totalMinor) * 100 : 0,
          expenses: [...sub.expenses].sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          ),
          isFallback: sub.isFallback,
        }))
        .sort((a, b) => b.totalAmount - a.totalAmount);

      return {
        category: acc.category,
        label: acc.label,
        iconKey: acc.iconKey,
        color: acc.color,
        bgColor: acc.bgColor,
        canonicalReportingGroup: acc.canonicalReportingGroup,
        totalAmount: parentTotal,
        directAmount: fromMinorUnit(acc.directMinor, targetCurrency),
        yourShare: fromMinorUnit(acc.shareMinor, targetCurrency),
        count: acc.expenses.length,
        directCount: acc.directCount,
        directExpenses: [...acc.directExpenses].sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        ),
        percentage: denomMinor > 0 ? (acc.totalMinor / denomMinor) * 100 : 0,
        hasDefinedSubcategories: acc.hasDefinedSubcategories || subcategories.length > 0,
        subcategories,
        expenses: [...acc.expenses].sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        ),
        isCustom: acc.isCustom,
        isArchived: acc.isArchived,
        isDisabledInGroup: acc.isDisabledInGroup,
        groupId: acc.groupId,
        groupName: acc.groupName,
      };
    })
    .sort((a, b) => {
      if (b.totalAmount !== a.totalAmount) return b.totalAmount - a.totalAmount;
      const aOrder = singleGroupProfile?.byId.get(a.category)?.orderIndex ?? 999;
      const bOrder = singleGroupProfile?.byId.get(b.category)?.orderIndex ?? 999;
      return aOrder - bOrder;
    });

  return {
    currency: targetCurrency,
    totalSpending,
    categories,
  };
}

// ─── Explicit Cross-Group Expense Move / Copy Mapping (Phase 7) ───────────────

export interface MoveExpenseCategoryMappingResult {
  targetCategoryId: string;
  targetSubcategoryId: string | null;
  tags: string[];
  mappingMode: 'preserved_canonical' | 'explicit_override' | 'canonical_fallback' | 'uncategorized';
  sourceCategoryId: string;
  sourceWasCustom: boolean;
}

export function mapExpenseCategoryBetweenGroups(
  expense: Expense,
  sourceGroup: Pick<Group, 'id' | 'type' | 'icon' | 'isPersonal' | 'settings'> | null | undefined,
  targetGroup: Pick<Group, 'id' | 'type' | 'icon' | 'isPersonal' | 'settings'> | null | undefined,
  explicitMapping?: {
    targetCategoryId: string;
    targetSubcategoryId?: string | null;
  }
): MoveExpenseCategoryMappingResult {
  const sourceResolved = resolveGroupExpenseCategory(expense, sourceGroup);
  const targetEffective = resolveEffectiveGroupCategoryProfile(targetGroup);

  const nonCatTags = (expense.tags || []).filter((t) => isNonCategoryMetadataTag(t));

  // 1. Explicit caller-provided mapping always wins deterministically
  if (explicitMapping?.targetCategoryId) {
    const customTarget = targetEffective.customCategories.find(
      (c) => c.id === explicitMapping.targetCategoryId
    );
    const targetSub = explicitMapping.targetSubcategoryId || null;
    return {
      targetCategoryId: explicitMapping.targetCategoryId,
      targetSubcategoryId: customTarget ? null : targetSub,
      tags: encodeExpenseCategoryTags(nonCatTags, {
        categoryId: explicitMapping.targetCategoryId,
        subcategoryId: customTarget ? null : targetSub,
        customCategory: customTarget || null,
      }),
      mappingMode: 'explicit_override',
      sourceCategoryId: sourceResolved.categoryId,
      sourceWasCustom: sourceResolved.isCustom,
    };
  }

  // 2. Uncategorized stays Uncategorized
  if (sourceResolved.categoryId === 'Uncategorized') {
    return {
      targetCategoryId: 'Uncategorized',
      targetSubcategoryId: null,
      tags: encodeExpenseCategoryTags(nonCatTags, { categoryId: 'Uncategorized' }),
      mappingMode: 'uncategorized',
      sourceCategoryId: 'Uncategorized',
      sourceWasCustom: false,
    };
  }

  // 3. Source group-specific custom category CANNOT leak silently into another group!
  // Map explicitly to target's enabled canonical reporting group (or 'General').
  if (sourceResolved.isCustom) {
    const candidateCanonical = sourceResolved.canonicalReportingGroup || 'General';
    const mappedId = targetEffective.byId.has(candidateCanonical)
      ? candidateCanonical
      : 'General';
    return {
      targetCategoryId: mappedId,
      targetSubcategoryId: null,
      tags: encodeExpenseCategoryTags(nonCatTags, { categoryId: mappedId }),
      mappingMode: 'canonical_fallback',
      sourceCategoryId: sourceResolved.categoryId,
      sourceWasCustom: true,
    };
  }

  // 4. Shared canonical category: keep exact canonical ID + subcategory ID if supported, else canonicalReportingGroup
  const targetHasExact = targetEffective.byId.has(sourceResolved.categoryId);
  const finalCategoryId = targetHasExact
    ? sourceResolved.categoryId
    : targetEffective.byId.has(sourceResolved.canonicalReportingGroup)
    ? sourceResolved.canonicalReportingGroup
    : sourceResolved.categoryId;

  return {
    targetCategoryId: finalCategoryId,
    targetSubcategoryId: targetHasExact ? sourceResolved.subcategoryId : null,
    tags: encodeExpenseCategoryTags(nonCatTags, {
      categoryId: finalCategoryId,
      subcategoryId: targetHasExact ? sourceResolved.subcategoryId : null,
    }),
    mappingMode: targetHasExact ? 'preserved_canonical' : 'canonical_fallback',
    sourceCategoryId: sourceResolved.categoryId,
    sourceWasCustom: false,
  };
}
