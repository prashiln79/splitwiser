import React from 'react';
import { View, StyleSheet } from 'react-native';
import {
  Utensils,
  Car,
  TrainFront,
  TramFront,
  Bus,
  ShoppingCart,
  Film,
  ShoppingBag,
  Zap,
  Receipt,
  Coffee,
  Plane,
  Home,
  Heart,
  Gift,
  Beer,
  Fuel,
  Dumbbell,
  Tv,
  Gamepad2,
  PawPrint,
  Sparkles,
  GraduationCap,
  Laptop,
  PartyPopper,
  Wrench,
  BedDouble,
  Compass,
  Luggage,
  Wifi,
  Smartphone,
  Droplets,
  Stethoscope,
  Shirt,
  BookOpen,
  Tag,
  Waves,
  Package,
  Armchair,
  Ticket,
  Briefcase,
} from 'lucide-react-native';
import { SUBCATEGORY_DEFINITIONS, MAIN_CATEGORIES_CONFIG } from '../../services/categoryDetector/hierarchy';
import {
  extractExpenseCategoryMeta,
  getCanonicalCategoryEntry,
  getCanonicalSubcategoryEntry,
} from '../../services/categoryDetector/groupTemplates';

export type ExpenseCategory =
  | 'Food'
  | 'Coffee'
  | 'Drinks'
  | 'Transport'
  | 'Fuel'
  | 'Travel'
  | 'Groceries'
  | 'Shopping'
  | 'Entertainment'
  | 'Subscriptions'
  | 'Gaming'
  | 'Utilities'
  | 'Rent'
  | 'Health'
  | 'Fitness'
  | 'PersonalCare'
  | 'Education'
  | 'Pets'
  | 'Tech'
  | 'Party'
  | 'Gift'
  | 'Services'
  | 'General';

interface CategoryConfig {
  icon: React.ComponentType<{ size: number; color: string; strokeWidth?: number }>;
  color: string;
  bgColor: string;
  label: string;
}

export const CATEGORIES_CONFIG: Record<string, CategoryConfig> = {
  Food: {
    icon: Utensils,
    color: '#EA580C', // Orange
    bgColor: '#FFEDD5',
    label: 'Food & Dining',
  },
  Coffee: {
    icon: Coffee,
    color: '#92400E', // Amber brown
    bgColor: '#FEF3C7',
    label: 'Coffee & Snacks',
  },
  Drinks: {
    icon: Beer,
    color: '#D97706', // Amber gold
    bgColor: '#FEF3C7',
    label: 'Drinks & Nightlife',
  },
  Transport: {
    icon: Car,
    color: '#0284C7', // Sky
    bgColor: '#E0F2FE',
    label: 'Transport & Cab',
  },
  Fuel: {
    icon: Fuel,
    color: '#E11D48', // Crimson rose
    bgColor: '#FFE4E6',
    label: 'Fuel & Gas',
  },
  Travel: {
    icon: Plane,
    color: '#0891B2', // Cyan
    bgColor: '#CFFAFE',
    label: 'Travel & Trips',
  },
  Groceries: {
    icon: ShoppingCart,
    color: '#059669', // Emerald
    bgColor: '#D1FAE5',
    label: 'Groceries & Mart',
  },
  Shopping: {
    icon: ShoppingBag,
    color: '#DB2777', // Pink
    bgColor: '#FCE7F3',
    label: 'Shopping',
  },
  Entertainment: {
    icon: Film,
    color: '#7C3AED', // Violet
    bgColor: '#EDE9FE',
    label: 'Entertainment',
  },
  Subscriptions: {
    icon: Tv,
    color: '#6366F1', // Indigo
    bgColor: '#EEF2FF',
    label: 'Subscriptions & OTT',
  },
  Gaming: {
    icon: Gamepad2,
    color: '#8B5CF6', // Purple
    bgColor: '#F5F3FF',
    label: 'Gaming',
  },
  Utilities: {
    icon: Zap,
    color: '#CA8A04', // Yellow
    bgColor: '#FEF9C3',
    label: 'Bills & Utilities',
  },
  Rent: {
    icon: Home,
    color: '#4F46E5', // Indigo
    bgColor: '#E0E7FF',
    label: 'Rent & Housing',
  },
  Health: {
    icon: Heart,
    color: '#DC2626', // Red
    bgColor: '#FEE2E2',
    label: 'Health & Medical',
  },
  Fitness: {
    icon: Dumbbell,
    color: '#16A34A', // Green
    bgColor: '#DCFCE7',
    label: 'Fitness & Sports',
  },
  PersonalCare: {
    icon: Sparkles,
    color: '#BE185D', // Rose Pink
    bgColor: '#FCE7F3',
    label: 'Beauty & Personal Care',
  },
  Education: {
    icon: GraduationCap,
    color: '#2563EB', // Blue
    bgColor: '#DBEAFE',
    label: 'Education & Courses',
  },
  Pets: {
    icon: PawPrint,
    color: '#B45309', // Warm Brown
    bgColor: '#FEF3C7',
    label: 'Pets & Animals',
  },
  Tech: {
    icon: Laptop,
    color: '#0D9488', // Teal
    bgColor: '#CCFBF1',
    label: 'Electronics & Tech',
  },
  Party: {
    icon: PartyPopper,
    color: '#F43F5E', // Rose
    bgColor: '#FFE4E6',
    label: 'Celebrations & Party',
  },
  Gift: {
    icon: Gift,
    color: '#C026D3', // Fuchsia
    bgColor: '#FAE8FF',
    label: 'Gifts & Flowers',
  },
  Services: {
    icon: Wrench,
    color: '#4B5563', // Slate gray
    bgColor: '#F3F4F6',
    label: 'Repairs & Services',
  },
  General: {
    icon: Receipt,
    color: '#475569', // Slate
    bgColor: '#E2E8F0',
    label: 'General',
  },
  Uncategorized: {
    icon: Tag,
    color: '#64748B',
    bgColor: '#F1F5F9',
    label: 'Uncategorized',
  },
};

