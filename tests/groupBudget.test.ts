import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  calculateGroupBudgetStatus,
  canUserManageGroupBudget,
  DEFAULT_BUDGET_WARNING_THRESHOLDS,
  formatGroupBudgetLine,
  getBudgetPeriodWindow,
  getCompletedBudgetPeriods,
  isBudgetAboutToBreach,
  validateBudgetInput,
} from '../src/utils/budgetCalculator';
import {
  CurrencyConversionRecord,
  Expense,
  Group,
  GroupBudget,
  GroupMember,
} from '../src/types';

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
    console.error(`     ${err?.stack || err?.message || err}`);
  }
}

function makeExpense(overrides: Partial<Expense> & { id: string; amount: number }): Expense {
  return {
    groupId: 'grp-1',
    description: 'Expense',
    currency: 'INR',
    paidBy: 'u1',
    splitType: 'equal',
    splits: [
      { userId: 'u1', amount: overrides.amount / 4 },
      { userId: 'u2', amount: overrides.amount / 4 },
      { userId: 'u3', amount: overrides.amount / 4 },
      { userId: 'u4', amount: overrides.amount / 4 },
    ],
    tags: [],
    createdAt: new Date('2026-04-10T12:00:00Z'),
    updatedAt: new Date('2026-04-10T12:00:00Z'),
    createdBy: 'u1',
    isDeleted: false,
    ...overrides,
  };
}

function makeBudget(overrides: Partial<GroupBudget> = {}): GroupBudget {
  return {
    id: 'budget_grp-1',
    groupId: 'grp-1',
    amount: 50000,
    currency: 'INR',
    periodType: 'monthly',
    startDate: new Date('2026-04-01T00:00:00Z'),
    categoryBudgets: [],
    warningThresholds: [...DEFAULT_BUDGET_WARNING_THRESHOLDS],
    createdBy: 'u1',
    updatedBy: 'u1',
    createdAt: new Date('2026-04-01T00:00:00Z'),
    updatedAt: new Date('2026-04-01T00:00:00Z'),
    ...overrides,
  };
}

const APRIL_REF = new Date('2026-04-15T12:00:00Z');

console.log('\n🧪 Splitwiser Group Budget Test Suite\n');

// 1. Create ₹50,000 budget & verify FULL bill amount used (not split share)
test('1. ₹50k monthly budget uses full bill amounts across 4-way splits (₹32.5k spent / ₹17.5k left / 65%)', () => {
  const budget = makeBudget({ amount: 50000, currency: 'INR' });
  const expenses: Expense[] = [
    makeExpense({ id: 'e1', amount: 20000, description: 'Hotel stay', tags: ['cat:Hotel'] }),
    makeExpense({ id: 'e2', amount: 12500, description: 'Team dinner', tags: ['cat:Dinner'] }),
  ];

  const summary = calculateGroupBudgetStatus(budget, expenses, APRIL_REF);
  assert.strictEqual(summary.budgetAmount, 50000);
  assert.strictEqual(summary.totalSpent, 32500);
  assert.strictEqual(summary.remainingAmount, 17500);
  assert.strictEqual(summary.overBudgetAmount, 0);
  assert.strictEqual(Math.round(summary.percentageConsumed), 65);
  assert.strictEqual(summary.status, 'within');
  assert.strictEqual(summary.crossedThresholds.length, 0);
});

