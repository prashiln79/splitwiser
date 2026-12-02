import { Expense } from '../../types';
import { ExpenseCategory } from './types';
import { detectCategory, VALID_CATEGORIES } from './detector';
import { normalizeText } from './normalizer';
import { toMinorUnit, fromMinorUnit, normalizeCurrencyCode } from '../../utils/currency';

export type MainCategoryId =
  | 'Food'
  | 'Groceries'
  | 'Transport'
  | 'Travel'
  | 'Entertainment'
  | 'Rent'
  | 'Utilities'
  | 'Shopping'
  | 'Health'
  | 'Tech'
  | 'Education'
  | 'Party'
  | 'Gift'
  | 'Pets'
  | 'Services'
  | 'General'
  | 'Uncategorized';

export interface MainCategoryConfig {
  id: MainCategoryId;
  label: string;
  color: string;
  bgColor: string;
  hasSubcategories: boolean;
}

export interface SubcategoryDefinition {
  id: string;
  parentId: MainCategoryId;
  label: string;
  color: string;
  bgColor: string;
  /** Optional legacy ExpenseCategory that rolls up directly to this subcategory */
  legacyCategory?: ExpenseCategory;
  /** Keyword/phrase matchers evaluated in order */
  keywords?: string[];
  isFallback?: boolean;
}

export const MAIN_CATEGORIES_CONFIG: Record<MainCategoryId, MainCategoryConfig> = {
  Food: { id: 'Food', label: 'Food & Dining', color: '#EA580C', bgColor: '#FFEDD5', hasSubcategories: true },
  Groceries: { id: 'Groceries', label: 'Groceries & Mart', color: '#059669', bgColor: '#D1FAE5', hasSubcategories: true },
  Transport: { id: 'Transport', label: 'Transport', color: '#0284C7', bgColor: '#E0F2FE', hasSubcategories: true },
  Travel: { id: 'Travel', label: 'Travel & Trips', color: '#0891B2', bgColor: '#CFFAFE', hasSubcategories: true },
  Entertainment: { id: 'Entertainment', label: 'Entertainment', color: '#7C3AED', bgColor: '#EDE9FE', hasSubcategories: true },
  Utilities: { id: 'Utilities', label: 'Bills & Utilities', color: '#CA8A04', bgColor: '#FEF9C3', hasSubcategories: true },
  Rent: { id: 'Rent', label: 'Rent & Housing', color: '#4F46E5', bgColor: '#E0E7FF', hasSubcategories: true },
  Health: { id: 'Health', label: 'Health & Wellness', color: '#DC2626', bgColor: '#FEE2E2', hasSubcategories: true },
  Shopping: { id: 'Shopping', label: 'Shopping', color: '#DB2777', bgColor: '#FCE7F3', hasSubcategories: true },
  Tech: { id: 'Tech', label: 'Electronics & Tech', color: '#0D9488', bgColor: '#CCFBF1', hasSubcategories: true },
  Education: { id: 'Education', label: 'Education & Courses', color: '#2563EB', bgColor: '#DBEAFE', hasSubcategories: true },
  Party: { id: 'Party', label: 'Celebrations & Party', color: '#F43F5E', bgColor: '#FFE4E6', hasSubcategories: false },
  Gift: { id: 'Gift', label: 'Gifts & Flowers', color: '#C026D3', bgColor: '#FAE8FF', hasSubcategories: false },
  Pets: { id: 'Pets', label: 'Pets & Animals', color: '#B45309', bgColor: '#FEF3C7', hasSubcategories: false },
  Services: { id: 'Services', label: 'Repairs & Services', color: '#4B5563', bgColor: '#F3F4F6', hasSubcategories: false },
  General: { id: 'General', label: 'General', color: '#475569', bgColor: '#E2E8F0', hasSubcategories: false },
  Uncategorized: { id: 'Uncategorized', label: 'Uncategorized', color: '#64748B', bgColor: '#F1F5F9', hasSubcategories: false },
};

