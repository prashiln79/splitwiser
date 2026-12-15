import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { detectCategory } from '../src/services/categoryDetector';
import {
  computePillTabScrollX,
  computeMinimalPillTabScrollX,
  resolveVisiblePillTabSyncTarget,
} from '../src/utils/groupTabScroll';
import { filterGroupExpenses } from '../src/utils/expenseSearch';
import { findPotentialDuplicate } from '../src/utils/duplicateDetector';
import {
  buildDescriptionHistory,
  getDescriptionSuggestions,
} from '../src/utils/descriptionAutocomplete';
import {
  countKnownGroupParticipants,
  hasConfirmedMultiMemberGroup,
  shouldShowOnlyMemberPrompt,
} from '../src/utils/groupMemberGuard';
import { Expense } from '../src/types';

console.log('--- STARTING UX FINDINGS VERIFICATION TESTS ---');

// 1. Transport & Transit Category Detection
const transportCases = [
  'Train',
  'Train to Mumbai',
  'Train ticket',
  'Local train pass',
  'Metro',
  'Metro card recharge',
  'Subway ticket',
  'Bus fare',
  'Bus to office',
  'IRCTC booking',
  'DMRC metro',
];

for (const desc of transportCases) {
  assert.strictEqual(
    detectCategory(desc),
    'Transport',
    `Expected "${desc}" to detect as Transport, got ${detectCategory(desc)}`
  );
}
assert.strictEqual(
  detectCategory('Auto repair mechanic'),
  'Services',
  'Auto repair must remain Services'
);
console.log(`✅ [PASS] 1. Transport detection verified across ${transportCases.length} train/metro/bus cases`);

// 2. Group Search Functionality
const now = new Date();
const sampleExpenses: Expense[] = [
  {
    id: 'e1',
    groupId: 'g1',
    createdBy: 'u1',
    paidBy: 'u1',
    description: 'Metro Card Recharge',
    amount: 500,
    currency: 'INR',
    splitType: 'equal',
    splits: [
      { userId: 'u1', amount: 250, type: 'equal' },
      { userId: 'u2', amount: 250, type: 'equal' },
    ],
    tags: ['Transport'],
    createdAt: now,
    updatedAt: now,
    syncStatus: 'synced',
  },
  {
    id: 'e2',
    groupId: 'g1',
    createdBy: 'u2',
    paidBy: 'u2',
    description: 'Dinner at Taj',
    amount: 1200,
    currency: 'USD',
    splitType: 'equal',
    splits: [
      { userId: 'u1', amount: 600, type: 'equal' },
      { userId: 'u2', amount: 600, type: 'equal' },
    ],
    tags: ['Food', 'note:birthday celebration'],
    createdAt: now,
    updatedAt: now,
    syncStatus: 'pending',
  },
];

const memberNames: Record<string, string> = { u1: 'You', u2: 'Rahul' };
const getMemberName = (id: string) => memberNames[id] || 'Member';

assert.strictEqual(filterGroupExpenses(sampleExpenses, '', getMemberName).length, 2);
assert.strictEqual(filterGroupExpenses(sampleExpenses, 'met', getMemberName)[0].id, 'e1');
assert.strictEqual(filterGroupExpenses(sampleExpenses, '1200', getMemberName)[0].id, 'e2');
assert.strictEqual(filterGroupExpenses(sampleExpenses, 'rahul food', getMemberName)[0].id, 'e2');
assert.strictEqual(filterGroupExpenses(sampleExpenses, 'birthday', getMemberName)[0].id, 'e2');
assert.strictEqual(filterGroupExpenses(sampleExpenses, 'nonexistent', getMemberName).length, 0);
console.log('✅ [PASS] 2. Group search verified (partial, amount, category, member, note, empty)');

// 3. Duplicate Transaction Detection
const dupExact = findPotentialDuplicate(
  {
    groupId: 'g1',
    description: 'Metro Card Recharge',
    amount: 500,
    currency: 'INR',
    paidBy: 'u1',
    createdAt: now,
  },
  sampleExpenses
);
assert.ok(dupExact !== null, 'Exact same expense must trigger duplicate warning');