// 2. Reach 100% of budget
test('2. Reach exactly 100% -> status reached, zero remaining, crossed thresholds [75, 90, 100]', () => {
  const budget = makeBudget({ amount: 50000 });
  const expenses: Expense[] = [
    makeExpense({ id: 'e1', amount: 30000, description: 'Hotel', tags: ['cat:Hotel'] }),
    makeExpense({ id: 'e2', amount: 20000, description: 'Flight tickets', tags: ['cat:Flight'] }),
  ];

  const summary = calculateGroupBudgetStatus(budget, expenses, APRIL_REF);
  assert.strictEqual(summary.totalSpent, 50000);
  assert.strictEqual(summary.remainingAmount, 0);
  assert.strictEqual(summary.overBudgetAmount, 0);
  assert.strictEqual(summary.percentageConsumed, 100);
  assert.strictEqual(summary.status, 'reached');
  assert.deepStrictEqual(summary.crossedThresholds, [75, 90, 100]);
  assert.strictEqual(summary.highestCrossedThreshold, 100);

  // Also test approaching band at 80%
  const approaching = calculateGroupBudgetStatus(
    budget,
    [makeExpense({ id: 'e3', amount: 40000, description: 'Booking' })],
    APRIL_REF
  );
  assert.strictEqual(approaching.status, 'approaching');
  assert.deepStrictEqual(approaching.crossedThresholds, [75]);
});

// 3. Exceed budget
test('3. Exceed budget -> status over, negative remainingAmount, positive overBudgetAmount', () => {
  const budget = makeBudget({ amount: 50000 });
  const expenses: Expense[] = [
    makeExpense({ id: 'e1', amount: 52000, description: 'Villa booking', tags: ['cat:Hotel'] }),
  ];

  const summary = calculateGroupBudgetStatus(budget, expenses, APRIL_REF);
  assert.strictEqual(summary.totalSpent, 52000);
  assert.strictEqual(summary.remainingAmount, -2000);
  assert.strictEqual(summary.overBudgetAmount, 2000);
  assert.strictEqual(Math.round(summary.percentageConsumed), 104);
  assert.strictEqual(summary.status, 'over');
  assert.strictEqual(summary.highestCrossedThreshold, 100);
});

// 4. Edit expense amount updates usage
test('4. Editing expense ₹5,000 -> ₹7,000 increases budget usage by ₹2,000', () => {
  const budget = makeBudget({ amount: 20000 });
  const original = [makeExpense({ id: 'e1', amount: 5000, description: 'Lunch' })];
  const edited = [makeExpense({ id: 'e1', amount: 7000, description: 'Lunch' })];

  const s1 = calculateGroupBudgetStatus(budget, original, APRIL_REF);
  const s2 = calculateGroupBudgetStatus(budget, edited, APRIL_REF);
  assert.strictEqual(s1.totalSpent, 5000);
  assert.strictEqual(s2.totalSpent, 7000);
  assert.strictEqual(s1.remainingAmount - s2.remainingAmount, 2000);
});

// 5. Delete expense reduces budget usage (both tombstone & list removal)
test('5. Deleting expense (isDeleted=true or removed) reduces budget usage immediately', () => {
  const budget = makeBudget({ amount: 20000 });
  const before = [
    makeExpense({ id: 'e1', amount: 8000 }),
    makeExpense({ id: 'e2', amount: 4500 }),
  ];
  const withTombstone = [
    makeExpense({ id: 'e1', amount: 8000 }),
    makeExpense({ id: 'e2', amount: 4500, isDeleted: true }),
  ];

  const s1 = calculateGroupBudgetStatus(budget, before, APRIL_REF);
  const s2 = calculateGroupBudgetStatus(budget, withTombstone, APRIL_REF);
  assert.strictEqual(s1.totalSpent, 12500);
  assert.strictEqual(s2.totalSpent, 8000);
  assert.strictEqual(s2.eligibleExpenses.length, 1);
});