export const SUBCATEGORY_DEFINITIONS: SubcategoryDefinition[] = [
  // Food & Dining
  {
    id: 'Coffee',
    parentId: 'Food',
    label: 'Coffee & Cafes',
    color: '#92400E',
    bgColor: '#FEF3C7',
    legacyCategory: 'Coffee',
    keywords: ['coffee', 'cafe', 'starbucks', 'latte', 'espresso', 'cappuccino', 'mocha', 'chai', 'tea', 'third wave', 'blue tokai', 'costa'],
  },
  {
    id: 'Drinks',
    parentId: 'Food',
    label: 'Drinks & Nightlife',
    color: '#D97706',
    bgColor: '#FEF3C7',
    legacyCategory: 'Drinks',
    keywords: ['beer', 'wine', 'whiskey', 'cocktail', 'pub', 'bar', 'brewery', 'drinks', 'liquor', 'nightclub', 'spirits'],
  },
  {
    id: 'Food_Dining',
    parentId: 'Food',
    label: 'Dining & Delivery',
    color: '#EA580C',
    bgColor: '#FFEDD5',
    keywords: ['restaurant', 'dinner', 'lunch', 'breakfast', 'brunch', 'biryani', 'pizza', 'burger', 'swiggy', 'zomato', 'ubereats', 'doordash', 'sushi', 'curry', 'thali', 'buffet', 'meal', 'takeout', 'dhaba'],
  },
  {
    id: 'Food_Other',
    parentId: 'Food',
    label: 'Other food',
    color: '#FB923C',
    bgColor: '#FFEDD5',
    isFallback: true,
  },

  // Groceries & Mart
  {
    id: 'Groceries_Quick',
    parentId: 'Groceries',
    label: 'Instant Delivery',
    color: '#10B981',
    bgColor: '#D1FAE5',
    keywords: ['blinkit', 'zepto', 'instamart', 'bigbasket', 'dunzo', 'gopuff', 'getir'],
  },
  {
    id: 'Groceries_Produce',
    parentId: 'Groceries',
    label: 'Produce & Dairy',
    color: '#16A34A',
    bgColor: '#DCFCE7',
    keywords: ['milk', 'bread', 'egg', 'eggs', 'vegetable', 'vegetables', 'fruit', 'fruits', 'dairy', 'bakery', 'meat', 'chicken', 'fish', 'curd', 'paneer'],
  },
  {
    id: 'Groceries_Supermarket',
    parentId: 'Groceries',
    label: 'Supermarket',
    color: '#059669',
    bgColor: '#D1FAE5',
    keywords: ['dmart', 'reliance smart', 'supermarket', 'hypermarket', 'walmart', 'costco', 'target', 'trader joe', 'whole foods', 'groceries', 'grocery', 'kirana', 'provision'],
  },
  {
    id: 'Groceries_Other',
    parentId: 'Groceries',
    label: 'Other groceries',
    color: '#34D399',
    bgColor: '#D1FAE5',
    isFallback: true,
  },

  // Transport (Train, Metro, Fuel, Taxi, Bus, Parking, Other)
  {
    id: 'Transport_Metro',
    parentId: 'Transport',
    label: 'Metro',
    color: '#0369A1',
    bgColor: '#E0F2FE',
    keywords: ['metro', 'subway', 'tram', 'dmrc', 'underground', 'tube', 'mrt', 'lrt', 'bart', 'monorail'],
  },
  {
    id: 'Transport_Train',
    parentId: 'Transport',
    label: 'Train',
    color: '#0284C7',
    bgColor: '#E0F2FE',
    keywords: ['train', 'trains', 'rail', 'railway', 'irctc', 'shinkansen', 'amtrak', 'eurostar', 'vande bharat', 'rajdhani', 'express'],
  },
  {
    id: 'Fuel',
    parentId: 'Transport',
    label: 'Fuel',
    color: '#E11D48',
    bgColor: '#FFE4E6',
    legacyCategory: 'Fuel',
    keywords: ['fuel', 'petrol', 'diesel', 'gas station', 'cng', 'ev charging', 'indian oil', 'hpcl', 'bpcl', 'shell', 'refuel'],
  },
  {
    id: 'Transport_Taxi',
    parentId: 'Transport',
    label: 'Taxi',
    color: '#0EA5E9',
    bgColor: '#E0F2FE',
    keywords: ['taxi', 'cab', 'uber', 'ola', 'lyft', 'rapido', 'grab', 'auto', 'rickshaw', 'shuttle'],
  },
  {
    id: 'Transport_Bus',
    parentId: 'Transport',
    label: 'Bus',
    color: '#38BDF8',
    bgColor: '#E0F2FE',
    keywords: ['bus', 'buses', 'redbus', 'coach', 'bmtc', 'ksrtc', 'greyhound', 'autobus'],
  },
  {
    id: 'Transport_Parking',
    parentId: 'Transport',
    label: 'Parking & Tolls',
    color: '#64748B',
    bgColor: '#F1F5F9',
    keywords: ['parking', 'toll', 'fastag', 'valet'],
  },
  {
    id: 'Transport_Other',
    parentId: 'Transport',
    label: 'Other transport',
    color: '#0284C7',
    bgColor: '#E0F2FE',
    isFallback: true,
  },

  // Travel & Trips (Accommodation, Flight, Activities, Other travel)
  {
    id: 'Travel_Accommodation',
    parentId: 'Travel',
    label: 'Accommodation',
    color: '#0E7490',
    bgColor: '#CFFAFE',
    keywords: ['accommodation', 'hotel', 'airbnb', 'oyo', 'resort', 'hostel', 'stay', 'villa', 'homestay', 'lodge', 'motel', 'guest house', 'inn'],
  },
  {
    id: 'Travel_Flight',
    parentId: 'Travel',
    label: 'Flight',
    color: '#0891B2',
    bgColor: '#CFFAFE',
    keywords: ['flight', 'airline', 'airlines', 'airfare', 'plane', 'boarding pass', 'airport', 'indigo', 'air india', 'vistara', 'spicejet', 'akasa', 'emirates', 'lufthansa', 'delta', 'united'],
  },
  {
    id: 'Travel_Activities',
    parentId: 'Travel',
    label: 'Tours & Activities',
    color: '#06B6D4',
    bgColor: '#CFFAFE',
    keywords: ['tour', 'visa', 'passport', 'sightseeing', 'museum', 'safari', 'excursion', 'ferry', 'cruise', 'trek', 'scuba'],
  },
  {
    id: 'Travel_Other',
    parentId: 'Travel',
    label: 'Other travel',
    color: '#22D3EE',
    bgColor: '#CFFAFE',
    isFallback: true,
  },

  // Entertainment
  {
    id: 'Subscriptions',
    parentId: 'Entertainment',
    label: 'Subscriptions & OTT',
    color: '#6366F1',
    bgColor: '#EEF2FF',
    legacyCategory: 'Subscriptions',
    keywords: ['subscription', 'netflix', 'spotify', 'prime video', 'hotstar', 'disney', 'youtube premium', 'apple music', 'icloud', 'google one', 'chatgpt', 'hbo', 'ott'],
  },
  {
    id: 'Gaming',
    parentId: 'Entertainment',
    label: 'Gaming',
    color: '#8B5CF6',
    bgColor: '#F5F3FF',
    legacyCategory: 'Gaming',
    keywords: ['gaming', 'game', 'playstation', 'ps5', 'xbox', 'nintendo', 'steam', 'valorant'],
  },
  {
    id: 'Entertainment_Movies',
    parentId: 'Entertainment',
    label: 'Movies & Events',
    color: '#7C3AED',
    bgColor: '#EDE9FE',
    keywords: ['movie', 'cinema', 'theatre', 'theater', 'pvr', 'inox', 'imax', 'bookmyshow', 'concert', 'comedy', 'show', 'event', 'ticket'],
  },
  {
    id: 'Entertainment_Other',
    parentId: 'Entertainment',
    label: 'Other entertainment',
    color: '#A78BFA',
    bgColor: '#EDE9FE',
    isFallback: true,
  },

  // Bills & Utilities
  {
    id: 'Utilities_Electricity',
    parentId: 'Utilities',
    label: 'Electricity',
    color: '#CA8A04',
    bgColor: '#FEF9C3',
    keywords: ['electricity', 'electric bill', 'power bill', 'bescom', 'tata power', 'adani'],
  },
  {
    id: 'Utilities_Internet',
    parentId: 'Utilities',
    label: 'Internet & Wi-Fi',
    color: '#D97706',
    bgColor: '#FEF3C7',
    keywords: ['wifi', 'wi fi', 'wi-fi', 'internet', 'broadband', 'fiber', 'jiofiber', 'act fibernet', 'xstream'],
  },
  {
    id: 'Utilities_Mobile',
    parentId: 'Utilities',
    label: 'Mobile & DTH',
    color: '#EAB308',
    bgColor: '#FEF9C3',
    keywords: ['mobile', 'phone bill', 'phone recharge', 'mobile recharge', 'dth', 'postpaid', 'prepaid', 'airtel', 'jio', 'vodafone'],
  },
  {
    id: 'Utilities_WaterGas',
    parentId: 'Utilities',
    label: 'Water & Gas',
    color: '#F59E0B',
    bgColor: '#FEF3C7',
    keywords: ['water', 'gas', 'lpg', 'cylinder', 'sewer', 'trash', 'garbage'],
  },
  {
    id: 'Utilities_Other',
    parentId: 'Utilities',
    label: 'Other utilities',
    color: '#FBBF24',
    bgColor: '#FEF9C3',
    isFallback: true,
  },

  // Rent & Housing
  {
    id: 'Rent_Rent',
    parentId: 'Rent',
    label: 'Rent & Deposit',
    color: '#4F46E5',
    bgColor: '#E0E7FF',
    keywords: ['rent', 'lease', 'deposit', 'apartment', 'flat', 'room rent', 'pg'],
  },
  {
    id: 'Rent_Maintenance',
    parentId: 'Rent',
    label: 'Society & Housekeeping',
    color: '#6366F1',
    bgColor: '#E0E7FF',
    keywords: ['maintenance', 'society', 'hoa', 'maid', 'cook', 'cleaning', 'housekeeping', 'laundry'],
  },
  {
    id: 'Rent_Other',
    parentId: 'Rent',
    label: 'Other housing',
    color: '#818CF8',
    bgColor: '#E0E7FF',
    isFallback: true,
  },

  // Health & Wellness
  {
    id: 'Health_Medical',
    parentId: 'Health',
    label: 'Medical & Pharmacy',
    color: '#DC2626',
    bgColor: '#FEE2E2',
    keywords: ['doctor', 'hospital', 'clinic', 'pharmacy', 'medicine', 'medplus', 'apollo', '1mg', 'dental', 'lab', 'checkup'],
  },
  {
    id: 'Fitness',
    parentId: 'Health',
    label: 'Fitness & Sports',
    color: '#16A34A',
    bgColor: '#DCFCE7',
    legacyCategory: 'Fitness',
    keywords: ['gym', 'yoga', 'pilates', 'fitness', 'workout', 'cult', 'turf', 'badminton', 'tennis', 'swimming', 'sports'],
  },
  {
    id: 'PersonalCare',
    parentId: 'Health',
    label: 'Personal Care',
    color: '#BE185D',
    bgColor: '#FCE7F3',
    legacyCategory: 'PersonalCare',
    keywords: ['salon', 'haircut', 'barber', 'spa', 'parlour', 'parlor', 'facial', 'skincare', 'nykaa', 'cosmetic'],
  },
  {
    id: 'Health_Other',
    parentId: 'Health',
    label: 'Other health',
    color: '#EF4444',
    bgColor: '#FEE2E2',
    isFallback: true,
  },

  // Shopping
  {
    id: 'Shopping_Apparel',
    parentId: 'Shopping',
    label: 'Clothing & Apparel',
    color: '#DB2777',
    bgColor: '#FCE7F3',
    keywords: ['clothes', 'clothing', 'shirt', 'jeans', 'dress', 'shoes', 'sneakers', 'zara', 'uniqlo', 'myntra', 'ajio'],
  },
  {
    id: 'Shopping_Home',
    parentId: 'Shopping',
    label: 'Home & Decor',
    color: '#EC4899',
    bgColor: '#FCE7F3',
    keywords: ['ikea', 'furniture', 'decor', 'mattress', 'kitchenware', 'utensil'],
  },
  {
    id: 'Shopping_Online',
    parentId: 'Shopping',
    label: 'Online Orders',
    color: '#F472B6',
    bgColor: '#FCE7F3',
    keywords: ['amazon', 'flipkart', 'meesho', 'ebay', 'shopping', 'order', 'mall'],
  },
  {
    id: 'Shopping_Other',
    parentId: 'Shopping',
    label: 'Other shopping',
    color: '#F472B6',
    bgColor: '#FCE7F3',
    isFallback: true,
  },

  // Tech
  {
    id: 'Tech_Devices',
    parentId: 'Tech',
    label: 'Devices & Hardware',
    color: '#0D9488',
    bgColor: '#CCFBF1',
    keywords: ['laptop', 'macbook', 'iphone', 'ipad', 'phone', 'keyboard', 'mouse', 'monitor', 'charger', 'headphones', 'apple', 'samsung'],
  },
  {
    id: 'Tech_Software',
    parentId: 'Tech',
    label: 'Software & Cloud',
    color: '#14B8A6',
    bgColor: '#CCFBF1',
    keywords: ['software', 'cloud', 'aws', 'hosting', 'domain', 'app store', 'play store', 'adobe', 'figma'],
  },
  {
    id: 'Tech_Other',
    parentId: 'Tech',
    label: 'Other tech',
    color: '#2DD4BF',
    bgColor: '#CCFBF1',
    isFallback: true,
  },

  // Education
  {
    id: 'Education_Tuition',
    parentId: 'Education',
    label: 'Tuition & Exams',
    color: '#2563EB',
    bgColor: '#DBEAFE',
    keywords: ['tuition', 'school', 'college', 'university', 'semester', 'exam', 'coaching'],
  },
  {
    id: 'Education_Books',
    parentId: 'Education',
    label: 'Courses & Books',
    color: '#3B82F6',
    bgColor: '#DBEAFE',
    keywords: ['book', 'books', 'textbook', 'udemy', 'coursera', 'course', 'kindle', 'stationery'],
  },
  {
    id: 'Education_Other',
    parentId: 'Education',
    label: 'Other education',
    color: '#60A5FA',
    bgColor: '#DBEAFE',
    isFallback: true,
  },
];