// Same amount + same date + DIFFERENT description must NOT flag
const nonDupDiffDesc = findPotentialDuplicate(
  {
    groupId: 'g1',
    description: 'Coffee and Croissant',
    amount: 500,
    currency: 'INR',
    paidBy: 'u1',
    createdAt: now,
  },
  sampleExpenses
);
assert.strictEqual(nonDupDiffDesc, null, 'Same amount + date alone must NOT flag as duplicate');

// Different currency must NOT flag
const nonDupCurrency = findPotentialDuplicate(
  {
    groupId: 'g1',
    description: 'Metro Card Recharge',
    amount: 500,
    currency: 'USD',
    paidBy: 'u1',
    createdAt: now,
  },
  sampleExpenses
);
assert.strictEqual(nonDupCurrency, null, 'Different currency must NOT flag as duplicate');

// Editing self (excludeExpenseId) must NOT flag
const nonDupSelf = findPotentialDuplicate(
  {
    groupId: 'g1',
    description: 'Metro Card Recharge',
    amount: 500,
    currency: 'INR',
    paidBy: 'u1',
    createdAt: now,
    excludeExpenseId: 'e1',
  },
  sampleExpenses
);
assert.strictEqual(nonDupSelf, null, 'Editing existing expense must exclude itself');

// Offline pending expense must still be detected
const dupPending = findPotentialDuplicate(
  {
    groupId: 'g1',
    description: 'dinner at taj',
    amount: 1200,
    currency: 'USD',
    paidBy: 'u2',
    createdAt: now,
  },
  sampleExpenses
);
assert.ok(dupPending !== null, 'Pending offline expense must be detected as duplicate');
console.log('✅ [PASS] 3. Duplicate detection verified (exact, offline pending, anti-false-positive, currency, self-edit)');

// 4. Description Autocomplete
const otherGroupExpenses: Expense[] = [
  {
    ...sampleExpenses[0],
    id: 'o1',
    groupId: 'g2',
    description: 'Metro Airport Express',
  },
  {
    ...sampleExpenses[0],
    id: 'o2',
    groupId: 'g2',
    description: 'Metro Airport Express',
  },
];

const history = buildDescriptionHistory(sampleExpenses, otherGroupExpenses, 'g1');
const suggestions = getDescriptionSuggestions(history, 'met', 5);
assert.ok(suggestions.length === 2, 'Should match both metro descriptions');
assert.strictEqual(
  suggestions[0].description,
  'Metro Card Recharge',
  'Current group description must rank above other-group descriptions'
);
assert.strictEqual(
  getDescriptionSuggestions(history, 'Metro Card Recharge', 5).length,
  0,
  'Exact match hides redundant suggestion'
);
console.log('✅ [PASS] 4. Description autocomplete verified (group priority, partial match, exact-hide)');

// 5. Large History Performance Benchmark (2,000 expenses)
const largeExpenses: Expense[] = Array.from({ length: 2000 }, (_, i) => ({
  ...sampleExpenses[i % 2],
  id: `bulk-${i}`,
  description: i % 5 === 0 ? `Train Commute ${i}` : `Expense Item ${i}`,
  amount: 100 + (i % 500),
}));

const t0 = Date.now();
const searchRes = filterGroupExpenses(largeExpenses, 'train 100', getMemberName);
const largeHist = buildDescriptionHistory(largeExpenses, [], 'g1');
const autoRes = getDescriptionSuggestions(largeHist, 'train', 5);
const elapsedMs = Date.now() - t0;

assert.ok(searchRes.length > 0, 'Large dataset search returns matches');
assert.ok(autoRes.length > 0, 'Large dataset autocomplete returns matches');
assert.ok(elapsedMs < 250, `Expected < 250ms for 2,000 expenses, took ${elapsedMs}ms`);
console.log(`✅ [PASS] 5. 2,000-expense search + autocomplete benchmark completed in ${elapsedMs}ms`);

