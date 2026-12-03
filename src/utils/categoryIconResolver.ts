import { SUBCATEGORY_DEFINITIONS, MAIN_CATEGORIES_CONFIG } from '../services/categoryDetector/hierarchy';
import {
  extractExpenseCategoryMeta,
  getCanonicalCategoryEntry,
  getCanonicalSubcategoryEntry,
} from '../services/categoryDetector/groupTemplates';
import { detectCategory } from '../services/categoryDetector';

export const CATEGORY_ICON_KEYS: Record<string, { iconKey: string; color: string; bgColor: string; label: string }> = {
  Food: { iconKey: 'Utensils', color: '#EA580C', bgColor: '#FFEDD5', label: 'Food & Dining' },
  Coffee: { iconKey: 'Coffee', color: '#92400E', bgColor: '#FEF3C7', label: 'Coffee & Snacks' },
  Drinks: { iconKey: 'Beer', color: '#D97706', bgColor: '#FEF3C7', label: 'Drinks & Nightlife' },
  Transport: { iconKey: 'Car', color: '#0284C7', bgColor: '#E0F2FE', label: 'Transport & Cab' },
  Fuel: { iconKey: 'Fuel', color: '#E11D48', bgColor: '#FFE4E6', label: 'Fuel & Gas' },
  Travel: { iconKey: 'Plane', color: '#0891B2', bgColor: '#CFFAFE', label: 'Travel & Trips' },
  Groceries: { iconKey: 'ShoppingCart', color: '#059669', bgColor: '#D1FAE5', label: 'Groceries & Mart' },
  Shopping: { iconKey: 'ShoppingBag', color: '#DB2777', bgColor: '#FCE7F3', label: 'Shopping' },
  Entertainment: { iconKey: 'Film', color: '#7C3AED', bgColor: '#EDE9FE', label: 'Entertainment' },
  Subscriptions: { iconKey: 'Tv', color: '#6366F1', bgColor: '#EEF2FF', label: 'Subscriptions & OTT' },
  Gaming: { iconKey: 'Gamepad2', color: '#8B5CF6', bgColor: '#F5F3FF', label: 'Gaming' },
  Utilities: { iconKey: 'Zap', color: '#CA8A04', bgColor: '#FEF9C3', label: 'Bills & Utilities' },
  Rent: { iconKey: 'Home', color: '#4F46E5', bgColor: '#E0E7FF', label: 'Rent & Housing' },
  Health: { iconKey: 'Heart', color: '#DC2626', bgColor: '#FEE2E2', label: 'Health & Medical' },
  Fitness: { iconKey: 'Dumbbell', color: '#16A34A', bgColor: '#DCFCE7', label: 'Fitness & Sports' },
  PersonalCare: { iconKey: 'Sparkles', color: '#BE185D', bgColor: '#FCE7F3', label: 'Beauty & Personal Care' },
  Education: { iconKey: 'GraduationCap', color: '#2563EB', bgColor: '#DBEAFE', label: 'Education & Courses' },
  Pets: { iconKey: 'PawPrint', color: '#B45309', bgColor: '#FEF3C7', label: 'Pets & Animals' },
  Tech: { iconKey: 'Laptop', color: '#0D9488', bgColor: '#CCFBF1', label: 'Electronics & Tech' },
  Party: { iconKey: 'PartyPopper', color: '#F43F5E', bgColor: '#FFE4E6', label: 'Celebrations & Party' },
  Gift: { iconKey: 'Gift', color: '#C026D3', bgColor: '#FAE8FF', label: 'Gifts & Flowers' },
  Services: { iconKey: 'Wrench', color: '#4B5563', bgColor: '#F3F4F6', label: 'Repairs & Services' },
  General: { iconKey: 'Receipt', color: '#475569', bgColor: '#E2E8F0', label: 'General' },
  Uncategorized: { iconKey: 'Tag', color: '#64748B', bgColor: '#F1F5F9', label: 'Uncategorized' },
};

export const SUBCATEGORY_ICON_KEYS: Record<string, string> = {
  Coffee: 'Coffee',
  Drinks: 'Beer',
  Food_Dining: 'Utensils',
  Food_Other: 'Utensils',
  Groceries_Quick: 'ShoppingCart',
  Groceries_Produce: 'ShoppingCart',
  Groceries_Supermarket: 'ShoppingCart',
  Groceries_Other: 'ShoppingCart',
  Transport_Metro: 'TramFront',
  Transport_Train: 'TrainFront',
  Fuel: 'Fuel',
  Transport_Taxi: 'Car',
  Transport_Bus: 'Bus',
  Transport_Parking: 'Tag',
  Transport_Other: 'Car',
  Travel_Accommodation: 'BedDouble',
  Travel_Flight: 'Plane',
  Travel_Activities: 'Compass',
  Travel_Other: 'Luggage',
  Subscriptions: 'Tv',
  Gaming: 'Gamepad2',
  Entertainment_Movies: 'Film',
  Entertainment_Other: 'Film',
  Utilities_Electricity: 'Zap',
  Utilities_Internet: 'Wifi',
  Utilities_Mobile: 'Smartphone',
  Utilities_WaterGas: 'Droplets',
  Utilities_Other: 'Zap',
  Rent_Rent: 'Home',
  Rent_Maintenance: 'Home',
  Rent_Other: 'Home',
  Health_Medical: 'Stethoscope',
  Fitness: 'Dumbbell',
  PersonalCare: 'Sparkles',
  Health_Other: 'Heart',
  Shopping_Apparel: 'Shirt',
  Shopping_Home: 'ShoppingBag',
  Shopping_Online: 'ShoppingBag',
  Shopping_Other: 'ShoppingBag',
  Tech_Devices: 'Laptop',
  Tech_Software: 'Laptop',
  Tech_Other: 'Laptop',
  Education_Tuition: 'GraduationCap',
  Education_Books: 'BookOpen',
  Education_Other: 'GraduationCap',
  Acc_Hotel: 'BedDouble',
  Acc_Resort: 'BedDouble',
  Acc_Hostel: 'BedDouble',
  Acc_Homestay: 'Home',
  Acc_Airbnb: 'Home',
  Food_Restaurant: 'Utensils',
  Food_Delivery: 'Utensils',
  Food_Snacks: 'Coffee',
  Food_Groceries: 'ShoppingCart',
  Act_Sightseeing: 'Compass',
  Act_Adventure: 'Compass',
  Act_Museums: 'GraduationCap',
  Act_Events: 'Ticket',
  Utilities_Water: 'Droplets',
  Utilities_Gas: 'Zap',
};