const SUBCATEGORY_BY_ID = new Map<string, SubcategoryDefinition>(
  SUBCATEGORY_DEFINITIONS.map((def) => [def.id, def])
);

const SUBCATEGORY_BY_LOWER = new Map<string, SubcategoryDefinition>();
SUBCATEGORY_DEFINITIONS.forEach((def) => {
  SUBCATEGORY_BY_LOWER.set(def.id.toLowerCase(), def);
  SUBCATEGORY_BY_LOWER.set(def.label.toLowerCase(), def);
});

// Explicit canonical template subcategory aliases (looked up by explicit ID only so automatic
// keyword inference remains 100% consistent with existing hierarchy tests).
const EXPLICIT_TEMPLATE_SUBCATEGORIES: SubcategoryDefinition[] = [
  { id: 'Acc_Hotel', parentId: 'Travel', label: 'Hotel', color: '#0E7490', bgColor: '#CFFAFE' },
  { id: 'Acc_Resort', parentId: 'Travel', label: 'Resort', color: '#0891B2', bgColor: '#CFFAFE' },
  { id: 'Acc_Hostel', parentId: 'Travel', label: 'Hostel', color: '#06B6D4', bgColor: '#CFFAFE' },
  { id: 'Acc_Homestay', parentId: 'Travel', label: 'Homestay', color: '#0D9488', bgColor: '#CCFBF1' },
  { id: 'Acc_Airbnb', parentId: 'Travel', label: 'Airbnb / Vacation Rental', color: '#0E7490', bgColor: '#CFFAFE' },
  { id: 'Food_Restaurant', parentId: 'Food', label: 'Restaurant', color: '#EA580C', bgColor: '#FFEDD5' },
  { id: 'Food_Delivery', parentId: 'Food', label: 'Food Delivery', color: '#F97316', bgColor: '#FFEDD5' },
  { id: 'Food_Snacks', parentId: 'Food', label: 'Snacks', color: '#FB923C', bgColor: '#FFEDD5' },
  { id: 'Food_Groceries', parentId: 'Groceries', label: 'Groceries', color: '#059669', bgColor: '#D1FAE5' },
  { id: 'Act_Sightseeing', parentId: 'Entertainment', label: 'Sightseeing', color: '#0891B2', bgColor: '#CFFAFE' },
  { id: 'Act_Adventure', parentId: 'Entertainment', label: 'Adventure', color: '#06B6D4', bgColor: '#CFFAFE' },
  { id: 'Act_Museums', parentId: 'Entertainment', label: 'Museums', color: '#4F46E5', bgColor: '#E0E7FF' },
  { id: 'Act_Events', parentId: 'Entertainment', label: 'Events', color: '#7C3AED', bgColor: '#EDE9FE' },
  { id: 'Utilities_Water', parentId: 'Utilities', label: 'Water', color: '#0EA5E9', bgColor: '#E0F2FE' },
  { id: 'Utilities_Gas', parentId: 'Utilities', label: 'Gas', color: '#F59E0B', bgColor: '#FEF3C7' },
];
EXPLICIT_TEMPLATE_SUBCATEGORIES.forEach((def) => {
  if (!SUBCATEGORY_BY_ID.has(def.id)) {
    SUBCATEGORY_BY_ID.set(def.id, def);
  }
  if (!SUBCATEGORY_BY_LOWER.has(def.id.toLowerCase())) {
    SUBCATEGORY_BY_LOWER.set(def.id.toLowerCase(), def);
  }
});

