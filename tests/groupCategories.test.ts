import assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import {
  addCustomCategoryToProfile,
  archiveCategoryInProfile,
  buildDefaultCategoryProfileForGroupType,
  buildGroupCategoryBreakdown,
  deleteCustomCategoryFromProfile,
  detectGroupCategory,
  encodeExpenseCategoryTags,
  extractExpenseCategoryMeta,
  getGroupCategoryTemplate,
  getGroupPickerCategories,
  isCustomCategoryId,
  mapExpenseCategoryBetweenGroups,
  mergeInitialCategorySettings,
  reorderCategoriesInProfile,
  resolveEffectiveGroupCategoryProfile,
  resolveGroupExpenseCategory,
  switchGroupTemplateType,
  toggleCategoryInProfile,
  updateCustomCategoryInProfile,
} from '../src/services/categoryDetector/groupTemplates';
import {
  aggregateMonthlyStats,
  filterExpensesByScopeAndMonth,
  isolateByCurrency,
  ScopedExpense,
} from '../src/utils/statisticsAnalytics';
import { detectCategory } from '../src/services/categoryDetector';
import { Expense, Group, GroupType } from '../src/types';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✅ [PASS] ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`  ❌ [FAIL] ${name}`);
    console.error(`     ${err?.message || err}`);
  }
}

function approxEq(a: number, b: number, eps = 0.001, msg = '') {
  if (Math.abs(a - b) > eps) {
    throw new Error(`${msg ? `${msg}: ` : ''}${a} !== ${b}`);
  }
}

function makeGroup(
  id: string,
  name: string,
  type: GroupType,
  overrides: Partial<Group> = {}
): Group {
  return {
    id,
    name,
    type,
    currency: 'INR',
    joinCode: 'JOIN99',
    createdBy: 'u1',
    createdAt: new Date('2026-11-01T10:00:00Z'),
    memberIds: ['u1', 'u2', 'u3', 'u4'],
    settings: mergeInitialCategorySettings(undefined, type),
    ...overrides,
  };
}

function makeExpense(
  id: string,
  groupId: string,
  description: string,
  amount: number,
  overrides: Partial<Expense> = {}
): Expense {
  return {
    id,
    groupId,
    createdBy: 'u1',
    paidBy: 'u1',
    description,
    amount,
    currency: 'INR',
    splitType: 'equal',
    splits: [
      { userId: 'u1', amount: amount / 2, type: 'equal' },
      { userId: 'u2', amount: amount / 2, type: 'equal' },
    ],
    tags: [],
    createdAt: new Date('2026-11-15T12:00:00Z'),
    updatedAt: new Date('2026-11-15T12:00:00Z'),
    ...overrides,
  };
}

console.log('\n─── GROUP-SPECIFIC CATEGORY TEMPLATES & CONTEXT BREAKDOWN TESTS ───────');

test('1. Travel (trip) group loads travel template & subcategories cleanly', () => {
  const tripTemplate = getGroupCategoryTemplate('trip');
  const catIds = tripTemplate.categories.map((c) => c.categoryId);
  assert.deepStrictEqual(catIds, [
    'Accommodation',
    'Transport',
    'Food',
    'Activities',
    'Shopping',
    'General',
  ]);

  const acc = tripTemplate.categories.find((c) => c.categoryId === 'Accommodation')!;
  assert.deepStrictEqual(
    acc.subcategories.map((s) => s.label),
    ['Hotel', 'Resort', 'Hostel', 'Homestay', 'Airbnb / Vacation Rental']
  );

  const tp = tripTemplate.categories.find((c) => c.categoryId === 'Transport')!;
  assert.deepStrictEqual(
    tp.subcategories.map((s) => s.label),
    ['Train', 'Metro', 'Bus', 'Taxi', 'Flight', 'Fuel', 'Parking']
  );

  const food = tripTemplate.categories.find((c) => c.categoryId === 'Food')!;
  assert.strictEqual(food.displayName, 'Food & Dining');
  assert.deepStrictEqual(
    food.subcategories.map((s) => s.label),
    ['Restaurant', 'Cafe', 'Food Delivery', 'Snacks', 'Groceries']
  );

  const act = tripTemplate.categories.find((c) => c.categoryId === 'Activities')!;
  assert.strictEqual(act.displayName, 'Activities & Tickets');
  assert.deepStrictEqual(
    act.subcategories.map((s) => s.label),
    ['Sightseeing', 'Adventure', 'Museums', 'Events']
  );

  const tripGroup = makeGroup('g_trip', 'Goa Trip', 'trip');
  const detected = detectGroupCategory('IndiGo Flight Booking', tripGroup);
  assert.strictEqual(detected.categoryId, 'Transport');
  assert.strictEqual(detected.subcategoryId, 'Travel_Flight');
});

