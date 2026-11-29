import assert from 'assert';
import {
  ScopedExpense,
  getUserPaidForExpense,
  getUserShareForExpense,
  filterExpensesByScopeAndMonth,
  isolateByCurrency,
  aggregateMonthlyStats,
  buildSpendingTrend,
  generateFinancialInsights,
} from '../src/utils/statisticsAnalytics';
import { formatCurrency } from '../src/utils/currency';

console.log('--- STARTING STATISTICS ANALYTICS & INSIGHTS TESTS ---');

const currentYear = new Date().getFullYear();
const currentMonth = new Date().getMonth();
const day1 = new Date(currentYear, currentMonth, 1, 10, 0, 0);
const day5 = new Date(currentYear, currentMonth, 5, 14, 0, 0);
const prevMonthDay1 = new Date(currentYear, currentMonth - 1, 1, 10, 0, 0);

const multiPayerExpense: ScopedExpense = {
  id: 'mp1',
  groupId: 'g1',
  groupName: 'Goa Trip',
  createdBy: 'u1',
  paidBy: '__MULTIPLE__',
  description: 'Hotel Booking',
  amount: 1000,
  currency: 'INR',
  splitType: 'equal',
  splits: [
    { userId: 'u1', amount: 500, type: 'equal' },
    { userId: 'u2', amount: 500, type: 'equal' },
  ],
  tags: ['Travel', 'payer:u1:300.00', 'payer:u2:700.00'],
  category: 'Travel',
  isPersonal: false,
  createdAt: day1,
  updatedAt: day1,
  syncStatus: 'synced',
};

const personalExpense: ScopedExpense = {
  id: 'p1',
  groupId: 'personal-u1',
  groupName: 'Personal',
  createdBy: 'u1',
  paidBy: 'u1',
  description: 'Metro Card',
  amount: 200,
  currency: 'INR',
  splitType: 'equal',
  splits: [],
  tags: ['Transport'],
  category: 'Transport',
  isPersonal: true,
  createdAt: day5,
  updatedAt: day5,
  syncStatus: 'synced',
};

const sharedMissingSplits: ScopedExpense = {
  id: 's-missing',
  groupId: 'g2',
  groupName: 'Flatmates',
  createdBy: 'u2',
  paidBy: 'u2',
  description: 'Electricity Bill',
  amount: 800,
  currency: 'INR',
  splitType: 'equal',
  splits: [],
  tags: ['Utilities'],
  category: 'Utilities',
  isPersonal: false,
  createdAt: day5,
  updatedAt: day5,
  syncStatus: 'synced',
};

const usdExpense: ScopedExpense = {
  id: 'usd1',
  groupId: 'g1',
  groupName: 'Goa Trip',
  createdBy: 'u1',
  paidBy: 'u1',
  description: 'Flight',
  amount: 250,
  currency: 'USD',
  splitType: 'equal',
  splits: [{ userId: 'u1', amount: 250, type: 'equal' }],
  tags: ['Travel'],
  category: 'Travel',
  isPersonal: false,
  createdAt: day1,
  updatedAt: day1,
  syncStatus: 'synced',
};

const prevMonthExpense: ScopedExpense = {
  id: 'prev1',
  groupId: 'g1',
  groupName: 'Goa Trip',
  createdBy: 'u1',
  paidBy: 'u1',
  description: 'Dinner',
  amount: 1000,
  currency: 'INR',
  splitType: 'equal',
  splits: [{ userId: 'u1', amount: 500, type: 'equal' }, { userId: 'u2', amount: 500, type: 'equal' }],
  tags: ['Food'],
  category: 'Food',
  isPersonal: false,
  createdAt: prevMonthDay1,
  updatedAt: prevMonthDay1,
  syncStatus: 'synced',
};

// 1. Multi-payer parsing
assert.strictEqual(getUserPaidForExpense(multiPayerExpense, 'u1'), 300, 'u1 paid 300 in multi-payer');
assert.strictEqual(getUserPaidForExpense(multiPayerExpense, 'u2'), 700, 'u2 paid 700 in multi-payer');
console.log('✅ [PASS] 1. Multi-payer tag parsing verified');