// 6. Group Pill Tabs Active Chip Auto-Scroll Math
assert.strictEqual(computePillTabScrollX({ x: 16, width: 90 }, 360, 560), 0, 'First chip clamps to 0');
assert.strictEqual(
  computePillTabScrollX({ x: 360, width: 90 }, 360, 560),
  200,
  'End/Budget chip clamps cleanly to max scrollable offset (560 - 360)'
);
assert.strictEqual(
  computePillTabScrollX({ x: 260, width: 80 }, 360, 560),
  120,
  'Charts chip centers cleanly in viewport (260 + 40 - 180 = 120)'
);
assert.strictEqual(
  computePillTabScrollX({ x: 260, width: 80 }, 700, 560),
  0,
  'Wide tablet screen where all chips fit returns 0'
);
const headerSrc = fs.readFileSync(
  path.resolve(__dirname, '../src/components/common/GroupCoverHeader.tsx'),
  'utf8'
);
assert.ok(headerSrc.includes('scrollToActiveTab'), 'GroupPillTabs scrolls selected chip into view across tab mounts');

// 7. Minimal Pill Tab Scroll-Into-View (no jitter when tapping visible Totals/Charts/Budget chips)
assert.strictEqual(
  computeMinimalPillTabScrollX({ x: 290, width: 75 }, 360, 560, 200),
  200,
  'Totals chip already comfortably visible stays stationary at scrollX=200'
);
assert.strictEqual(
  computeMinimalPillTabScrollX({ x: 375, width: 85 }, 360, 560, 200),
  200,
  'Charts chip already visible near right stays stationary at maxScrollX=200'
);
assert.strictEqual(
  computeMinimalPillTabScrollX({ x: 468, width: 76 }, 360, 560, 200),
  200,
  'Last (Budget) chip already visible at end of bar stays stationary with zero twitch'
);
assert.strictEqual(
  computeMinimalPillTabScrollX({ x: 468, width: 76 }, 360, 560, 0),
  200,
  'Off-screen Budget chip tapped while at x=0 scrolls cleanly into view at maxScrollX=200'
);
assert.strictEqual(
  computeMinimalPillTabScrollX({ x: 16, width: 90 }, 360, 560, 120),
  0,
  'Clipped left Expenses chip scrolls cleanly back to 0'
);

// 8. Sticky vs Header GroupPillTabs horizontal scroll synchronization when scrolling down with Charts selected
{
  // User scrolled header bar to x=180 and selected Charts (x=375, width=85 in 360px viewport, 560px content)
  // Sticky bar still had localScrollX=0 before scrolling down -> must snap to 180 (not stay at 0)
  const stickySync = resolveVisiblePillTabSyncTarget({
    frame: { x: 375, width: 85 },
    containerWidth: 360,
    contentWidth: 560,
    sharedScrollX: 180,
    localScrollX: 0,
  });
  assert.strictEqual(stickySync.targetX, 180);
  assert.strictEqual(stickySync.needsScroll, true);

  // If sharedScrollX was earlier (e.g., 40) where Charts would be clipped at right,
  // sync pushes targetX forward so Charts + 16px edge margin stays inside visible viewport
  const revealCharts = resolveVisiblePillTabSyncTarget({
    frame: { x: 375, width: 85 },
    containerWidth: 360,
    contentWidth: 560,
    sharedScrollX: 40,
    localScrollX: 0,
  });
  assert.strictEqual(revealCharts.targetX, 116); // 375 + 85 + 16 - 360
  assert.strictEqual(revealCharts.needsScroll, true);
}

assert.ok(headerSrc.includes('resolveVisiblePillTabSyncTarget'));
assert.ok(headerSrc.includes('isVisible') && headerSrc.includes('syncTrigger'));

console.log('✅ [PASS] 6. GroupPillTabs active chip auto-scroll & zero-jitter minimal scroll verified');

const groupDetailsSrc = fs.readFileSync(
  path.resolve(__dirname, '../src/screens/GroupDetailsScreen.tsx'),
  'utf8'
);
assert.ok(
  !/removeClippedSubviews=\{[^}]*activeTabIndex/.test(groupDetailsSrc),
  'GroupDetailsScreen FlatList must never toggle removeClippedSubviews dynamically on chip switches'
);
assert.ok(
  groupDetailsSrc.includes('ListFooterComponent={activeTabIndex !== 0 ? renderActiveTabBody() : undefined}'),
  'GroupDetailsScreen renders chip panels via ListFooterComponent separately from ListEmptyComponent'
);
console.log('✅ [PASS] 7. GroupDetailsScreen chip tab stability checks passed');