test('2. Home (home) group loads household categories & utility subcategories', () => {
  const homeTemplate = getGroupCategoryTemplate('home');
  assert.deepStrictEqual(
    homeTemplate.categories.map((c) => c.displayName),
    [
      'Rent & Housing',
      'Bills & Utilities',
      'Groceries',
      'Household Supplies',
      'Cleaning & Maintenance',
      'Furniture & Appliances',
      'Shared Meals',
      'Other',
    ]
  );

  const utils = homeTemplate.categories.find((c) => c.categoryId === 'Utilities')!;
  assert.deepStrictEqual(
    utils.subcategories.map((s) => s.label),
    ['Electricity', 'Water', 'Gas', 'Internet', 'Mobile']
  );

  const homeGroup = makeGroup('g_home', 'Flat 402', 'home');
  const picker = getGroupPickerCategories(homeGroup);
  assert.ok(picker.primaryCategories.some((c) => c.id === 'Rent'));
  assert.ok(picker.primaryCategories.some((c) => c.id === 'Household'));
  assert.ok(!picker.primaryCategories.some((c) => c.id === 'Accommodation'));
});

test('3. Couple, Family, Friends & Other group templates load distinct defaults', () => {
  const coupleGroup = makeGroup('g_couple', 'Us', 'couple');
  const couplePicker = getGroupPickerCategories(coupleGroup);
  assert.deepStrictEqual(
    couplePicker.primaryCategories.map((c) => c.label),
    [
      'Groceries',
      'Dining & Dates',
      'Home & Bills',
      'Transport',
      'Travel',
      'Entertainment',
      'Shopping',
      'Gifts',
      'Health & Personal Care',
      'Other',
    ]
  );

  const familyTemplate = getGroupCategoryTemplate('family');
  assert.ok(familyTemplate.categories.some((c) => c.displayName === 'Kids & Education'));
  assert.ok(familyTemplate.categories.some((c) => c.displayName === 'Family Activities'));

  const friendsTemplate = getGroupCategoryTemplate('friends');
  assert.ok(friendsTemplate.categories.some((c) => c.displayName === 'Food & Drinks'));
  assert.ok(friendsTemplate.categories.some((c) => c.displayName === 'Outings & Activities'));

  const otherTemplate = getGroupCategoryTemplate('other');
  assert.ok(otherTemplate.categories.length >= 12);
});

test('4. Work / Team (office) group verifies work categories', () => {
  const workGroup = makeGroup('g_work', 'Engineering Team', 'office');
  const workPicker = getGroupPickerCategories(workGroup);
  assert.deepStrictEqual(
    workPicker.primaryCategories.map((c) => c.label),
    [
      'Meals',
      'Travel & Accommodation',
      'Transport',
      'Office Supplies',
      'Team Events',
      'Software & Services',
      'Other',
    ]
  );

  const detectedSaas = detectGroupCategory('Figma annual software seat', workGroup);
  assert.strictEqual(detectedSaas.categoryId, 'SoftwareServices');
});

test('5. Two travel groups store independent custom categories cleanly', () => {
  let goaGroup = makeGroup('g_goa', 'Goa Trip', 'trip');
  let manaliGroup = makeGroup('g_manali', 'Manali Trip', 'trip');

  const goaAdded = addCustomCategoryToProfile(goaGroup.settings?.categoryProfile, goaGroup.id, 'trip', {
    label: 'Water Sports',
    iconKey: 'Waves',
    color: '#0891B2',
  });
  goaGroup = { ...goaGroup, settings: { ...goaGroup.settings, categoryProfile: goaAdded.profile } };

  const manaliAdded = addCustomCategoryToProfile(manaliGroup.settings?.categoryProfile, manaliGroup.id, 'trip', {
    label: 'Ski Pass',
    iconKey: 'Compass',
    color: '#4F46E5',
  });
  manaliGroup = { ...manaliGroup, settings: { ...manaliGroup.settings, categoryProfile: manaliAdded.profile } };

  assert.ok(isCustomCategoryId(goaAdded.customCategory.id));
  assert.ok(isCustomCategoryId(manaliAdded.customCategory.id));
  assert.notStrictEqual(goaAdded.customCategory.id, manaliAdded.customCategory.id);

  const goaPicker = getGroupPickerCategories(goaGroup);
  const manaliPicker = getGroupPickerCategories(manaliGroup);
  assert.ok(goaPicker.primaryCategories.some((c) => c.label === 'Water Sports'));
  assert.ok(!goaPicker.primaryCategories.some((c) => c.label === 'Ski Pass'));
  assert.ok(manaliPicker.primaryCategories.some((c) => c.label === 'Ski Pass'));
  assert.ok(!manaliPicker.primaryCategories.some((c) => c.label === 'Water Sports'));
});