// 2. Safe share calculation
assert.strictEqual(getUserShareForExpense(personalExpense, 'u1'), 200, 'Personal without splits uses full amount');
assert.strictEqual(getUserShareForExpense(sharedMissingSplits, 'u1'), 0, 'Shared without splits does NOT assume full expense');
console.log('✅ [PASS] 2. Safe user share fallback verified');

// 3. Scope + Currency isolation + Group breakdown exclusion of personal
const allExps = [multiPayerExpense, personalExpense, sharedMissingSplits, usdExpense, prevMonthExpense];
const targetMonth = new Date(currentYear, currentMonth, 1);

const scopedAll = filterExpensesByScopeAndMonth(allExps, targetMonth, 'all');
const inrAll = isolateByCurrency(scopedAll, 'INR', 'INR');
assert.strictEqual(inrAll.length, 3, 'Only 3 INR expenses in current month');

const statsAll = aggregateMonthlyStats(inrAll, 'u1');
assert.strictEqual(statsAll.totalSpending, 2000);
assert.strictEqual(statsAll.totalYouPaid, 500, '300 (multi-payer) + 200 (personal)');
assert.strictEqual(statsAll.totalYourShare, 700, '500 (hotel) + 200 (personal) + 0 (missing splits)');
assert.strictEqual(
  statsAll.groupBreakdown.some((g) => g.groupId === 'personal-u1'),
  false,
  'Personal ledger must NOT appear in shared group breakdown'
);
assert.strictEqual(statsAll.groupBreakdown.length, 2, '2 shared groups represented');
console.log('✅ [PASS] 3. Scope, currency isolation & personal exclusion verified');

// 4. Spending trends (Daily, Weekly, Monthly 6M)
const daily = buildSpendingTrend(allExps, inrAll, targetMonth, 'all', 'INR', 'daily', 'INR');
assert.strictEqual(daily[0].amount, 1000, 'Day 1 has 1000');
assert.strictEqual(daily[4].amount, 1000, 'Day 5 has 1000');

const weekly = buildSpendingTrend(allExps, inrAll, targetMonth, 'all', 'INR', 'weekly', 'INR');
assert.strictEqual(weekly[0].amount, 2000, 'Week 1 (days 1-7) has 2000');

const monthly6 = buildSpendingTrend(allExps, inrAll, targetMonth, 'all', 'INR', 'monthly', 'INR');
assert.strictEqual(monthly6.length, 6, 'Monthly view returns 6 months');
assert.strictEqual(monthly6[4].amount, 1000, 'Previous month has 1000');
assert.strictEqual(monthly6[5].amount, 2000, 'Current month has 2000');
console.log('✅ [PASS] 4. Daily, weekly, and 6-month spending trends verified');

// 5. Financial insights
const insights = generateFinancialInsights({
  allExpenses: allExps,
  monthlyExpenses: inrAll,
  selectedDate: targetMonth,
  isCurrentMonth: true,
  scope: 'all',
  currency: 'INR',
  categoryBreakdown: statsAll.categoryBreakdown,
  groupBreakdown: statsAll.groupBreakdown,
  formatAmount: formatCurrency,
});
assert.ok(insights.some((i) => i.id === 'mom-change'), 'Includes MoM pace comparison');
assert.ok(insights.some((i) => i.id === 'top-category'), 'Includes top category');
assert.ok(insights.some((i) => i.id === 'avg-daily'), 'Includes daily average');
assert.ok(insights.some((i) => i.id === 'peak-day'), 'Includes peak day');
assert.ok(insights.some((i) => i.id === 'top-group'), 'Includes top group');
assert.strictEqual(
  generateFinancialInsights({
    allExpenses: [],
    monthlyExpenses: [],
    selectedDate: targetMonth,
    isCurrentMonth: true,
    scope: 'all',
    currency: 'INR',
    categoryBreakdown: [],
    groupBreakdown: [],
    formatAmount: formatCurrency,
  }).length,
  0,
  'Empty month returns no fabricated insights'
);
console.log('✅ [PASS] 5. Financial insights verified');

console.log('--- ALL STATISTICS ANALYTICS TESTS PASSED ---');