const SUBCATEGORIES_BY_PARENT = new Map<MainCategoryId, SubcategoryDefinition[]>();
SUBCATEGORY_DEFINITIONS.forEach((def) => {
  const list = SUBCATEGORIES_BY_PARENT.get(def.parentId) || [];
  list.push(def);
  SUBCATEGORIES_BY_PARENT.set(def.parentId, list);
});

const CANONICAL_ALIAS_TO_MAIN: Record<string, MainCategoryId> = {
  accommodation: 'Travel',
  activities: 'Entertainment',
  events: 'Entertainment',
  household: 'Shopping',
  maintenance: 'Services',
  furniture: 'Shopping',
  sharedmeals: 'Food',
  homebills: 'Utilities',
  housingutilities: 'Utilities',
  officesupplies: 'Services',
  teamevents: 'Party',
  softwareservices: 'Tech',
};

const LEGACY_TO_MAIN: Record<ExpenseCategory, MainCategoryId> = {
  Food: 'Food',
  Coffee: 'Food',
  Drinks: 'Food',
  Groceries: 'Groceries',
  Transport: 'Transport',
  Fuel: 'Transport',
  Travel: 'Travel',
  Entertainment: 'Entertainment',
  Subscriptions: 'Entertainment',
  Gaming: 'Entertainment',
  Utilities: 'Utilities',
  Rent: 'Rent',
  Health: 'Health',
  Fitness: 'Health',
  PersonalCare: 'Health',
  Shopping: 'Shopping',
  Tech: 'Tech',
  Education: 'Education',
  Party: 'Party',
  Gift: 'Gift',
  Pets: 'Pets',
  Services: 'Services',
  General: 'General',
};