test('6. Custom category added to one group does not leak to another group', () => {
  const homeBase = makeGroup('g_home_iso', 'Home Base', 'home');
  const officeBase = makeGroup('g_office_iso', 'Office Base', 'office');

  const added = addCustomCategoryToProfile(homeBase.settings?.categoryProfile, homeBase.id, 'home', {
    label: 'Plumbing Repairs',
    iconKey: 'Wrench',
    color: '#4B5563',
  });
  const homeGroup: Group = {
    ...homeBase,
    settings: { ...homeBase.settings, categoryProfile: added.profile },
  };

  assert.ok(resolveEffectiveGroupCategoryProfile(homeGroup).byId.has(added.customCategory.id));
  assert.ok(!resolveEffectiveGroupCategoryProfile(officeBase).byId.has(added.customCategory.id));

  // Verify moving an expense with a custom category strips custom ID unless explicitly mapped
  const plumbingExp = makeExpense('exp_p1', homeGroup.id, 'Sink leak fix', 1200, {
    categoryId: added.customCategory.id,
    tags: encodeExpenseCategoryTags([], {
      categoryId: added.customCategory.id,
      customCategory: added.customCategory,
    }),
  });
  const moved = mapExpenseCategoryBetweenGroups(plumbingExp, homeGroup, officeBase);
  assert.strictEqual(moved.sourceWasCustom, true);
  assert.strictEqual(moved.mappingMode, 'canonical_fallback');
  assert.ok(!isCustomCategoryId(moved.targetCategoryId));
});

test('7. Disabling an existing category preserves all historical transactions & chart visibility', () => {
  let tripGroup = makeGroup('g_trip_dis', 'Leh Trip', 'trip');
  const hotelExp = makeExpense('e_hotel', tripGroup.id, 'Grand Dragon Hotel', 6000, {
    categoryId: 'Accommodation',
    subcategoryId: 'Acc_Hotel',
    tags: encodeExpenseCategoryTags([], {
      categoryId: 'Accommodation',
      subcategoryId: 'Acc_Hotel',
    }),
  });

  // Disable Accommodation
  const nextProfile = toggleCategoryInProfile(
    tripGroup.settings?.categoryProfile,
    'trip',
    'Accommodation',
    false
  );
  tripGroup = { ...tripGroup, settings: { ...tripGroup.settings, categoryProfile: nextProfile } };

  // Disabled from new expense primary picker
  const picker = getGroupPickerCategories(tripGroup, [hotelExp]);
  assert.ok(!picker.primaryCategories.some((c) => c.id === 'Accommodation'));

  // Historical transaction retains Accommodation -> Hotel in chart & resolution
  const resolved = resolveGroupExpenseCategory(hotelExp, tripGroup);
  assert.strictEqual(resolved.categoryId, 'Accommodation');
  assert.strictEqual(resolved.subcategoryId, 'Acc_Hotel');
  assert.strictEqual(resolved.isDisabledInGroup, true);

  const breakdown = buildGroupCategoryBreakdown([hotelExp], { group: tripGroup, currency: 'INR' });
  assert.strictEqual(breakdown.totalSpending, 6000);
  assert.strictEqual(breakdown.categories[0].category, 'Accommodation');
  assert.strictEqual(breakdown.categories[0].isDisabledInGroup, true);
  assert.strictEqual(breakdown.categories[0].subcategories[0].id, 'Acc_Hotel');
});

test('8. Changing group type after adding expenses never reclassifies historical expenses', () => {
  const tripGroup = makeGroup('g_switch', 'Convertible Group', 'trip');
  const exp1 = makeExpense('e_sw1', tripGroup.id, 'Resort Villa Stay', 8000, {
    categoryId: 'Accommodation',
    subcategoryId: 'Acc_Resort',
    tags: encodeExpenseCategoryTags([], {
      categoryId: 'Accommodation',
      subcategoryId: 'Acc_Resort',
    }),
  });
  const exp2 = makeExpense('e_sw2', tripGroup.id, 'Kayaking Adventure', 1500, {
    categoryId: 'Activities',
    subcategoryId: 'Act_Adventure',
    tags: encodeExpenseCategoryTags([], {
      categoryId: 'Activities',
      subcategoryId: 'Act_Adventure',
    }),
  });

  // Switch group type from trip -> home
  const switchedProfile = switchGroupTemplateType(tripGroup.settings?.categoryProfile, 'home', 'apply_template');
  const homeNow: Group = {
    ...tripGroup,
    type: 'home',
    settings: { ...tripGroup.settings, categoryProfile: switchedProfile },
  };

  assert.strictEqual(resolveGroupExpenseCategory(exp1, homeNow).categoryId, 'Accommodation');
  assert.strictEqual(resolveGroupExpenseCategory(exp1, homeNow).subcategoryId, 'Acc_Resort');
  assert.strictEqual(resolveGroupExpenseCategory(exp2, homeNow).categoryId, 'Activities');
  assert.strictEqual(resolveGroupExpenseCategory(exp2, homeNow).subcategoryId, 'Act_Adventure');

  const breakdown = buildGroupCategoryBreakdown([exp1, exp2], { group: homeNow, currency: 'INR' });
  assert.strictEqual(breakdown.totalSpending, 9500);
  assert.strictEqual(breakdown.categories.find((c) => c.category === 'Accommodation')?.totalAmount, 8000);
  assert.strictEqual(breakdown.categories.find((c) => c.category === 'Activities')?.totalAmount, 1500);
});