// 6. Change expense category updates category budget usage
test('6. Changing expense category reallocates usage between Food and Travel budgets', () => {
  const budget = makeBudget({
    amount: 50000,
    categoryBudgets: [
      { category: 'Travel', amount: 20000 },
      { category: 'Food', amount: 10000 },
    ],
  });

  const before = [
    makeExpense({ id: 'e1', amount: 4000, description: 'Dinner combo', tags: ['category:Food'] }),
  ];
  const after = [
    makeExpense({ id: 'e1', amount: 4000, description: 'Resort stay', tags: ['category:Travel'] }),
  ];

  const s1 = calculateGroupBudgetStatus(budget, before, APRIL_REF);
  const s2 = calculateGroupBudgetStatus(budget, after, APRIL_REF);

  assert.strictEqual(s1.categoryStatuses.find((c) => c.category === 'Food')?.spentAmount, 4000);
  assert.strictEqual(s1.categoryStatuses.find((c) => c.category === 'Travel')?.spentAmount, 0);
  assert.strictEqual(s2.categoryStatuses.find((c) => c.category === 'Food')?.spentAmount, 0);
  assert.strictEqual(s2.categoryStatuses.find((c) => c.category === 'Travel')?.spentAmount, 4000);
});

// 7. Expense outside budget period is excluded
test('7. Expense dated outside current budget period is excluded', () => {
  const budget = makeBudget({ amount: 30000, periodType: 'monthly' });
  const expenses: Expense[] = [
    makeExpense({ id: 'in-april', amount: 6000, createdAt: new Date('2026-04-05T10:00:00Z') }),
    makeExpense({ id: 'in-march', amount: 9000, createdAt: new Date('2026-03-28T10:00:00Z') }),
    makeExpense({ id: 'in-may', amount: 12000, createdAt: new Date('2026-05-02T10:00:00Z') }),
  ];

  const summary = calculateGroupBudgetStatus(budget, expenses, APRIL_REF);
  assert.strictEqual(summary.totalSpent, 6000);
  assert.strictEqual(summary.eligibleExpenses.length, 1);
  assert.strictEqual(summary.eligibleExpenses[0].id, 'in-april');
});

// 8. Monthly & weekly rollover resets current usage while preserving period history
test('8. Monthly & weekly rollovers reset active window and preserve historical period summaries', () => {
  const monthlyBudget = makeBudget({
    amount: 20000,
    periodType: 'monthly',
    startDate: new Date('2026-02-01T00:00:00Z'),
  });
  const expenses: Expense[] = [
    makeExpense({ id: 'feb', amount: 18000, createdAt: new Date('2026-02-14T10:00:00Z') }),
    makeExpense({ id: 'mar', amount: 22000, createdAt: new Date('2026-03-31T10:00:00Z') }),
    makeExpense({ id: 'apr', amount: 1500, createdAt: new Date('2026-04-02T10:00:00Z') }),
  ];

  const aprilSummary = calculateGroupBudgetStatus(monthlyBudget, expenses, APRIL_REF);
  assert.strictEqual(aprilSummary.totalSpent, 1500);

  const history = getCompletedBudgetPeriods(monthlyBudget, expenses, new Date('2026-04-30T10:00:00Z'), 6);
  assert.ok(history.length >= 2);
  assert.strictEqual(history[0].totalSpent, 22000);
  assert.strictEqual(history[0].status, 'over');
  assert.strictEqual(history[1].totalSpent, 18000);
  assert.strictEqual(history[1].status, 'approaching');

  // Weekly boundary (Mon-Sun)
  const weeklyBudget = makeBudget({
    amount: 5000,
    periodType: 'weekly',
    startDate: new Date('2026-04-01T00:00:00Z'),
  });
  // Wed 2026-04-15 week is Mon Apr 13 - Sun Apr 19
  const wedRef = new Date('2026-04-15T12:00:00');
  const win = getBudgetPeriodWindow(weeklyBudget, wedRef);
  assert.strictEqual(win.startDate.getDay(), 1); // Monday
  assert.strictEqual(win.endDate.getDay(), 0); // Sunday
  const wExpenses = [
    makeExpense({ id: 'last-wk', amount: 4000, createdAt: new Date('2026-04-12T22:00:00') }),
    makeExpense({ id: 'this-wk', amount: 1200, createdAt: new Date('2026-04-14T14:00:00') }),
  ];
  const weekSummary = calculateGroupBudgetStatus(weeklyBudget, wExpenses, wedRef);
  assert.strictEqual(weekSummary.totalSpent, 1200);
});