const SUBCATEGORY_ICONS: Record<string, React.ComponentType<{ size: number; color: string; strokeWidth?: number }>> = {
  Coffee,
  Drinks: Beer,
  Food_Dining: Utensils,
  Food_Other: Utensils,
  Groceries_Quick: ShoppingCart,
  Groceries_Produce: ShoppingCart,
  Groceries_Supermarket: ShoppingCart,
  Groceries_Other: ShoppingCart,
  Transport_Metro: TramFront,
  Transport_Train: TrainFront,
  Fuel,
  Transport_Taxi: Car,
  Transport_Bus: Bus,
  Transport_Parking: Tag,
  Transport_Other: Car,
  Travel_Accommodation: BedDouble,
  Travel_Flight: Plane,
  Travel_Activities: Compass,
  Travel_Other: Luggage,
  Subscriptions: Tv,
  Gaming: Gamepad2,
  Entertainment_Movies: Film,
  Entertainment_Other: Film,
  Utilities_Electricity: Zap,
  Utilities_Internet: Wifi,
  Utilities_Mobile: Smartphone,
  Utilities_WaterGas: Droplets,
  Utilities_Other: Zap,
  Rent_Rent: Home,
  Rent_Maintenance: Home,
  Rent_Other: Home,
  Health_Medical: Stethoscope,
  Fitness: Dumbbell,
  PersonalCare: Sparkles,
  Health_Other: Heart,
  Shopping_Apparel: Shirt,
  Shopping_Home: ShoppingBag,
  Shopping_Online: ShoppingBag,
  Shopping_Other: ShoppingBag,
  Tech_Devices: Laptop,
  Tech_Software: Laptop,
  Tech_Other: Laptop,
  Education_Tuition: GraduationCap,
  Education_Books: BookOpen,
  Education_Other: GraduationCap,
  Acc_Hotel: BedDouble,
  Acc_Resort: BedDouble,
  Acc_Hostel: BedDouble,
  Acc_Homestay: Home,
  Acc_Airbnb: Home,
  Food_Restaurant: Utensils,
  Food_Delivery: Utensils,
  Food_Snacks: Coffee,
  Food_Groceries: ShoppingCart,
  Act_Sightseeing: Compass,
  Act_Adventure: Compass,
  Act_Museums: GraduationCap,
  Act_Events: Ticket,
  Utilities_Water: Droplets,
  Utilities_Gas: Zap,
};

export const ICON_KEY_MAP: Record<string, React.ComponentType<{ size: number; color: string; strokeWidth?: number }>> = {
  Utensils,
  Car,
  TrainFront,
  TramFront,
  Bus,
  ShoppingCart,
  Film,
  ShoppingBag,
  Zap,
  Receipt,
  Coffee,
  Plane,
  Home,
  Heart,
  Gift,
  Beer,
  Fuel,
  Dumbbell,
  Tv,
  Gamepad2,
  PawPrint,
  Sparkles,
  GraduationCap,
  Laptop,
  PartyPopper,
  Wrench,
  BedDouble,
  Compass,
  Luggage,
  Wifi,
  Smartphone,
  Droplets,
  Stethoscope,
  Shirt,
  BookOpen,
  Tag,
  Waves,
  Package,
  Armchair,
  Ticket,
  Briefcase,
};