const METRO_SUBWAY_RE = /\b(metro|subway|tram|underground|tube|mrt|lrt|dmrc|bart|monorail)\b|地铁|電車/i;
const TRAIN_RAIL_RE = /\b(train|trains|rail|railway|irctc|shinkansen|vande\s+bharat|rajdhani|amtrak|eurostar|express|tren|kereta|قطار)\b|高铁|新幹線/i;
const BUS_RE = /\b(bus|buses|redbus|bmtc|ksrtc|greyhound|coach|autobus|onibus)\b|公交车|バス|حافلة/i;

export function resolveTransportIconKey(description: string = '', tags?: string[]): string {
  const combined = [description, ...(tags || [])].join(' ').trim();
  if (!combined) return 'Car';
  if (METRO_SUBWAY_RE.test(combined)) return 'TramFront';
  if (TRAIN_RAIL_RE.test(combined)) return 'TrainFront';
  if (BUS_RE.test(combined)) return 'Bus';
  return 'Car';
}

export function resolveCategoryIconMeta(params: {
  category?: string;
  description?: string;
  tags?: string[];
  iconKey?: string;
  color?: string;
  bgColor?: string;
}): {
  category: string;
  iconKey: string;
  color: string;
  bgColor: string;
  label: string;
} {
  const { category, description = '', tags, iconKey, color, bgColor } = params;
  const extracted = tags && tags.length > 0 ? extractExpenseCategoryMeta({ tags }) : {};
  const customMeta = extracted.customMeta;
  const resolvedTagCat = extracted.explicitSubcategoryId || extracted.explicitCategoryId;

  const cat = category || resolvedTagCat || detectCategory(description, tags);

  const subDef = SUBCATEGORY_DEFINITIONS.find((s) => s.id === cat);
  const canonicalSub = getCanonicalSubcategoryEntry(cat);
  const canonicalCat = getCanonicalCategoryEntry(cat);
  const mainCfg = MAIN_CATEGORIES_CONFIG[cat as keyof typeof MAIN_CATEGORIES_CONFIG];

  const baseConfig =
    CATEGORY_ICON_KEYS[cat] ||
    (canonicalSub
      ? {
          color: canonicalSub.color,
          bgColor: canonicalSub.bgColor,
          iconKey: SUBCATEGORY_ICON_KEYS[cat] || canonicalSub.iconKey || 'Receipt',
          label: canonicalSub.label,
        }
      : undefined) ||
    (canonicalCat
      ? {
          color: canonicalCat.color,
          bgColor: canonicalCat.bgColor,
          iconKey: canonicalCat.iconKey || 'Receipt',
          label: canonicalCat.label,
        }
      : undefined) ||
    (subDef
      ? {
          color: subDef.color,
          bgColor: subDef.bgColor,
          iconKey: SUBCATEGORY_ICON_KEYS[cat] || 'Receipt',
          label: subDef.label,
        }
      : undefined) ||
    (mainCfg
      ? { color: mainCfg.color, bgColor: mainCfg.bgColor, iconKey: 'Receipt', label: mainCfg.label }
      : undefined) ||
    (customMeta
      ? {
          color: customMeta.color || '#0891B2',
          bgColor: '#E0F2FE',
          iconKey: customMeta.iconKey || 'Tag',
          label: customMeta.label,
        }
      : undefined) ||
    CATEGORY_ICON_KEYS.General;

  const finalColor = color || baseConfig.color;
  const finalBgColor = bgColor || (color ? `${color}1A` : baseConfig.bgColor);

  const explicitSubKey = SUBCATEGORY_ICON_KEYS[cat];
  const transportKey =
    cat === 'Transport' && (!iconKey || iconKey === 'Car')
      ? resolveTransportIconKey(description, tags)
      : undefined;

  const finalIconKey =
    explicitSubKey ||
    transportKey ||
    iconKey ||
    baseConfig.iconKey;

  return {
    category: cat,
    iconKey: finalIconKey,
    color: finalColor,
    bgColor: finalBgColor,
    label: baseConfig.label,
  };
}