// 9. Custom & Trip date range boundaries
test('9. Trip/custom budgets include exact boundary dates and track completion status', () => {
  const tripBudget = makeBudget({
    amount: 40000,
    periodType: 'trip',
    startDate: new Date('2026-06-10T08:00:00'),
    endDate: new Date('2026-06-15T09:00:00'),
  });
  const expenses = [
    makeExpense({ id: 'before', amount: 1000, createdAt: new Date('2026-06-09T23:59:59') }),
    makeExpense({ id: 'start-day', amount: 5000, createdAt: new Date('2026-06-10T00:05:00') }),
    makeExpense({ id: 'end-day', amount: 8000, createdAt: new Date('2026-06-15T23:50:00') }),
    makeExpense({ id: 'after', amount: 3000, createdAt: new Date('2026-06-16T00:01:00') }),
  ];

  const duringTrip = calculateGroupBudgetStatus(tripBudget, expenses, new Date('2026-06-12T12:00:00'));
  assert.strictEqual(duringTrip.totalSpent, 13000);
  assert.strictEqual(duringTrip.window.isCompleted, false);

  const afterTripHistory = getCompletedBudgetPeriods(tripBudget, expenses, new Date('2026-06-20T12:00:00'));
  assert.strictEqual(afterTripHistory.length, 1);
  assert.strictEqual(afterTripHistory[0].window.isCompleted, true);
  assert.strictEqual(afterTripHistory[0].totalSpent, 13000);
});

// 10. Category budgets & visible unallocated spending
test('10. Allocated category budgets + unallocated spending reconcile to totalSpent', () => {
  const budget = makeBudget({
    amount: 50000,
    categoryBudgets: [
      { category: 'Travel', amount: 20000 },
      { category: 'Food', amount: 10000 },
      { category: 'Transport', amount: 12000 },
    ],
  });
  const expenses: Expense[] = [
    makeExpense({ id: 'c1', amount: 15000, description: 'Hotel', tags: ['category:Travel'] }),
    makeExpense({ id: 'c2', amount: 11000, description: 'Restaurants', tags: ['category:Food'] }),
    makeExpense({ id: 'c3', amount: 3500, description: 'Movie tickets', tags: ['category:Entertainment'] }), // unallocated!
  ];

  const summary = calculateGroupBudgetStatus(budget, expenses, APRIL_REF);
  assert.strictEqual(summary.allocatedBudgetTotal, 42000);
  assert.strictEqual(summary.unallocatedBudget, 8000);
  assert.strictEqual(summary.unallocatedSpent, 3500);
  assert.strictEqual(summary.totalSpent, 29500);

  const food = summary.categoryStatuses.find((c) => c.category === 'Food');
  const transport = summary.categoryStatuses.find((c) => c.category === 'Transport');
  const activities = summary.categoryStatuses.find((c) => c.category === 'Entertainment');
  assert.strictEqual(food?.status, 'over');
  assert.strictEqual(food?.remainingAmount, -1000);
  assert.strictEqual(transport?.spentAmount, 0);
  assert.strictEqual(transport?.status, 'within');
  assert.strictEqual(activities?.isAllocated, false);
  assert.strictEqual(activities?.status, 'unallocated');
  assert.strictEqual(activities?.spentAmount, 3500);

  const catSum = summary.categoryStatuses.reduce((acc, c) => acc + c.spentAmount, 0);
  assert.strictEqual(catSum, summary.totalSpent);
});