test('9. Editing historical expenses preserves metadata tags & disabled/archived options safely', () => {
  let tripGroup = makeGroup('g_edit_hist', 'Historical Group', 'trip');
  const archivedRes = addCustomCategoryToProfile(tripGroup.settings?.categoryProfile, tripGroup.id, 'trip', {
    label: 'Ferry Pass',
    iconKey: 'Waves',
    color: '#0891B2',
  });
  const archivedProfile = archiveCategoryInProfile(
    archivedRes.profile,
    'trip',
    archivedRes.customCategory.id,
    true
  );
  tripGroup = { ...tripGroup, settings: { ...tripGroup.settings, categoryProfile: archivedProfile } };

  const oldExp = makeExpense('e_hist1', tripGroup.id, 'Port Blair Ferry', 950, {
    categoryId: archivedRes.customCategory.id,
    tags: encodeExpenseCategoryTags(['note:Deck seats', 'payer:u1:500.00', 'payer:u2:450.00'], {
      categoryId: archivedRes.customCategory.id,
      customCategory: archivedRes.customCategory,
    }),
  });

  // Opening AddExpenseScreen in edit mode surfaces the archived historical category in otherCategories
  const editPicker = getGroupPickerCategories(tripGroup, [oldExp], {
    editingCategoryId: archivedRes.customCategory.id,
  });
  assert.ok(!editPicker.primaryCategories.some((c) => c.id === archivedRes.customCategory.id));
  assert.ok(editPicker.otherCategories.some((c) => c.id === archivedRes.customCategory.id && c.isArchived));

  // Re-encoding tags when saving preserves non-category tags (note, payer)
  const reEncoded = encodeExpenseCategoryTags(oldExp.tags, {
    categoryId: archivedRes.customCategory.id,
    customCategory: archivedRes.customCategory,
  });
  assert.ok(reEncoded.includes('note:Deck seats'));
  assert.ok(reEncoded.includes('payer:u1:500.00'));
  assert.ok(extractExpenseCategoryMeta({ tags: reEncoded }).explicitCategoryId === archivedRes.customCategory.id);
});

test('10 & 11. Subcategory expenses + direct main category expenses reconcile exactly', () => {
  const tripGroup = makeGroup('g_recon', 'Europe Trip', 'trip');
  const eSub1 = makeExpense('r1', tripGroup.id, 'Hotel Ritz', 5000, {
    categoryId: 'Accommodation',
    subcategoryId: 'Acc_Hotel',
    tags: encodeExpenseCategoryTags([], { categoryId: 'Accommodation', subcategoryId: 'Acc_Hotel' }),
  });
  const eSub2 = makeExpense('r2', tripGroup.id, 'Old Town Airbnb', 3000, {
    categoryId: 'Accommodation',
    subcategoryId: 'Acc_Airbnb',
    tags: encodeExpenseCategoryTags([], { categoryId: 'Accommodation', subcategoryId: 'Acc_Airbnb' }),
  });
  const eDirect = makeExpense('r3', tripGroup.id, 'Security Deposit Hold', 2000, {
    categoryId: 'Accommodation',
    subcategoryId: undefined,
    tags: encodeExpenseCategoryTags([], { categoryId: 'Accommodation', subcategoryId: null }),
  });

  const summary = buildGroupCategoryBreakdown([eSub1, eSub2, eDirect], {
    group: tripGroup,
    currency: 'INR',
  });
  assert.strictEqual(summary.totalSpending, 10000);
  assert.strictEqual(summary.categories.length, 1);

  const acc = summary.categories[0];
  assert.strictEqual(acc.category, 'Accommodation');
  assert.strictEqual(acc.totalAmount, 10000);
  assert.strictEqual(acc.directAmount, 2000);
  assert.strictEqual(acc.directCount, 1);
  assert.strictEqual(acc.subcategories.length, 2);

  const subSum = acc.subcategories.reduce((s, sub) => s + sub.totalAmount, 0);
  assert.strictEqual(subSum + acc.directAmount, acc.totalAmount);
  approxEq(acc.subcategories[0].percentageOfParent, 50);
  approxEq(acc.subcategories[1].percentageOfParent, 30);
});

test('12. Uncategorized expenses show cleanly and zero-spend categories stay hidden', () => {
  const tripGroup = makeGroup('g_uncat', 'Short Trip', 'trip');
  const blankExp = makeExpense('u1', tripGroup.id, '', 450, { tags: [] });
  const explicitUncat = makeExpense('u2', tripGroup.id, 'Mystery cash item', 550, {
    categoryId: 'Uncategorized',
    tags: ['uncategorized'],
  });

  const summary = buildGroupCategoryBreakdown([blankExp, explicitUncat], {
    group: tripGroup,
    currency: 'INR',
  });
  assert.strictEqual(summary.totalSpending, 1000);
  assert.strictEqual(summary.categories.length, 1);
  assert.strictEqual(summary.categories[0].category, 'Uncategorized');
  assert.strictEqual(summary.categories[0].totalAmount, 1000);
  assert.strictEqual(summary.categories[0].count, 2);
});

