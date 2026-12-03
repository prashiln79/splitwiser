import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  toCents,
  fromCents,
  distributeCentsEqually,
  distributeCentsByShares,
  distributeCentsByPercentages,
  calculateAdjustmentSplits,
  calculateItemizedSplits,
  validatePercentages,
} from '../src/utils/splitMath';
import {
  toMinorUnit,
  fromMinorUnit,
  getCurrencyDecimals,
  isValidFinancialAmount,
  normalizeCurrencyCode,
  sanitizeCurrencyInput,
  parseStrictFinancialAmount,
  hasExcessCurrencyDecimals,
} from '../src/utils/currency';
import {
  computeNetBalances,
  computeNetBalancesByCurrency,
  calculateGroupSettlementsByCurrency,
  getUserCurrencyBalances,
  computeDetailedFriendBalance,
  computeFriendBalances,
  roundToCurrency,
} from '../src/utils/balanceCalculator';
import {
  aggregateMonthlyStats,
  filterExpensesByScopeAndMonth,
  isolateByCurrency,
  ScopedExpense,
} from '../src/utils/statisticsAnalytics';
import { filterGroupExpenses } from '../src/utils/expenseSearch';
import { detectCategory } from '../src/services/categoryDetector';
import { buildHierarchicalCategoryBreakdown } from '../src/services/categoryDetector/hierarchy';
import { buildGroupCategoryBreakdown } from '../src/services/categoryDetector/groupTemplates';
import { buildActivityTimeline } from '../src/utils/activityFeedBuilder';
import { shouldExecuteQueueItem } from '../src/sync/queuePolicy';
import { THEME_STORAGE_KEY } from '../src/theme/themeStorage';
import {
  hydrateItemizedEditState,
  parseSignedFinancialInput,
  validateItemizedInputs,
  validateMemberAmountMap,
} from '../src/utils/expenseFormValidation';
import { validateSettlementTargetAndAmount } from '../src/utils/settlementValidation';
import { resolveCategoryIconMeta } from '../src/utils/categoryIconResolver';
import {
  classifyGroupForAccountDeletion,
  shouldRequireRecentLoginForDeletion,
} from '../src/utils/accountDeletionPolicy';
import { Expense, Group, GroupMember, Settlement } from '../src/types';