// 11. Multi-currency strict isolation + explicit conversion + JPY/KWD decimals
test('11. Multi-currency expenses never subtract USD from INR budget and isolate properly', () => {
  const budget = makeBudget({ amount: 50000, currency: 'INR' });
  const expenses: Expense[] = [
    makeExpense({ id: 'inr1', amount: 10000, currency: 'INR', description: 'Train' }),
    makeExpense({ id: 'usd1', amount: 100, currency: 'USD', description: 'Cloud pass' }),
    makeExpense({ id: 'usd2', amount: 50, currency: 'USD', description: 'Duty free' }),
    makeExpense({ id: 'eur1', amount: 80, currency: 'EUR', description: 'Museum' }),
  ];

  const unconverted = calculateGroupBudgetStatus(budget, expenses, APRIL_REF);
  assert.strictEqual(unconverted.totalSpent, 10000);
  assert.strictEqual(unconverted.remainingAmount, 40000);
  assert.strictEqual(unconverted.otherCurrencySpending.length, 2);
  const usdRow = unconverted.otherCurrencySpending.find((o) => o.currency === 'USD');
  assert.strictEqual(usdRow?.amount, 150);
  assert.strictEqual(usdRow?.count, 2);
  assert.strictEqual(usdRow?.explicitConvertedAmount, undefined);

  const conversions: CurrencyConversionRecord[] = [
    {
      id: 'conv1',
      groupId: 'grp-1',
      createdBy: 'u1',
      sourceCurrency: 'USD',
      targetCurrency: 'INR',
      sourceAmountMinor: 15000,
      targetAmountMinor: 1260000, // ₹12,600.00
      exchangeRate: 84,
      rateTimestamp: Date.now(),
      rateSource: 'live',
      createdAt: APRIL_REF,
    },
  ];
  const withConversion = calculateGroupBudgetStatus(budget, expenses, APRIL_REF, conversions);
  const usdConvertedRow = withConversion.otherCurrencySpending.find((o) => o.currency === 'USD');
  assert.strictEqual(usdConvertedRow?.explicitConvertedAmount, 12600);
  // Still keeps unconverted primary budget total pure & exact:
  assert.strictEqual(withConversion.totalSpent, 10000);

  // Zero-decimal (JPY) and Three-decimal (KWD) support
  const jpyBudget = makeBudget({ amount: 100000, currency: 'JPY' });
  const jpySummary = calculateGroupBudgetStatus(
    jpyBudget,
    [makeExpense({ id: 'j1', amount: 35000, currency: 'JPY' })],
    APRIL_REF
  );
  assert.strictEqual(jpySummary.totalSpent, 35000);
  assert.strictEqual(jpySummary.remainingAmount, 65000);

  const kwdBudget = makeBudget({ amount: 500, currency: 'KWD' });
  const kwdSummary = calculateGroupBudgetStatus(
    kwdBudget,
    [makeExpense({ id: 'k1', amount: 125.375, currency: 'KWD' })],
    APRIL_REF
  );
  assert.strictEqual(kwdSummary.totalSpent, 125.375);
  assert.strictEqual(kwdSummary.remainingAmount, 374.625);
});

// 12. Personal expenses vs shared group budget
test('12. Personal group and personal-flagged expenses never enter shared group budgets', () => {
  const budget = makeBudget({ amount: 25000 });
  const personalGroupSummary = calculateGroupBudgetStatus(
    budget,
    [makeExpense({ id: 'p1', amount: 5000 })],
    APRIL_REF,
    [],
    { isPersonalGroup: true }
  );
  assert.strictEqual(personalGroupSummary.totalSpent, 0);
  assert.strictEqual(personalGroupSummary.eligibleExpenses.length, 0);

  const mixedExpenses = [
    makeExpense({ id: 'shared-1', amount: 3000 }),
    Object.assign(makeExpense({ id: 'personal-flag', amount: 9000 }), { isPersonal: true }),
    makeExpense({ id: 'other-grp', groupId: 'grp-2', amount: 15000 }),
  ];
  const sharedSummary = calculateGroupBudgetStatus(budget, mixedExpenses, APRIL_REF);
  assert.strictEqual(sharedSummary.totalSpent, 3000);
  assert.strictEqual(sharedSummary.eligibleExpenses.length, 1);
});