test('13. Category chart counts full expense once across multi-payers & 4-way splits and excludes settlements', () => {
  const friendsGroup = makeGroup('g_mp', 'Weekend Crew', 'friends');
  const dinner = makeExpense('mp_din', friendsGroup.id, 'Group Dinner', 2400, {
    paidBy: '__MULTIPLE__',
    splits: [
      { userId: 'u1', amount: 600, type: 'equal' },
      { userId: 'u2', amount: 600, type: 'equal' },
      { userId: 'u3', amount: 600, type: 'equal' },
      { userId: 'u4', amount: 600, type: 'equal' },
    ],
    categoryId: 'Food',
    subcategoryId: 'Food_Restaurant',
    tags: encodeExpenseCategoryTags(['payer:u1:1400.00', 'payer:u2:1000.00'], {
      categoryId: 'Food',
      subcategoryId: 'Food_Restaurant',
    }),
  });
  const repayment = makeExpense('mp_settle', friendsGroup.id, 'Transfer to u1', 600, {
    tags: ['settlement'],
  });
  const repayTransfer = makeExpense('mp_trf', friendsGroup.id, 'Repayment', 400, {
    tags: ['transfer'],
  });

  const summary = buildGroupCategoryBreakdown([dinner, repayment, repayTransfer], {
    group: friendsGroup,
    userId: 'u1',
    currency: 'INR',
  });
  assert.strictEqual(summary.totalSpending, 2400);
  assert.strictEqual(summary.categories.length, 1);
  assert.strictEqual(summary.categories[0].count, 1);
  assert.strictEqual(summary.categories[0].totalAmount, 2400);
  assert.strictEqual(summary.categories[0].yourShare, 600);
});

test('14. Currency-specific breakdown isolates INR, USD, and 3-decimal KWD accurately', () => {
  const tripGroup = makeGroup('g_fx', 'Middle East Trip', 'trip');
  const kwd1 = makeExpense('k1', tripGroup.id, 'Hotel Stay', 3.334, {
    currency: 'KWD',
    categoryId: 'Accommodation',
    subcategoryId: 'Acc_Hotel',
    tags: encodeExpenseCategoryTags([], { categoryId: 'Accommodation', subcategoryId: 'Acc_Hotel' }),
  });
  const kwd2 = makeExpense('k2', tripGroup.id, 'Airport Taxi', 6.666, {
    currency: 'KWD',
    categoryId: 'Transport',
    subcategoryId: 'Transport_Taxi',
    tags: encodeExpenseCategoryTags([], { categoryId: 'Transport', subcategoryId: 'Transport_Taxi' }),
  });
  const usd1 = makeExpense('u_fx', tripGroup.id, 'Flight Ticket', 450, {
    currency: 'USD',
    categoryId: 'Transport',
    subcategoryId: 'Travel_Flight',
    tags: encodeExpenseCategoryTags([], { categoryId: 'Transport', subcategoryId: 'Travel_Flight' }),
  });

  const kwdSummary = buildGroupCategoryBreakdown([kwd1, kwd2, usd1], {
    group: tripGroup,
    currency: 'KWD',
  });
  approxEq(kwdSummary.totalSpending, 10.0, 0.0001);
  assert.strictEqual(kwdSummary.categories.length, 2);

  const usdSummary = buildGroupCategoryBreakdown([kwd1, kwd2, usd1], {
    group: tripGroup,
    currency: 'USD',
  });
  assert.strictEqual(usdSummary.totalSpending, 450);
  assert.strictEqual(usdSummary.categories.length, 1);
  assert.strictEqual(usdSummary.categories[0].category, 'Transport');
});

test('15. Date-filtered expenses recompute scoped breakdown percentages accurately', () => {
  const homeGroup = makeGroup('g_date', 'Flat', 'home');
  const janExp = makeExpense('d1', homeGroup.id, 'January Rent', 20000, {
    categoryId: 'Rent',
    tags: encodeExpenseCategoryTags([], { categoryId: 'Rent' }),
    createdAt: new Date('2026-01-05T10:00:00Z'),
  });
  const marExp1 = makeExpense('d2', homeGroup.id, 'BESCOM Electricity', 1500, {
    categoryId: 'Utilities',
    subcategoryId: 'Utilities_Electricity',
    tags: encodeExpenseCategoryTags([], { categoryId: 'Utilities', subcategoryId: 'Utilities_Electricity' }),
    createdAt: new Date('2026-03-10T10:00:00Z'),
  });
  const marExp2 = makeExpense('d3', homeGroup.id, 'DMart Groceries', 3500, {
    categoryId: 'Groceries',
    tags: encodeExpenseCategoryTags([], { categoryId: 'Groceries' }),
    createdAt: new Date('2026-03-12T10:00:00Z'),
  });

  const marchOnly = [janExp, marExp1, marExp2].filter(
    (e) => new Date(e.createdAt).getMonth() === 2
  );
  const summary = buildGroupCategoryBreakdown(marchOnly, { group: homeGroup, currency: 'INR' });
  assert.strictEqual(summary.totalSpending, 5000);
  assert.strictEqual(summary.categories[0].category, 'Groceries');
  approxEq(summary.categories[0].percentage, 70);
  approxEq(summary.categories[1].percentage, 30);
});

