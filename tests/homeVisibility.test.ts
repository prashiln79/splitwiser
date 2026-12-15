import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  computeLastGroupActivityMs,
  EMPTY_GROUP_GRACE_MS,
  getGroupRecentActivityMs,
  HomeGroupSettlementStatus,
  isGroupHiddenAsSettled,
  partitionHomeGroups,
  SETTLED_GROUP_GRACE_MS,
  sortHomeGroupsByRecentActivity,
} from '../src/utils/homeGroupVisibility';
import { Group } from '../src/types';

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

const NOW = new Date('2026-12-01T09:30:00Z').getTime();

function makeGroup(overrides: Partial<Group> & { id: string; name: string }): Group {
  return {
    type: 'home',
    currency: 'INR',
    createdBy: 'u1',
    createdAt: new Date(NOW - 2 * 24 * 60 * 60 * 1000), // 2 days ago
    ...overrides,
  };
}

console.log('\n🏠 Splitwiser Home Settled-Groups Visibility Test Suite\n');

test('1. Unloaded status never prematurely hides groups before settlements finish loading', () => {
  const oldGroup = makeGroup({
    id: 'g-old',
    name: 'Old Group',
    createdAt: new Date(NOW - 30 * 24 * 60 * 60 * 1000),
  });
  assert.strictEqual(isGroupHiddenAsSettled(oldGroup, undefined, NOW), false);
  assert.strictEqual(
    isGroupHiddenAsSettled(oldGroup, { isSettled: true, hasActivity: true, isLoaded: false }, NOW),
    false
  );
});

test('2. Newly settled group (< 7 days since last activity) stays visible with settled status, then hides after 7 days', () => {
  // Even if the group itself was created 20 days ago, settling today must keep it visible on Home for 7 days
  const oldTripSettledToday = makeGroup({
    id: 'g-recent-settled',
    name: 'Weekend Dinner',
    createdAt: new Date(NOW - 20 * 24 * 60 * 60 * 1000),
  });
  const justSettledStatus: HomeGroupSettlementStatus = {
    isSettled: true,
    hasActivity: true,
    lastActivityAt: NOW - 1000, // settled 1 second ago
    isLoaded: true,
  };
  assert.strictEqual(isGroupHiddenAsSettled(oldTripSettledToday, justSettledStatus, NOW), false);

  const visibleRes = partitionHomeGroups(
    [oldTripSettledToday],
    { [oldTripSettledToday.id]: justSettledStatus },
    { nowMs: NOW }
  );
  assert.strictEqual(visibleRes.unsettledGroups.length, 1);
  assert.strictEqual(visibleRes.settledGroups.length, 0);
  assert.strictEqual(visibleRes.visibleGroups.length, 1);

  // Still visible at 6 days, hidden once >= 7 days have elapsed with no new activity
  const sixDaysAgoStatus: HomeGroupSettlementStatus = {
    ...justSettledStatus,
    lastActivityAt: NOW - (6 * 24 * 60 * 60 * 1000),
  };
  assert.strictEqual(isGroupHiddenAsSettled(oldTripSettledToday, sixDaysAgoStatus, NOW), false);

  const oldSettledStatus: HomeGroupSettlementStatus = {
    ...justSettledStatus,
    lastActivityAt: NOW - (SETTLED_GROUP_GRACE_MS + 1000),
  };
  assert.strictEqual(isGroupHiddenAsSettled(oldTripSettledToday, oldSettledStatus, NOW), true);

  const hiddenRes = partitionHomeGroups(
    [oldTripSettledToday],
    { [oldTripSettledToday.id]: oldSettledStatus },
    { nowMs: NOW }
  );
  assert.strictEqual(hiddenRes.unsettledGroups.length, 0);
  assert.strictEqual(hiddenRes.settledGroups.length, 1);
  assert.strictEqual(hiddenRes.visibleGroups.length, 0);

  // Verified helper picks latest timestamp across active expenses, settlements & conversions
  const latestMs = computeLastGroupActivityMs(
    [
      { createdAt: new Date(NOW - 15 * 24 * 60 * 60 * 1000), updatedAt: new Date(NOW - 15 * 24 * 60 * 60 * 1000), isDeleted: false },
      { createdAt: new Date(NOW), updatedAt: new Date(NOW), isDeleted: true },
    ],
    [{ createdAt: new Date(NOW - 5000), isDeleted: false }],
    [{ createdAt: new Date(NOW - 10000), isDeleted: false }]
  );
  assert.strictEqual(latestMs, NOW - 5000);
});

test('3. Brand-new empty shared group (< 7 days old, no activity) stays visible', () => {
  const newEmpty = makeGroup({
    id: 'g-new-empty',
    name: 'New Trip',
    createdAt: new Date(NOW - 60 * 60 * 1000), // 1 hour ago
  });
  const status: HomeGroupSettlementStatus = {
    isSettled: true,
    hasActivity: false,
    isLoaded: true,
  };
  assert.strictEqual(isGroupHiddenAsSettled(newEmpty, status, NOW), false);
});