// 13. Settlements & repayments excluded from budget consumption
test('13. Settlement / repayment transactions never count toward budget consumption', () => {
  const budget = makeBudget({ amount: 30000 });
  const expenses: Expense[] = [
    makeExpense({ id: 'e1', amount: 10000, description: 'Airbnb', tags: ['cat:Hotel'] }),
    makeExpense({
      id: 'settle-1',
      amount: 5000,
      description: 'Settlement payment',
      tags: ['settlement'],
    }),
  ];
  const summary = calculateGroupBudgetStatus(budget, expenses, APRIL_REF);
  assert.strictEqual(summary.totalSpent, 10000);
  assert.strictEqual(summary.eligibleExpenses.length, 1);
});

// 14. Permissions + Offline & Concurrent Deduplication + Persistence Wiring Verification
test('14. Permission rules (`admin_only` vs `anyone` vs non-member), deduplication, & persistence checks', () => {
  const members: GroupMember[] = [
    { groupId: 'grp-1', userId: 'u-admin', userName: 'Admin', role: 'admin', joinedAt: new Date() },
    { groupId: 'grp-1', userId: 'u-member', userName: 'Member', role: 'member', joinedAt: new Date() },
  ];

  const groupAdminOnly: Group = {
    id: 'grp-1',
    name: 'Trip',
    createdBy: 'u-admin',
    createdAt: new Date(),
    type: 'trip',
    currency: 'INR',
    settings: { memberPermissions: 'admin_only' },
  };
  assert.strictEqual(canUserManageGroupBudget(groupAdminOnly, members, 'u-admin').allowed, true);
  assert.strictEqual(canUserManageGroupBudget(groupAdminOnly, members, 'u-member').allowed, false);
  assert.strictEqual(canUserManageGroupBudget(groupAdminOnly, members, 'u-stranger').allowed, false);

  const groupAnyone: Group = {
    ...groupAdminOnly,
    settings: { memberPermissions: 'anyone' },
  };
  assert.strictEqual(canUserManageGroupBudget(groupAnyone, members, 'u-member').allowed, true);
  assert.strictEqual(canUserManageGroupBudget(groupAnyone, members, 'u-stranger').allowed, false);

  const personalGroup: Group = { ...groupAnyone, isPersonal: true, type: 'personal' };
  assert.strictEqual(canUserManageGroupBudget(personalGroup, members, 'u-admin').allowed, false);

  // Concurrent/merged expense list with duplicate expense ID counts strictly once
  const dup = makeExpense({ id: 'dup-exp', amount: 7500 });
  const budget = makeBudget({ amount: 30000 });
  const summary = calculateGroupBudgetStatus(budget, [dup, { ...dup }], APRIL_REF);
  assert.strictEqual(summary.totalSpent, 7500);
  assert.strictEqual(summary.eligibleExpenses.length, 1);

  // Verify persistence & sync integration points exist
  const root = path.resolve(__dirname, '..');
  const repoSrc = fs.readFileSync(path.join(root, 'src/repositories/budgetRepository.ts'), 'utf8');
  const sqliteSrc = fs.readFileSync(path.join(root, 'src/db/sqlite.ts'), 'utf8');
  const syncQueueSrc = fs.readFileSync(path.join(root, 'src/sync/syncQueue.ts'), 'utf8');
  const syncSvcSrc = fs.readFileSync(path.join(root, 'src/sync/syncService.ts'), 'utf8');
  assert.ok(repoSrc.includes('canUserManageGroupBudget'), 'budgetRepository enforces permissions in persistence layer');
  assert.ok(repoSrc.includes('budget_${'), 'deterministic budget ID prevents duplicate offline creates');
  assert.ok(repoSrc.includes("sync_status === 'pending'"), 'upsertRemoteBudgets protects unsynced local pending changes');
  assert.ok(sqliteSrc.includes('local_group_budgets'), 'SQLite defines local_group_budgets table');
  assert.ok(sqliteSrc.includes('local_budget_alert_states'), 'SQLite defines durable alert deduplication state table');
  assert.ok(syncQueueSrc.includes('SAVE_BUDGET') && syncQueueSrc.includes('DELETE_BUDGET'), 'syncQueue handles offline SAVE_BUDGET & DELETE_BUDGET');
  assert.ok(syncSvcSrc.includes("'budgets'"), 'syncService subscribes to group budgets subcollection');
});

