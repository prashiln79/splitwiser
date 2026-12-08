import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  extractGroupExpenseCategoryOptions,
  filterGroupExpensesWithCategory,
  SETTLEMENT_FILTER_CATEGORY_ID,
} from '../src/utils/expenseSearch';
import { Expense, Group } from '../src/types';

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

function makeExpense(overrides: Partial<Expense> & { id: string; description: string }): Expense {
  return {
    groupId: 'g1',
    amount: 500,
    currency: 'INR',
    paidBy: 'u1',
    splitType: 'equal',
    splits: [
      { userId: 'u1', amount: 250 },
      { userId: 'u2', amount: 250 },
    ],
    createdBy: 'u1',
    createdAt: new Date('2026-12-05T10:00:00Z'),
    updatedAt: new Date('2026-12-05T10:00:00Z'),
    ...overrides,
  };
}

const TEST_GROUP: Group = {
  id: 'g1',
  name: 'Goa Trip',
  type: 'trip',
  currency: 'INR',
  createdBy: 'u1',
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  settings: {
    categoryProfile: {
      version: 1,
      updatedAt: 1000,
      enabledCategoryIds: ['Food', 'Transport', 'custom_scuba'],
      customCategories: [
        {
          id: 'custom_scuba',
          label: 'Water Sports',
          iconKey: 'Waves',
          color: '#0284C7',
          bgColor: '#E0F2FE',
          canonicalReportingGroup: 'Entertainment',
          createdAt: 1000,
        },
      ],
    },
  },
};

const getMemberName = (uid: string) => (uid === 'u1' ? 'Me' : uid === 'u2' ? 'Rahul' : 'Member');

console.log('\n🏷️  Splitwiser Sticky Expense Category Filter Test Suite\n');

test('1. Extracts distinct category options ordered by frequency descending with settlements last', () => {
  const expenses = [
    makeExpense({ id: 'e1', description: 'Dinner at shack', tags: ['category:Food'] }),
    makeExpense({ id: 'e2', description: 'Lunch', tags: ['category:Food'] }),
    makeExpense({ id: 'e3', description: 'Breakfast', tags: ['category:Food'] }),
    makeExpense({ id: 'e4', description: 'Jet ski rental', tags: ['category:custom_scuba'] }),
    makeExpense({ id: 'e5', description: 'Airport cab', tags: ['category:Transport'] }),
    makeExpense({ id: 'e6', description: 'Settlement', tags: ['settlement'] }),
    makeExpense({ id: 'e7', description: 'Deleted food', tags: ['category:Food'], isDeleted: true }),
  ];

  const options = extractGroupExpenseCategoryOptions(expenses, TEST_GROUP);
  assert.strictEqual(options[0].categoryId, 'Food');
  assert.strictEqual(options[0].count, 3);
  assert.strictEqual(options[options.length - 1].categoryId, SETTLEMENT_FILTER_CATEGORY_ID);
  assert.strictEqual(options[options.length - 1].count, 1);

  const customOpt = options.find((o) => o.categoryId === 'custom_scuba');
  assert(customOpt, 'Custom category present in expenses should be exposed as a chip');
  assert.strictEqual(customOpt!.label, 'Water Sports');
  assert.strictEqual(customOpt!.iconKey, 'Waves');
});

test('2. Filtering by canonical or custom category isolates matching expenses cleanly', () => {
  const expenses = [
    makeExpense({ id: 'e1', description: 'Dinner', tags: ['category:Food'] }),
    makeExpense({ id: 'e2', description: 'Parasailing', tags: ['category:custom_scuba'] }),
    makeExpense({ id: 'e3', description: 'Settlement', tags: ['settlement'] }),
  ];

  const customFiltered = filterGroupExpensesWithCategory(
    expenses,
    '',
    'custom_scuba',
    getMemberName,
    TEST_GROUP
  );
  assert.deepStrictEqual(customFiltered.map((e) => e.id), ['e2']);

  const settleFiltered = filterGroupExpensesWithCategory(
    expenses,
    '',
    SETTLEMENT_FILTER_CATEGORY_ID,
    getMemberName,
    TEST_GROUP
  );
  assert.deepStrictEqual(settleFiltered.map((e) => e.id), ['e3']);
});

test('3. Composes selected category chip cleanly with free-text search query', () => {
  const expenses = [
    makeExpense({ id: 'e1', description: 'Toit dinner', amount: 1800, tags: ['category:Food'] }),
    makeExpense({ id: 'e2', description: 'Chai stop', amount: 120, tags: ['category:Food'] }),
    makeExpense({ id: 'e3', description: 'Dinner Uber cab', amount: 450, tags: ['category:Transport'] }),
  ];

  // Query "dinner" alone matches e1 and e3; with Food chip selected only e1 remains
  const combined = filterGroupExpensesWithCategory(expenses, 'dinner', 'Food', getMemberName, TEST_GROUP);
  assert.deepStrictEqual(combined.map((e) => e.id), ['e1']);

  // Clearing category chip (null) falls back to full search query behavior
  const searchOnly = filterGroupExpensesWithCategory(expenses, 'dinner', null, getMemberName, TEST_GROUP);
  assert.deepStrictEqual(searchOnly.map((e) => e.id), ['e1', 'e3']);
});

test('4. GroupDetailsScreen renders sticky GroupCategoryFilterBar when scrolled on Expenses tab', () => {
  const groupDetailsSrc = fs.readFileSync(
    path.join(__dirname, '../src/screens/GroupDetailsScreen.tsx'),
    'utf8'
  );
  assert(
    groupDetailsSrc.includes('GroupCategoryFilterBar'),
    'GroupDetailsScreen must import and render GroupCategoryFilterBar'
  );
  assert(
    groupDetailsSrc.includes('activeTabIndex === 0 && groupCategoryOptions.length > 0'),
    'Sticky bar must swap to category filters when scrolled on Expenses tab'
  );
});

console.log(`\n🏷️  Expense Category Filter Tests: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
