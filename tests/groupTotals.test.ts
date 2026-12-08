import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  computeGroupMemberTotalsByCurrency,
  computeGroupTotalsSummary,
  resolveGroupActiveCurrencies,
  TotalsExpense,
} from '../src/utils/groupTotalsCalculator';
import {
  computeNetBalancesByCurrency,
  getUserCurrencyBalances,
} from '../src/utils/balanceCalculator';
import {
  CurrencyConversionRecord,
  GroupMember,
  Settlement,
} from '../src/types';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`✅ [PASS] ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`❌ [FAIL] ${name}`);
    console.error(`   ${err?.message || err}`);
  }
}

const MEMBERS: GroupMember[] = [
  { userId: 'u1', userName: 'Alice', role: 'admin', joinedAt: new Date('2026-01-01') },
  { userId: 'u2', userName: 'Bob', role: 'member', joinedAt: new Date('2026-01-01') },
  { userId: 'u3', userName: 'Charlie', role: 'member', joinedAt: new Date('2026-01-01') },
];

const mkExp = (overrides: Partial<TotalsExpense> & { id: string }): TotalsExpense => ({
  groupId: 'g1',
  createdBy: 'u1',
  paidBy: 'u1',
  description: 'Expense',
  amount: 300,
  currency: 'INR',
  splitType: 'equal',
  splits: [
    { userId: 'u1', amount: 100, type: 'equal' },
    { userId: 'u2', amount: 100, type: 'equal' },
    { userId: 'u3', amount: 100, type: 'equal' },
  ],
  tags: [],
  createdAt: new Date('2026-12-01T10:00:00Z'),
  updatedAt: new Date('2026-12-01T10:00:00Z'),
  ...overrides,
});

// 1. Deleted expenses & settlement/transfer pseudo-expenses excluded from Totals & bill count
test('1. Excludes soft-deleted expenses and settlement/transfer pseudo-expenses from spending totals and bill count', () => {
  const expenses: TotalsExpense[] = [
    mkExp({ id: 'e1', amount: 600, paidBy: 'u1', splits: [
      { userId: 'u1', amount: 200, type: 'equal' },
      { userId: 'u2', amount: 200, type: 'equal' },
      { userId: 'u3', amount: 200, type: 'equal' },
    ]}),
    mkExp({ id: 'e2_del', amount: 900, isDeleted: true }),
    mkExp({ id: 'e3_stl', amount: 200, paidBy: 'u2', tags: ['settlement'], splits: [
      { userId: 'u1', amount: 200, type: 'exact' },
    ]}),
    mkExp({ id: 'e4_trf', amount: 150, paidBy: 'u3', tags: ['transfer'], splits: [
      { userId: 'u1', amount: 150, type: 'exact' },
    ]}),
  ];

  const summary = computeGroupTotalsSummary(expenses, {
    userId: 'u1',
    fallbackCurrency: 'INR',
  });

  assert.strictEqual(summary.totalExpensesAmount, 600);
  assert.strictEqual(summary.myPaidAmount, 600);
  assert.strictEqual(summary.myShareAmount, 200);
  assert.strictEqual(summary.billCount, 1);
  assert.strictEqual(summary.totalsByCurrency.length, 1);
  assert.strictEqual(summary.totalsByCurrency[0].billCount, 1);
});

// 2. Deleted/settlement-only group yields all zeros (no stale scalar leakage)
test('2. Returns 0 total, paid, share, and billCount when all items are deleted or settlements', () => {
  const expenses: TotalsExpense[] = [
    mkExp({ id: 'e1', amount: 500, isDeleted: true }),
    mkExp({ id: 'e2', amount: 300, tags: ['repayment'] }),
  ];

  const summary = computeGroupTotalsSummary(expenses, {
    userId: 'u1',
    fallbackCurrency: 'INR',
  });

  assert.strictEqual(summary.totalsByCurrency.length, 0);
  assert.strictEqual(summary.totalExpensesAmount, 0);
  assert.strictEqual(summary.myPaidAmount, 0);
  assert.strictEqual(summary.myShareAmount, 0);
  assert.strictEqual(summary.billCount, 0);
});

// 3. Currency normalization (lowercase, symbols) across settlements & conversions in Member Spending Summary
test('3. Normalizes currencies and respects deleted flags on settlements & conversions in memberBalancesByCurrency', () => {
  const expenses: TotalsExpense[] = [
    mkExp({
      id: 'e_inr',
      amount: 300,
      currency: 'inr', // lowercase
      paidBy: 'u1',
      splits: [
        { userId: 'u1', amount: 100, type: 'equal' },
        { userId: 'u2', amount: 100, type: 'equal' },
        { userId: 'u3', amount: 100, type: 'equal' },
      ],
    }),
  ];

  const settlements: Settlement[] = [
    {
      id: 's_valid',
      groupId: 'g1',
      fromUserId: 'u2',
      toUserId: 'u1',
      fromUserName: 'Bob',
      toUserName: 'Alice',
      amount: 100,
      currency: '₹', // symbol instead of 'INR'
      status: 'completed',
      createdAt: new Date(),
    },
    {
      id: 's_deleted',
      groupId: 'g1',
      fromUserId: 'u3',
      toUserId: 'u1',
      fromUserName: 'Charlie',
      toUserName: 'Alice',
      amount: 100,
      currency: 'INR',
      status: 'completed',
      isDeleted: true,
      createdAt: new Date(),
    },
  ];

  const conversions: CurrencyConversionRecord[] = [
    {
      id: 'c_deleted',
      groupId: 'g1',
      fromUserId: 'u3',
      toUserId: 'u1',
      createdBy: 'u3',
      sourceCurrency: 'USD',
      targetCurrency: 'INR',
      sourceAmountMinor: 1000,
      targetAmountMinor: 84000,
      exchangeRate: 84,
      isDeleted: true,
      createdAt: new Date(),
    },
  ];

  const activeCurrencies = resolveGroupActiveCurrencies({
    fallbackCurrency: 'INR',
    expenses,
    settlements,
    conversions,
  });
  assert.deepStrictEqual(activeCurrencies, ['INR'], 'Deleted USD conversion & symbol ₹ must collapse to INR only');

  const groups = computeGroupMemberTotalsByCurrency({
    activeCurrencies,
    members: MEMBERS,
    expenses,
    settlements,
    conversions,
    fallbackCurrency: 'INR',
    currentUser: { uid: 'u1', name: 'Alice' },
  });

  assert.strictEqual(groups.length, 1);
  const inr = groups[0];
  assert.strictEqual(inr.currency, 'INR');

  const alice = inr.members.find((m) => m.userId === 'u1')!;
  const bob = inr.members.find((m) => m.userId === 'u2')!;
  const charlie = inr.members.find((m) => m.userId === 'u3')!;

  // Bob paid Alice ₹100 (symbol '₹'), so Bob net = 0, Alice net = +100 (Charlie's ₹100 settlement is deleted!)
  assert.strictEqual(alice.totalPaid, 300);
  assert.strictEqual(alice.totalShare, 100);
  assert.strictEqual(alice.net, 100);

  assert.strictEqual(bob.totalPaid, 0);
  assert.strictEqual(bob.totalShare, 100);
  assert.strictEqual(bob.net, 0);

  assert.strictEqual(charlie.totalPaid, 0);
  assert.strictEqual(charlie.totalShare, 100);
  assert.strictEqual(charlie.net, -100);

  // Must reconcile identically with getUserCurrencyBalances
  const canonicalBalances = getUserCurrencyBalances(expenses, MEMBERS, settlements, 'u1', conversions);
  assert.strictEqual(canonicalBalances.find((b) => b.currency === 'INR')?.balance, alice.net);
});

// 4. Active currency conversions + settlements in Member Spending Summary agree with canonical engine
test('4. Active currency conversions reconcile Member Spending Summary with canonical computeNetBalancesByCurrency', () => {
  const expenses: TotalsExpense[] = [
    mkExp({
      id: 'e_usd',
      amount: 100,
      currency: 'USD',
      paidBy: 'u1',
      splits: [
        { userId: 'u1', amount: 50, type: 'equal' },
        { userId: 'u2', amount: 50, type: 'equal' },
      ],
    }),
  ];
  const conversions: CurrencyConversionRecord[] = [
    {
      id: 'c1',
      groupId: 'g1',
      fromUserId: 'u2',
      toUserId: 'u1',
      createdBy: 'u2',
      sourceCurrency: 'usd',
      targetCurrency: 'inr',
      sourceAmountMinor: 5000, // 50.00 USD
      targetAmountMinor: 420000, // 4200.00 INR
      exchangeRate: 84,
      createdAt: new Date(),
    },
  ];

  const memberGroups = computeGroupMemberTotalsByCurrency({
    members: MEMBERS,
    expenses,
    settlements: [],
    conversions,
    fallbackCurrency: 'INR',
    currentUser: { uid: 'u1' },
  });

  const canonical = computeNetBalancesByCurrency(expenses, MEMBERS, [], conversions);
  const usdGroup = memberGroups.find((g) => g.currency === 'USD')!;
  const inrGroup = memberGroups.find((g) => g.currency === 'INR')!;

  assert.ok(usdGroup && inrGroup, 'Both USD and INR groups present');
  assert.strictEqual(usdGroup.members.find((m) => m.userId === 'u2')!.net, canonical.get('USD')!.get('u2'));
  assert.strictEqual(inrGroup.members.find((m) => m.userId === 'u2')!.net, canonical.get('INR')!.get('u2'));
});

// 5. Float drift immunity, KWD (3 decimals), JPY (0 decimals), multi-payer & duplicate splits
test('5. Prevents float drift, handles 0/3-decimal currencies, multi-payer & duplicate splits', () => {
  const expenses: TotalsExpense[] = [
    mkExp({
      id: 'f1',
      amount: 19.99,
      currency: 'USD',
      paidBy: 'u1',
      splits: [{ userId: 'u1', amount: 10, type: 'exact' }, { userId: 'u2', amount: 9.99, type: 'exact' }],
    }),
    mkExp({
      id: 'f2',
      amount: 29.99,
      currency: 'USD',
      paidBy: '__MULTIPLE__',
      tags: ['payer:u1:20', 'payer:u2:9.99'],
      splits: [
        { userId: 'u1', amount: 5.5, type: 'exact' },
        { userId: 'u1', amount: 4.5, type: 'exact' }, // duplicate split lines for u1 -> 10.00 total
        { userId: 'u2', amount: 19.99, type: 'exact' },
      ],
    }),
    mkExp({
      id: 'f3',
      amount: 49.99,
      currency: 'USD',
      paidBy: 'u1',
      splits: [{ userId: 'u1', amount: 25, type: 'exact' }, { userId: 'u2', amount: 24.99, type: 'exact' }],
    }),
    mkExp({
      id: 'k1',
      amount: 12.345,
      currency: 'KWD',
      paidBy: 'u1',
      splits: [{ userId: 'u1', amount: 6.173, type: 'exact' }, { userId: 'u2', amount: 6.172, type: 'exact' }],
    }),
    mkExp({
      id: 'j1',
      amount: 1500,
      currency: 'JPY',
      paidBy: 'u2',
      splits: [{ userId: 'u1', amount: 750, type: 'equal' }, { userId: 'u2', amount: 750, type: 'equal' }],
    }),
  ];

  const summary = computeGroupTotalsSummary(expenses, {
    userId: 'u1',
    fallbackCurrency: 'USD',
  });

  // Fallback currency USD must appear first!
  assert.strictEqual(summary.totalsByCurrency[0].currency, 'USD');
  assert.strictEqual(summary.totalsByCurrency[0].total, 99.97); // 19.99 + 29.99 + 49.99 exact
  assert.strictEqual(summary.totalsByCurrency[0].myPaid, 89.98); // 19.99 + 20 + 49.99 exact
  assert.strictEqual(summary.totalsByCurrency[0].myShare, 45); // 10 + (5.5 + 4.5) + 25
  assert.strictEqual(summary.totalsByCurrency[0].billCount, 3);
  assert.strictEqual(summary.billCount, 5);

  const kwd = summary.totalsByCurrency.find((t) => t.currency === 'KWD')!;
  assert.strictEqual(kwd.total, 12.345);
  assert.strictEqual(kwd.myShare, 6.173);

  const jpy = summary.totalsByCurrency.find((t) => t.currency === 'JPY')!;
  assert.strictEqual(jpy.total, 1500);
  assert.strictEqual(jpy.myShare, 750);
});

// 6. Personal group / personal expense without explicit splits assigns fair share cleanly
test('6. Handles personal group expenses with empty splits cleanly in Totals & Member Summary', () => {
  const solo: GroupMember[] = [MEMBERS[0]];
  const expenses: TotalsExpense[] = [
    mkExp({
      id: 'p1',
      amount: 450,
      currency: 'INR',
      paidBy: 'u1',
      splits: [],
      isPersonal: true,
    }),
    mkExp({
      id: 'p2',
      amount: 150,
      currency: 'INR',
      paidBy: 'u1',
      splits: [{ userId: 'u1', amount: 150, type: 'equal' }],
      isPersonal: true,
    }),
  ];

  const summary = computeGroupTotalsSummary(expenses, {
    userId: 'u1',
    fallbackCurrency: 'INR',
    isPersonalGroup: true,
  });

  assert.strictEqual(summary.totalExpensesAmount, 600);
  assert.strictEqual(summary.myPaidAmount, 600);
  assert.strictEqual(summary.myShareAmount, 600);
  assert.strictEqual(summary.billCount, 2);

  const memberGroups = computeGroupMemberTotalsByCurrency({
    members: solo,
    expenses,
    fallbackCurrency: 'INR',
    currentUser: { uid: 'u1', name: 'Alice' },
    isPersonalGroup: true,
  });

  assert.strictEqual(memberGroups.length, 1);
  assert.strictEqual(memberGroups[0].members[0].totalPaid, 600);
  assert.strictEqual(memberGroups[0].members[0].totalShare, 600);
  assert.strictEqual(memberGroups[0].members[0].net, 0);
});

// 7. Totals sum conservation across all members per currency
test('7. Member totalPaid and totalShare sum strictly to currency totalExpenses and net sums to 0', () => {
  const expenses: TotalsExpense[] = [
    mkExp({
      id: 'm1',
      amount: 100,
      currency: 'INR',
      paidBy: 'u1',
      splits: [
        { userId: 'u1', amount: 33.34, type: 'equal' },
        { userId: 'u2', amount: 33.33, type: 'equal' },
        { userId: 'u3', amount: 33.33, type: 'equal' },
      ],
    }),
    mkExp({
      id: 'm2',
      amount: 250,
      currency: 'INR',
      paidBy: 'u2',
      splits: [
        { userId: 'u1', amount: 125, type: 'equal' },
        { userId: 'u3', amount: 125, type: 'equal' },
      ],
    }),
  ];

  const summary = computeGroupTotalsSummary(expenses, { userId: 'u1', fallbackCurrency: 'INR' });
  const groups = computeGroupMemberTotalsByCurrency({
    members: MEMBERS,
    expenses,
    fallbackCurrency: 'INR',
    currentUser: { uid: 'u1' },
  });

  const inr = groups[0];
  const paidSum = inr.members.reduce((s, m) => s + m.totalPaid, 0);
  const shareSum = inr.members.reduce((s, m) => s + m.totalShare, 0);
  const netSum = inr.members.reduce((s, m) => s + m.net, 0);

  assert.ok(Math.abs(paidSum - summary.totalExpensesAmount) < 1e-6);
  assert.ok(Math.abs(shareSum - summary.totalExpensesAmount) < 1e-6);
  assert.ok(Math.abs(netSum) < 1e-6);
});

// 8. Screen integration check: GroupDetailsScreen uses calculator & totalBillCount
test('8. GroupDetailsScreen wires groupTotalsCalculator and renders totalBillCount for Number of Bills', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/screens/GroupDetailsScreen.tsx'), 'utf8');
  assert.ok(src.includes('computeGroupTotalsSummary'));
  assert.ok(src.includes('computeGroupMemberTotalsByCurrency'));
  assert.ok(src.includes('resolveGroupActiveCurrencies'));
  assert.ok(src.includes('{totalBillCount}'), 'Number of Bills card must render active totalBillCount');
  assert.ok(!src.includes('<Text style={styles.gridCardValue}>{expenses.length}</Text>'));
});

console.log(`\nTotals Tests: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
