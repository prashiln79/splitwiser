import assert from 'assert';
import {
  buildHierarchicalCategoryBreakdown,
  detectCategory,
  getMainCategoryForLegacy,
  resolveExpenseCategoryHierarchy,
  VALID_CATEGORIES,
} from '../src/services/categoryDetector';
import {
  aggregateMonthlyStats,
  filterExpensesByScopeAndMonth,
  isolateByCurrency,
  ScopedExpense,
} from '../src/utils/statisticsAnalytics';
import { Expense } from '../src/types';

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

const makeExpense = (
  id: string,
  description: string,
  amount: number,
  overrides: Partial<Expense & { category?: string; subcategory?: string; isPersonal?: boolean }> = {}
): Expense & { category?: string; subcategory?: string; isPersonal?: boolean } => ({
  id,
  groupId: 'g1',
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
  createdAt: new Date('2026-11-10T10:00:00Z'),
  updatedAt: new Date('2026-11-10T10:00:00Z'),
  ...overrides,
});

console.log('\n─── HIERARCHICAL CATEGORY BREAKDOWN TESTS ───────────────────────────');

test('1. Preserves all 23 canonical legacy category IDs in mapping & detector', () => {
  assert.strictEqual(VALID_CATEGORIES.length, 23);
  for (const cat of VALID_CATEGORIES) {
    assert.ok(getMainCategoryForLegacy(cat), `Every legacy ID "${cat}" maps to a main category`);
  }
  assert.strictEqual(detectCategory('Petrol pump refuel'), 'Fuel');
  assert.strictEqual(detectCategory('Starbucks iced latte'), 'Coffee');
});

test('2. Prompt Example 1 — Travel ₹6,400 reconciles into Accommodation, Flight & Other travel', () => {
  const expenses = [
    makeExpense('tr1', 'Goa Hotel Booking', 4000),
    makeExpense('tr2', 'IndiGo Flight Ticket', 1600),
    makeExpense('tr3', 'Weekend Souvenirs', 800, { tags: ['Travel'] }),
  ];

  const summary = buildHierarchicalCategoryBreakdown(expenses, { userId: 'u1', currency: 'INR' });
  assert.strictEqual(summary.totalSpending, 6400);
  assert.strictEqual(summary.categories.length, 1);

  const travel = summary.categories[0];
  assert.strictEqual(travel.category, 'Travel');
  assert.strictEqual(travel.totalAmount, 6400);
  assert.strictEqual(travel.count, 3);
  approxEq(travel.percentage, 100);
  assert.strictEqual(travel.hasDefinedSubcategories, true);
  assert.strictEqual(travel.subcategories.length, 3);

  const acc = travel.subcategories.find((s) => s.id === 'Travel_Accommodation');
  const flight = travel.subcategories.find((s) => s.id === 'Travel_Flight');
  const other = travel.subcategories.find((s) => s.id === 'Travel_Other');
  assert.strictEqual(acc?.totalAmount, 4000);
  assert.strictEqual(flight?.totalAmount, 1600);
  assert.strictEqual(other?.totalAmount, 800);
  approxEq(acc!.percentageOfParent, 62.5);
  approxEq(flight!.percentageOfParent, 25);
  approxEq(other!.percentageOfParent, 12.5);

  const subSum = travel.subcategories.reduce((s, x) => s + x.totalAmount, 0);
  assert.strictEqual(subSum + travel.directAmount, travel.totalAmount);
});

test('3. Prompt Example 2 — Transport ₹5,200 groups Train, Metro, Fuel & Taxi cleanly', () => {
  const expenses = [
    makeExpense('tp1', 'IRCTC Railway Express', 2000),
    makeExpense('tp2', 'DMRC Metro Recharge', 1200),
    makeExpense('tp3', 'Indian Oil Petrol', 1500),
    makeExpense('tp4', 'Uber Cab to Office', 500),
  ];

  const summary = buildHierarchicalCategoryBreakdown(expenses, { userId: 'u1', currency: 'INR' });
  assert.strictEqual(summary.totalSpending, 5200);
  assert.strictEqual(summary.categories.length, 1);

  const transport = summary.categories[0];
  assert.strictEqual(transport.category, 'Transport');
  assert.strictEqual(transport.totalAmount, 5200);
  assert.strictEqual(transport.subcategories.length, 4);
  assert.strictEqual(transport.subcategories.find((s) => s.id === 'Transport_Train')?.totalAmount, 2000);
  assert.strictEqual(transport.subcategories.find((s) => s.id === 'Fuel')?.totalAmount, 1500);
  assert.strictEqual(transport.subcategories.find((s) => s.id === 'Transport_Metro')?.totalAmount, 1200);
  assert.strictEqual(transport.subcategories.find((s) => s.id === 'Transport_Taxi')?.totalAmount, 500);

  const pctSum = transport.subcategories.reduce((s, x) => s + x.percentageOfParent, 0);
  approxEq(pctSum, 100, 0.05);
});

test('4. Categories without subcategories expose clear empty state & direct expenses', () => {
  const expenses = [
    makeExpense('p1', 'Birthday Party Cake', 1500, { tags: ['Party'] }),
    makeExpense('g1', 'Anniversary Gift Bouquet', 1000, { tags: ['Gift'] }),
  ];
  const summary = buildHierarchicalCategoryBreakdown(expenses, { userId: 'u1', currency: 'INR' });
  assert.strictEqual(summary.totalSpending, 2500);
  assert.strictEqual(summary.categories.length, 2);

  for (const main of summary.categories) {
    assert.strictEqual(main.hasDefinedSubcategories, false);
    assert.strictEqual(main.subcategories.length, 0);
    assert.strictEqual(main.directAmount, main.totalAmount);
    assert.strictEqual(main.expenses.length, 1);
  }
});