const VALID_CATEGORY_LOWER = new Map<string, ExpenseCategory>(
  VALID_CATEGORIES.map((c) => [c.toLowerCase(), c])
);

export function getMainCategoryForLegacy(cat?: string | null): MainCategoryId {
  if (!cat) return 'Uncategorized';
  const trimmed = cat.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed || lower === 'uncategorized') return 'Uncategorized';
  if (lower.startsWith('custom_')) return 'General';
  if (CANONICAL_ALIAS_TO_MAIN[lower]) return CANONICAL_ALIAS_TO_MAIN[lower];
  const exact = VALID_CATEGORY_LOWER.get(lower);
  if (exact) return LEGACY_TO_MAIN[exact];
  if (trimmed in MAIN_CATEGORIES_CONFIG) return trimmed as MainCategoryId;
  return 'Uncategorized';
}

export function getSubcategoryDefinition(subcategoryId?: string | null): SubcategoryDefinition | undefined {
  if (!subcategoryId) return undefined;
  return SUBCATEGORY_BY_ID.get(subcategoryId) || SUBCATEGORY_BY_LOWER.get(subcategoryId.trim().toLowerCase());
}

export function getSubcategoriesForMainCategory(mainId: MainCategoryId): SubcategoryDefinition[] {
  return SUBCATEGORIES_BY_PARENT.get(mainId) || [];
}