// 8. Only-member prompt guard against fast app-open / stale SQLite cache race
{
  // Unloaded SQLite / 0 members -> NEVER show "You are the only person in this group."
  assert.strictEqual(
    shouldShowOnlyMemberPrompt({
      isPersonal: false,
      isGroupLoaded: false,
      isLocalMembersLoaded: false,
      isRemoteMembersLoaded: false,
      isOnline: true,
      membersCount: 0,
      groupMemberIdsCount: 0,
      knownParticipantCount: 0,
    }),
    false
  );

  // Fast open while online: local SQLite only had 1 cached row before remote getGroupMembers settles -> false
  assert.strictEqual(
    shouldShowOnlyMemberPrompt({
      isPersonal: false,
      isGroupLoaded: true,
      isLocalMembersLoaded: true,
      isRemoteMembersLoaded: false,
      isOnline: true,
      membersCount: 1,
      groupMemberIdsCount: 1,
      knownParticipantCount: 1,
    }),
    false
  );

  // Stale 1-row local_group_members when group.memberIds ALREADY shows 3 members -> false
  assert.strictEqual(
    shouldShowOnlyMemberPrompt({
      isPersonal: false,
      isGroupLoaded: true,
      isLocalMembersLoaded: true,
      isRemoteMembersLoaded: true,
      isOnline: true,
      membersCount: 1,
      groupMemberIdsCount: 3,
      knownParticipantCount: 3,
    }),
    false
  );

  // Only shows when online remote sync has confirmed 1 participant (or offline solo group)
  assert.strictEqual(
    shouldShowOnlyMemberPrompt({
      isPersonal: false,
      isGroupLoaded: true,
      isLocalMembersLoaded: true,
      isRemoteMembersLoaded: true,
      isOnline: true,
      membersCount: 1,
      groupMemberIdsCount: 1,
      knownParticipantCount: 1,
    }),
    true
  );
  assert.strictEqual(
    shouldShowOnlyMemberPrompt({
      isPersonal: false,
      isGroupLoaded: true,
      isLocalMembersLoaded: true,
      isRemoteMembersLoaded: false,
      isOnline: false,
      membersCount: 1,
      groupMemberIdsCount: 1,
      knownParticipantCount: 1,
    }),
    true
  );

  // Personal tracker never triggers the solo-member invite prompt
  assert.strictEqual(
    shouldShowOnlyMemberPrompt({
      isPersonal: true,
      isGroupLoaded: true,
      isLocalMembersLoaded: true,
      isRemoteMembersLoaded: true,
      isOnline: true,
      membersCount: 1,
      groupMemberIdsCount: 1,
      knownParticipantCount: 1,
    }),
    false
  );

  // countKnownGroupParticipants & hasConfirmedMultiMemberGroup detect >1 users from memberIds & expenses
  assert.strictEqual(
    hasConfirmedMultiMemberGroup(
      { memberIds: ['u1', 'u2', 'u3'] },
      [{ userId: 'u1' }]
    ),
    true
  );
  assert.strictEqual(
    countKnownGroupParticipants(
      { memberIds: ['u1'] },
      [{ userId: 'u1' }],
      [
        {
          createdBy: 'u1',
          paidBy: 'u2',
          splits: [{ userId: 'u1', amount: 50 }, { userId: 'u3', amount: 50 }],
          isDeleted: false,
        },
      ]
    ),
    3
  );

  assert.ok(groupDetailsSrc.includes('shouldShowOnlyMemberPrompt('));
  assert.ok(groupDetailsSrc.includes('hasConfirmedMultiMemberGroup('));
  const homeSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/screens/HomeScreen.tsx'),
    'utf8'
  );
  assert.ok(homeSrc.includes('initialGroup: group'));
}
console.log('✅ [PASS] 8. Fast startup single-member modal guard checks passed');

console.log('--- ALL UX FINDINGS TESTS PASSED ---');