test('16 & 17. Offline queue, SQLite persistence & multi-device category settings portability', () => {
  // Simulate Device A creating group & custom category offline, serializing GroupSettings JSON
  const groupA = makeGroup('g_sync', 'Multi-Device Group', 'home');
  const added = addCustomCategoryToProfile(groupA.settings?.categoryProfile, groupA.id, 'home', {
    label: 'Laundry Club',
    iconKey: 'Sparkles',
    color: '#7C3AED',
    canonicalReportingGroup: 'Services',
  });
  const reordered = reorderCategoriesInProfile(added.profile, 'home', [
    added.customCategory.id,
    'Rent',
    'Utilities',
  ]);
  const serializedGroupSettings = JSON.stringify({
    ...(groupA.settings || {}),
    categoryProfile: reordered,
  });

  // Device B parses remote group snapshot + expense tags
  const deviceBGroup: Group = {
    ...groupA,
    settings: JSON.parse(serializedGroupSettings),
  };
  const expOnDeviceA = makeExpense('exp_sync1', groupA.id, 'Monthly wash', 750, {
    categoryId: added.customCategory.id,
    tags: encodeExpenseCategoryTags(['note:Pickup'], {
      categoryId: added.customCategory.id,
      customCategory: added.customCategory,
    }),
  });

  // Even before GroupSettings JSON refreshes on Device C, catmeta tag fallback preserves custom category label
  const staleDeviceCGroup = makeGroup('g_sync', 'Multi-Device Group', 'home');
  const resolvedFallback = resolveGroupExpenseCategory(expOnDeviceA, staleDeviceCGroup);
  assert.strictEqual(resolvedFallback.isCustom, true);
  assert.strictEqual(resolvedFallback.categoryId, added.customCategory.id);
  assert.strictEqual(resolvedFallback.label, 'Laundry Club');

  const resolvedSynced = resolveGroupExpenseCategory(expOnDeviceA, deviceBGroup);
  assert.strictEqual(resolvedSynced.label, 'Laundry Club');

  // Static audit of persistence/sync files to ensure categoryId, subcategoryId & UPDATE_GROUP queue exist
  const root = path.resolve(__dirname, '..');
  const syncQueueSrc = fs.readFileSync(path.join(root, 'src/sync/syncQueue.ts'), 'utf8');
  const expRepoSrc = fs.readFileSync(path.join(root, 'src/repositories/expenseRepository.ts'), 'utf8');
  const grpSvcSrc = fs.readFileSync(path.join(root, 'src/services/groups.ts'), 'utf8');
  assert.ok(syncQueueSrc.includes("'UPDATE_GROUP'"), 'syncQueue handles offline UPDATE_GROUP');
  assert.ok(expRepoSrc.includes('category_id'), 'expenseRepository persists category_id');
  assert.ok(expRepoSrc.includes('subcategory_id'), 'expenseRepository persists subcategory_id');
  assert.ok(grpSvcSrc.includes("'UPDATE_GROUP'"), 'updateGroup enqueues UPDATE_GROUP offline');
});

test('18 & 19. Custom category rename, reorder, archive & protected delete preserve history', () => {
  let tripGroup = makeGroup('g_crud', 'Andaman Trip', 'trip');
  const added = addCustomCategoryToProfile(tripGroup.settings?.categoryProfile, tripGroup.id, 'trip', {
    label: 'Water Sports',
    iconKey: 'Waves',
    color: '#0891B2',
  });
  const emptyExtra = addCustomCategoryToProfile(added.profile, tripGroup.id, 'trip', {
    label: 'Unused Custom',
    iconKey: 'Tag',
    color: '#4B5563',
  });

  // Edit custom category name (ID must stay invariant!)
  const renamedProfile = updateCustomCategoryInProfile(emptyExtra.profile, 'trip', added.customCategory.id, {
    label: 'Scuba & Water Sports',
  });

  // Delete unused custom category -> physically deleted
  const deletedUnused = deleteCustomCategoryFromProfile(renamedProfile, 'trip', emptyExtra.customCategory.id, false);
  assert.strictEqual(deletedUnused.action, 'deleted');
  assert.ok(!deletedUnused.profile.customCategories?.some((c) => c.id === emptyExtra.customCategory.id));

  // Delete used custom category -> auto-archived cleanly to preserve history
  const exp = makeExpense('exp_scuba', tripGroup.id, 'Havelock Dive', 3500, {
    categoryId: added.customCategory.id,
    tags: encodeExpenseCategoryTags([], {
      categoryId: added.customCategory.id,
      customCategory: added.customCategory,
    }),
  });
  const protectedDel = deleteCustomCategoryFromProfile(deletedUnused.profile, 'trip', added.customCategory.id, true);
  assert.strictEqual(protectedDel.action, 'archived');

  tripGroup = { ...tripGroup, settings: { ...tripGroup.settings, categoryProfile: protectedDel.profile } };

  // Historical transaction resolves with updated name & archived state!
  const breakdown = buildGroupCategoryBreakdown([exp], { group: tripGroup, currency: 'INR' });
  assert.strictEqual(breakdown.categories[0].label, 'Scuba & Water Sports');
  assert.strictEqual(breakdown.categories[0].isArchived, true);
  assert.strictEqual(breakdown.categories[0].totalAmount, 3500);
});

