import assert from 'assert';
import {
  computeNetBalances,
  computeNetBalancesByCurrency,
  optimizeSettlements,
  getDirectPairwiseSettlements,
  calculateGroupSettlementsByCurrency,
  getUserCurrencyBalances,
  computeDetailedFriendBalance,
  computeFriendBalances,
  parseExpensePayers,
  getUserPaidInExpense,
  getUserShareInExpense,
  getUserNetImpactInExpense,
  getCurrencyMinUnit,
  roundToCurrency,
} from '../src/utils/balanceCalculator';
import {
  toCents,
  fromCents,
  formatCents,
  distributeCentsEqually,
  distributeCentsByPercentages,
  distributeCentsByShares,
  calculateAdjustmentSplits,
  calculateItemizedSplits,
  validatePercentages,
  validateExactSplits,
  inferShareRatiosFromAmounts,
  ItemizedBillItem,
} from '../src/utils/splitMath';
import {
  getCurrencyDecimals,
  normalizeCurrencyCode,
  isValidFinancialAmount,
} from '../src/utils/currency';
import {
  aggregateMonthlyStats,
  filterExpensesByScopeAndMonth,
  isolateByCurrency,
  ScopedExpense,
} from '../src/utils/statisticsAnalytics';
import {
  generateGroupCsv,
  generateGroupSummary,
  generateAllUserDataCsv,
} from '../src/services/exportService';
import {
  CurrencyConversionRecord,
  Expense,
  Group,
  GroupMember,
  Settlement,
} from '../src/types';

// ─── Harness ──────────────────────────────────────────────────────────────────
let totalTests = 0;
let passedTests = 0;
let failedTests = 0;

function section(title: string) {
  console.log(`\n─── ${title} ─────────────────────────────────────────────`);
}

function test(name: string, fn: () => void) {
  totalTests++;
  try {
    fn();
    passedTests++;
    console.log(`  ✅ [PASS] ${name}`);
  } catch (err: any) {
    failedTests++;
    console.error(`  ❌ [FAIL] ${name}`);
    console.error(`     ${err?.message || err}`);
  }
}

function approxEq(a: number, b: number, eps = 0.002, label = '') {
  if (Math.abs(a - b) > eps) {
    throw new Error(`${label ? `${label}: ` : ''}expected ${a} ≈ ${b} (±${eps})`);
  }
}

const makeMember = (id: string, name: string): GroupMember => ({
  userId: id,
  userName: name,
  role: 'member',
  joinedAt: new Date('2026-01-01T00:00:00Z'),
});

const MEMBERS_4: GroupMember[] = [
  makeMember('u1', 'Alice'),
  makeMember('u2', 'Bob'),
  makeMember('u3', 'Charlie'),
  makeMember('u4', 'Diana'),
];

const GROUP_INR: Group = {
  id: 'g_inr',
  name: 'Goa Trip',
  type: 'trip',
  currency: 'INR',
  joinCode: 'GOA1',
  createdBy: 'u1',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  memberIds: ['u1', 'u2', 'u3', 'u4'],
};

// Deterministic Mulberry32 PRNG for reproducible property tests
function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─── PHASE 2: MULTI-CURRENCY PRECISION, SELECTION & ISOLATION ─────────────────
section('PHASE 2: Multi-Currency Precision, Rounding & Balance Isolation');

test('2.1 Currency decimal precision (INR/USD=2, JPY=0, KWD=3)', () => {
  assert.strictEqual(getCurrencyDecimals('INR'), 2);
  assert.strictEqual(getCurrencyDecimals('USD'), 2);
  assert.strictEqual(getCurrencyDecimals('EUR'), 2);
  assert.strictEqual(getCurrencyDecimals('JPY'), 0);
  assert.strictEqual(getCurrencyDecimals('KWD'), 3);

  assert.strictEqual(toCents(1000, 'JPY'), 1000);
  assert.strictEqual(fromCents(1000, 'JPY'), 1000);
  assert.strictEqual(toCents('12.345', 'KWD'), 12345);
  assert.strictEqual(fromCents(12345, 'KWD'), 12.345);
  assert.strictEqual(toCents(0.1 + 0.2, 'USD'), 30);
  assert.strictEqual(toCents(19.99, 'USD'), 1999);
  assert.strictEqual(formatCents(12345, 'د.ك', 'KWD'), 'د.ك12.345');
  assert.strictEqual(formatCents(1000, '¥', 'JPY'), '¥1000');
});

test('2.2 Equal split minor-unit conservation in JPY (0 decimals) & KWD (3 decimals)', () => {
  const jpyShares = distributeCentsEqually(toCents(1000, 'JPY'), 3);
  assert.deepStrictEqual(jpyShares, [334, 333, 333]);
  assert.strictEqual(
    jpyShares.reduce((s, x) => s + x, 0),
    1000
  );

  const kwdShares = distributeCentsEqually(toCents(10.0, 'KWD'), 3);
  assert.deepStrictEqual(kwdShares, [3334, 3333, 3333]);
  const kwdDecimals = kwdShares.map((m) => fromCents(m, 'KWD'));
  assert.deepStrictEqual(kwdDecimals, [3.334, 3.333, 3.333]);
  approxEq(
    kwdDecimals.reduce((s, x) => s + x, 0),
    10.0,
    0.0001
  );
});

test('2.3 Financial amount validation respects JPY (0 decimals) and KWD (3 decimals)', () => {
  assert.strictEqual(isValidFinancialAmount(1, 'JPY').isValid, true);
  assert.strictEqual(isValidFinancialAmount(0, 'JPY').isValid, false);
  assert.strictEqual(isValidFinancialAmount(-5, 'USD').isValid, false);
  assert.strictEqual(isValidFinancialAmount(0.001, 'KWD').isValid, true);
  assert.strictEqual(isValidFinancialAmount(0.001, 'USD').isValid, false);
  assert.strictEqual(getCurrencyMinUnit('JPY'), 1);
  assert.strictEqual(getCurrencyMinUnit('KWD'), 0.001);
  assert.strictEqual(getCurrencyMinUnit('INR'), 0.01);
});