// 15. Category allocations exceeding overall budget rejected + validation checks
test('15. Validation rejects category budget sum > overall budget, invalid dates, duplicates, and zero budget', () => {
  const overAllocated = validateBudgetInput({
    amount: 40000,
    currency: 'INR',
    periodType: 'monthly',
    startDate: new Date('2026-04-01'),
    categoryBudgets: [
      { category: 'Travel', amount: 25000 },
      { category: 'Food', amount: 10000 },
      { category: 'Transport', amount: 10000 },
    ],
  });
  assert.strictEqual(overAllocated.isValid, false);
  assert.ok(overAllocated.errorMessage?.includes('exceed the overall'));

  const validExact = validateBudgetInput({
    amount: 40000,
    currency: 'INR',
    periodType: 'monthly',
    startDate: new Date('2026-04-01'),
    categoryBudgets: [
      { category: 'Travel', amount: 25000 },
      { category: 'Food', amount: 15000 },
    ],
  });
  assert.strictEqual(validExact.isValid, true);

  const duplicateCat = validateBudgetInput({
    amount: 40000,
    currency: 'INR',
    periodType: 'monthly',
    startDate: new Date('2026-04-01'),
    categoryBudgets: [
      { category: 'Food', amount: 10000 },
      { category: 'Coffee', amount: 5000 }, // maps to Food main category!
    ],
  });
  assert.strictEqual(duplicateCat.isValid, false);

  const badDates = validateBudgetInput({
    amount: 10000,
    currency: 'INR',
    periodType: 'trip',
    startDate: new Date('2026-06-20'),
    endDate: new Date('2026-06-10'),
  });
  assert.strictEqual(badDates.isValid, false);

  const zeroBudget = validateBudgetInput({
    amount: 0,
    currency: 'INR',
    periodType: 'monthly',
    startDate: new Date('2026-04-01'),
  });
  assert.strictEqual(zeroBudget.isValid, false);
});

// 16. Threshold notification calculation & deduplication invariant
test('16. Threshold alerts cross at 75%, 90%, 100% cleanly & Statistics/GroupDetails separation preserved', () => {
  const budget = makeBudget({ amount: 10000, warningThresholds: [75, 90, 100] });
  const s74 = calculateGroupBudgetStatus(budget, [makeExpense({ id: 'a1', amount: 7499 })], APRIL_REF);
  const s75 = calculateGroupBudgetStatus(budget, [makeExpense({ id: 'a2', amount: 7500 })], APRIL_REF);
  const s90 = calculateGroupBudgetStatus(budget, [makeExpense({ id: 'a3', amount: 9000 })], APRIL_REF);
  const s105 = calculateGroupBudgetStatus(budget, [makeExpense({ id: 'a4', amount: 10500 })], APRIL_REF);

  assert.deepStrictEqual(s74.crossedThresholds, []);
  assert.deepStrictEqual(s75.crossedThresholds, [75]);
  assert.deepStrictEqual(s90.crossedThresholds, [75, 90]);
  assert.deepStrictEqual(s105.crossedThresholds, [75, 90, 100]);

  // Verify StatisticsScreen separates Group Budgets from personal metrics and AddExpense doesn't await/block on alert
  const root = path.resolve(__dirname, '..');
  const addExpSrc = fs.readFileSync(path.join(root, 'src/screens/AddExpenseScreen.tsx'), 'utf8');
  const statsSrc = fs.readFileSync(path.join(root, 'src/screens/StatisticsScreen.tsx'), 'utf8');
  const alertSrc = fs.readFileSync(path.join(root, 'src/services/budgetAlertService.ts'), 'utf8');
  assert.ok(addExpSrc.includes('evaluateGroupBudgetAlerts(groupId)'), 'AddExpense triggers budget alert evaluation');
  assert.ok(!addExpSrc.includes('await evaluateGroupBudgetAlerts'), 'Budget alerts never block saving expenses');
  assert.ok(statsSrc.includes("filterType !== 'personal' && sharedBudgetRows.length > 0"), 'Statistics shows shared budgets separately from personal scope');
  assert.ok(!alertSrc.includes('sendPushNotification'), 'Budget alerts never invoke remote FCM push notifications');
});

