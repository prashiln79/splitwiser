import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  buildActivityTimeline,
  filterActivityTimeline,
  groupActivityTimelineByDate,
} from '../src/utils/activityFeedBuilder';
import {
  CurrencyConversionRecord,
  Expense,
  Group,
  GroupActivity,
  InAppNotification,
  Settlement,
} from '../src/types';

console.log('\n📜 Splitwiser Activity History Screen Test Suite\n');

const now = new Date(2026, 11, 2, 15, 30, 0);
const todayMorning = new Date(2026, 11, 2, 9, 0, 0);
const yesterdayEvening = new Date(2026, 11, 1, 20, 0, 0);
const lastMonth = new Date(2026, 10, 14, 18, 0, 0);

const groupsById = new Map<string, Pick<Group, 'id' | 'name' | 'type' | 'isPersonal'>>([
  ['g_trip', { id: 'g_trip', name: 'Goa Trip', type: 'trip', isPersonal: false }],
  ['g_personal', { id: 'g_personal', name: 'Personal Expenses', type: 'personal', isPersonal: true }],
]);

const memberNameMap = new Map<string, string>([
  ['u_1', 'Prashil'],
  ['u_2', 'Aarav'],
  ['u_3', 'Neha'],
]);

// 1. Backdated expense with updatedAt > createdAt must NOT be fabricated as edited
const expenses: (Expense & { groupName?: string; isPersonal?: boolean })[] = [
  {
    id: 'e_backdated',
    groupId: 'g_trip',
    groupName: 'Goa Trip',
    createdBy: 'u_1',
    paidBy: 'u_1',
    description: 'Ferry Tickets',
    amount: 1200,
    splits: [
      { userId: 'u_1', amount: 600, type: 'equal' },
      { userId: 'u_2', amount: 600, type: 'equal' },
    ],
    splitType: 'equal',
    currency: 'INR',
    tags: [],
    createdAt: yesterdayEvening,
    updatedAt: now, // later updatedAt from creation flow / sync
    syncStatus: 'synced',
    isDeleted: false,
  },
  {
    id: 'e_personal',
    groupId: 'g_personal',
    groupName: 'Personal Expenses',
    isPersonal: true,
    createdBy: 'u_1',
    paidBy: 'u_1',
    description: 'Morning Coffee',
    amount: 220,
    splits: [{ userId: 'u_1', amount: 220, type: 'equal' }],
    splitType: 'equal',
    currency: 'INR',
    tags: [],
    createdAt: todayMorning,
    updatedAt: todayMorning,
    syncStatus: 'pending',
    isDeleted: false,
  },
  {
    id: 'e_deleted',
    groupId: 'g_trip',
    groupName: 'Goa Trip',
    createdBy: 'u_2',
    paidBy: 'u_2',
    description: 'Duplicate Taxi',
    amount: 450,
    splits: [
      { userId: 'u_1', amount: 225, type: 'equal' },
      { userId: 'u_2', amount: 225, type: 'equal' },
    ],
    splitType: 'equal',
    currency: 'INR',
    tags: [],
    createdAt: lastMonth,
    updatedAt: todayMorning,
    syncStatus: 'synced',
    isDeleted: true,
  },
];

const settlements: (Settlement & { groupName?: string })[] = [
  {
    id: 's_1',
    groupId: 'g_trip',
    groupName: 'Goa Trip',
    fromUserId: 'u_2',
    toUserId: 'u_1',
    fromUserName: 'Aarav',
    toUserName: 'Prashil',
    amount: 600,
    currency: 'INR',
    status: 'completed',
    createdAt: new Date(2026, 11, 2, 11, 15, 0),
    note: 'UPI transfer',
  },
];

const conversions: (CurrencyConversionRecord & { groupName?: string })[] = [
  {
    id: 'c_1',
    groupId: 'g_trip',
    groupName: 'Goa Trip',
    createdBy: 'u_1',
    sourceCurrency: 'USD',
    targetCurrency: 'INR',
    sourceAmountMinor: 10000,
    targetAmountMinor: 840000,
    exchangeRate: 84,
    rateTimestamp: lastMonth.getTime(),
    rateSource: 'live',
    createdAt: lastMonth,
  },
];

const groupActivities: GroupActivity[] = [
  {
    id: 'act_1',
    groupId: 'g_trip',
    actorId: 'u_3',
    actorName: 'Neha',
    action: 'budget_created',
    description: 'Set monthly group budget to ₹50,000',
    createdAt: new Date(2026, 11, 2, 10, 0, 0),
  },
];