test('2.4 Strict currency isolation across INR, USD, EUR, JPY, KWD (never cross-netted)', () => {
  const expenses: Expense[] = [
    {
      id: 'e_inr',
      groupId: 'g1',
      createdBy: 'u1',
      paidBy: 'u1',
      description: 'Hotel INR',
      amount: 10000,
      currency: 'INR',
      splitType: 'equal',
      splits: [
        { userId: 'u1', amount: 5000, type: 'equal' },
        { userId: 'u2', amount: 5000, type: 'equal' },
      ],
      tags: [],
      createdAt: new Date('2026-02-01'),
      updatedAt: new Date('2026-02-01'),
    },
    {
      id: 'e_usd',
      groupId: 'g1',
      createdBy: 'u2',
      paidBy: 'u2',
      description: 'Flight USD',
      amount: 200,
      currency: 'USD',
      splitType: 'equal',
      splits: [
        { userId: 'u1', amount: 100, type: 'equal' },
        { userId: 'u2', amount: 100, type: 'equal' },
      ],
      tags: [],
      createdAt: new Date('2026-02-02'),
      updatedAt: new Date('2026-02-02'),
    },
    {
      id: 'e_eur',
      groupId: 'g1',
      createdBy: 'u1',
      paidBy: 'u1',
      description: 'Museum EUR',
      amount: 100,
      currency: 'EUR',
      splitType: 'equal',
      splits: [
        { userId: 'u1', amount: 50, type: 'equal' },
        { userId: 'u2', amount: 50, type: 'equal' },
      ],
      tags: [],
      createdAt: new Date('2026-02-03'),
      updatedAt: new Date('2026-02-03'),
    },
    {
      id: 'e_jpy',
      groupId: 'g1',
      createdBy: 'u2',
      paidBy: 'u2',
      description: 'Ramen JPY',
      amount: 3000,
      currency: 'JPY',
      splitType: 'equal',
      splits: [
        { userId: 'u1', amount: 1500, type: 'equal' },
        { userId: 'u2', amount: 1500, type: 'equal' },
      ],
      tags: [],
      createdAt: new Date('2026-02-04'),
      updatedAt: new Date('2026-02-04'),
    },
    {
      id: 'e_kwd',
      groupId: 'g1',
      createdBy: 'u1',
      paidBy: 'u1',
      description: 'Coffee KWD',
      amount: 6.333,
      currency: 'KWD',
      splitType: 'equal',
      splits: [
        { userId: 'u1', amount: 3.167, type: 'equal' },
        { userId: 'u2', amount: 3.166, type: 'equal' },
      ],
      tags: [],
      createdAt: new Date('2026-02-05'),
      updatedAt: new Date('2026-02-05'),
    },
  ];

  const byCurr = computeNetBalancesByCurrency(expenses, MEMBERS_4.slice(0, 2), []);
  assert.strictEqual(byCurr.size, 5);
  assert.strictEqual(byCurr.get('INR')?.get('u1'), 5000);
  assert.strictEqual(byCurr.get('INR')?.get('u2'), -5000);
  assert.strictEqual(byCurr.get('USD')?.get('u1'), -100);
  assert.strictEqual(byCurr.get('USD')?.get('u2'), 100);
  assert.strictEqual(byCurr.get('EUR')?.get('u1'), 50);
  assert.strictEqual(byCurr.get('JPY')?.get('u1'), -1500);
  assert.strictEqual(byCurr.get('KWD')?.get('u1'), 3.166);
  assert.strictEqual(byCurr.get('KWD')?.get('u2'), -3.166);

  const userBalances = getUserCurrencyBalances(expenses, MEMBERS_4.slice(0, 2), [], 'u1');
  assert.strictEqual(userBalances.length, 5, 'User must see 5 separate currency balances');

  for (const simplify of [true, false]) {
    const settlementsByCurr = calculateGroupSettlementsByCurrency(
      expenses,
      MEMBERS_4.slice(0, 2),
      [],
      simplify
    );
    assert.strictEqual(settlementsByCurr.size, 5, `simplify=${simplify} must produce 5 isolated currency buckets`);
    assert.strictEqual(settlementsByCurr.get('INR')?.[0]?.amount, 5000);
    assert.strictEqual(settlementsByCurr.get('USD')?.[0]?.amount, 100);
    assert.strictEqual(settlementsByCurr.get('EUR')?.[0]?.amount, 50);
    assert.strictEqual(settlementsByCurr.get('JPY')?.[0]?.amount, 1500);
    assert.strictEqual(settlementsByCurr.get('KWD')?.[0]?.amount, 3.166);
  }
});