import {
  detectCategory as detectCategoryEngine,
  detectCategoryDetailed,
} from '../../services/categoryDetector';

export { detectCategoryDetailed };

export function detectCategory(description: string, tags?: string[]): ExpenseCategory {
  return detectCategoryEngine(description, tags);
}

const METRO_SUBWAY_RE = /\b(metro|subway|tram|underground|tube|mrt|lrt|dmrc|monorail)\b|地铁|電車/i;
const TRAIN_RAIL_RE = /\b(train|trains|rail|railway|irctc|shinkansen|express|tren|kereta|قطار)\b|高铁|新幹線/i;
const BUS_RE = /\b(bus|buses|coach|autobus|onibus)\b|公交车|バス|حافلة/i;

export function resolveTransportIcon(
  description: string = '',
  tags?: string[]
): React.ComponentType<{ size: number; color: string; strokeWidth?: number }> {
  const combined = [description, ...(tags || [])].join(' ').trim();
  if (!combined) return Car;
  if (METRO_SUBWAY_RE.test(combined)) return TramFront;
  if (TRAIN_RAIL_RE.test(combined)) return TrainFront;
  if (BUS_RE.test(combined)) return Bus;
  return Car;
}

interface CategoryIconProps {
  category?: string;
  description?: string;
  tags?: string[];
  iconKey?: string;
  color?: string;
  bgColor?: string;
  size?: number;
}

export const CategoryIcon: React.FC<CategoryIconProps> = React.memo(({
  category,
  description = '',
  tags,
  iconKey,
  color,
  bgColor,
  size = 40,
}) => {
  const extracted = tags && tags.length > 0 ? extractExpenseCategoryMeta({ tags }) : {};
  const customMeta = extracted.customMeta;
  const resolvedTagCat = extracted.explicitSubcategoryId || extracted.explicitCategoryId;

  const cat =
    category ||
    resolvedTagCat ||
    detectCategory(description, tags);

  const subDef = SUBCATEGORY_DEFINITIONS.find((s) => s.id === cat);
  const canonicalSub = getCanonicalSubcategoryEntry(cat);
  const canonicalCat = getCanonicalCategoryEntry(cat);
  const mainCfg = MAIN_CATEGORIES_CONFIG[cat as keyof typeof MAIN_CATEGORIES_CONFIG];

  const baseConfig =
    CATEGORIES_CONFIG[cat] ||
    (canonicalSub
      ? {
          color: canonicalSub.color,
          bgColor: canonicalSub.bgColor,
          icon: ICON_KEY_MAP[canonicalSub.iconKey] || SUBCATEGORY_ICONS[cat] || Receipt,
          label: canonicalSub.label,
        }
      : undefined) ||
    (canonicalCat
      ? {
          color: canonicalCat.color,
          bgColor: canonicalCat.bgColor,
          icon: ICON_KEY_MAP[canonicalCat.iconKey] || Receipt,
          label: canonicalCat.label,
        }
      : undefined) ||
    (subDef
      ? { color: subDef.color, bgColor: subDef.bgColor, icon: SUBCATEGORY_ICONS[cat] || Receipt, label: subDef.label }
      : undefined) ||
    (mainCfg ? { color: mainCfg.color, bgColor: mainCfg.bgColor, icon: Receipt, label: mainCfg.label } : undefined) ||
    (customMeta
      ? {
          color: customMeta.color || '#0891B2',
          bgColor: '#E0F2FE',
          icon: ICON_KEY_MAP[customMeta.iconKey] || Tag,
          label: customMeta.label,
        }
      : undefined) ||
    CATEGORIES_CONFIG.General;

  const finalColor = color || baseConfig.color;
  const finalBgColor = bgColor || (color ? `${color}1A` : baseConfig.bgColor);
  const IconComp =
    (iconKey ? ICON_KEY_MAP[iconKey] : undefined) ||
    SUBCATEGORY_ICONS[cat] ||
    (cat === 'Transport' ? resolveTransportIcon(description, tags) : baseConfig.icon);
  const iconSize = Math.round(size * 0.52);

  return (
    <View
      style={[
        styles.container,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: finalBgColor,
        },
      ]}
    >
      <IconComp size={iconSize} color={finalColor} strokeWidth={2.2} />
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});