test('20. Global Statistics merges canonical categories across groups but isolates custom categories by ID', () => {
  const novDate = new Date('2026-11-15T12:00:00Z');
  let goaTrip = makeGroup('g_s1', 'Goa Trip', 'trip');
  let baliTrip = makeGroup('g_s2', 'Bali Trip', 'trip');
  const flat = makeGroup('g_s3', 'Home Flat', 'home');

  // Both Goa and Bali add custom categories with the EXACT SAME display name "Water Sports"
  const goaCustom = addCustomCategoryToProfile(goaTrip.settings?.categoryProfile, goaTrip.id, 'trip', {
    label: 'Water Sports',
    iconKey: 'Waves',
    color: '#0891B2',
  });
  goaTrip = { ...goaTrip, settings: { ...goaTrip.settings, categoryProfile: goaCustom.profile } };

  const baliCustom = addCustomCategoryToProfile(baliTrip.settings?.categoryProfile, baliTrip.id, 'trip', {
    label: 'Water Sports',
    iconKey: 'Waves',
    color: '#059669',
  });
  baliTrip = { ...baliTrip, settings: { ...baliTrip.settings, categoryProfile: baliCustom.profile } };

  const rawExpenses: Expense[] = [
    // Shared canonical Transport across Goa & Flat
    makeExpense('st1', goaTrip.id, 'Flight to Goa', 4000, {
      categoryId: 'Transport',
      subcategoryId: 'Travel_Flight',
      tags: encodeExpenseCategoryTags([], { categoryId: 'Transport', subcategoryId: 'Travel_Flight' }),
    }),
    makeExpense('st2', flat.id, 'Groceries', 3000, {
      categoryId: 'Groceries',
      tags: encodeExpenseCategoryTags([], { categoryId: 'Groceries' }),
    }),
    makeExpense('st3', baliTrip.id, 'Scooter ride', 1000, {
      categoryId: 'Transport',
      subcategoryId: 'Fuel',
      tags: encodeExpenseCategoryTags([], { categoryId: 'Transport', subcategoryId: 'Fuel' }),
    }),
    // Distinct custom categories sharing the display name "Water Sports"
    makeExpense('st4', goaTrip.id, 'Parasailing', 2000, {
      categoryId: goaCustom.customCategory.id,
      tags: encodeExpenseCategoryTags([], {
        categoryId: goaCustom.customCategory.id,
        customCategory: goaCustom.customCategory,
      }),
    }),
    makeExpense('st5', baliTrip.id, 'Surfing lesson', 1500, {
      categoryId: baliCustom.customCategory.id,
      tags: encodeExpenseCategoryTags([], {
        categoryId: baliCustom.customCategory.id,
        customCategory: baliCustom.customCategory,
      }),
    }),
    // USD expense excluded from INR total
    makeExpense('st_usd', baliTrip.id, 'Airport lounge USD', 80, {
      currency: 'USD',
      categoryId: 'Food',
      tags: encodeExpenseCategoryTags([], { categoryId: 'Food' }),
    }),
  ];

  const scoped: ScopedExpense[] = rawExpenses.map((e) => ({
    ...e,
    groupName: e.groupId === goaTrip.id ? 'Goa Trip' : e.groupId === baliTrip.id ? 'Bali Trip' : 'Home Flat',
    isPersonal: false,
    category: detectCategory(e.description, e.tags),
  }));

  const groupsById = new Map<string, Group>([
    [goaTrip.id, goaTrip],
    [baliTrip.id, baliTrip],
    [flat.id, flat],
  ]);

  const inrScoped = isolateByCurrency(filterExpensesByScopeAndMonth(scoped, novDate, 'shared'), 'INR');
  const stats = aggregateMonthlyStats(inrScoped, 'u1', { groupsById, fallbackCurrency: 'INR' });

  assert.strictEqual(stats.totalSpending, 11500);
  // Common canonical Transport aggregates Goa Flight (4000) + Bali Fuel (1000) = 5000
  const transportBucket = stats.hierarchicalCategories.find((c) => c.category === 'Transport');
  assert.strictEqual(transportBucket?.totalAmount, 5000);
  assert.strictEqual(transportBucket?.count, 2);

  // Goa Water Sports (2000) and Bali Water Sports (1500) MUST NOT merge!
  const goaWaterBucket = stats.hierarchicalCategories.find((c) => c.category === goaCustom.customCategory.id);
  const baliWaterBucket = stats.hierarchicalCategories.find((c) => c.category === baliCustom.customCategory.id);
  assert.ok(goaWaterBucket, 'Goa custom Water Sports kept distinct by custom ID');
  assert.ok(baliWaterBucket, 'Bali custom Water Sports kept distinct by custom ID');
  assert.strictEqual(goaWaterBucket!.totalAmount, 2000);
  assert.strictEqual(baliWaterBucket!.totalAmount, 1500);
  assert.ok(goaWaterBucket!.label.includes('Goa Trip'));
  assert.ok(baliWaterBucket!.label.includes('Bali Trip'));
});