test('4. Stale empty shared group (>= 7 days old, no activity) moves to settledGroups', () => {
  const staleEmpty = makeGroup({
    id: 'g-stale-empty',
    name: 'Abandoned Group',
    createdAt: new Date(NOW - (EMPTY_GROUP_GRACE_MS + 1000)),
  });
  const status: HomeGroupSettlementStatus = {
    isSettled: true,
    hasActivity: false,
    isLoaded: true,
  };
  assert.strictEqual(isGroupHiddenAsSettled(staleEmpty, status, NOW), true);
});

test('5. Unsettled groups remain visible even if archived; archived+settled hides immediately', () => {
  const archivedUnpaid = makeGroup({
    id: 'g-arch-unpaid',
    name: 'Archived Unpaid',
    isArchived: true,
    status: 'archived',
    createdAt: new Date(NOW),
  });
  const archivedSettled = makeGroup({
    id: 'g-arch-paid',
    name: 'Archived Paid',
    isArchived: true,
    status: 'archived',
    createdAt: new Date(NOW),
  });
  assert.strictEqual(
    isGroupHiddenAsSettled(archivedUnpaid, { isSettled: false, hasActivity: true, isLoaded: true }, NOW),
    false
  );
  assert.strictEqual(
    isGroupHiddenAsSettled(archivedSettled, { isSettled: true, hasActivity: false, isLoaded: true }, NOW),
    true
  );
});

test('6. Personal tracker group (> 7 days old) stays active and is never treated as settled unless archived', () => {
  const personalOld = makeGroup({
    id: 'g-personal',
    name: 'Personal',
    type: 'personal',
    isPersonal: true,
    createdAt: new Date(NOW - 60 * 24 * 60 * 60 * 1000),
  });
  const personalStatus: HomeGroupSettlementStatus = {
    isSettled: true,
    hasActivity: true,
    isLoaded: true,
  };
  assert.strictEqual(isGroupHiddenAsSettled(personalOld, personalStatus, NOW), false);

  const personalArchived = { ...personalOld, isArchived: true, status: 'archived' as const };
  assert.strictEqual(isGroupHiddenAsSettled(personalArchived, personalStatus, NOW), true);
});

test('7. Toggle `showHiddenSettled` and Search query expose hidden settled groups accurately', () => {
  const active = makeGroup({ id: 'g-active', name: 'Goa Villa' });
  const settled = makeGroup({ id: 'g-settled', name: 'Office Lunch' });
  const map: Record<string, HomeGroupSettlementStatus> = {
    'g-active': { isSettled: false, hasActivity: true, lastActivityAt: NOW - 1000, isLoaded: true },
    'g-settled': {
      isSettled: true,
      hasActivity: true,
      lastActivityAt: NOW - (SETTLED_GROUP_GRACE_MS + 1000),
      isLoaded: true,
    },
  };

  const collapsed = partitionHomeGroups([active, settled], map, {
    showHiddenSettled: false,
    nowMs: NOW,
  });
  assert.deepStrictEqual(collapsed.visibleGroups.map((g) => g.id), ['g-active']);
  assert.deepStrictEqual(collapsed.settledGroups.map((g) => g.id), ['g-settled']);

  const expanded = partitionHomeGroups([active, settled], map, {
    showHiddenSettled: true,
    nowMs: NOW,
  });
  assert.deepStrictEqual(expanded.visibleGroups.map((g) => g.id), ['g-active', 'g-settled']);

  const searchHidden = partitionHomeGroups([active, settled], map, {
    searchQuery: 'lunch',
    showHiddenSettled: false,
    nowMs: NOW,
  });
  assert.deepStrictEqual(searchHidden.visibleGroups.map((g) => g.id), ['g-settled']);

  const searchNoMatch = partitionHomeGroups([active, settled], map, {
    searchQuery: 'zzzzzz',
    showHiddenSettled: false,
    nowMs: NOW,
  });
  assert.strictEqual(searchNoMatch.visibleGroups.length, 0);
});

test('8. HomeScreen awaits local settlement sync before clearing loading & guards search empty state', () => {
  const root = path.resolve(__dirname, '..');
  const homeSrc = fs.readFileSync(path.join(root, 'src/screens/HomeScreen.tsx'), 'utf8');
  assert.ok(homeSrc.includes('await refreshSettlements(localList);'), 'loadGroups awaits local settlements before showing empty state');
  assert.ok(homeSrc.includes('computeLastGroupActivityMs('), 'HomeScreen computes lastActivityAt across expenses, settlements, conversions');
  assert.ok(homeSrc.includes('partitionHomeGroups(groups, groupSettlements'), 'HomeScreen delegates partitioning to pure helper');
  assert.ok(homeSrc.includes("if (searchQuery.trim().length > 0)"), 'renderEmptyState handles unmatched search before settled empty UI');
  assert.ok(homeSrc.includes('overallCurrencyBalances.every'), 'isAllSettledUp inspects all currencies');
  assert.ok(homeSrc.includes('setShowHiddenSettled(false)'), 'showHiddenSettled resets when no settled groups remain');
  assert.ok(homeSrc.includes('{orderedGroups.map((g) => ('), 'HomeScreen quick Add Expense modal also uses orderedGroups');
});