function hasExplicitCategoryTag(tags?: string[]): boolean {
  if (!Array.isArray(tags)) return false;
  return tags.some((t) => {
    if (typeof t !== 'string') return false;
    const clean = t.trim().toLowerCase();
    if (!clean || clean.startsWith('note:') || clean.startsWith('receipt:') || clean.startsWith('payer:')) {
      return false;
    }
    return (
      VALID_CATEGORY_LOWER.has(clean) ||
      Boolean(CANONICAL_ALIAS_TO_MAIN[clean]) ||
      clean === 'uncategorized' ||
      clean.startsWith('subcategory:') ||
      clean.startsWith('category:') ||
      clean.startsWith('catmeta:') ||
      clean.startsWith('custom_')
    );
  });
}

function extractExplicitSubcategoryTag(tags?: string[]): SubcategoryDefinition | undefined {
  if (!Array.isArray(tags)) return undefined;
  for (const tag of tags) {
    if (typeof tag !== 'string') continue;
    const clean = tag.trim();
    if (clean.toLowerCase().startsWith('subcategory:')) {
      const subKey = clean.slice('subcategory:'.length).trim();
      const def = getSubcategoryDefinition(subKey);
      if (def) return def;
    }
  }
  return undefined;
}

function extractExplicitCategoryOverride(
  expense: Pick<Expense, 'description' | 'tags'> & { category?: string | null }
): string | undefined {
  if (expense.category !== undefined && expense.category !== null) {
    return expense.category;
  }
  if (Array.isArray(expense.tags)) {
    for (const tag of expense.tags) {
      if (typeof tag !== 'string') continue;
      const clean = tag.trim();
      if (clean.toLowerCase().startsWith('category:')) {
        return clean.slice('category:'.length).trim();
      }
      if (clean.toLowerCase() === 'uncategorized') {
        return 'Uncategorized';
      }
    }
  }
  return undefined;
}