test('2.5 Explicit conversion record adjusts target & source currency only when explicit record exists', () => {
  const expenses: Expense[] = [
    {
      id: 'e_usd',
      groupId: 'g1',
      createdBy: 'u1',
      paidBy: 'u1',
      description: 'Hostel',
      amount: 100,
      currency: 'USD',
      splitType: 'equal',
      splits: [
        { userId: 'u1', amount: 50, type: 'equal' },
        { userId: 'u2', amount: 50, type: 'equal' },
      ],
      tags: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];

  // Without conversion: u2 owes u1 $50 USD
  const rawMap = calculateGroupSettlementsByCurrency(expenses, MEMBERS_4.slice(0, 2), [], true);
  assert.strictEqual(rawMap.size, 1);
  assert.strictEqual(rawMap.get('USD')?.[0]?.amount, 50);

  // Explicit conversion of $50 USD -> ₹4250 INR created by debtor u2
  const conv: CurrencyConversionRecord = {
    id: 'conv1',
    groupId: 'g1',
    createdBy: 'u2',
    sourceCurrency: 'USD',
    targetCurrency: 'INR',
    sourceAmountMinor: 5000,
    targetAmountMinor: 425000,
    exchangeRate: 85,
    rateTimestamp: Date.now(),
    rateSource: 'live',
    createdAt: new Date(),
  };

  const convertedBal = computeNetBalancesByCurrency(expenses, MEMBERS_4.slice(0, 2), [], [conv]);
  assert.strictEqual(convertedBal.get('USD')?.get('u2'), 0, 'u2 USD debt must clear after explicit conversion');
  assert.strictEqual(convertedBal.get('INR')?.get('u2'), -4250, 'u2 INR balance must reflect converted obligation');
  assert.strictEqual(expenses[0].currency, 'USD', 'Historical expense currency must never mutate');
});

// ─── PHASE 3 & 4: COMPLEX ADD EXPENSE & SPLIT ENGINE ──────────────────────────
section('PHASE 3 & 4: Split Math, Multi-Payer Parsing & Edge Cases');

test('4.1 Multi-payer parsing (__MULTIPLE__ + payer:<uid>:<amount>) & independent participants', () => {
  // Payers: u1 paid 600, u2 paid 400. Participants: u3 & u4 owe 500 each! (Payers != participants)
  const exp: Expense = {
    id: 'e_mp',
    groupId: 'g1',
    createdBy: 'u1',
    paidBy: '__MULTIPLE__',
    description: 'Group Villa Advance',
    amount: 1000,
    currency: 'INR',
    splitType: 'equal',
    splits: [
      { userId: 'u3', amount: 500, type: 'equal' },
      { userId: 'u4', amount: 500, type: 'equal' },
    ],
    tags: ['Accommodation', 'payer:u1:600.00', 'payer:u2:400.00'],
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const payers = parseExpensePayers(exp);
  assert.strictEqual(payers.length, 2);
  assert.strictEqual(getUserPaidInExpense(exp, 'u1'), 600);
  assert.strictEqual(getUserPaidInExpense(exp, 'u2'), 400);
  assert.strictEqual(getUserPaidInExpense(exp, 'u3'), 0);
  assert.strictEqual(getUserShareInExpense(exp, 'u1'), 0);
  assert.strictEqual(getUserShareInExpense(exp, 'u3'), 500);
  assert.deepStrictEqual(getUserNetImpactInExpense(exp, 'u1'), { paid: 600, share: 0, net: 600 });
  assert.deepStrictEqual(getUserNetImpactInExpense(exp, 'u3'), { paid: 0, share: 500, net: -500 });

  const balances = computeNetBalances([exp], MEMBERS_4, []);
  assert.strictEqual(balances.get('u1'), 600);
  assert.strictEqual(balances.get('u2'), 400);
  assert.strictEqual(balances.get('u3'), -500);
  assert.strictEqual(balances.get('u4'), -500);
  let sum = 0;
  balances.forEach((v) => (sum += v));
  approxEq(sum, 0, 0.001, 'Net contribution sum must be zero');
});

test('4.2 Percentage split decimal rounding & strict negative/>100% validation', () => {
  assert.strictEqual(
    validatePercentages([
      { id: 'u1', pct: 120 },
      { id: 'u2', pct: -20 },
    ]).isValid,
    false,
    'Must reject negative or >100% even when sum === 100%'
  );

  const valid = validatePercentages([
    { id: 'u1', pct: 33.33 },
    { id: 'u2', pct: 33.33 },
    { id: 'u3', pct: 33.34 },
  ]);
  assert.strictEqual(valid.isValid, true);

  const alloc = distributeCentsByPercentages(toCents(1000, 'USD'), [
    { id: 'u1', pct: 33.33 },
    { id: 'u2', pct: 33.33 },
    { id: 'u3', pct: 33.34 },
  ]);
  const sum = alloc.reduce((s, a) => s + a.cents, 0);
  assert.strictEqual(sum, 100000);
});

test('4.3 Exact split validation rejects negative shares & validates currency precision', () => {
  const negCheck = validateExactSplits(10000, [
    { id: 'u1', cents: 15000 },
    { id: 'u2', cents: -5000 },
  ]);
  assert.strictEqual(negCheck.isValid, false);

  const kwdMismatch = validateExactSplits(
    10000,
    [
      { id: 'u1', cents: 5000 },
      { id: 'u2', cents: 4500 },
    ],
    'د.ك',
    'KWD'
  );
  assert.strictEqual(kwdMismatch.isValid, false);
  assert.ok(kwdMismatch.errorMessage?.includes('0.500'), 'Should format diff in KWD 3-decimal precision');
});

test('4.4 Shares ratio split & round-trip GCD ratio inference on Edit', () => {
  const sharesAlloc = distributeCentsByShares(toCents(100, 'USD'), [
    { id: 'u1', shares: 1 },
    { id: 'u2', shares: 2 },
    { id: 'u3', shares: 3 },
  ]);
  assert.strictEqual(
    sharesAlloc.reduce((s, x) => s + x.cents, 0),
    10000
  );
  const exactMultipleAlloc = distributeCentsByShares(toCents(600, 'USD'), [
    { id: 'u1', shares: 1 },
    { id: 'u2', shares: 2 },
    { id: 'u3', shares: 3 },
  ]);
  const inferred = inferShareRatiosFromAmounts(exactMultipleAlloc.map((s) => s.cents));
  assert.deepStrictEqual(inferred, [1, 2, 3]);
});

test('4.5 Adjustment split (+50 / -50 / 0) & non-zero rejection', () => {
  const validAdj = calculateAdjustmentSplits(
    30000,
    ['u1', 'u2', 'u3'],
    { u1: 5000, u2: -5000, u3: 0 }
  );
  assert.strictEqual(validAdj.isValid, true);
  assert.strictEqual(
    validAdj.splits.reduce((s, x) => s + x.cents, 0),
    30000
  );
  assert.strictEqual(validAdj.splits.find((s) => s.id === 'u1')?.cents, 15000);
  assert.strictEqual(validAdj.splits.find((s) => s.id === 'u2')?.cents, 5000);
  assert.strictEqual(validAdj.splits.find((s) => s.id === 'u3')?.cents, 10000);

  const badAdj = calculateAdjustmentSplits(30000, ['u1', 'u2', 'u3'], { u1: 5000, u2: 0 });
  assert.strictEqual(badAdj.isValid, false);
});

test('4.6 Itemized bill with shared dishes, exclusive drinks, tax & tip conserves grandTotal', () => {
  const items: ItemizedBillItem[] = [
    { id: 'i1', title: 'Pizza', amountCents: 2000, assignedMemberIds: ['u1', 'u2', 'u3'] },
    { id: 'i2', title: 'Steak', amountCents: 3000, assignedMemberIds: ['u1'] },
    { id: 'i3', title: 'Salad', amountCents: 1000, assignedMemberIds: ['u2', 'u3'] },
  ];
  const result = calculateItemizedSplits(items, 540, 960, ['u1', 'u2', 'u3']);
  assert.strictEqual(result.isValid, true);
  assert.strictEqual(result.grandTotalCents, 7500);
  const memberSum = Object.values(result.memberTotals).reduce((s, m) => s + m.totalCents, 0);
  assert.strictEqual(memberSum, 7500);
});

test('4.7 Malformed payer tags fall back cleanly without crashing or double-counting', () => {
  const exp: Expense = {
    id: 'e_malformed',
    groupId: 'g1',
    createdBy: 'u1',
    paidBy: '__MULTIPLE__',
    description: 'Corrupted tags edge case',
    amount: 500,
    currency: 'INR',
    splitType: 'equal',
    splits: [
      { userId: 'u1', amount: 250, type: 'equal' },
      { userId: 'u2', amount: 250, type: 'equal' },
    ],
    tags: ['payer:u1:invalid', 'payer::200', 'payer:u2:500'],
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const payers = parseExpensePayers(exp);
  assert.deepStrictEqual(payers, [{ userId: 'u2', amount: 500 }]);

  // Empty/non-positive tags fall back to createdBy
  const fallbackExp: Expense = { ...exp, tags: ['payer:u1:0', 'payer:u2:-10'] };
  assert.deepStrictEqual(parseExpensePayers(fallbackExp), [{ userId: 'u1', amount: 500 }]);
});

test('4.8 Exact Reference Suite: Phase 4 Tests 1-3, 10 (INR 99,99,999.99 overflow guard) & Phase 5.3 step-by-step settlement', () => {
  // Phase 4 Test 3 & Phase 5.3: 10,000 INR (A:6000, B:4000; splits 1000/2000/3000/4000)
  const exp3: Expense = {
    id: 'ref_t3',
    groupId: 'g_ref',
    createdBy: 'u1',
    paidBy: '__MULTIPLE__',
    description: 'Villa Booking',
    amount: 10000,
    currency: 'INR',
    splitType: 'unequal',
    splits: [
      { userId: 'u1', amount: 1000, type: 'unequal' },
      { userId: 'u2', amount: 2000, type: 'unequal' },
      { userId: 'u3', amount: 3000, type: 'unequal' },
      { userId: 'u4', amount: 4000, type: 'unequal' },
    ],
    tags: ['payer:u1:6000.00', 'payer:u2:4000.00'],
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  let bal = computeNetBalances([exp3], MEMBERS_4, []);
  assert.strictEqual(bal.get('u1'), 5000);
  assert.strictEqual(bal.get('u2'), 2000);
  assert.strictEqual(bal.get('u3'), -3000);
  assert.strictEqual(bal.get('u4'), -4000);

  // Step-by-step settlement verification (5.3)
  const s1: Settlement = {
    id: 'ref_s1',
    groupId: 'g_ref',
    fromUserId: 'u4',
    toUserId: 'u1',
    fromUserName: 'Diana',
    toUserName: 'Alice',
    amount: 4000,
    currency: 'INR',
    status: 'completed',
    createdAt: new Date(),
  };
  bal = computeNetBalances([exp3], MEMBERS_4, [s1]);
  assert.strictEqual(bal.get('u1'), 1000);
  assert.strictEqual(bal.get('u4'), 0);

  const s2: Settlement = { ...s1, id: 'ref_s2', fromUserId: 'u3', toUserId: 'u1', fromUserName: 'Charlie', amount: 1000 };
  bal = computeNetBalances([exp3], MEMBERS_4, [s1, s2]);
  assert.strictEqual(bal.get('u1'), 0);
  assert.strictEqual(bal.get('u3'), -2000);

  const s3: Settlement = { ...s1, id: 'ref_s3', fromUserId: 'u3', toUserId: 'u2', fromUserName: 'Charlie', toUserName: 'Bob', amount: 2000 };
  bal = computeNetBalances([exp3], MEMBERS_4, [s1, s2, s3]);
  assert.strictEqual(bal.get('u1'), 0);
  assert.strictEqual(bal.get('u2'), 0);
  assert.strictEqual(bal.get('u3'), 0);
  assert.strictEqual(bal.get('u4'), 0);

  // Phase 4 Test 10: Large amount 99,99,999.99 INR (no overflow in minor units)
  const largeAmt = 9999999.99;
  const largeMinor = toCents(largeAmt, 'INR');
  assert.strictEqual(largeMinor, 999999999);
  const largeDist = distributeCentsEqually(largeMinor, 3);
  assert.strictEqual(largeDist.reduce((s, x) => s + x, 0), 999999999);
  const largeExp: Expense = {
    id: 'ref_t10',
    groupId: 'g_ref',
    createdBy: 'u1',
    paidBy: '__MULTIPLE__',
    description: 'Large Purchase',
    amount: largeAmt,
    currency: 'INR',
    splitType: 'equal',
    splits: [
      { userId: 'u1', amount: fromCents(largeDist[0], 'INR'), type: 'equal' },
      { userId: 'u2', amount: fromCents(largeDist[1], 'INR'), type: 'equal' },
      { userId: 'u3', amount: fromCents(largeDist[2], 'INR'), type: 'equal' },
    ],
    tags: ['payer:u1:5999999.99', 'payer:u2:4000000.00'],
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const largeBal = computeNetBalances([largeExp], MEMBERS_4.slice(0, 3), []);
  let largeSum = 0;
  largeBal.forEach((v) => (largeSum += v));
  approxEq(largeSum, 0, 0.01, 'Large ₹99,99,999.99 net balance must sum to zero');
});

// ─── PHASE 5 & 6: SETTLEMENT INVARIANTS, EDIT & DELETE REVERSAL ───────────────
section('PHASE 5 & 6: Settlements, Overpayment, Deletion & Edit Recalculation');

test('5.1 Partial settlement, full settlement & overpayment polarity reversal', () => {
  const exp: Expense = {
    id: 'e1',
    groupId: 'g1',
    createdBy: 'u1',
    paidBy: 'u1',
    description: 'Flight',
    amount: 1000,
    currency: 'INR',
    splitType: 'equal',
    splits: [
      { userId: 'u1', amount: 500, type: 'equal' },
      { userId: 'u2', amount: 500, type: 'equal' },
    ],
    tags: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  // Partial payment 200: remaining 300
  const sPartial: Settlement = {
    id: 's1',
    groupId: 'g1',
    fromUserId: 'u2',
    toUserId: 'u1',
    fromUserName: 'Bob',
    toUserName: 'Alice',
    amount: 200,
    currency: 'INR',
    status: 'completed',
    createdAt: new Date(),
  };
  let suggested = calculateGroupSettlementsByCurrency([exp], MEMBERS_4.slice(0, 2), [sPartial], true).get('INR') || [];
  assert.strictEqual(suggested[0]?.amount, 300);

  // Second partial payment 300: fully settled
  const sRest: Settlement = { ...sPartial, id: 's2', amount: 300 };
  suggested = calculateGroupSettlementsByCurrency([exp], MEMBERS_4.slice(0, 2), [sPartial, sRest], true).get('INR') || [];
  assert.strictEqual(suggested.length, 0);

  // Overpayment of 700 instead of 500 reverses debt so u1 owes u2 200
  const sOverpay: Settlement = { ...sPartial, id: 's_over', amount: 700 };
  suggested = calculateGroupSettlementsByCurrency([exp], MEMBERS_4.slice(0, 2), [sOverpay], true).get('INR') || [];
  assert.strictEqual(suggested.length, 1);
  assert.strictEqual(suggested[0].fromUserId, 'u1');
  assert.strictEqual(suggested[0].toUserId, 'u2');
  assert.strictEqual(suggested[0].amount, 200);
});

test('5.2 Deleted settlement & deleted expense reverse balances in both simplified & direct mode', () => {
  const exp: Expense = {
    id: 'e1',
    groupId: 'g1',
    createdBy: 'u1',
    paidBy: 'u1',
    description: 'Tickets',
    amount: 600,
    currency: 'INR',
    splitType: 'equal',
    splits: [
      { userId: 'u1', amount: 300, type: 'equal' },
      { userId: 'u2', amount: 300, type: 'equal' },
    ],
    tags: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const deletedSett: Settlement = {
    id: 's_del',
    groupId: 'g1',
    fromUserId: 'u2',
    toUserId: 'u1',
    fromUserName: 'Bob',
    toUserName: 'Alice',
    amount: 300,
    currency: 'INR',
    status: 'completed',
    createdAt: new Date(),
    isDeleted: true,
  };

  for (const simplify of [true, false]) {
    const res = calculateGroupSettlementsByCurrency(
      [exp],
      MEMBERS_4.slice(0, 2),
      [deletedSett],
      simplify
    ).get('INR') || [];
    assert.strictEqual(res.length, 1);
    assert.strictEqual(res[0].amount, 300);

    const afterExpDel = calculateGroupSettlementsByCurrency(
      [{ ...exp, isDeleted: true }],
      MEMBERS_4.slice(0, 2),
      [deletedSett],
      simplify
    ).get('INR') || [];
    assert.strictEqual(afterExpDel.length, 0);
  }
});

test('6.1 Editing expense replaces old impact cleanly across payer, split type & currency', () => {
  const before: Expense = {
    id: 'e_edit',
    groupId: 'g1',
    createdBy: 'u1',
    paidBy: 'u1',
    description: 'Dinner',
    amount: 300,
    currency: 'INR',
    splitType: 'equal',
    splits: [
      { userId: 'u1', amount: 150, type: 'equal' },
      { userId: 'u2', amount: 150, type: 'equal' },
    ],
    tags: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  // Edited: changed currency INR -> USD, payer -> __MULTIPLE__ (u1: 80, u2: 20), split -> 60/40
  const edited: Expense = {
    ...before,
    currency: 'USD',
    amount: 100,
    paidBy: '__MULTIPLE__',
    splitType: 'unequal',
    splits: [
      { userId: 'u1', amount: 60, type: 'unequal' },
      { userId: 'u2', amount: 40, type: 'unequal' },
    ],
    tags: ['payer:u1:80.00', 'payer:u2:20.00'],
    updatedAt: new Date(Date.now() + 1000),
  };

  const balMap = computeNetBalancesByCurrency([edited], MEMBERS_4.slice(0, 2), []);
  assert.strictEqual(balMap.get('INR'), undefined, 'Old INR balance must be completely gone');
  assert.strictEqual(balMap.get('USD')?.get('u1'), 20);
  assert.strictEqual(balMap.get('USD')?.get('u2'), -20);
});

// ─── PHASE 7: PERSONAL VS GROUP ISOLATION ─────────────────────────────────────
section('PHASE 7: Personal vs Shared Expense Isolation');

test('7.1 Personal expenses isolated from shared group/friend balances', () => {
  const sharedGroup: Group = GROUP_INR;
  const targetMonth = new Date('2026-05-15T12:00:00Z');

  const personalExp: ScopedExpense = {
    id: 'p1',
    groupId: 'personal_u1',
    createdBy: 'u1',
    paidBy: 'u1',
    description: 'Personal Coffee',
    amount: 250,
    currency: 'INR',
    splitType: 'equal',
    splits: [{ userId: 'u1', amount: 250, type: 'equal' }],
    tags: [],
    createdAt: new Date('2026-05-10T10:00:00Z'),
    updatedAt: new Date('2026-05-10T10:00:00Z'),
    isPersonal: true,
    groupName: 'Personal Expenses',
  };
  const sharedExp: ScopedExpense = {
    id: 'g1',
    groupId: sharedGroup.id,
    createdBy: 'u1',
    paidBy: 'u1',
    description: 'Shared Taxi',
    amount: 400,
    currency: 'INR',
    splitType: 'equal',
    splits: [
      { userId: 'u1', amount: 200, type: 'equal' },
      { userId: 'u2', amount: 200, type: 'equal' },
    ],
    tags: [],
    createdAt: new Date('2026-05-11T10:00:00Z'),
    updatedAt: new Date('2026-05-11T10:00:00Z'),
    isPersonal: false,
    groupName: 'Goa Trip',
  };

  const friendBal = computeDetailedFriendBalance(
    'u1',
    'u2',
    'Bob',
    [{ groupId: sharedGroup.id, groupName: sharedGroup.name, members: MEMBERS_4, expenses: [sharedExp], settlements: [] }],
    [],
    []
  );
  assert.strictEqual(friendBal.netBalance, 200);

  const allStats = aggregateMonthlyStats(
    isolateByCurrency(filterExpensesByScopeAndMonth([personalExp, sharedExp], targetMonth, 'all'), 'INR'),
    'u1'
  );
  const sharedStats = aggregateMonthlyStats(
    isolateByCurrency(filterExpensesByScopeAndMonth([personalExp, sharedExp], targetMonth, 'shared'), 'INR'),
    'u1'
  );
  const personalStats = aggregateMonthlyStats(
    isolateByCurrency(filterExpensesByScopeAndMonth([personalExp, sharedExp], targetMonth, 'personal'), 'INR'),
    'u1'
  );

  assert.strictEqual(allStats.totalYourShare, 450); // 250 + 200
  assert.strictEqual(sharedStats.totalYourShare, 200);
  assert.strictEqual(personalStats.totalYourShare, 250);
  assert.strictEqual(sharedStats.totalYouPaid, 400);
  assert.strictEqual(personalStats.totalYouPaid, 250);
});

// ─── PHASE 8: OFFLINE MERGE CONFLICT & UID MIGRATION LOGIC SIMULATION ──────────
section('PHASE 8: Offline Sync Queue & Guest-to-Google UID Rewriting');

test('8.1 Sync merge timestamp guard & pending queue idempotency simulation', () => {
  type QueueItem = { id: number; entityId: string; status: 'pending' | 'processing' | 'done' | 'failed' };
  const queue: QueueItem[] = [
    { id: 1, entityId: 'exp_1', status: 'done' },
    { id: 2, entityId: 'exp_1', status: 'pending' },
  ];
  const shouldMarkSynced = (entityId: string) =>
    !queue.some((q) => q.entityId === entityId && ['pending', 'processing', 'failed'].includes(q.status));

  assert.strictEqual(shouldMarkSynced('exp_1'), false);

  queue[1].status = 'done';
  assert.strictEqual(shouldMarkSynced('exp_1'), true);

  const canOverwriteLocal = (
    local: { syncStatus: string; updatedAt: number } | undefined,
    remoteUpdatedAt: number
  ) => {
    if (!local) return true;
    if (local.syncStatus === 'pending') return false;
    if (local.updatedAt > remoteUpdatedAt) return false;
    return true;
  };

  assert.strictEqual(canOverwriteLocal({ syncStatus: 'pending', updatedAt: 100 }, 200), false);
  assert.strictEqual(canOverwriteLocal({ syncStatus: 'synced', updatedAt: 300 }, 200), false);
  assert.strictEqual(canOverwriteLocal({ syncStatus: 'synced', updatedAt: 100 }, 200), true);
});

test('8.2 Guest-to-Google UID migration preserves multi-payer payer:<uid>:<amount> tags', () => {
  const anonUid = 'anon_123';
  const googleUid = 'goog_999';
  const oldTags = ['Food', `payer:${anonUid}:75.50`, 'payer:u2:24.50'];
  const prefix = `payer:${anonUid}:`;
  const migratedTags = oldTags.map((t) =>
    t.startsWith(prefix) ? `payer:${googleUid}:${t.slice(prefix.length)}` : t
  );
  const migratedExp: Expense = {
    id: 'e_mig',
    groupId: 'g1',
    createdBy: googleUid,
    paidBy: '__MULTIPLE__',
    description: 'Migrated Dinner',
    amount: 100,
    currency: 'INR',
    splitType: 'equal',
    splits: [
      { userId: googleUid, amount: 50, type: 'equal' },
      { userId: 'u2', amount: 50, type: 'equal' },
    ],
    tags: migratedTags,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  assert.strictEqual(getUserPaidInExpense(migratedExp, googleUid), 75.5);
  assert.strictEqual(getUserNetImpactInExpense(migratedExp, googleUid).net, 25.5);
});

// ─── PHASE 10: CROSS-SCREEN CONSISTENCY AUDIT ─────────────────────────────────
section('PHASE 10: Cross-Screen Consistency Across All Financial Engines');

test('10.1 Group Balance, Simplify Off, FriendDetails, FriendsScreen, Stats & Export agree on multi-payer USD expense', () => {
  const targetMonth = new Date('2026-06-15T12:00:00Z');
  const multiCurrUsdExp: ScopedExpense = {
    id: 'exp_cross_usd',
    groupId: GROUP_INR.id,
    createdBy: 'u1',
    paidBy: '__MULTIPLE__',
    description: 'Airport Shuttle',
    amount: 120,
    currency: 'USD',
    splitType: 'equal',
    splits: [
      { userId: 'u1', amount: 40, type: 'equal' },
      { userId: 'u2', amount: 40, type: 'equal' },
      { userId: 'u3', amount: 40, type: 'equal' },
    ],
    tags: ['Transport', 'payer:u1:90.00', 'payer:u2:30.00'],
    createdAt: new Date('2026-06-15T12:00:00Z'),
    updatedAt: new Date('2026-06-15T12:00:00Z'),
    isPersonal: false,
    groupName: GROUP_INR.name,
  };

  // Expected net: u1 = 90 - 40 = +50 USD; u2 = 30 - 40 = -10 USD; u3 = 0 - 40 = -40 USD
  const groupBalances = computeNetBalancesByCurrency([multiCurrUsdExp], MEMBERS_4, []);
  assert.strictEqual(groupBalances.get('USD')?.get('u1'), 50);
  assert.strictEqual(groupBalances.get('USD')?.get('u2'), -10);
  assert.strictEqual(groupBalances.get('USD')?.get('u3'), -40);

  // HomeScreen / GroupDetailsScreen settle-up engine
  const usdSettlements = calculateGroupSettlementsByCurrency([multiCurrUsdExp], MEMBERS_4, [], true).get('USD') || [];
  assert.strictEqual(
    usdSettlements.reduce((s, x) => s + x.amount, 0),
    50
  );

  // Direct pairwise (non-simplified) engine
  const pairwise = getDirectPairwiseSettlements([multiCurrUsdExp], MEMBERS_4, [], 'USD');
  assert.ok(pairwise.length >= 1);

  // Statistics engine (u1 paid 90, share 40)
  const usdStats = aggregateMonthlyStats(
    isolateByCurrency(filterExpensesByScopeAndMonth([multiCurrUsdExp], targetMonth, 'shared'), 'USD'),
    'u1'
  );
  assert.strictEqual(usdStats.totalYouPaid, 90);
  assert.strictEqual(usdStats.totalYourShare, 40);

  // Friend balances (computeFriendBalances & computeDetailedFriendBalance)
  const groupBundle = [
    { groupId: GROUP_INR.id, groupName: GROUP_INR.name, members: MEMBERS_4, expenses: [multiCurrUsdExp], settlements: [] },
  ];
  const friendList = computeFriendBalances(groupBundle, 'u1', [], [], []);
  const totalWithFriends = friendList.reduce((s, f) => s + f.netBalance, 0);
  approxEq(totalWithFriends, 50, 0.01, 'Friends total for u1 must match group net balance +50');

  const u3Detail = computeDetailedFriendBalance('u1', 'u3', 'Charlie', groupBundle, [], []);
  assert.ok(u3Detail.netBalance > 0);
  assert.strictEqual(u3Detail.transactions[0]?.currency, 'USD');

  // Export CSV & Summary (multi-payer formatted cleanly, not '__MULTIPLE__', paidByMe = Yes)
  const csv = generateGroupCsv({
    group: GROUP_INR,
    members: MEMBERS_4,
    expenses: [multiCurrUsdExp],
    settlements: [],
    dateRange: 'all',
  });
  assert.ok(!csv.includes('__MULTIPLE__'), 'Group CSV must never leak internal __MULTIPLE__ sentinel');
  assert.ok(csv.includes('Alice'), 'Group CSV must display Alice as a payer');
  assert.ok(csv.includes('Bob'), 'Group CSV must display Bob as a payer');
  assert.ok(csv.includes('"USD"'), 'Group CSV must include actual USD currency');

  const summary = generateGroupSummary({
    group: GROUP_INR,
    members: MEMBERS_4,
    expenses: [multiCurrUsdExp],
    settlements: [],
    dateRange: 'all',
  });
  assert.ok(!summary.includes('__MULTIPLE__'), 'Group summary must never leak __MULTIPLE__');
  assert.ok(summary.includes('$120.00'), 'Group summary must show $120.00 USD');

  const fullCsv = generateAllUserDataCsv([multiCurrUsdExp], 'u1');
  assert.ok(fullCsv.includes('"Yes"'), 'u1 Paid By Me must be Yes for multi-payer expense');
  assert.ok(fullCsv.includes('"40.00"'), 'u1 My Share must be 40.00');
});

// ─── PHASE 11: DETERMINISTIC PROPERTY-BASED INVARIANT TESTS ───────────────────
section('PHASE 11: Seeded Property-Based Financial Engine Fuzz Tests (500 Runs)');

test('11.1 Conservation of money, currency isolation & settlement zeroing across 500 random multi-currency scenarios', () => {
  const rng = createRng(0x20261129);
  const currencies = ['INR', 'USD', 'JPY', 'KWD'];
  const allMembers = [
    makeMember('m0', 'M0'),
    makeMember('m1', 'M1'),
    makeMember('m2', 'M2'),
    makeMember('m3', 'M3'),
    makeMember('m4', 'M4'),
    makeMember('m5', 'M5'),
  ];

  for (let run = 0; run < 500; run++) {
    const memberCount = 2 + Math.floor(rng() * 5); // 2..6 members
    const members = allMembers.slice(0, memberCount);
    const expenseCount = 1 + Math.floor(rng() * 10);
    const expenses: Expense[] = [];
    const settlements: Settlement[] = [];

    for (let eIdx = 0; eIdx < expenseCount; eIdx++) {
      const currency = currencies[Math.floor(rng() * currencies.length)];
      const decimals = getCurrencyDecimals(currency);
      const scale = Math.pow(10, decimals);
      const totalMinor = 10 + Math.floor(rng() * 50000);
      const amount = totalMinor / scale;

      const participantIds = members.filter(() => rng() > 0.35).map((m) => m.userId);
      if (participantIds.length === 0) participantIds.push(members[0].userId);

      const useShares = rng() > 0.5;
      const splitMinor = useShares
        ? distributeCentsByShares(
            totalMinor,
            participantIds.map((id) => ({ id, shares: 1 + Math.floor(rng() * 5) }))
          ).map((s) => s.cents)
        : distributeCentsEqually(totalMinor, participantIds.length);

      assert.strictEqual(
        splitMinor.reduce((s, x) => s + x, 0),
        totalMinor,
        `Run ${run}: split minor units must equal total`
      );

      const isMultiPayer = rng() > 0.65 && memberCount >= 2;
      let paidBy = members[Math.floor(rng() * memberCount)].userId;
      const tags: string[] = [];

      if (isMultiPayer) {
        paidBy = '__MULTIPLE__';
        const payerA = members[Math.floor(rng() * memberCount)].userId;
        let payerB = members[Math.floor(rng() * memberCount)].userId;
        if (payerB === payerA) payerB = members.find((m) => m.userId !== payerA)!.userId;
        const partA = Math.floor(totalMinor * (0.1 + rng() * 0.8));
        const partB = totalMinor - partA;
        if (partA > 0) tags.push(`payer:${payerA}:${(partA / scale).toFixed(decimals)}`);
        if (partB > 0) tags.push(`payer:${payerB}:${(partB / scale).toFixed(decimals)}`);
        if (partA === 0 && partB === 0) tags.push(`payer:${payerA}:${(totalMinor / scale).toFixed(decimals)}`);
      }

      expenses.push({
        id: `exp_${run}_${eIdx}`,
        groupId: 'prop_group',
        createdBy: members[0].userId,
        paidBy,
        description: `Item ${eIdx}`,
        amount,
        currency,
        splitType: useShares ? 'shares' : 'equal',
        splits: participantIds.map((uid, idx) => ({
          userId: uid,
          amount: splitMinor[idx] / scale,
          type: useShares ? 'shares' : 'equal',
        })),
        tags,
        isDeleted: rng() > 0.9,
        createdAt: new Date(2026, 0, 1 + eIdx),
        updatedAt: new Date(2026, 0, 1 + eIdx),
      });
    }

    const settCount = Math.floor(rng() * 4);
    for (let sIdx = 0; sIdx < settCount; sIdx++) {
      const curr = currencies[Math.floor(rng() * currencies.length)];
      const decimals = getCurrencyDecimals(curr);
      const from = members[Math.floor(rng() * memberCount)];
      const to = members[(members.indexOf(from) + 1) % memberCount];
      const amt = roundToCurrency(1 + rng() * 200, curr);
      settlements.push({
        id: `set_${run}_${sIdx}`,
        groupId: 'prop_group',
        fromUserId: from.userId,
        toUserId: to.userId,
        fromUserName: from.userName,
        toUserName: to.userName,
        amount: amt,
        currency: curr,
        status: 'completed',
        isDeleted: rng() > 0.85,
        createdAt: new Date(),
      });
      assert.strictEqual(decimals, getCurrencyDecimals(normalizeCurrencyCode(curr)));
    }

    const balByCurr = computeNetBalancesByCurrency(expenses, members, settlements);
    const simplified = calculateGroupSettlementsByCurrency(expenses, members, settlements, true);
    const pairwise = calculateGroupSettlementsByCurrency(expenses, members, settlements, false);

    for (const [curr, memMap] of balByCurr.entries()) {
      const simpleTol = Math.max(getCurrencyMinUnit(curr) * 2, 0.02);
      const pairTol = Math.max(getCurrencyMinUnit(curr) * members.length, 0.05);
      let netSum = 0;
      memMap.forEach((v) => (netSum += v));
      approxEq(netSum, 0, simpleTol, `Run ${run} ${curr} conservation`);

      // Applying simplified settlements settles every member to 0 in that currency
      const afterSimple = new Map(memMap);
      (simplified.get(curr) || []).forEach((s) => {
        afterSimple.set(s.fromUserId, (afterSimple.get(s.fromUserId) || 0) + s.amount);
        afterSimple.set(s.toUserId, (afterSimple.get(s.toUserId) || 0) - s.amount);
      });
      afterSimple.forEach((v, uid) => approxEq(v, 0, simpleTol, `Run ${run} ${curr} post-simplify ${uid}`));

      // Applying non-simplified pairwise settlements settles within bilateral pair rounding tolerance
      const afterPair = new Map(memMap);
      (pairwise.get(curr) || []).forEach((s) => {
        afterPair.set(s.fromUserId, (afterPair.get(s.fromUserId) || 0) + s.amount);
        afterPair.set(s.toUserId, (afterPair.get(s.toUserId) || 0) - s.amount);
      });
      afterPair.forEach((v, uid) => approxEq(v, 0, pairTol, `Run ${run} ${curr} post-pairwise ${uid}`));
    }

    // Invariant 4: Adding a separate JPY expense leaves non-JPY balances unchanged
    const inrSnapshot = new Map(balByCurr.get('INR') || []);
    const isolatedCheck = computeNetBalancesByCurrency(
      [
        ...expenses,
        {
          id: `iso_${run}`,
          groupId: 'prop_group',
          createdBy: members[0].userId,
          paidBy: members[0].userId,
          description: 'Isolated JPY',
          amount: 1000,
          currency: 'JPY',
          splitType: 'equal',
          splits: members.map((m) => ({
            userId: m.userId,
            amount: Math.floor(1000 / members.length),
            type: 'equal',
          })),
          tags: [],
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      members,
      settlements
    );
    const inrAfterJpy = isolatedCheck.get('INR') || new Map();
    inrSnapshot.forEach((val, uid) =>
      assert.strictEqual(inrAfterJpy.get(uid), val, `Run ${run}: JPY addition leaked into INR for ${uid}`)
    );
  }
});

// ─── Summary ──────────────────────────────────────────────────────────────────
console.log(`\n═══════════════════════════════════════════════════════════`);
console.log(`  FINANCIAL ENGINE AUDIT TESTS: ${passedTests}/${totalTests} PASSED (${failedTests} FAILED)`);
console.log(`═══════════════════════════════════════════════════════════\n`);
if (failedTests > 0) {
  process.exit(1);
}