test('9. Groups with most recent transactions (expense, edit, settlement, conversion) appear at the top', () => {
  const olderCreatedLatestTx = makeGroup({
    id: 'g-latest-tx',
    name: 'Roommates',
    createdAt: new Date(NOW - 30 * 24 * 60 * 60 * 1000),
    updatedAt: new Date(NOW - 10 * 24 * 60 * 60 * 1000),
  });
  const newerCreatedOlderTx = makeGroup({
    id: 'g-older-tx',
    name: 'Goa Trip',
    createdAt: new Date(NOW - 2 * 24 * 60 * 60 * 1000),
    updatedAt: new Date(NOW - 1 * 24 * 60 * 60 * 1000),
  });
  const brandNewEmpty = makeGroup({
    id: 'g-brand-new-empty',
    name: 'Office Coffee',
    createdAt: new Date(NOW - 30 * 60 * 1000), // created 30 min ago, no tx yet
    updatedAt: new Date(NOW - 30 * 60 * 1000),
  });
  const settingsEditedOldTx = makeGroup({
    id: 'g-renamed-old',
    name: 'Renamed Old Group',
    createdAt: new Date(NOW - 45 * 24 * 60 * 60 * 1000),
    updatedAt: new Date(NOW - 5 * 60 * 1000), // renamed 5 min ago, but last tx was 20d ago
  });

  const statusMap: Record<string, HomeGroupSettlementStatus> = {
    'g-latest-tx': {
      isSettled: false,
      hasActivity: true,
      lastActivityAt: NOW - 60 * 1000, // tx 1 min ago
      isLoaded: true,
    },
    'g-older-tx': {
      isSettled: false,
      hasActivity: true,
      lastActivityAt: NOW - 3 * 60 * 60 * 1000, // tx 3 hours ago
      isLoaded: true,
    },
    'g-brand-new-empty': {
      isSettled: true,
      hasActivity: false,
      lastActivityAt: null,
      isLoaded: true,
    },
    'g-renamed-old': {
      isSettled: false,
      hasActivity: true,
      lastActivityAt: NOW - 20 * 24 * 60 * 60 * 1000, // tx 20 days ago
      isLoaded: true,
    },
  };

  assert.strictEqual(getGroupRecentActivityMs(olderCreatedLatestTx, statusMap['g-latest-tx']), NOW - 60 * 1000);
  assert.strictEqual(getGroupRecentActivityMs(brandNewEmpty, statusMap['g-brand-new-empty']), NOW - 30 * 60 * 1000);

  const sorted = sortHomeGroupsByRecentActivity(
    [newerCreatedOlderTx, settingsEditedOldTx, brandNewEmpty, olderCreatedLatestTx],
    statusMap
  );
  assert.deepStrictEqual(
    sorted.map((g) => g.id),
    ['g-latest-tx', 'g-brand-new-empty', 'g-older-tx', 'g-renamed-old']
  );

  // partitionHomeGroups propagates recent-activity sorting to visibleGroups, search results, and settledGroups
  const partitioned = partitionHomeGroups(
    [newerCreatedOlderTx, olderCreatedLatestTx, brandNewEmpty],
    statusMap,
    { nowMs: NOW }
  );
  assert.deepStrictEqual(
    partitioned.visibleGroups.map((g) => g.id),
    ['g-latest-tx', 'g-brand-new-empty', 'g-older-tx']
  );

  const searchRes = partitionHomeGroups(
    [newerCreatedOlderTx, olderCreatedLatestTx],
    statusMap,
    { searchQuery: 'a', nowMs: NOW }
  );
  assert.deepStrictEqual(
    searchRes.visibleGroups.map((g) => g.id),
    ['g-latest-tx', 'g-older-tx']
  );

  // When a settled group in hidden bucket has newer settlement than an older settled group, it appears first
  const olderSettled = makeGroup({ id: 'g-old-settled', name: 'Old Settled' });
  const newerSettled = makeGroup({ id: 'g-new-settled', name: 'New Settled' });
  const settledMap: Record<string, HomeGroupSettlementStatus> = {
    'g-old-settled': { isSettled: true, hasActivity: true, lastActivityAt: NOW - 30 * 24 * 60 * 60 * 1000, isLoaded: true },
    'g-new-settled': { isSettled: true, hasActivity: true, lastActivityAt: NOW - 10 * 24 * 60 * 60 * 1000, isLoaded: true },
  };
  const expandedSettled = partitionHomeGroups([olderSettled, newerSettled], settledMap, {
    showHiddenSettled: true,
    nowMs: NOW,
  });
  assert.deepStrictEqual(
    expandedSettled.settledGroups.map((g) => g.id),
    ['g-new-settled', 'g-old-settled']
  );
});

console.log(`\n🏠 Home Visibility Tests: ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  process.exit(1);
}