const notifications: InAppNotification[] = [
  // Duplicate expense_created for existing SQLite row -> must be deduplicated
  {
    id: 'n_dup_exp',
    type: 'expense_created',
    schemaVersion: 1,
    actorId: 'u_1',
    actorName: 'Prashil',
    groupId: 'g_trip',
    groupName: 'Goa Trip',
    expenseId: 'e_backdated',
    titleKey: 't',
    bodyKey: 'b',
    params: { actorName: 'Prashil', expenseDescription: 'Ferry Tickets', amountFormatted: '₹1,200' },
    createdAt: yesterdayEvening,
    readAt: null,
    archivedAt: null,
    dedupeKey: 'k1',
  },
  // Duplicate settlement_created for existing SQLite row -> must be deduplicated
  {
    id: 'n_dup_set',
    type: 'settlement_created',
    schemaVersion: 1,
    actorId: 'u_2',
    actorName: 'Aarav',
    groupId: 'g_trip',
    groupName: 'Goa Trip',
    settlementId: 's_1',
    titleKey: 't',
    bodyKey: 'b',
    params: { actorName: 'Aarav', amountFormatted: '₹600' },
    createdAt: new Date(2026, 11, 2, 11, 15, 0),
    readAt: null,
    archivedAt: null,
    dedupeKey: 'k2',
  },
  // Real persisted expense_updated event -> must appear distinctly
  {
    id: 'n_edit',
    type: 'expense_updated',
    schemaVersion: 1,
    actorId: 'u_2',
    actorName: 'Aarav',
    groupId: 'g_trip',
    groupName: 'Goa Trip',
    expenseId: 'e_backdated',
    titleKey: 't',
    bodyKey: 'b',
    params: { actorName: 'Aarav', expenseDescription: 'Ferry Tickets', amountFormatted: '₹1,200' },
    createdAt: new Date(2026, 11, 2, 12, 0, 0),
    readAt: null,
    archivedAt: null,
    dedupeKey: 'k3',
  },
];

const timeline = buildActivityTimeline({
  currentUserId: 'u_1',
  expenses,
  settlements,
  conversions,
  groupActivities,
  notifications,
  groupsById,
  memberNameMap,
});

// Verify chronological descending order & exact count (3 expenses + 1 settlement + 1 conversion + 1 group_act + 1 edit notif = 7)
assert.strictEqual(timeline.length, 7, `Expected 7 deduplicated entries, got ${timeline.length}`);
for (let i = 1; i < timeline.length; i++) {
  assert.ok(
    timeline[i - 1].timestampMs >= timeline[i].timestampMs,
    'Timeline must be sorted descending by timestamp'
  );
}
console.log('  ✅ [PASS] 1. Unified timeline deduplicates local rows vs notifications and sorts strictly descending');

const backdatedEntry = timeline.find((e) => e.id === 'exp_e_backdated');
assert.ok(backdatedEntry, 'Backdated expense entry exists');
assert.strictEqual(backdatedEntry!.eventKind, 'expense_transaction');
assert.strictEqual(backdatedEntry!.isPersistedEvent, false);
assert.strictEqual(backdatedEntry!.userImpact, 'lent');
assert.strictEqual(backdatedEntry!.userImpactAmount, 600);
assert.strictEqual(backdatedEntry!.timestampMs, yesterdayEvening.getTime());
console.log('  ✅ [PASS] 2. Backdated new expense is never falsely marked Edited and uses transaction timestamp');

const editEvent = timeline.find((e) => e.id === 'notif_n_edit');
assert.ok(editEvent && editEvent.eventKind === 'expense_updated' && editEvent.isPersistedEvent);
const deletedEntry = timeline.find((e) => e.id === 'exp_del_e_deleted');
assert.ok(deletedEntry && deletedEntry.eventKind === 'expense_deleted' && deletedEntry.badgeLabel === 'Deleted');
console.log('  ✅ [PASS] 3. Persisted edits and soft-deleted expenses are clearly distinguished');

// Verify filters
assert.strictEqual(filterActivityTimeline(timeline, { filter: 'expenses' }).length, 3);
assert.strictEqual(filterActivityTimeline(timeline, { filter: 'settlements' }).length, 2);
assert.strictEqual(filterActivityTimeline(timeline, { filter: 'events' }).length, 2);
assert.strictEqual(filterActivityTimeline(timeline, { filter: 'deleted' }).length, 1);
assert.strictEqual(filterActivityTimeline(timeline, { groupId: 'g_personal' }).length, 1);
assert.strictEqual(filterActivityTimeline(timeline, { searchQuery: 'ferry' }).length, 2);
assert.strictEqual(filterActivityTimeline(timeline, { searchQuery: 'upi transfer' }).length, 1);
console.log('  ✅ [PASS] 4. Category, group, and case-insensitive search filters match accurately');

// Verify chronological date section grouping
const sections = groupActivityTimelineByDate(timeline, now);
const headers = sections.filter((r) => r.type === 'header').map((r) => r.title);
assert.deepStrictEqual(headers, ['Today', 'Yesterday', 'November 2026']);
console.log('  ✅ [PASS] 5. Flattened chronological date sectioning generates Today / Yesterday / Month headers');

// Verify navigation wiring in source
const homeSrc = fs.readFileSync(path.resolve(__dirname, '../src/screens/HomeScreen.tsx'), 'utf8');
const navSrc = fs.readFileSync(path.resolve(__dirname, '../src/navigation/GroupsStackNavigator.tsx'), 'utf8');
assert.ok(
  homeSrc.includes("onViewAllPress={() => navigation.navigate('Activity')}"),
  'HomeScreen See all navigates directly to Activity screen without heavy params'
);
assert.ok(
  navSrc.includes('name="Activity" component={ActivityScreen}'),
  'GroupsStackNavigator registers Activity route cleanly'
);
console.log('  ✅ [PASS] 6. Navigation wiring from HomeScreen See all to GroupsStackNavigator Activity verified');

console.log('\n📜 Activity History Tests: 6 passed, 0 failed\n');