test('5. Unassigned expenses appear under Uncategorized; explicit General stays under General', () => {
  const blankUntagged = makeExpense('u_blank', '', 350, { tags: [] });
  const prefilledUncat = makeExpense('u_prefill', '   ', 150, { tags: [], category: 'General' });
  const explicitGeneral = makeExpense('g_explicit', 'Random item', 500, { tags: ['General'] });

  assert.strictEqual(resolveExpenseCategoryHierarchy(blankUntagged).mainCategory, 'Uncategorized');
  assert.strictEqual(resolveExpenseCategoryHierarchy(prefilledUncat).mainCategory, 'Uncategorized');
  assert.strictEqual(resolveExpenseCategoryHierarchy(explicitGeneral).mainCategory, 'General');

  const summary = buildHierarchicalCategoryBreakdown([blankUntagged, prefilledUncat, explicitGeneral], {
    currency: 'INR',
  });
  assert.strictEqual(summary.totalSpending, 1000);
  assert.strictEqual(summary.categories.find((c) => c.category === 'Uncategorized')?.totalAmount, 500);
  assert.strictEqual(summary.categories.find((c) => c.category === 'General')?.totalAmount, 500);
});

test('6. Currency isolation, deleted exclusion & no double-counting in aggregation', () => {
  const mixed = [
    makeExpense('m_inr1', 'Airbnb Villa', 4000, { currency: 'INR' }),
    makeExpense('m_inr2', 'Coffee latte', 500, { currency: 'INR' }),
    makeExpense('m_usd1', 'Airbnb NYC', 200, { currency: 'USD' }),
    makeExpense('m_del', 'Cancelled Flight', 9000, { currency: 'INR', isDeleted: true }),
  ];

  const inr = buildHierarchicalCategoryBreakdown(mixed, { currency: 'INR' });
  assert.strictEqual(inr.totalSpending, 4500);
  assert.strictEqual(inr.categories.find((c) => c.category === 'Travel')?.totalAmount, 4000);
  assert.strictEqual(inr.categories.find((c) => c.category === 'Food')?.totalAmount, 500);

  const usd = buildHierarchicalCategoryBreakdown(mixed, { currency: 'USD' });
  assert.strictEqual(usd.totalSpending, 200);
  assert.strictEqual(usd.categories.length, 1);
  assert.strictEqual(usd.categories[0].totalAmount, 200);
});

test('7. KWD 3-decimal minor-unit precision & parent-subcategory reconciliation on edit', () => {
  const kwdInitial = [
    makeExpense('k1', 'Hotel Stay', 3.334, { currency: 'KWD' }),
    makeExpense('k2', 'Flight Ticket', 3.333, { currency: 'KWD' }),
    makeExpense('k3', 'Local Trip', 3.333, { currency: 'KWD', tags: ['Travel'] }),
  ];

  const before = buildHierarchicalCategoryBreakdown(kwdInitial, { currency: 'KWD' });
  approxEq(before.totalSpending, 10.0, 0.0001);
  approxEq(before.categories[0].totalAmount, 10.0, 0.0001);

  // Edit k3 from Other travel to explicit subcategory Travel_Flight
  const kwdEdited = [
    kwdInitial[0],
    kwdInitial[1],
    { ...kwdInitial[2], tags: ['Travel', 'subcategory:Travel_Flight'] },
  ];
  const after = buildHierarchicalCategoryBreakdown(kwdEdited, { currency: 'KWD' });
  approxEq(after.categories[0].totalAmount, 10.0, 0.0001);
  approxEq(
    after.categories[0].subcategories.find((s) => s.id === 'Travel_Flight')!.totalAmount,
    6.666,
    0.0001
  );
  assert.strictEqual(after.categories[0].subcategories.find((s) => s.id === 'Travel_Other'), undefined);
});

test('8. Statistics pipeline integrates scope filtering, currency isolation & hierarchicalCategories', () => {
  const nov = new Date('2026-11-15T12:00:00Z');
  const rows: ScopedExpense[] = [
    { ...makeExpense('s1', 'IndiGo Flight', 2400), category: 'Travel', isPersonal: false },
    { ...makeExpense('s2', 'Metro Card', 300), category: 'Transport', isPersonal: true },
    { ...makeExpense('s3', 'Airbnb Hotel USD', 120, { currency: 'USD' }), category: 'Travel', isPersonal: false },
  ];

  const sharedInr = isolateByCurrency(filterExpensesByScopeAndMonth(rows, nov, 'shared'), 'INR');
  const stats = aggregateMonthlyStats(sharedInr, 'u1');
  assert.strictEqual(stats.totalSpending, 2400);
  assert.strictEqual(stats.hierarchicalCategories.length, 1);
  assert.strictEqual(stats.hierarchicalCategories[0].category, 'Travel');
  assert.strictEqual(stats.hierarchicalCategories[0].subcategories[0].id, 'Travel_Flight');
  assert.strictEqual(stats.hierarchicalCategories[0].subcategories[0].totalAmount, 2400);
});

console.log(`\n═══════════════════════════════════════════════════════════`);
console.log(`  CATEGORY HIERARCHY TESTS: ${passed}/${passed + failed} PASSED (${failed} FAILED)`);
console.log(`═══════════════════════════════════════════════════════════\n`);
if (failed > 0) process.exit(1);
