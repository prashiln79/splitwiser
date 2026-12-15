import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  computeGroupMonthlyTrends,
  computeMemberChartSpending,
  computeUserChartFairShare,
  filterExpensesByChartTimeframe,
} from '../src/utils/groupChartCalculator';
import { Expense, GroupMember } from '../src/types';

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
    groupId: 'g1',
    title: 'Expense',
    currency: 'INR',
    paidBy: 'u1',
    splitType: 'equal',
    splits: [
      { userId: 'u1', amount: overrides.amount / 2 },
      { userId: 'u2', amount: overrides.amount / 2 },
    ],
    createdBy: 'u1',
    createdAt: new Date('2026-12-05T10:00:00Z'),
    updatedAt: new Date('2026-12-05T10:00:00Z'),
    ...overrides,
  };
}

const MEMBERS: GroupMember[] = [
  { userId: 'u1', userName: 'Me', email: 'u1@example.com', role: 'admin', joinedAt: new Date('2026-01-01') },
  { userId: 'u2', userName: 'Rahul', email: 'u2@example.com', role: 'member', joinedAt: new Date('2026-01-01') },
];

console.log('\n📊 Splitwiser Group Charts Calculation Regression Suite\n');

test('1. "This month" (1M) strictly filters the current calendar month and excludes prior month rolling days', () => {
  const refDec8 = new Date(2026, 11, 8, 18, 30, 0);
  const expenses = [
    makeExpense({ id: 'nov-15', amount: 1200, createdAt: new Date(2026, 10, 15, 12, 0, 0) }),
    makeExpense({ id: 'nov-30', amount: 800, createdAt: new Date(2026, 10, 30, 23, 0, 0) }),
    makeExpense({ id: 'dec-01', amount: 500, createdAt: new Date(2026, 11, 1, 0, 15, 0) }),
    makeExpense({ id: 'dec-08', amount: 300, createdAt: new Date(2026, 11, 8, 19, 0, 0) }),
  ];

  const thisMonth = filterExpensesByChartTimeframe(expenses, '1M', refDec8);
  assert.deepStrictEqual(
    thisMonth.map((e) => e.id),
    ['dec-01', 'dec-08'],
    'Rolling Nov 15 / Nov 30 expenses must never leak into "This month"'
  );
  const total = thisMonth.reduce((sum, e) => sum + e.amount, 0);
  assert.strictEqual(total, 800);
});

test('2. Month-end 31st dates never overflow February/April during "1M" and "3M" chart filtering', () => {
  const refMay31 = new Date('2026-05-31T15:00:00');
  const expenses = [
    makeExpense({ id: 'feb-28', amount: 100, createdAt: new Date('2026-02-28T10:00:00') }),
    makeExpense({ id: 'mar-01', amount: 200, createdAt: new Date('2026-03-01T10:00:00') }),
    makeExpense({ id: 'apr-30', amount: 300, createdAt: new Date('2026-04-30T10:00:00') }),
    makeExpense({ id: 'may-01', amount: 400, createdAt: new Date('2026-05-01T10:00:00') }),
    makeExpense({ id: 'may-31', amount: 500, createdAt: new Date('2026-05-31T10:00:00') }),
  ];

  const oneMonth = filterExpensesByChartTimeframe(expenses, '1M', refMay31);
  assert.deepStrictEqual(oneMonth.map((e) => e.id), ['may-01', 'may-31']);

  const threeMonths = filterExpensesByChartTimeframe(expenses, '3M', refMay31);
  assert.deepStrictEqual(threeMonths.map((e) => e.id), ['mar-01', 'apr-30', 'may-01', 'may-31']);
});

test('3. Parses Firestore serialized timestamps ({ seconds, nanoseconds } and millis) without dropping expenses', () => {
  const refDec = new Date('2026-12-08T12:00:00Z');
  const dec5Sec = Math.floor(new Date('2026-12-05T10:00:00Z').getTime() / 1000);
  const expenses = [
    makeExpense({ id: 'ts-obj', amount: 450, createdAt: { seconds: dec5Sec, nanoseconds: 0 } as any }),
    makeExpense({ id: 'ts-ms', amount: 250, createdAt: new Date('2026-12-06T10:00:00Z').getTime() as any }),
    makeExpense({ id: 'nov-sec', amount: 900, createdAt: { seconds: Math.floor(new Date('2026-11-20T10:00:00Z').getTime() / 1000), nanoseconds: 0 } as any }),
  ];

  const filtered = filterExpensesByChartTimeframe(expenses, '1M', refDec);
  assert.deepStrictEqual(filtered.map((e) => e.id), ['ts-obj', 'ts-ms']);
});