test('20. AddExpenseScreen category picker exposes Create Category icon tile at end & shares CustomCategoryForm', () => {
  const root = path.resolve(__dirname, '..');
  const addExpSrc = fs.readFileSync(path.join(root, 'src/screens/AddExpenseScreen.tsx'), 'utf8');
  const grpCatModalSrc = fs.readFileSync(
    path.join(root, 'src/components/groupSettings/GroupCategoriesModal.tsx'),
    'utf8'
  );
  const formSrc = fs.readFileSync(
    path.join(root, 'src/components/expense/CustomCategoryForm.tsx'),
    'utf8'
  );

  // Verify circular Create tile appears after primaryCategories inside categoryGrid4Col
  const primaryIdx = addExpSrc.indexOf('groupPickerData.primaryCategories.map');
  const createTileIdx = addExpSrc.indexOf('__create_custom_category__');
  assert.ok(primaryIdx > 0 && createTileIdx > primaryIdx, 'Create icon tile sits at the end of primaryCategories grid');

  assert.ok(addExpSrc.includes('canCreateCategory'), 'Respects group admin_only vs anyone permissions');
  assert.ok(addExpSrc.includes('handleCreateCustomCategory'), 'Persists new custom category & auto-selects it');
  assert.ok(addExpSrc.includes('setManualCategory(customCategory.id)'), 'Auto-selects newly created custom category');
  assert.ok(addExpSrc.includes('updateGroup(groupId, { settings: newSettings })'), 'Persists custom category to group SQLite + sync');

  // Verify shared form reuse without duplicated form code
  assert.ok(addExpSrc.includes('<CustomCategoryForm'), 'AddExpenseScreen renders shared CustomCategoryForm');
  assert.ok(grpCatModalSrc.includes('<CustomCategoryForm'), 'GroupCategoriesModal reuses shared CustomCategoryForm');
  assert.ok(formSrc.includes('CUSTOM_CATEGORY_ICON_OPTIONS') && formSrc.includes('CUSTOM_CATEGORY_COLOR_OPTIONS'));

  // Simulate creating from AddExpenseScreen on a group & immediately resolving picker + expense encoding
  let simGroup = makeGroup('g_add_inline', 'Weekend Cabin', 'trip');
  const { profile, customCategory } = addCustomCategoryToProfile(
    simGroup.settings?.categoryProfile,
    simGroup.id,
    simGroup.type,
    {
      label: 'Firewood & BBQ',
      iconKey: 'Sparkles',
      color: '#EA580C',
      bgColor: '#FFEDD5',
      canonicalReportingGroup: 'General',
      createdBy: 'u1',
    }
  );
  simGroup = { ...simGroup, settings: { ...(simGroup.settings || {}), categoryProfile: profile } };

  const picker = getGroupPickerCategories(simGroup, []);
  const createdOpt = picker.primaryCategories.find((c) => c.id === customCategory.id);
  assert.ok(createdOpt && createdOpt.isCustom && createdOpt.label === 'Firewood & BBQ');
  assert.strictEqual(createdOpt!.iconKey, 'Sparkles');

  const resolved = resolveGroupExpenseCategory(
    makeExpense('exp_inline_1', simGroup.id, 'Wood bundles', 650, {
      categoryId: customCategory.id,
      tags: encodeExpenseCategoryTags([], {
        categoryId: customCategory.id,
        customCategory,
      }),
    }),
    simGroup
  );
  assert.strictEqual(resolved.categoryId, customCategory.id);
  assert.strictEqual(resolved.label, 'Firewood & BBQ');
  assert.strictEqual(resolved.iconKey, 'Sparkles');
});

console.log(`\n═══════════════════════════════════════════════════════════`);
console.log(`  GROUP CATEGORY TEMPLATE TESTS: ${passed}/${passed + failed} PASSED (${failed} FAILED)`);
console.log(`═══════════════════════════════════════════════════════════\n`);
if (failed > 0) process.exit(1);