console.log('\n====================================================================');
console.log('   SPLITWISER COMPREHENSIVE RELEASE READINESS & QC TEST SUITE');
console.log('====================================================================\n');

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✅ [PASS] ${name}`);
  } catch (err: any) {
    failed++;
    const msg = `${name}: ${err?.message || err}`;
    failures.push(msg);
    console.error(`  ❌ [FAIL] ${msg}`);
  }
}

const root = path.resolve(__dirname, '..');

// Deterministic Test Users
const USER_A = { id: 'user_a', name: 'Alice (Creator)' };
const USER_B = { id: 'user_b', name: 'Bob' };
const USER_C = { id: 'user_c', name: 'Charlie' };
const USER_D = { id: 'user_d', name: 'David' };

const MEMBERS_3: GroupMember[] = [
  { userId: USER_A.id, userName: USER_A.name, role: 'admin', joinedAt: new Date('2026-10-01') },
  { userId: USER_B.id, userName: USER_B.name, role: 'member', joinedAt: new Date('2026-10-01') },
  { userId: USER_C.id, userName: USER_C.name, role: 'member', joinedAt: new Date('2026-10-01') },
];

const MEMBERS_4: GroupMember[] = [
  ...MEMBERS_3,
  { userId: USER_D.id, userName: USER_D.name, role: 'member', joinedAt: new Date('2026-10-01') },
];

const GROUP_PERSONAL: Group = {
  id: 'grp_personal',
  name: 'Personal Expenses',
  type: 'personal',
  isPersonal: true,
  currency: 'INR',
  joinCode: '',
  createdBy: USER_A.id,
  createdAt: new Date('2026-10-01'),
  memberIds: [USER_A.id],
};

const GROUP_GOA: Group = {
  id: 'grp_goa',
  name: 'Goa Trip',
  type: 'trip',
  isPersonal: false,
  currency: 'INR',
  joinCode: 'GOA123',
  createdBy: USER_A.id,
  createdAt: new Date('2026-10-01'),
  memberIds: [USER_A.id, USER_B.id, USER_C.id, USER_D.id],
};

const GROUP_HOME: Group = {
  id: 'grp_home',
  name: 'Home Expenses',
  type: 'home',
  isPersonal: false,
  currency: 'INR',
  joinCode: 'HOME99',
  createdBy: USER_A.id,
  createdAt: new Date('2026-10-01'),
  memberIds: [USER_A.id, USER_B.id],
};

const mkExpense = (overrides: Partial<Expense> & { id: string; groupId: string }): Expense => ({
  createdBy: USER_A.id,
  paidBy: USER_A.id,
  description: 'Expense',
  amount: 0,
  splits: [],
  splitType: 'equal',
  currency: 'INR',
  tags: [],
  createdAt: new Date('2026-11-15T12:00:00.000Z'),
  updatedAt: new Date('2026-11-15T12:00:00.000Z'),
  syncStatus: 'synced',
  ...overrides,
});

// ─── PHASE 7: ADD EXPENSE SPLIT SCENARIOS (EXACT MINOR UNITS) ───────────────
console.log('--- PHASE 7: SPLIT MATH & EXPENSE WORKFLOWS (MINOR UNITS) ---');

check('Test A: Equal split ₹1,200 paid by A across A, B, C -> A:+80000, B:-40000, C:-40000 paise', () => {
  const totalCents = toCents(1200, 'INR');
  assert.strictEqual(totalCents, 120000);
  const shares = distributeCentsEqually(totalCents, 3);
  assert.deepStrictEqual(shares, [40000, 40000, 40000]);

  const exp = mkExpense({
    id: 'exp_a',
    groupId: GROUP_GOA.id,
    paidBy: USER_A.id,
    amount: fromCents(totalCents, 'INR'),
    splits: MEMBERS_3.map((m, idx) => ({
      userId: m.userId,
      amount: fromCents(shares[idx], 'INR'),
      type: 'equal',
    })),
  });

  const net = computeNetBalances([exp], MEMBERS_3);
  assert.strictEqual(toMinorUnit(net.get(USER_A.id)!, 'INR'), 80000);
  assert.strictEqual(toMinorUnit(net.get(USER_B.id)!, 'INR'), -40000);
  assert.strictEqual(toMinorUnit(net.get(USER_C.id)!, 'INR'), -40000);
});

check('Test B: Multiple payers ₹1,200 (A:₹700, B:₹500) across A, B, C -> A:+30000, B:+10000, C:-40000 paise', () => {
  const exp = mkExpense({
    id: 'exp_b',
    groupId: GROUP_GOA.id,
    paidBy: '__MULTIPLE__',
    amount: 1200,
    tags: ['payer:user_a:700.00', 'payer:user_b:500.00'],
    splits: MEMBERS_3.map((m) => ({ userId: m.userId, amount: 400, type: 'equal' })),
  });
  const net = computeNetBalances([exp], MEMBERS_3);
  assert.strictEqual(toMinorUnit(net.get(USER_A.id)!, 'INR'), 30000);
  assert.strictEqual(toMinorUnit(net.get(USER_B.id)!, 'INR'), 10000);
  assert.strictEqual(toMinorUnit(net.get(USER_C.id)!, 'INR'), -40000);
});

check('Test C: Unequal split ₹1,200 paid by A (600/400/200) -> A:+60000, B:-40000, C:-20000 paise', () => {
  const exp = mkExpense({
    id: 'exp_c',
    groupId: GROUP_GOA.id,
    paidBy: USER_A.id,
    amount: 1200,
    splitType: 'unequal',
    splits: [
      { userId: USER_A.id, amount: 600, type: 'unequal' },
      { userId: USER_B.id, amount: 400, type: 'unequal' },
      { userId: USER_C.id, amount: 200, type: 'unequal' },
    ],
  });
  const net = computeNetBalances([exp], MEMBERS_3);
  assert.strictEqual(toMinorUnit(net.get(USER_A.id)!, 'INR'), 60000);
  assert.strictEqual(toMinorUnit(net.get(USER_B.id)!, 'INR'), -40000);
  assert.strictEqual(toMinorUnit(net.get(USER_C.id)!, 'INR'), -20000);
});

check('Test D: Payer not participating ₹900 paid by A for B, C, D -> A:+90000, B/C/D:-30000 paise', () => {
  const exp = mkExpense({
    id: 'exp_d',
    groupId: GROUP_GOA.id,
    paidBy: USER_A.id,
    amount: 900,
    splits: [
      { userId: USER_B.id, amount: 300, type: 'equal' },
      { userId: USER_C.id, amount: 300, type: 'equal' },
      { userId: USER_D.id, amount: 300, type: 'equal' },
    ],
  });
  const net = computeNetBalances([exp], MEMBERS_4);
  assert.strictEqual(toMinorUnit(net.get(USER_A.id)!, 'INR'), 90000);
  assert.strictEqual(toMinorUnit(net.get(USER_B.id)!, 'INR'), -30000);
  assert.strictEqual(toMinorUnit(net.get(USER_C.id)!, 'INR'), -30000);
  assert.strictEqual(toMinorUnit(net.get(USER_D.id)!, 'INR'), -30000);
});

check('Test E: Exact ₹100 / 3 deterministic minor-unit split -> [3334, 3333, 3333] paise (exact reconciliation)', () => {
  const shares = distributeCentsEqually(toCents(100, 'INR'), 3);
  assert.deepStrictEqual(shares, [3334, 3333, 3333]);
  assert.strictEqual(shares.reduce((a, b) => a + b, 0), 10000);
});

check('Test F: Percentage ₹1,000 (50/30/20) -> [50000, 30000, 20000] paise', () => {
  const pcts = [
    { id: USER_A.id, pct: 50 },
    { id: USER_B.id, pct: 30 },
    { id: USER_C.id, pct: 20 },
  ];
  assert.strictEqual(validatePercentages(pcts).isValid, true);
  const res = distributeCentsByPercentages(toCents(1000, 'INR'), pcts);
  assert.deepStrictEqual(
    res.map((r) => r.cents),
    [50000, 30000, 20000]
  );
});

check('Test G: Shares ₹1,000 ratio 1:2:2 -> [20000, 40000, 40000] paise', () => {
  const res = distributeCentsByShares(toCents(1000, 'INR'), [
    { id: USER_A.id, shares: 1 },
    { id: USER_B.id, shares: 2 },
    { id: USER_C.id, shares: 2 },
  ]);
  assert.deepStrictEqual(
    res.map((r) => r.cents),
    [20000, 40000, 40000]
  );
});

check('Test H: Adjustment (+150/-150) and Itemized (items + tax + tip) reconcile to exact minor units', () => {
  const adj = calculateAdjustmentSplits(90000, [USER_A.id, USER_B.id, USER_C.id], {
    [USER_A.id]: 15000,
    [USER_B.id]: -15000,
    [USER_C.id]: 0,
  });
  assert.strictEqual(adj.isValid, true);
  assert.strictEqual(
    adj.splits.reduce((s, x) => s + x.cents, 0),
    90000
  );

  const item = calculateItemizedSplits(
    [
      { id: '1', title: 'Pizza', amountCents: 60000, assignedMemberIds: [USER_A.id, USER_B.id] },
      { id: '2', title: 'Drinks', amountCents: 30000, assignedMemberIds: [USER_C.id] },
    ],
    9000,
    9000,
    [USER_A.id, USER_B.id, USER_C.id]
  );
  assert.strictEqual(item.isValid, true);
  assert.strictEqual(item.grandTotalCents, 108000);
});

check('Validation: rejects empty, zero, negative, malformed alphanumeric ("500abc"), and invalid currency decimals (DEF-004)', () => {
  assert.strictEqual(isValidFinancialAmount('', 'INR').isValid, false);
  assert.strictEqual(isValidFinancialAmount('0', 'INR').isValid, false);
  assert.strictEqual(isValidFinancialAmount('-25', 'INR').isValid, false);
  assert.strictEqual(isValidFinancialAmount('500abc', 'INR').isValid, false, 'Malformed "500abc" must be rejected');
  assert.strictEqual(isValidFinancialAmount('12.50', 'JPY').isValid, false, 'JPY must reject 2 decimals');
  assert.strictEqual(isValidFinancialAmount('12.345', 'INR').isValid, false, 'INR must reject 3 decimals');
  assert.strictEqual(isValidFinancialAmount('12.345', 'KWD').isValid, true, 'KWD accepts 3 decimals');
  assert.strictEqual(isValidFinancialAmount('12.3456', 'KWD').isValid, false, 'KWD rejects 4 decimals');
  assert.strictEqual(parseStrictFinancialAmount('500abc', 'INR').isValid, false);
  assert.strictEqual(sanitizeCurrencyInput('12.3456', 'JPY'), '123456');
  assert.strictEqual(sanitizeCurrencyInput('12.3456', 'KWD'), '12.345');
  assert.strictEqual(hasExcessCurrencyDecimals('33.5', 'JPY'), true);
  assert.strictEqual(hasExcessCurrencyDecimals('12.345', 'INR'), true);
  assert.strictEqual(hasExcessCurrencyDecimals('12.345', 'KWD'), false);
});

// ─── PHASE 8: MULTI-CURRENCY GROUP & FRIEND ISOLATION ───────────────────────
console.log('\n--- PHASE 8: MULTI-CURRENCY ISOLATION & PRECISION (INR, USD, EUR, JPY, KWD) ---');

check('Multi-currency group maintains independent INR/USD/EUR/JPY/KWD balances without mixing', () => {
  const exps: Expense[] = [
    mkExpense({
      id: 'mc_inr',
      groupId: GROUP_GOA.id,
      amount: 1000,
      currency: 'INR',
      paidBy: USER_A.id,
      splits: [
        { userId: USER_A.id, amount: 500, type: 'equal' },
        { userId: USER_B.id, amount: 500, type: 'equal' },
      ],
    }),
    mkExpense({
      id: 'mc_usd',
      groupId: GROUP_GOA.id,
      amount: 100,
      currency: 'USD',
      paidBy: USER_B.id,
      splits: [
        { userId: USER_A.id, amount: 50, type: 'equal' },
        { userId: USER_B.id, amount: 50, type: 'equal' },
      ],
    }),
    mkExpense({
      id: 'mc_eur',
      groupId: GROUP_GOA.id,
      amount: 50,
      currency: 'EUR',
      paidBy: USER_A.id,
      splits: [
        { userId: USER_A.id, amount: 25, type: 'equal' },
        { userId: USER_B.id, amount: 25, type: 'equal' },
      ],
    }),
    mkExpense({
      id: 'mc_jpy',
      groupId: GROUP_GOA.id,
      amount: 1500,
      currency: 'JPY',
      paidBy: USER_A.id,
      splits: [
        { userId: USER_A.id, amount: 750, type: 'equal' },
        { userId: USER_B.id, amount: 750, type: 'equal' },
      ],
    }),
    mkExpense({
      id: 'mc_kwd',
      groupId: GROUP_GOA.id,
      amount: 12.345,
      currency: 'KWD',
      paidBy: USER_A.id,
      splits: [
        { userId: USER_A.id, amount: 6.173, type: 'unequal' },
        { userId: USER_B.id, amount: 6.172, type: 'unequal' },
      ],
    }),
  ];

  const byCurr = computeNetBalancesByCurrency(exps, [MEMBERS_3[0], MEMBERS_3[1]]);
  assert.strictEqual(toMinorUnit(byCurr.get('INR')!.get(USER_A.id)!, 'INR'), 50000);
  assert.strictEqual(toMinorUnit(byCurr.get('USD')!.get(USER_A.id)!, 'USD'), -5000);
  assert.strictEqual(toMinorUnit(byCurr.get('EUR')!.get(USER_A.id)!, 'EUR'), 2500);
  assert.strictEqual(toMinorUnit(byCurr.get('JPY')!.get(USER_A.id)!, 'JPY'), 750);
  assert.strictEqual(toMinorUnit(byCurr.get('KWD')!.get(USER_A.id)!, 'KWD'), 6172);

  const settles = calculateGroupSettlementsByCurrency(exps, [MEMBERS_3[0], MEMBERS_3[1]]);
  assert.strictEqual(settles.get('USD')![0].fromUserId, USER_A.id);
  assert.strictEqual(settles.get('USD')![0].amount, 50);
  assert.strictEqual(settles.get('KWD')![0].amount, 6.172);
});

check('Friend balance isolates counterbalanced +₹100 INR and -$100 USD and preserves 3-decimal KWD (DEF-003)', () => {
  const sharedGroupExps: Expense[] = [
    mkExpense({
      id: 'fb_inr',
      groupId: GROUP_HOME.id,
      amount: 200,
      currency: 'INR',
      paidBy: USER_A.id,
      splits: [
        { userId: USER_A.id, amount: 100, type: 'equal' },
        { userId: USER_B.id, amount: 100, type: 'equal' },
      ],
    }),
    mkExpense({
      id: 'fb_usd',
      groupId: GROUP_HOME.id,
      amount: 200,
      currency: 'USD',
      paidBy: USER_B.id,
      splits: [
        { userId: USER_A.id, amount: 100, type: 'equal' },
        { userId: USER_B.id, amount: 100, type: 'equal' },
      ],
    }),
    mkExpense({
      id: 'fb_kwd',
      groupId: GROUP_HOME.id,
      amount: 24.69,
      currency: 'KWD',
      paidBy: USER_A.id,
      splits: [
        { userId: USER_A.id, amount: 12.345, type: 'equal' },
        { userId: USER_B.id, amount: 12.345, type: 'equal' },
      ],
    }),
  ];

  const detailed = computeDetailedFriendBalance(
    USER_A.id,
    USER_B.id,
    USER_B.name,
    [{ groupId: GROUP_HOME.id, groupName: GROUP_HOME.name, expenses: sharedGroupExps, members: MEMBERS_3.slice(0, 2) }]
  ) as any;

  assert.ok(Array.isArray(detailed.currencyBalances), 'Detailed friend balance exposes currencyBalances[]');
  const inrBal = detailed.currencyBalances.find((c: any) => c.currency === 'INR');
  const usdBal = detailed.currencyBalances.find((c: any) => c.currency === 'USD');
  const kwdBal = detailed.currencyBalances.find((c: any) => c.currency === 'KWD');

  assert.strictEqual(toMinorUnit(inrBal?.balance, 'INR'), 10000);
  assert.strictEqual(toMinorUnit(usdBal?.balance, 'USD'), -10000);
  assert.strictEqual(toMinorUnit(kwdBal?.balance, 'KWD'), 12345);

  const list = computeFriendBalances(
    [{ groupId: GROUP_HOME.id, groupName: GROUP_HOME.name, expenses: sharedGroupExps, members: MEMBERS_3.slice(0, 2) }],
    USER_A.id
  );
  const friendB = list.find((f) => f.userId === USER_B.id) as any;
  assert.ok(Array.isArray(friendB?.currencyBalances), 'FriendBalance list item exposes currencyBalances[]');
  assert.strictEqual(friendB.currencyBalances.length, 3, 'All 3 unsettled currencies tracked independently');
});

// ─── PHASE 5, 6, 9, 10: PERSONAL ISOLATION, 20 MEMBERS, EDIT/DELETE, SETTLE ─
console.log('\n--- PHASES 5, 6, 9, 10: PERSONAL, SCALE MEMBERS, EDIT/DELETE, SETTLEMENTS ---');

check('Personal expenses stay strictly isolated from shared balances and statistics shared scope', () => {
  const personalExp = mkExpense({
    id: 'pers_1',
    groupId: GROUP_PERSONAL.id,
    amount: 4500,
    currency: 'INR',
    paidBy: USER_A.id,
    splits: [{ userId: USER_A.id, amount: 4500, type: 'equal' }],
  });

  const groupSettles = calculateGroupSettlementsByCurrency([personalExp], [MEMBERS_3[0]]);
  assert.strictEqual(groupSettles.size, 0, 'Personal group generates zero settlement transfers');

  const friendList = computeFriendBalances(
    [{ groupId: GROUP_PERSONAL.id, groupName: GROUP_PERSONAL.name, expenses: [personalExp], members: [MEMBERS_3[0]] }],
    USER_A.id
  );
  assert.strictEqual(friendList.length, 0, 'Personal expenses create zero friend balances');
});

check('20-member group balance conservation: net minor-unit sum across all 20 members equals exactly 0', () => {
  const members20: GroupMember[] = Array.from({ length: 20 }, (_, i) => ({
    userId: `u_${i}`,
    userName: `Member ${i}`,
    role: i === 0 ? 'admin' : 'member',
    joinedAt: new Date(),
  }));

  const shares20 = distributeCentsEqually(toCents(1000, 'INR'), 20);
  const exp20 = mkExpense({
    id: 'exp_20m',
    groupId: 'grp_20',
    paidBy: 'u_0',
    amount: 1000,
    splits: members20.map((m, idx) => ({ userId: m.userId, amount: fromCents(shares20[idx], 'INR'), type: 'equal' })),
  });
  const net20 = computeNetBalances([exp20], members20);
  let sumMinor = 0;
  net20.forEach((v) => {
    sumMinor += toMinorUnit(v, 'INR');
  });
  assert.strictEqual(sumMinor, 0);
});

check('Edit and soft-delete expense cleanly recalculate and reverse group balances', () => {
  const initialExp = mkExpense({
    id: 'exp_edit',
    groupId: GROUP_HOME.id,
    amount: 600,
    paidBy: USER_A.id,
    splits: [
      { userId: USER_A.id, amount: 300, type: 'equal' },
      { userId: USER_B.id, amount: 300, type: 'equal' },
    ],
  });

  const editedExp: Expense = {
    ...initialExp,
    amount: 1000,
    paidBy: USER_B.id,
    splits: [
      { userId: USER_A.id, amount: 500, type: 'equal' },
      { userId: USER_B.id, amount: 500, type: 'equal' },
    ],
  };

  const editedBal = computeNetBalances([editedExp], MEMBERS_3.slice(0, 2));
  assert.strictEqual(toMinorUnit(editedBal.get(USER_A.id)!, 'INR'), -50000);
  assert.strictEqual(toMinorUnit(editedBal.get(USER_B.id)!, 'INR'), 50000);

  const deletedExp: Expense = { ...editedExp, isDeleted: true };
  const deletedBal = computeNetBalances([deletedExp], MEMBERS_3.slice(0, 2));
  assert.strictEqual(toMinorUnit(deletedBal.get(USER_A.id)!, 'INR'), 0);
  assert.strictEqual(toMinorUnit(deletedBal.get(USER_B.id)!, 'INR'), 0);
});

check('Partial & full settlement steps reduce debt A:+1000/B:-1000 -> +600/-600 -> 0/0 cleanly', () => {
  const exp = mkExpense({
    id: 'exp_s',
    groupId: GROUP_HOME.id,
    amount: 2000,
    currency: 'INR',
    paidBy: USER_A.id,
    splits: [
      { userId: USER_A.id, amount: 1000, type: 'equal' },
      { userId: USER_B.id, amount: 1000, type: 'equal' },
    ],
  });

  const s1: Settlement = {
    id: 's1',
    groupId: GROUP_HOME.id,
    fromUserId: USER_B.id,
    toUserId: USER_A.id,
    fromUserName: USER_B.name,
    toUserName: USER_A.name,
    amount: 400,
    currency: 'INR',
    status: 'completed',
    createdAt: new Date(),
  };

  // Unmatched currency settlement must NOT reduce INR balance
  const sWrongCurr: Settlement = { ...s1, id: 's_usd', currency: 'USD' };
  const afterPartialAndUsd = computeNetBalancesByCurrency([exp], MEMBERS_3.slice(0, 2), [s1, sWrongCurr]);
  assert.strictEqual(toMinorUnit(afterPartialAndUsd.get('INR')!.get(USER_A.id)!, 'INR'), 60000);
  assert.strictEqual(toMinorUnit(afterPartialAndUsd.get('INR')!.get(USER_B.id)!, 'INR'), -60000);

  const s2: Settlement = { ...s1, id: 's2', amount: 600 };
  const afterFull = computeNetBalancesByCurrency([exp], MEMBERS_3.slice(0, 2), [s1, s2]);
  assert.strictEqual(toMinorUnit(afterFull.get('INR')!.get(USER_A.id)!, 'INR'), 0);
  assert.strictEqual(toMinorUnit(afterFull.get('INR')!.get(USER_B.id)!, 'INR'), 0);
});

// ─── PHASES 11, 12, 13: CATEGORIES, SEARCH, ACTIVITY, STATISTICS ────────────
console.log('\n--- PHASES 11, 12, 13: CATEGORIES, SEARCH, ACTIVITY & STATISTICS ---');

check('Category detection & hierarchy reconcile parent = subcategories + direct without double counting', () => {
  assert.strictEqual(detectCategory('Metro card top-up'), 'Transport');
  assert.strictEqual(detectCategory('IRCTC train ticket'), 'Transport');
  assert.strictEqual(detectCategory('IndianOil Petrol Pump'), 'Fuel');
  assert.strictEqual(detectCategory('Taj Hotel Stay'), 'Travel');
  assert.strictEqual(detectCategory('BigBasket Groceries'), 'Groceries');

  const exps = [
    mkExpense({ id: 'c1', groupId: GROUP_GOA.id, amount: 150, description: 'Metro card', tags: ['Transport', 'subcat:Transport_Metro'] }),
    mkExpense({ id: 'c2', groupId: GROUP_GOA.id, amount: 250, description: 'Train ticket', tags: ['Transport', 'subcat:Transport_Train'] }),
    mkExpense({ id: 'c3', groupId: GROUP_GOA.id, amount: 100, description: 'Toll fee', tags: ['Transport'] }),
  ];
  const summary = buildHierarchicalCategoryBreakdown(exps, { userId: USER_A.id, currency: 'INR' });
  const transport = summary.categories.find((c) => c.category === 'Transport');
  assert.ok(transport, 'Transport main category must exist');
  assert.strictEqual(toMinorUnit(transport!.totalAmount, 'INR'), 50000);
  const subSumMinor = transport!.subcategories.reduce((s, sub) => s + toMinorUnit(sub.totalAmount, 'INR'), 0);
  const directMinor = toMinorUnit(transport!.directAmount, 'INR');
  assert.strictEqual(subSumMinor + directMinor, 50000);
});

check('Group search matches description, amount, category, and member accurately', () => {
  const exps = [
    mkExpense({ id: 'q1', groupId: GROUP_GOA.id, description: 'Cab to Airport', amount: 850, paidBy: USER_B.id, tags: ['Transport'] }),
    mkExpense({ id: 'q2', groupId: GROUP_GOA.id, description: 'Seafood Dinner', amount: 2400, paidBy: USER_A.id, tags: ['Food'] }),
  ];
  const names = (uid: string) => (uid === USER_A.id ? 'Alice' : 'Bob');
  assert.strictEqual(filterGroupExpenses(exps, '850', names).length, 1);
  assert.strictEqual(filterGroupExpenses(exps, 'bob', names).length, 1);
  assert.strictEqual(filterGroupExpenses(exps, 'food', names)[0].id, 'q2');
  assert.strictEqual(filterGroupExpenses(exps, '', names).length, 2);
});

check('Statistics multi-payer You Paid & Personal/Shared scoping are exact', () => {
  const nov = new Date('2026-11-12T10:00:00.000Z');
  const scoped: ScopedExpense[] = [
    {
      ...mkExpense({
        id: 'st_multi',
        groupId: GROUP_GOA.id,
        amount: 1200,
        currency: 'INR',
        paidBy: '__MULTIPLE__',
        tags: ['Food', 'payer:user_a:700.00', 'payer:user_b:500.00'],
        splits: [
          { userId: USER_A.id, amount: 400, type: 'equal' },
          { userId: USER_B.id, amount: 400, type: 'equal' },
          { userId: USER_C.id, amount: 400, type: 'equal' },
        ],
        createdAt: nov,
      }),
      category: 'Food',
      isPersonal: false,
      groupName: GROUP_GOA.name,
    },
    {
      ...mkExpense({
        id: 'st_pers',
        groupId: GROUP_PERSONAL.id,
        amount: 300,
        currency: 'INR',
        paidBy: USER_A.id,
        splits: [{ userId: USER_A.id, amount: 300, type: 'equal' }],
        createdAt: nov,
      }),
      category: 'Coffee',
      isPersonal: true,
      groupName: GROUP_PERSONAL.name,
    },
  ];

  const sharedMonthly = isolateByCurrency(filterExpensesByScopeAndMonth(scoped, nov, 'shared'), 'INR');
  const sharedStats = aggregateMonthlyStats(sharedMonthly, USER_A.id);
  assert.strictEqual(toMinorUnit(sharedStats.totalSpending, 'INR'), 120000);
  assert.strictEqual(toMinorUnit(sharedStats.totalYouPaid, 'INR'), 70000);
  assert.strictEqual(toMinorUnit(sharedStats.totalYourShare, 'INR'), 40000);

  const personalMonthly = isolateByCurrency(filterExpensesByScopeAndMonth(scoped, nov, 'personal'), 'INR');
  const personalStats = aggregateMonthlyStats(personalMonthly, USER_A.id);
  assert.strictEqual(toMinorUnit(personalStats.totalSpending, 'INR'), 30000);
  assert.strictEqual(personalStats.groupBreakdown.length, 0);
});

check('Activity feed keeps personal/shared separation & soft-deleted distinction intact', () => {
  const feed = buildActivityTimeline({
    currentUserId: USER_A.id,
    expenses: [
      mkExpense({ id: 'act_1', groupId: GROUP_GOA.id, description: 'Boat ride', amount: 500 }),
      mkExpense({ id: 'act_del', groupId: GROUP_HOME.id, description: 'Old bill', amount: 200, isDeleted: true }),
    ],
    settlements: [],
    conversions: [],
    groupActivities: [],
    notifications: [],
    groupsById: new Map([
      [GROUP_GOA.id, GROUP_GOA],
      [GROUP_HOME.id, GROUP_HOME],
    ]),
    memberNameMap: new Map([[USER_A.id, USER_A.name]]),
  });
  assert.strictEqual(feed.some((f) => f.expenseId === 'act_1' && f.eventKind === 'expense_transaction'), true);
  assert.strictEqual(feed.some((f) => f.expenseId === 'act_del' && f.eventKind === 'expense_deleted'), true);
});

// ─── PHASES 3 & 14: AUTH CLEANUP & SYNC QUEUE ROBUSTNESS ───────────────────
console.log('\n--- PHASES 3 & 14: AUTH THEME PRESERVATION & OFFLINE SYNC QUEUE ---');

check('Logout clearAllUserData preserves exact THEME_STORAGE_KEY (@splitwiser_appearance_mode) (DEF-005)', () => {
  const authSrc = fs.readFileSync(path.join(root, 'src/services/auth.ts'), 'utf8');
  assert.strictEqual(THEME_STORAGE_KEY, '@splitwiser_appearance_mode');
  assert.ok(
    authSrc.includes('THEME_STORAGE_KEY') || authSrc.includes(`'${THEME_STORAGE_KEY}'`),
    `clearAllUserData must preserve exact key '${THEME_STORAGE_KEY}'`
  );
  assert.ok(!authSrc.includes("'splitwiser_appearance_mode'"), 'Unprefixed typo key must not remain in preservedKeys');
});

check('SyncQueue recovers stale processing rows and enforces per-entity FIFO ordering across backoff (DEF-002)', () => {
  const queueSrc = fs.readFileSync(path.join(root, 'src/sync/syncQueue.ts'), 'utf8');
  assert.ok(
    queueSrc.includes("SET status = 'pending'") && queueSrc.includes("status = 'processing'"),
    'SyncQueue must recover stale processing rows after restart'
  );
  assert.ok(
    queueSrc.includes('blockedEntityKeys'),
    'SyncQueue must block later operations for an entity when earlier operation is deferred/failed'
  );

  // Runtime test of queuePolicy: deferred CREATE_EXPENSE blocks subsequent UPDATE & DELETE on exp_1,
  // while independent entity exp_2 still proceeds!
  const blocked = new Set<string>();
  const nowMs = 10000;
  const dCreate = shouldExecuteQueueItem(
    { id: 'q1', entity_type: 'expense', entity_id: 'exp_1', operation: 'CREATE_EXPENSE', attempts: 1, last_attempt_at: 9500, status: 'pending' },
    nowMs,
    blocked
  );
  const dUpdate = shouldExecuteQueueItem(
    { id: 'q2', entity_type: 'expense', entity_id: 'exp_1', operation: 'UPDATE_EXPENSE', attempts: 0, last_attempt_at: null, status: 'pending' },
    nowMs,
    blocked
  );
  const dDelete = shouldExecuteQueueItem(
    { id: 'q3', entity_type: 'expense', entity_id: 'exp_1', operation: 'DELETE_EXPENSE', attempts: 0, last_attempt_at: null, status: 'pending' },
    nowMs,
    blocked
  );
  const dIndependent = shouldExecuteQueueItem(
    { id: 'q4', entity_type: 'expense', entity_id: 'exp_2', operation: 'CREATE_EXPENSE', attempts: 0, last_attempt_at: null, status: 'pending' },
    nowMs,
    blocked
  );

  assert.strictEqual(dCreate.execute, false, 'Deferred CREATE_EXPENSE pauses during backoff');
  assert.strictEqual(dUpdate.execute, false, 'UPDATE_EXPENSE for blocked exp_1 must NOT jump ahead of CREATE_EXPENSE');
  assert.strictEqual(dDelete.execute, false, 'DELETE_EXPENSE for blocked exp_1 must NOT jump ahead of CREATE_EXPENSE');
  assert.strictEqual(dIndependent.execute, true, 'Independent exp_2 executes normally without head-of-line blocking');
});

// ─── PHASE 15: EXPANDED QC REMEDIATION & DOMAIN AUDIT CHECKS ────────────────
console.log('\n--- PHASE 15: EXPENSE VALIDATION, SETTLEMENT GUARDS, ICONS & MULTI-CURRENCY UI ---');

check('Adjustments & Itemized splits calculate exact minor units and Edit preserves Itemized shares', () => {
  // Adjustment: ₹1200 split among A, B, C with A:+150, B:-100, C:-50 => net=0, shares 550, 300, 350
  const adj = calculateAdjustmentSplits(
    toCents(1200, 'INR'),
    [USER_A.id, USER_B.id, USER_C.id],
    { [USER_A.id]: toCents(150, 'INR'), [USER_B.id]: toCents(-100, 'INR'), [USER_C.id]: toCents(-50, 'INR') }
  );
  assert.strictEqual(adj.isValid, true);
  assert.deepStrictEqual(
    adj.splits.map((s) => s.cents),
    [55000, 30000, 35000]
  );

  // Unbalanced adjustment & negative share rejection
  const adjUnbal = calculateAdjustmentSplits(
    toCents(1200, 'INR'),
    [USER_A.id, USER_B.id, USER_C.id],
    { [USER_A.id]: 10000, [USER_B.id]: 0, [USER_C.id]: 0 }
  );
  assert.strictEqual(adjUnbal.isValid, false);

  const adjNegShare = calculateAdjustmentSplits(
    toCents(300, 'INR'),
    [USER_A.id, USER_B.id, USER_C.id],
    { [USER_A.id]: -15000, [USER_B.id]: 15000, [USER_C.id]: 0 }
  );
  assert.strictEqual(adjNegShare.isValid, false);

  // Itemized receipt with tax + tip proportional distribution
  const itemized = calculateItemizedSplits(
    [
      { id: 'i1', title: 'Pasta', amountCents: toCents(450, 'INR'), assignedMemberIds: [USER_A.id] },
      { id: 'i2', title: 'Pizza', amountCents: toCents(750, 'INR'), assignedMemberIds: [USER_B.id, USER_C.id] },
    ],
    toCents(60, 'INR'),
    toCents(120, 'INR'),
    [USER_A.id, USER_B.id, USER_C.id]
  );
  assert.strictEqual(itemized.isValid, true);
  assert.strictEqual(itemized.grandTotalCents, 138000);
  const sumItemCents = Object.values(itemized.memberTotals).reduce((s, m) => s + m.totalCents, 0);
  assert.strictEqual(sumItemCents, 138000);

  // Edit itemized hydration preserves non-equal member allocations instead of resetting to 1 equal item
  const savedItemizedExp = mkExpense({
    id: 'exp_item_edit',
    groupId: GROUP_GOA.id,
    amount: 1200,
    currency: 'INR',
    splitType: 'itemized',
    splits: [
      { userId: USER_A.id, amount: 450, type: 'itemized' },
      { userId: USER_B.id, amount: 750, type: 'itemized' },
    ],
  });
  const hydratedItems = hydrateItemizedEditState(savedItemizedExp, MEMBERS_3, 'INR');
  assert.strictEqual(hydratedItems.length, 2);
  const reEvaluated = calculateItemizedSplits(
    hydratedItems.map((it) => ({
      id: it.id,
      title: it.title,
      amountCents: toCents(it.amount, 'INR'),
      assignedMemberIds: it.assignedMemberIds,
    })),
    0,
    0,
    MEMBERS_3.map((m) => m.userId)
  );
  assert.strictEqual(reEvaluated.memberTotals[USER_A.id].totalCents, 45000);
  assert.strictEqual(reEvaluated.memberTotals[USER_B.id].totalCents, 75000);
  assert.strictEqual(reEvaluated.memberTotals[USER_C.id].totalCents, 0);
});

check('Strict form validation rejects malformed alphanumeric inputs & post-entry currency precision mismatches', () => {
  // Reject malformed strings in multi-payer / exact / adjustment / itemized inputs
  assert.strictEqual(validateMemberAmountMap({ [USER_A.id]: '500abc' }, 'INR', { fieldLabel: 'Exact split amount' }).isValid, false);
  assert.strictEqual(validateMemberAmountMap({ [USER_A.id]: '+50.25', [USER_B.id]: '-50.25' }, 'INR', { allowNegative: true }).isValid, true);
  assert.strictEqual(validateMemberAmountMap({ [USER_A.id]: '50abc' }, 'INR', { allowNegative: true }).isValid, false);
  assert.strictEqual(parseSignedFinancialInput('12.34.56', 'USD').isValid, false);

  // Currency changed after entry: USD 100.55 switched to JPY (0dp), KWD 10.125 switched to INR (2dp)
  assert.strictEqual(isValidFinancialAmount('100.55', 'JPY').isValid, false);
  assert.strictEqual(isValidFinancialAmount('10.125', 'INR').isValid, false);
  assert.strictEqual(validateMemberAmountMap({ [USER_A.id]: '100.55' }, 'JPY').isValid, false);
  assert.strictEqual(validateMemberAmountMap({ [USER_A.id]: '10.125' }, 'INR').isValid, false);
  assert.strictEqual(validateMemberAmountMap({ [USER_A.id]: '0.00' }, 'JPY', { ignoreUntouchedZeroDefault: true }).isValid, true);
  assert.strictEqual(
    validateItemizedInputs(
      [{ id: '1', title: 'Ramen', amount: '1500.5', assignedMemberIds: [USER_A.id] }],
      '0',
      '0',
      'JPY'
    ).isValid,
    false
  );
  assert.strictEqual(
    validateItemizedInputs(
      [{ id: '1', title: 'Dinner', amount: '10.125', assignedMemberIds: [USER_A.id] }],
      '0',
      '0',
      'KWD'
    ).isValid,
    true
  );

  // Verify AddExpenseScreen uses currency-aware decimals for itemized sync & no remaining hardcoded toFixed(2) amounts
  const addScreenSrc = fs.readFileSync(path.join(root, 'src/screens/AddExpenseScreen.tsx'), 'utf8');
  assert.ok(addScreenSrc.includes('newTotalAmount.toFixed(getCurrencyDecimals(currencyCode))'), 'Itemized total sync preserves JPY/KWD decimals');
  assert.ok(!addScreenSrc.includes('numericAmount.toFixed(2)'), 'AddExpenseScreen must not hardcode .toFixed(2) for numericAmount');
});

check('Settlement domain guard blocks zero, negative, excess precision, self-transfer, personal group & non-members', () => {
  assert.strictEqual(
    validateSettlementTargetAndAmount({ groupId: GROUP_HOME.id, fromUserId: USER_B.id, toUserId: USER_A.id, amount: 0, currency: 'INR', groupMemberIds: [USER_A.id, USER_B.id] }).isValid,
    false
  );
  assert.strictEqual(
    validateSettlementTargetAndAmount({ groupId: GROUP_HOME.id, fromUserId: USER_B.id, toUserId: USER_A.id, amount: -50, currency: 'INR', groupMemberIds: [USER_A.id, USER_B.id] }).isValid,
    false
  );
  assert.strictEqual(
    validateSettlementTargetAndAmount({ groupId: GROUP_HOME.id, fromUserId: USER_A.id, toUserId: USER_A.id, amount: 500, currency: 'INR', groupMemberIds: [USER_A.id, USER_B.id] }).isValid,
    false
  );
  assert.strictEqual(
    validateSettlementTargetAndAmount({ groupId: GROUP_PERSONAL.id, fromUserId: USER_A.id, toUserId: USER_B.id, amount: 500, currency: 'INR', isPersonalGroup: true }).isValid,
    false
  );
  assert.strictEqual(
    validateSettlementTargetAndAmount({ groupId: GROUP_HOME.id, fromUserId: 'outsider', toUserId: USER_A.id, amount: 500, currency: 'INR', groupMemberIds: [USER_A.id, USER_B.id] }).isValid,
    false
  );
  const kwdValid = validateSettlementTargetAndAmount({
    groupId: GROUP_HOME.id,
    fromUserId: USER_B.id,
    toUserId: USER_A.id,
    amount: 0.005,
    currency: 'KWD',
    groupMemberIds: [USER_A.id, USER_B.id],
  });
  assert.strictEqual(kwdValid.isValid, true);
  assert.strictEqual(kwdValid.roundedAmount, 0.005);
});

check('CategoryIcon resolves Train, Metro, Bus, Fuel, Hotel, Restaurant, and Grocery accurately (never overridden by parent Car/Plane/Utensils)', () => {
  assert.strictEqual(resolveCategoryIconMeta({ category: 'Transport_Train', iconKey: 'Car' }).iconKey, 'TrainFront');
  assert.strictEqual(resolveCategoryIconMeta({ category: 'Transport_Metro', iconKey: 'Car' }).iconKey, 'TramFront');
  assert.strictEqual(resolveCategoryIconMeta({ category: 'Transport_Bus', iconKey: 'Car' }).iconKey, 'Bus');
  assert.strictEqual(resolveCategoryIconMeta({ category: 'Fuel', iconKey: 'Car' }).iconKey, 'Fuel');
  assert.strictEqual(resolveCategoryIconMeta({ category: 'Travel_Accommodation', iconKey: 'Plane' }).iconKey, 'BedDouble');
  assert.strictEqual(resolveCategoryIconMeta({ category: 'Acc_Hotel', iconKey: 'Plane' }).iconKey, 'BedDouble');
  assert.strictEqual(resolveCategoryIconMeta({ category: 'Food_Restaurant', iconKey: 'Utensils' }).iconKey, 'Utensils');
  assert.strictEqual(resolveCategoryIconMeta({ category: 'Food_Groceries', iconKey: 'Utensils' }).iconKey, 'ShoppingCart');
  assert.strictEqual(resolveCategoryIconMeta({ category: 'Groceries_Supermarket' }).iconKey, 'ShoppingCart');

  // Description inference within Transport parent
  assert.strictEqual(resolveCategoryIconMeta({ category: 'Transport', description: 'Vande Bharat Train ticket', iconKey: 'Car' }).iconKey, 'TrainFront');
  assert.strictEqual(resolveCategoryIconMeta({ category: 'Transport', description: 'Delhi Metro recharge', iconKey: 'Car' }).iconKey, 'TramFront');
  assert.strictEqual(resolveCategoryIconMeta({ category: 'Transport', description: 'Redbus sleeper coach', iconKey: 'Car' }).iconKey, 'Bus');
});

check('Group category breakdown & Statistics reconcile Parent = Subcategories + Direct, 100% total, and zero float drift', () => {
  const mixedExps = [
    mkExpense({ id: 'gb1', groupId: GROUP_GOA.id, description: 'Hotel Taj', amount: 1200.5, currency: 'INR', categoryId: 'Accommodation', subcategoryId: 'Acc_Hotel', tags: ['category:Accommodation', 'subcategory:Acc_Hotel'] }),
    mkExpense({ id: 'gb2', groupId: GROUP_GOA.id, description: 'Konkan Train', amount: 450, currency: 'INR', categoryId: 'Transport', subcategoryId: 'Transport_Train', tags: ['category:Transport', 'subcategory:Transport_Train'] }),
    mkExpense({ id: 'gb3', groupId: GROUP_GOA.id, description: 'Scooter Petrol', amount: 300, currency: 'INR', categoryId: 'Transport', subcategoryId: 'Fuel', tags: ['category:Transport', 'subcategory:Fuel'] }),
    mkExpense({ id: 'gb4', groupId: GROUP_GOA.id, description: 'Highway Toll', amount: 150, currency: 'INR', categoryId: 'Transport', tags: ['category:Transport'] }),
  ];

  const groupSummary = buildGroupCategoryBreakdown(mixedExps, {
    group: GROUP_GOA,
    userId: USER_A.id,
    currency: 'INR',
  });
  assert.strictEqual(toMinorUnit(groupSummary.totalSpending, 'INR'), 210050);

  let categorySumMinor = 0;
  let pctSum = 0;
  for (const cat of groupSummary.categories) {
    const parentMinor = toMinorUnit(cat.totalAmount, 'INR');
    const directMinor = toMinorUnit(cat.directAmount, 'INR');
    const subMinor = cat.subcategories.reduce((acc, sub) => acc + toMinorUnit(sub.totalAmount, 'INR'), 0);
    assert.strictEqual(subMinor + directMinor, parentMinor, `${cat.label}: subs + direct must equal parent`);
    categorySumMinor += parentMinor;
    pctSum += cat.percentage;
  }
  assert.strictEqual(categorySumMinor, 210050, 'Sum of categories equals totalSpending with zero double counting');
  assert.ok(Math.abs(pctSum - 100) < 1e-6, `Category percentages sum to 100%, got ${pctSum}`);

  // Float-drift immunity test (19.99 + 29.99 + 49.99 === 99.97 exact)
  const floatMonth = new Date('2026-11-18T12:00:00.000Z');
  const floatScoped: ScopedExpense[] = [
    { ...mkExpense({ id: 'fl1', groupId: GROUP_PERSONAL.id, amount: 19.99, currency: 'USD', createdAt: floatMonth, splits: [{ userId: USER_A.id, amount: 19.99, type: 'equal' }] }), category: 'Food', isPersonal: true },
    { ...mkExpense({ id: 'fl2', groupId: GROUP_PERSONAL.id, amount: 29.99, currency: 'USD', createdAt: floatMonth, splits: [{ userId: USER_A.id, amount: 29.99, type: 'equal' }] }), category: 'Shopping', isPersonal: true },
    { ...mkExpense({ id: 'fl3', groupId: GROUP_PERSONAL.id, amount: 49.99, currency: 'USD', createdAt: floatMonth, splits: [{ userId: USER_A.id, amount: 49.99, type: 'equal' }] }), category: 'Utilities', isPersonal: true },
  ];
  const floatStats = aggregateMonthlyStats(floatScoped, USER_A.id);
  assert.strictEqual(floatStats.totalSpending, 99.97);
  assert.strictEqual(floatStats.totalYouPaid, 99.97);
});

check('GroupDetailsScreen & GroupSettingsScreen isolate Member Spending Summary by currency and use KWD-safe minUnit', () => {
  const detailsSrc = fs.readFileSync(path.join(root, 'src/screens/GroupDetailsScreen.tsx'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(root, 'src/screens/GroupSettingsScreen.tsx'), 'utf8');
  assert.ok(!detailsSrc.includes('memberBalances.map('), 'Total tab Member Spending Summary must use memberBalancesByCurrency instead of mixed memberBalances');
  assert.ok(detailsSrc.includes('getCurrencyMinUnit(currGroup.currency)'), 'GroupDetailsScreen must use currency-aware getCurrencyMinUnit');
  assert.ok(settingsSrc.includes('getCurrencyMinUnit('), 'GroupSettingsScreen must check unsettled debts with currency-aware getCurrencyMinUnit');

  // Verify 2-member and 5-member multi-currency balance isolation & zero sum conservation
  const m5 = [
    USER_A,
    USER_B,
    USER_C,
    { id: 'user_d', name: 'Dev' },
    { id: 'user_e', name: 'Eve' },
  ].map((u) => ({ userId: u.id, userName: u.name, role: 'member' as const, joinedAt: new Date() }));
  const shares5Eur = distributeCentsEqually(toCents(100, 'EUR'), 5);
  const eEur = mkExpense({
    id: 'm5_eur',
    groupId: GROUP_GOA.id,
    amount: 100,
    currency: 'EUR',
    paidBy: USER_A.id,
    splits: m5.map((m, i) => ({ userId: m.userId, amount: fromCents(shares5Eur[i], 'EUR'), type: 'equal' })),
  });
  const eKwd = mkExpense({
    id: 'm2_kwd',
    groupId: GROUP_GOA.id,
    amount: 0.01,
    currency: 'KWD',
    paidBy: USER_A.id,
    splits: m5.slice(0, 2).map((m) => ({ userId: m.userId, amount: 0.005, type: 'equal' })),
  });
  const balMap = computeNetBalancesByCurrency([eEur, eKwd], m5);
  assert.strictEqual(toMinorUnit(balMap.get('KWD')!.get(USER_A.id)!, 'KWD'), 5);
  assert.strictEqual(toMinorUnit(balMap.get('KWD')!.get(USER_B.id)!, 'KWD'), -5);
  assert.strictEqual(toMinorUnit(balMap.get('EUR')!.get(USER_A.id)!, 'EUR'), 8000);
});

check('SQLite repositories atomically persist entities + sync_queue inside runInTransaction', () => {
  const expRepoSrc = fs.readFileSync(path.join(root, 'src/repositories/expenseRepository.ts'), 'utf8');
  const setRepoSrc = fs.readFileSync(path.join(root, 'src/repositories/settlementRepository.ts'), 'utf8');
  const grpRepoSrc = fs.readFileSync(path.join(root, 'src/repositories/groupRepository.ts'), 'utf8');
  assert.ok(expRepoSrc.includes('syncQueue.enqueueInTransaction('), 'expenseRepository must enqueue inside SQLite transaction');
  assert.ok(setRepoSrc.includes('syncQueue.enqueueInTransaction('), 'settlementRepository must enqueue inside SQLite transaction');
  assert.ok(grpRepoSrc.includes('syncQueue.enqueueInTransaction('), 'groupRepository must enqueue inside SQLite transaction');
});

check('Offline group member addition, role update & ownership transfer enqueue atomic sync operations', () => {
  const groupsSrc = fs.readFileSync(path.join(root, 'src/services/groups.ts'), 'utf8');
  const grpRepoSrc = fs.readFileSync(path.join(root, 'src/repositories/groupRepository.ts'), 'utf8');
  const syncSrc = fs.readFileSync(path.join(root, 'src/sync/syncQueue.ts'), 'utf8');

  assert.ok(groupsSrc.includes('addMemberDirectLocal('), 'addMemberDirect delegates to transactional offline repository');
  assert.ok(groupsSrc.includes('updateMemberRoleLocal('), 'updateMemberRole delegates to transactional offline repository');
  assert.ok(groupsSrc.includes('transferOwnershipLocal('), 'transferOwnership delegates to transactional offline repository');
  assert.ok(grpRepoSrc.includes("'ADD_MEMBER'") && grpRepoSrc.includes('member_ids_json'), 'addMemberDirectLocal updates member_ids_json and enqueues ADD_MEMBER');
  assert.ok(syncSrc.includes("case 'ADD_MEMBER':"), 'SyncQueue handles ADD_MEMBER');
  assert.ok(syncSrc.includes("case 'UPDATE_MEMBER_ROLE':"), 'SyncQueue handles UPDATE_MEMBER_ROLE');
  assert.ok(syncSrc.includes("case 'TRANSFER_OWNERSHIP':"), 'SyncQueue handles TRANSFER_OWNERSHIP');
  assert.ok(syncSrc.includes('shouldContinueBatch'), 'SyncQueue drains batches larger than 20 items cleanly');
});

check('Settlement edit & delete lifecycle recalculates balances & excludes deleted settlements from timeline', () => {
  const setRepoSrc = fs.readFileSync(path.join(root, 'src/repositories/settlementRepository.ts'), 'utf8');
  const setSvcSrc = fs.readFileSync(path.join(root, 'src/services/settlements.ts'), 'utf8');
  const modalSrc = fs.readFileSync(path.join(root, 'src/components/common/SettleUpModal.tsx'), 'utf8');
  const detailsSrc = fs.readFileSync(path.join(root, 'src/screens/GroupDetailsScreen.tsx'), 'utf8');
  const friendSrc = fs.readFileSync(path.join(root, 'src/screens/FriendDetailsScreen.tsx'), 'utf8');
  const syncSrc = fs.readFileSync(path.join(root, 'src/sync/syncQueue.ts'), 'utf8');

  assert.ok(setRepoSrc.includes('updateSettlementLocal') && setRepoSrc.includes('deleteSettlementLocal'));
  assert.ok(setSvcSrc.includes('updateSettlement') && setSvcSrc.includes('deleteSettlement'));
  assert.ok(modalSrc.includes('settlementToEdit') && modalSrc.includes('updateSettlementLocal'));
  assert.ok(detailsSrc.includes('deleteSettlementLocal') && detailsSrc.includes('setEditingSettlement'));
  assert.ok(friendSrc.includes('deleteSettlementLocal'));
  assert.ok(syncSrc.includes("case 'UPDATE_SETTLEMENT':") && syncSrc.includes("case 'DELETE_SETTLEMENT':"));

  // Financial verification: initial ₹1000 debt, edited settlement ₹400 -> ₹700, then deleted
  const baseExp = mkExpense({
    id: 'exp_se_1',
    groupId: GROUP_HOME.id,
    amount: 2000,
    paidBy: USER_A.id,
    splits: [
      { userId: USER_A.id, amount: 1000, type: 'equal' },
      { userId: USER_B.id, amount: 1000, type: 'equal' },
    ],
  });
  const settInitial: Settlement = {
    id: 'set_edit_1',
    groupId: GROUP_HOME.id,
    fromUserId: USER_B.id,
    toUserId: USER_A.id,
    fromUserName: USER_B.name,
    toUserName: USER_A.name,
    amount: 400,
    currency: 'INR',
    status: 'completed',
    createdAt: new Date(),
  };
  const settEdited: Settlement = { ...settInitial, amount: 700, note: 'Adjusted UPI' };
  const settDeleted: Settlement = { ...settEdited, isDeleted: true };

  const afterEdit = computeNetBalancesByCurrency([baseExp], MEMBERS_3.slice(0, 2), [settEdited]);
  assert.strictEqual(toMinorUnit(afterEdit.get('INR')!.get(USER_A.id)!, 'INR'), 30000);
  assert.strictEqual(toMinorUnit(afterEdit.get('INR')!.get(USER_B.id)!, 'INR'), -30000);

  const afterDelete = computeNetBalancesByCurrency([baseExp], MEMBERS_3.slice(0, 2), [settDeleted]);
  assert.strictEqual(toMinorUnit(afterDelete.get('INR')!.get(USER_A.id)!, 'INR'), 100000);
  assert.strictEqual(toMinorUnit(afterDelete.get('INR')!.get(USER_B.id)!, 'INR'), -100000);

  const timelineActive = buildActivityTimeline({
    currentUserId: USER_A.id,
    expenses: [baseExp],
    settlements: [settEdited],
    conversions: [],
    groupActivities: [],
    notifications: [],
    groupsById: new Map([[GROUP_HOME.id, GROUP_HOME]]),
    memberNameMap: new Map([[USER_A.id, USER_A.name], [USER_B.id, USER_B.name]]),
  });
  assert.strictEqual(timelineActive.some((t) => t.settlement?.id === 'set_edit_1'), true);

  const timelineDeleted = buildActivityTimeline({
    currentUserId: USER_A.id,
    expenses: [baseExp],
    settlements: [settDeleted],
    conversions: [],
    groupActivities: [],
    notifications: [],
    groupsById: new Map([[GROUP_HOME.id, GROUP_HOME]]),
    memberNameMap: new Map([[USER_A.id, USER_A.name], [USER_B.id, USER_B.name]]),
  });
  assert.strictEqual(timelineDeleted.some((t) => t.settlement?.id === 'set_edit_1'), false);
});

check('In-app account deletion safely deletes personal/solo data, leaves shared groups intact & gates stale sessions', () => {
  assert.strictEqual(
    classifyGroupForAccountDeletion({ memberIds: [USER_A.id], isPersonal: true, type: 'personal' }, USER_A.id).action,
    'delete_group'
  );
  assert.strictEqual(
    classifyGroupForAccountDeletion({ memberIds: [USER_A.id], isPersonal: false, type: 'home' }, USER_A.id).action,
    'delete_group'
  );
  const sharedRes = classifyGroupForAccountDeletion(
    { memberIds: [USER_A.id, USER_B.id, USER_C.id], isPersonal: false, type: 'trip' },
    USER_A.id
  );
  assert.strictEqual(sharedRes.action, 'leave_group');
  assert.deepStrictEqual(sharedRes.remainingMemberIds, [USER_B.id, USER_C.id]);
  assert.strictEqual(
    classifyGroupForAccountDeletion({ memberIds: [USER_B.id], isPersonal: false }, USER_A.id).action,
    'skip'
  );

  // Recent-login gate checks BEFORE mutating Firestore
  assert.strictEqual(
    shouldRequireRecentLoginForDeletion({
      isAnonymous: false,
      hasReauthCredentials: false,
      lastSignInTime: 1_000_000,
      nowMs: 1_000_000 + 6 * 60 * 1000,
    }),
    true
  );
  assert.strictEqual(
    shouldRequireRecentLoginForDeletion({
      isAnonymous: false,
      hasReauthCredentials: true,
      lastSignInTime: 1_000_000,
      nowMs: 1_000_000 + 60 * 60 * 1000,
    }),
    false
  );
  assert.strictEqual(
    shouldRequireRecentLoginForDeletion({
      isAnonymous: true,
      hasReauthCredentials: false,
      lastSignInTime: 1_000_000,
      nowMs: 1_000_000 + 60 * 60 * 1000,
    }),
    false
  );

  const authSrc = fs.readFileSync(path.join(root, 'src/services/auth.ts'), 'utf8');
  const ctxSrc = fs.readFileSync(path.join(root, 'src/context/AuthContext.tsx'), 'utf8');
  const acctSrc = fs.readFileSync(path.join(root, 'src/screens/AccountScreen.tsx'), 'utf8');
  assert.ok(authSrc.includes('export async function deleteUserAccount(') && authSrc.includes('deleteUser(firebaseUser)'));
  assert.ok(ctxSrc.includes('deleteAccount'));
  assert.ok(acctSrc.includes('deleteAccount') && acctSrc.includes('TypedConfirmDialog'));
});

// ─── PHASE 16: SCALE BENCHMARK (100 / 1,000 / 5,000 EXPENSES) ─────────────────
console.log('\n--- PHASE 16: SYNTHETIC FINANCIAL & SEARCH BENCHMARK (100 / 1,000 / 5,000) ---');

for (const count of [100, 1000, 5000]) {
  check(`Scale benchmark (${count} expenses, 20 members): balances, settlements & search stay fast`, () => {
    const members20: GroupMember[] = Array.from({ length: 20 }, (_, i) => ({
      userId: `u_${i}`,
      userName: `Member ${i}`,
      role: i === 0 ? 'admin' : 'member',
      joinedAt: new Date(),
    }));
    const dataset: Expense[] = Array.from({ length: count }, (_, i) => ({
      id: `bench_${i}`,
      groupId: GROUP_GOA.id,
      createdBy: `u_${i % 20}`,
      paidBy: `u_${i % 20}`,
      description: i % 10 === 0 ? `Metro commute #${i}` : `Meal item #${i}`,
      amount: 100 + (i % 50),
      currency: i % 3 === 0 ? 'USD' : i % 3 === 1 ? 'INR' : 'EUR',
      splitType: 'equal',
      splits: members20.slice(0, 5).map((m) => ({
        userId: m.userId,
        amount: (100 + (i % 50)) / 5,
        type: 'equal',
      })),
      tags: [],
      createdAt: new Date(Date.now() - i * 3600 * 1000),
      updatedAt: new Date(),
    }));

    const t0 = performance.now();
    const settles = calculateGroupSettlementsByCurrency(dataset, members20);
    const matches = filterGroupExpenses(dataset, 'metro', (uid) => uid);
    const elapsedMs = performance.now() - t0;

    assert.ok(settles.size === 3, 'All 3 currencies computed');
    assert.strictEqual(matches.length, count / 10);
    assert.ok(elapsedMs < 1000, `Expected <1000ms for ${count} expenses, took ${elapsedMs.toFixed(1)}ms`);
    console.log(`     [Metric] ${count} expenses x 20 members -> ${elapsedMs.toFixed(1)}ms`);
  });
}

console.log('\n====================================================================');
console.log(`   QC RELEASE READINESS SUITE: ${passed} PASSED, ${failed} FAILED`);
console.log('====================================================================\n');

if (failed > 0) {
  console.error('Failed checks summary:');
  failures.forEach((f, idx) => console.error(`  ${idx + 1}. ${f}`));
  process.exit(1);
}