function textContainsMatcher(normalizedText: string, token: string): boolean {
  const escaped = normalizeText(token).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!escaped) return false;
  const re = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`, 'i');
  return re.test(normalizedText) || normalizedText.includes(normalizeText(token));
}

export interface ResolvedCategoryHierarchy {
  mainCategory: MainCategoryId;
  mainLabel: string;
  subcategoryId: string | null;
  subcategoryLabel: string | null;
  legacyCategory: ExpenseCategory | 'Uncategorized';
}

/**
 * Resolves any expense into its hierarchical Main Category and optional Subcategory.
 * Backwards-compatible with historical expenses and explicit/auto-detected categories.
 */
export function resolveExpenseCategoryHierarchy(
  expense: Pick<Expense, 'description' | 'tags'> & {
    category?: string | null;
    subcategory?: string | null;
  }
): ResolvedCategoryHierarchy {
  // 1. Explicit subcategory field or `subcategory:<id>` tag wins deterministically
  const explicitSub =
    getSubcategoryDefinition(expense.subcategory) ||
    extractExplicitSubcategoryTag(expense.tags);
  if (explicitSub) {
    const mainCfg = MAIN_CATEGORIES_CONFIG[explicitSub.parentId];
    return {
      mainCategory: explicitSub.parentId,
      mainLabel: mainCfg.label,
      subcategoryId: explicitSub.id,
      subcategoryLabel: explicitSub.label,
      legacyCategory: explicitSub.legacyCategory || (explicitSub.parentId as ExpenseCategory),
    };
  }

  // 2. Check explicit missing/empty/uncategorized classification first
  const explicitCat = extractExplicitCategoryOverride(expense);
  const desc = (expense.description || '').trim();
  const hasTagCat = hasExplicitCategoryTag(expense.tags);

  if (explicitCat !== undefined) {
    const trimmedExplicit = explicitCat.trim();
    if (!trimmedExplicit || trimmedExplicit.toLowerCase() === 'uncategorized') {
      return {
        mainCategory: 'Uncategorized',
        mainLabel: MAIN_CATEGORIES_CONFIG.Uncategorized.label,
        subcategoryId: null,
        subcategoryLabel: null,
        legacyCategory: 'Uncategorized',
      };
    }
    // If legacy screen prefilled category:'General' on an empty untagged historical expense, preserve Uncategorized
    if (trimmedExplicit.toLowerCase() === 'general' && !desc && !hasTagCat) {
      return {
        mainCategory: 'Uncategorized',
        mainLabel: MAIN_CATEGORIES_CONFIG.Uncategorized.label,
        subcategoryId: null,
        subcategoryLabel: null,
        legacyCategory: 'Uncategorized',
      };
    }
  }

  // If caller did NOT pass a category AND both description and tags have no category info -> Uncategorized
  if (explicitCat === undefined && !desc && !hasTagCat) {
    return {
      mainCategory: 'Uncategorized',
      mainLabel: MAIN_CATEGORIES_CONFIG.Uncategorized.label,
      subcategoryId: null,
      subcategoryLabel: null,
      legacyCategory: 'Uncategorized',
    };
  }

  // 3. Resolve legacy or canonical alias category (preserving existing detector & manual tag semantics)
  let legacyCat: ExpenseCategory;
  if (explicitCat !== undefined) {
    const trimmed = explicitCat.trim().toLowerCase();
    const matchedAliasMain = CANONICAL_ALIAS_TO_MAIN[trimmed];
    if (matchedAliasMain) {
      legacyCat = matchedAliasMain as ExpenseCategory;
    } else if (trimmed.startsWith('custom_')) {
      legacyCat = 'General';
    } else {
      const matched = VALID_CATEGORY_LOWER.get(trimmed);
      legacyCat = matched || detectCategory(desc, expense.tags);
    }
  } else {
    legacyCat = detectCategory(desc, expense.tags);
  }

  const mainId = getMainCategoryForLegacy(legacyCat);
  const mainCfg = MAIN_CATEGORIES_CONFIG[mainId];
  const candidateSubs = getSubcategoriesForMainCategory(mainId);

  if (candidateSubs.length === 0) {
    return {
      mainCategory: mainId,
      mainLabel: mainCfg.label,
      subcategoryId: null,
      subcategoryLabel: null,
      legacyCategory: legacyCat,
    };
  }

  // 4. Match legacy category directly mapped to a child subcategory (e.g. Fuel, Coffee, Drinks, Subscriptions, Gaming, Fitness, PersonalCare)
  const legacyChildSub = candidateSubs.find((s) => s.legacyCategory === legacyCat);
  if (legacyChildSub) {
    return {
      mainCategory: mainId,
      mainLabel: mainCfg.label,
      subcategoryId: legacyChildSub.id,
      subcategoryLabel: legacyChildSub.label,
      legacyCategory: legacyCat,
    };
  }

  // 5. Inspect normalized description & descriptive tags to classify within parent subcategories
  const descriptiveTags = (expense.tags || [])
    .filter((t) => typeof t === 'string' && !t.startsWith('payer:') && !t.startsWith('receipt:') && !t.startsWith('note:'))
    .join(' ');
  const normalizedText = normalizeText(`${desc} ${descriptiveTags}`);

  if (normalizedText) {
    for (const sub of candidateSubs) {
      if (sub.isFallback || !sub.keywords) continue;
      if (sub.keywords.some((kw) => textContainsMatcher(normalizedText, kw))) {
        return {
          mainCategory: mainId,
          mainLabel: mainCfg.label,
          subcategoryId: sub.id,
          subcategoryLabel: sub.label,
          legacyCategory: legacyCat,
        };
      }
    }
  }

  // 6. Fallback entry under parent for historical/unclassified child expenses (e.g. "Other travel")
  const fallbackSub = candidateSubs.find((s) => s.isFallback);
  return {
    mainCategory: mainId,
    mainLabel: mainCfg.label,
    subcategoryId: fallbackSub ? fallbackSub.id : null,
    subcategoryLabel: fallbackSub ? fallbackSub.label : null,
    legacyCategory: legacyCat,
  };
}

export interface SubcategoryBreakdownItem<T extends Expense = Expense> {
  id: string;
  parentId: MainCategoryId;
  label: string;
  color: string;
  bgColor: string;
  totalAmount: number;
  yourShare: number;
  count: number;
  percentageOfParent: number;
  expenses: T[];
  isFallback?: boolean;
}

export interface MainCategoryBreakdownItem<T extends Expense = Expense> {
  category: MainCategoryId;
  label: string;
  color: string;
  bgColor: string;
  totalAmount: number;
  directAmount: number;
  yourShare: number;
  count: number;
  directCount: number;
  percentage: number;
  hasDefinedSubcategories: boolean;
  subcategories: SubcategoryBreakdownItem<T>[];
  expenses: T[];
}

export interface HierarchicalCategorySummary<T extends Expense = Expense> {
  currency: string;
  totalSpending: number;
  categories: MainCategoryBreakdownItem<T>[];
}

/**
 * Aggregates expenses into hierarchical Main Categories -> Subcategories
 * strictly isolated to a single currency using exact integer minor-unit arithmetic.
 */
export function buildHierarchicalCategoryBreakdown<
  T extends Expense & { category?: string | null; subcategory?: string | null; isPersonal?: boolean }
>(
  expenses: T[],
  options?: {
    userId?: string;
    currency?: string;
    fallbackCurrency?: string;
  }
): HierarchicalCategorySummary<T> {
  const targetCurrency = normalizeCurrencyCode(
    options?.currency || expenses.find((e) => !e.isDeleted)?.currency || options?.fallbackCurrency || 'INR'
  );
  const fallbackCurr = normalizeCurrencyCode(options?.fallbackCurrency || targetCurrency);
  const userId = options?.userId || '';

  const matching = expenses.filter(
    (e) => !e.isDeleted && normalizeCurrencyCode(e.currency || fallbackCurr) === targetCurrency
  );

  type SubAcc = {
    def: SubcategoryDefinition;
    totalMinor: number;
    shareMinor: number;
    expenses: T[];
  };
  type MainAcc = {
    cfg: MainCategoryConfig;
    totalMinor: number;
    directMinor: number;
    shareMinor: number;
    directCount: number;
    expenses: T[];
    subs: Map<string, SubAcc>;
  };

  let overallMinor = 0;
  const mainMap = new Map<MainCategoryId, MainAcc>();

  for (const exp of matching) {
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

    const resolved = resolveExpenseCategoryHierarchy(exp);
    const mainCfg = MAIN_CATEGORIES_CONFIG[resolved.mainCategory] || MAIN_CATEGORIES_CONFIG.Uncategorized;

    let mainAcc = mainMap.get(resolved.mainCategory);
    if (!mainAcc) {
      mainAcc = {
        cfg: mainCfg,
        totalMinor: 0,
        directMinor: 0,
        shareMinor: 0,
        directCount: 0,
        expenses: [],
        subs: new Map(),
      };
      mainMap.set(resolved.mainCategory, mainAcc);
    }

    mainAcc.totalMinor += amtMinor;
    mainAcc.shareMinor += shareMinor;
    mainAcc.expenses.push(exp);

    if (resolved.subcategoryId) {
      const subDef = SUBCATEGORY_BY_ID.get(resolved.subcategoryId);
      if (subDef) {
        let subAcc = mainAcc.subs.get(subDef.id);
        if (!subAcc) {
          subAcc = {
            def: subDef,
            totalMinor: 0,
            shareMinor: 0,
            expenses: [],
          };
          mainAcc.subs.set(subDef.id, subAcc);
        }
        subAcc.totalMinor += amtMinor;
        subAcc.shareMinor += shareMinor;
        subAcc.expenses.push(exp);
      } else {
        mainAcc.directMinor += amtMinor;
        mainAcc.directCount += 1;
      }
    } else {
      mainAcc.directMinor += amtMinor;
      mainAcc.directCount += 1;
    }
  }

  const totalSpending = fromMinorUnit(overallMinor, targetCurrency);

  const categories: MainCategoryBreakdownItem<T>[] = Array.from(mainMap.values())
    .map((acc) => {
      const parentTotal = fromMinorUnit(acc.totalMinor, targetCurrency);
      const subcategories: SubcategoryBreakdownItem<T>[] = Array.from(acc.subs.values())
        .map((sub) => {
          const subTotal = fromMinorUnit(sub.totalMinor, targetCurrency);
          return {
            id: sub.def.id,
            parentId: acc.cfg.id,
            label: sub.def.label,
            color: sub.def.color,
            bgColor: sub.def.bgColor,
            totalAmount: subTotal,
            yourShare: fromMinorUnit(sub.shareMinor, targetCurrency),
            count: sub.expenses.length,
            percentageOfParent: acc.totalMinor > 0 ? (sub.totalMinor / acc.totalMinor) * 100 : 0,
            expenses: [...sub.expenses].sort(
              (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            ),
            isFallback: sub.def.isFallback,
          };
        })
        // Sort largest amount first, keeping "Other <category>" fallback last when tied or at end if preferred
        .sort((a, b) => {
          if (Boolean(a.isFallback) !== Boolean(b.isFallback)) {
            return a.isFallback ? 1 : -1;
          }
          return b.totalAmount - a.totalAmount;
        });

      return {
        category: acc.cfg.id,
        label: acc.cfg.label,
        color: acc.cfg.color,
        bgColor: acc.cfg.bgColor,
        totalAmount: parentTotal,
        directAmount: fromMinorUnit(acc.directMinor, targetCurrency),
        yourShare: fromMinorUnit(acc.shareMinor, targetCurrency),
        count: acc.expenses.length,
        directCount: acc.directCount,
        percentage: overallMinor > 0 ? (acc.totalMinor / overallMinor) * 100 : 0,
        hasDefinedSubcategories: acc.cfg.hasSubcategories,
        subcategories,
        expenses: [...acc.expenses].sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        ),
      };
    })
    .sort((a, b) => b.totalAmount - a.totalAmount);

  return {
    currency: targetCurrency,
    totalSpending,
    categories,
  };
}