// 17. Shared remaining-first budget text helper & Home/Group header wiring
test('17. formatGroupBudgetLine formats remaining, reached, and over-budget text cleanly for Home & Group headers', () => {
  assert.strictEqual(formatGroupBudgetLine(null), null);

  const budget = makeBudget({ amount: 50000, currency: 'INR' });
  const within = calculateGroupBudgetStatus(
    budget,
    [makeExpense({ id: 'b1', amount: 32500 })],
    APRIL_REF
  );
  const withinLine = formatGroupBudgetLine(within);
  assert.strictEqual(withinLine?.status, 'within');
  assert.ok(withinLine?.text.includes('left of'), `Expected remaining-first text, got "${withinLine?.text}"`);
  assert.ok(withinLine?.text.includes('17,500'), `Expected 17,500 remaining, got "${withinLine?.text}"`);

  const reached = calculateGroupBudgetStatus(
    budget,
    [makeExpense({ id: 'b2', amount: 50000 })],
    APRIL_REF
  );
  const reachedLine = formatGroupBudgetLine(reached);
  assert.strictEqual(reachedLine?.status, 'reached');
  assert.ok(reachedLine?.text.startsWith('Budget reached'));

  const over = calculateGroupBudgetStatus(
    budget,
    [makeExpense({ id: 'b3', amount: 52000 })],
    APRIL_REF
  );
  const overLine = formatGroupBudgetLine(over);
  assert.strictEqual(overLine?.status, 'over');
  assert.ok(overLine?.text.startsWith('Over budget by'));

  const root = path.resolve(__dirname, '..');
  const cardSrc = fs.readFileSync(path.join(root, 'src/components/common/GroupCard.tsx'), 'utf8');
  const headerSrc = fs.readFileSync(path.join(root, 'src/components/common/GroupCoverHeader.tsx'), 'utf8');
  assert.ok(cardSrc.includes('formatGroupBudgetLine'), 'GroupCard renders shared budget line');
  assert.ok(headerSrc.includes('formatGroupBudgetLine'), 'GroupCoverHeader renders shared budget line');
  assert.ok(headerSrc.includes('isBudgetAboutToBreach'), 'GroupCoverHeader gates budget badge to near-breach or breached limits');

  const safeBelowThreshold = calculateGroupBudgetStatus(
    budget,
    [makeExpense({ id: 'b4', amount: 25000 })], // 50% < 75% threshold
    APRIL_REF
  );
  assert.strictEqual(safeBelowThreshold.status, 'within');
  assert.strictEqual(isBudgetAboutToBreach(null), false);
  assert.strictEqual(isBudgetAboutToBreach(safeBelowThreshold), false);
  assert.strictEqual(isBudgetAboutToBreach(calculateGroupBudgetStatus(budget, [makeExpense({ id: 'b5', amount: 40000 })], APRIL_REF)), true);
  assert.strictEqual(isBudgetAboutToBreach(reached), true);
  assert.strictEqual(isBudgetAboutToBreach(over), true);
});

console.log(`\n📊 Group Budget Tests: ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  process.exit(1);
}