test('4. "This month" hero total matches current-month bar in 6-month trends (both exclude settlements & transfers)', () => {
  const refDec = new Date('2026-12-08T12:00:00Z');
  const expenses = [
    makeExpense({ id: 'dec-food', amount: 650.25, createdAt: new Date('2026-12-03T10:00:00Z') }),
    makeExpense({ id: 'dec-cab', amount: 349.75, createdAt: new Date('2026-12-07T10:00:00Z') }),
    makeExpense({
      id: 'dec-settle',
      title: 'Settlement',
      amount: 2000,
      tags: ['settlement'],
      createdAt: new Date('2026-12-07T12:00:00Z'),
    }),
    makeExpense({
      id: 'dec-deleted',
      amount: 5000,
      isDeleted: true,
      createdAt: new Date('2026-12-07T14:00:00Z'),
    }),
  ];

  const thisMonthExpenses = filterExpensesByChartTimeframe(expenses, '1M', refDec);
  const thisMonthSum = thisMonthExpenses.reduce((s, e) => s + e.amount, 0);
  const trends = computeGroupMonthlyTrends(expenses, 'INR', 'INR', refDec);
  const currentMonthBar = trends[trends.length - 1];

  assert.strictEqual(thisMonthSum, 1000);
  assert.strictEqual(currentMonthBar.total, 1000);
  assert.strictEqual(currentMonthBar.count, 2);
});

test('5. Multi-payer and personal expenses reconcile cleanly in fair share and member spending breakdown', () => {
  const expenses = [
    makeExpense({
      id: 'multi',
      amount: 1000,
      paidBy: 'u1',
      tags: ['payer:u1:700', 'payer:u2:300'],
      splits: [
        { userId: 'u1', amount: 500 },
        { userId: 'u2', amount: 500 },
      ],
    }),
    makeExpense({
      id: 'personal-no-splits',
      amount: 245.5,
      paidBy: 'u1',
      splits: [],
      isPersonal: true,
    }),
  ];

  const personalShare = computeUserChartFairShare([expenses[1]], 'u1', 'INR', true);
  assert.strictEqual(personalShare, 245.5);

  const memberSpending = computeMemberChartSpending(
    [expenses[0]],
    MEMBERS,
    1000,
    'INR',
    { uid: 'u1', name: 'Me' },
    false
  );
  const me = memberSpending.find((m) => m.userId === 'u1')!;
  const rahul = memberSpending.find((m) => m.userId === 'u2')!;
  assert.strictEqual(me.totalPaid, 700);
  assert.strictEqual(me.totalShare, 500);
  assert.strictEqual(me.net, 200);
  assert.strictEqual(rahul.totalPaid, 300);
  assert.strictEqual(rahul.totalShare, 500);
  assert.strictEqual(rahul.net, -200);
});

test('6. MonthlyTrendsChart accepts currency prop and GroupDetailsScreen passes activeChartCurrency', () => {
  const chartSrc = fs.readFileSync(
    path.join(__dirname, '../src/components/common/MonthlyTrendsChart.tsx'),
    'utf8'
  );
  const groupDetailsSrc = fs.readFileSync(
    path.join(__dirname, '../src/screens/GroupDetailsScreen.tsx'),
    'utf8'
  );

  assert(chartSrc.includes('currency?: string;'), 'MonthlyTrendsChart must accept currency prop');
  assert(
    chartSrc.includes('formatCurrency(selectedItem.total, currency)') &&
      chartSrc.includes('formatCurrency(item.total, currency)'),
    'MonthlyTrendsChart must format amounts using the currency prop'
  );
  assert(
    groupDetailsSrc.includes('currency={activeChartCurrency}'),
    'GroupDetailsScreen must pass activeChartCurrency to MonthlyTrendsChart'
  );
  assert(
    groupDetailsSrc.includes("useState<GroupChartTimeframe>('1M')"),
    'GroupDetailsScreen must default chartTimeframe to 1M (This month)'
  );
  assert(
    !groupDetailsSrc.includes("'All-time'") &&
      groupDetailsSrc.includes("? 'Past 3 months' : 'All'") &&
      groupDetailsSrc.includes(": 'All'"),
    'GroupDetailsScreen chart timeframe label for ALL must be "All"'
  );
});

console.log(`\n📊 Group Charts Tests: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
