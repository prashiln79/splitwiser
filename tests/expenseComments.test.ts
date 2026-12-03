import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  buildCommentActivityPreview,
  canUserDeleteExpenseComment,
  canUserPostExpenseComment,
  computeRemoteCommentsMergePlan,
  MAX_COMMENT_LENGTH,
  resolveCommentAuthorName,
  resolveCommentNotificationRecipients,
  validateCommentText,
} from '../src/utils/commentUtils';
import {
  isRecipientNotificationAllowed,
  resolveNotificationDisplay,
} from '../src/utils/notificationUtils';
import {
  buildActivityTimeline,
  filterActivityTimeline,
} from '../src/utils/activityFeedBuilder';
import {
  DEFAULT_GROUP_PREFERENCES,
  DEFAULT_NOTIFICATION_PREFERENCES,
  Expense,
  ExpenseComment,
  Group,
  GroupUserPreferences,
  InAppNotification,
  NotificationPreferences,
} from '../src/types';

console.log('\n💬 Splitwiser Shared Expense Comments & Offline Sync Test Suite\n');

const root = path.resolve(__dirname, '..');

// ── 1. Comment text validation & author display resolution ────────────────────
{
  const emptyRes = validateCommentText('   \n\t  ');
  assert.strictEqual(emptyRes.isValid, false, 'Whitespace-only comment must fail validation');

  const validRes = validateCommentText('  Paid half via UPI  ');
  assert.strictEqual(validRes.isValid, true);
  assert.strictEqual(validRes.trimmedText, 'Paid half via UPI');

  const tooLongRes = validateCommentText('a'.repeat(MAX_COMMENT_LENGTH + 1));
  assert.strictEqual(tooLongRes.isValid, false, 'Comments over MAX_COMMENT_LENGTH must be rejected');

  assert.strictEqual(resolveCommentAuthorName('Prashil Wadkar'), 'Prashil Wadkar');
  assert.strictEqual(
    resolveCommentAuthorName('AbCdEfGhIjKlMnOpQrStUvWxYz1234', 'Neha'),
    'Neha',
    'Raw Firebase UID must not be stored or displayed instead of fallback name'
  );
  assert.strictEqual(
    resolveCommentAuthorName('AbCdEfGhIjKlMnOpQrStUvWxYz1234'),
    'Group member'
  );

  const preview = buildCommentActivityPreview('  First line\n\nSecond   line   here  ', 20);
  assert.ok(preview.length <= 20 && preview.endsWith('…'));
  console.log('✅ [PASS] 1. Comment validation, name sanitization, and preview formatting passed');
}

// ── 2. Authorization: Group members, Personal owner-only, Author-only delete ──
{
  const sharedGroup: Pick<Group, 'id' | 'createdBy' | 'memberIds' | 'isPersonal' | 'type'> = {
    id: 'grp_goa',
    createdBy: 'user_a',
    memberIds: ['user_a', 'user_b', 'user_c'],
    isPersonal: false,
    type: 'trip',
  };

  const personalGroup: Pick<Group, 'id' | 'createdBy' | 'memberIds' | 'isPersonal' | 'type'> = {
    id: 'grp_personal_a',
    createdBy: 'user_a',
    memberIds: ['user_a'],
    isPersonal: true,
    type: 'personal',
  };

  const groupExpense: Pick<Expense, 'id' | 'groupId' | 'createdBy' | 'isDeleted'> = {
    id: 'exp_dinner',
    groupId: 'grp_goa',
    createdBy: 'user_a',
    isDeleted: false,
  };

  // Current group member (even if not involved in the expense splits) can comment
  assert.strictEqual(
    canUserPostExpenseComment({
      actorUserId: 'user_c',
      group: sharedGroup,
      memberIds: ['user_a', 'user_b', 'user_c'],
      expense: groupExpense,
    }).allowed,
    true,
    'Any current group member can comment on group expense'
  );

  // Removed / non-member cannot comment
  assert.strictEqual(
    canUserPostExpenseComment({
      actorUserId: 'user_removed',
      group: sharedGroup,
      memberIds: ['user_a', 'user_b', 'user_c'],
      expense: groupExpense,
    }).allowed,
    false,
    'Non-members or removed members must be denied'
  );

  // Guest / unauthenticated denied
  assert.strictEqual(
    canUserPostExpenseComment({
      actorUserId: 'guest',
      group: sharedGroup,
      expense: groupExpense,
    }).allowed,
    false
  );

  // Deleted expense denied
  assert.strictEqual(
    canUserPostExpenseComment({
      actorUserId: 'user_a',
      group: sharedGroup,
      expense: { ...groupExpense, isDeleted: true },
    }).allowed,
    false,
    'Comments on deleted expenses must be blocked'
  );

  // Personal expense: owner allowed, other users denied
  assert.strictEqual(
    canUserPostExpenseComment({
      actorUserId: 'user_a',
      group: personalGroup,
      expense: { ...groupExpense, groupId: 'grp_personal_a' },
    }).allowed,
    true
  );
  assert.strictEqual(
    canUserPostExpenseComment({
      actorUserId: 'user_b',
      group: personalGroup,
      expense: { ...groupExpense, groupId: 'grp_personal_a' },
    }).allowed,
    false
  );

  // Delete policy: author-only (not even group admin / expense creator if not author)
  const commentByB: Pick<ExpenseComment, 'userId' | 'isDeleted'> = {
    userId: 'user_b',
    isDeleted: false,
  };
  assert.strictEqual(canUserDeleteExpenseComment(commentByB, 'user_b').allowed, true);
  assert.strictEqual(
    canUserDeleteExpenseComment(commentByB, 'user_a').allowed,
    false,
    'Non-author must NOT be allowed to delete another user comment'
  );
  assert.strictEqual(
    canUserDeleteExpenseComment({ userId: 'user_b', isDeleted: true }, 'user_b').allowed,
    false
  );

  console.log('✅ [PASS] 2. Membership, Personal owner-only, and author-only delete policies verified');
}

// ── 3. Notification recipients & dual global+group preference checks ──────────
{
  const expense: Pick<Expense, 'createdBy' | 'paidBy' | 'splits'> = {
    createdBy: 'user_a',
    paidBy: 'user_b', // payer not necessarily equal to creator
    splits: [
      { userId: 'user_a', amount: 500, type: 'equal' },
      { userId: 'user_c', amount: 500, type: 'equal' },
    ],
  };

  const priorComments: Array<Pick<ExpenseComment, 'userId' | 'isDeleted'>> = [
    { userId: 'user_d', isDeleted: false }, // group member who commented earlier
    { userId: 'user_removed', isDeleted: false }, // left group later -> must be excluded
    { userId: 'user_e', isDeleted: true }, // deleted comment -> excluded unless otherwise involved
  ];

  // User B posts a comment -> User A (creator+split), User C (split), User D (prior commenter) notified; User B excluded
  const recipients = resolveCommentNotificationRecipients({
    expense,
    existingComments: priorComments,
    groupMemberIds: ['user_a', 'user_b', 'user_c', 'user_d'],
    actorUserId: 'user_b',
    isPersonal: false,
  }).sort();

  assert.deepStrictEqual(recipients, ['user_a', 'user_c', 'user_d']);

  // Personal expenses produce zero recipients
  assert.deepStrictEqual(
    resolveCommentNotificationRecipients({
      expense,
      existingComments: [],
      groupMemberIds: ['user_a'],
      actorUserId: 'user_a',
      isPersonal: true,
    }),
    []
  );

  // Combined notification preference evaluation (AccountScreen + GroupNotificationsModal)
  const baseUserPrefs: NotificationPreferences = { ...DEFAULT_NOTIFICATION_PREFERENCES };
  const baseGroupPrefs: GroupUserPreferences = {
    ...DEFAULT_GROUP_PREFERENCES,
    notifications: { ...DEFAULT_GROUP_PREFERENCES.notifications },
  };

  assert.strictEqual(
    isRecipientNotificationAllowed('expense_comment', 'grp_goa', baseUserPrefs, baseGroupPrefs),
    true
  );
  assert.strictEqual(
    isRecipientNotificationAllowed(
      'expense_comment',
      'grp_goa',
      { ...baseUserPrefs, comments: false },
      baseGroupPrefs
    ),
    false,
    'Account-level comments=false must block expense_comment notifications'
  );
  assert.strictEqual(
    isRecipientNotificationAllowed(
      'expense_comment',
      'grp_goa',
      baseUserPrefs,
      {
        ...baseGroupPrefs,
        notifications: { ...baseGroupPrefs.notifications, comments: false },
      }
    ),
    false,
    'Group-level comments=false in GroupNotificationsModal must block expense_comment notifications'
  );
  assert.strictEqual(
    isRecipientNotificationAllowed(
      'expense_comment',
      'grp_goa',
      baseUserPrefs,
      { ...baseGroupPrefs, muted: true }
    ),
    false,
    'Muted group in GroupNotificationsModal must block expense_comment notifications'
  );

  const sampleNotif: InAppNotification = {
    id: 'n_cmt_1',
    type: 'expense_comment',
    schemaVersion: 1,
    actorId: 'user_b',
    actorName: 'Aarav',
    groupId: 'grp_goa',
    groupName: 'Goa Trip',
    expenseId: 'exp_dinner',
    titleKey: 'notifications:commentTitle',
    bodyKey: 'notifications:commentBody',
    params: {
      actorName: 'Aarav',
      expenseDescription: 'Shack Dinner',
      note: 'Check receipt total',
    },
    createdAt: new Date(),
    readAt: null,
    archivedAt: null,
    dedupeKey: 'expense_comment_1',
  };
  const display = resolveNotificationDisplay(sampleNotif);
  assert.ok(display.body.includes('Aarav') && display.body.includes('Shack Dinner'));

  console.log('✅ [PASS] 3. Notification recipient targeting and preference evaluation verified');
}

// ── 4. Offline-first SQLite <-> Firestore merge conflict & tombstone rules ────
{
  const localRows = [
    // Offline-created comment still pending upload
    {
      id: 'cmt_pending_add',
      expense_id: 'exp_1',
      group_id: 'grp_1',
      user_id: 'user_a',
      user_name: 'Prashil',
      text: 'Offline comment',
      created_at: 1000,
      updated_at: 1000,
      sync_status: 'pending' as const,
      is_deleted: 0,
    },
    // Offline-deleted comment still pending remote deletion
    {
      id: 'cmt_pending_del',
      expense_id: 'exp_1',
      group_id: 'grp_1',
      user_id: 'user_a',
      user_name: 'Prashil',
      text: 'Delete me offline',
      created_at: 1100,
      updated_at: 2000,
      sync_status: 'pending' as const,
      is_deleted: 1,
    },
    // Synced unchanged comment
    {
      id: 'cmt_synced_same',
      expense_id: 'exp_1',
      group_id: 'grp_1',
      user_id: 'user_b',
      user_name: 'Aarav',
      text: 'Already synced',
      created_at: 1200,
      updated_at: 1200,
      sync_status: 'synced' as const,
      is_deleted: 0,
    },
    // Synced comment that another member deleted in Firestore
    {
      id: 'cmt_remote_deleted',
      expense_id: 'exp_1',
      group_id: 'grp_1',
      user_id: 'user_b',
      user_name: 'Aarav',
      text: 'Deleted remotely',
      created_at: 1300,
      updated_at: 1300,
      sync_status: 'synced' as const,
      is_deleted: 0,
    },
    // Synced comment on ANOTHER expense (should be untouched when scoped to exp_1)
    {
      id: 'cmt_other_expense',
      expense_id: 'exp_2',
      group_id: 'grp_1',
      user_id: 'user_c',
      user_name: 'Neha',
      text: 'Other expense comment',
      created_at: 1400,
      updated_at: 1400,
      sync_status: 'synced' as const,
      is_deleted: 0,
    },
  ];

  const remoteSnapshot: ExpenseComment[] = [
    // Stale remote still shows cmt_pending_del -> must NOT resurrect!
    {
      id: 'cmt_pending_del',
      expenseId: 'exp_1',
      groupId: 'grp_1',
      userId: 'user_a',
      userName: 'Prashil',
      text: 'Delete me offline',
      createdAt: new Date(1100),
      updatedAt: new Date(1100),
    },
    // Identical synced comment -> no write needed
    {
      id: 'cmt_synced_same',
      expenseId: 'exp_1',
      groupId: 'grp_1',
      userId: 'user_b',
      userName: 'Aarav',
      text: 'Already synced',
      createdAt: new Date(1200),
      updatedAt: new Date(1200),
    },
    // Brand new comment from another device
    {
      id: 'cmt_new_remote',
      expenseId: 'exp_1',
      groupId: 'grp_1',
      userId: 'user_c',
      userName: 'Neha',
      text: 'New comment from Neha',
      createdAt: new Date(1500),
      updatedAt: new Date(1500),
    },
  ];

  const scopedPlan = computeRemoteCommentsMergePlan('grp_1', localRows, remoteSnapshot, 'exp_1');
  assert.strictEqual(scopedPlan.upserts.length, 1, 'Only brand-new remote comment is upserted');
  assert.strictEqual(scopedPlan.upserts[0].id, 'cmt_new_remote');
  assert.deepStrictEqual(
    scopedPlan.softDeleteIds,
    ['cmt_remote_deleted'],
    'Scoped upsert soft-deletes missing synced comment on exp_1 without deleting exp_2 comments or pending local rows'
  );

  console.log('✅ [PASS] 4. Offline pending protection, resurrection immunity, and scoped remote sync verified');
}

// ── 5. Activity timeline integration & notification deduplication ─────────────
{
  const exp: Expense = {
    id: 'exp_1',
    groupId: 'grp_goa',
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
    createdAt: new Date(2026, 11, 2, 10, 0, 0),
    updatedAt: new Date(2026, 11, 2, 10, 0, 0),
    syncStatus: 'synced',
    isDeleted: false,
  };

  const comments: (ExpenseComment & {
    groupId?: string;
    groupName?: string;
    expenseDescription?: string;
  })[] = [
    // Author's own comment (even without any InAppNotification)
    {
      id: 'cmt_mine',
      expenseId: 'exp_1',
      groupId: 'grp_goa',
      groupName: 'Goa Trip',
      expenseDescription: 'Ferry Tickets',
      userId: 'u_1',
      userName: 'Prashil',
      text: 'Booked online',
      createdAt: new Date(2026, 11, 2, 11, 0, 0),
      syncStatus: 'pending',
      isDeleted: false,
    },
    // Synced comment from Aarav matching notification n_cmt_aarav -> must dedupe
    {
      id: 'cmt_aarav',
      expenseId: 'exp_1',
      groupId: 'grp_goa',
      groupName: 'Goa Trip',
      expenseDescription: 'Ferry Tickets',
      userId: 'u_2',
      userName: 'Aarav',
      text: 'Thanks!',
      createdAt: new Date(2026, 11, 2, 11, 5, 0),
      syncStatus: 'synced',
      isDeleted: false,
    },
  ];

  const notifications: InAppNotification[] = [
    // Duplicate of cmt_aarav -> skipped
    {
      id: 'n_cmt_aarav',
      type: 'expense_comment',
      schemaVersion: 1,
      actorId: 'u_2',
      actorName: 'Aarav',
      groupId: 'grp_goa',
      groupName: 'Goa Trip',
      expenseId: 'exp_1',
      titleKey: 'notifications:commentTitle',
      bodyKey: 'notifications:commentBody',
      params: {
        actorName: 'Aarav',
        expenseDescription: 'Ferry Tickets',
        note: 'Thanks!',
        commentId: 'cmt_aarav',
      },
      createdAt: new Date(2026, 11, 2, 11, 5, 0),
      readAt: null,
      archivedAt: null,
      dedupeKey: 'expense_comment_cmt_aarav',
    },
    // Remote notification for another group whose comments aren't in SQLite yet -> kept!
    {
      id: 'n_cmt_remote_only',
      type: 'expense_comment',
      schemaVersion: 1,
      actorId: 'u_3',
      actorName: 'Neha',
      groupId: 'grp_home',
      groupName: 'Home',
      expenseId: 'exp_rent',
      titleKey: 'notifications:commentTitle',
      bodyKey: 'notifications:commentBody',
      params: {
        actorName: 'Neha',
        expenseDescription: 'Rent',
        note: 'Transferred today',
        commentId: 'cmt_remote_unhydrated',
      },
      createdAt: new Date(2026, 11, 2, 11, 10, 0),
      readAt: null,
      archivedAt: null,
      dedupeKey: 'expense_comment_cmt_remote_unhydrated',
    },
  ];

  const timeline = buildActivityTimeline({
    currentUserId: 'u_1',
    expenses: [exp],
    comments,
    notifications,
    groupsById: new Map([
      ['grp_goa', { id: 'grp_goa', name: 'Goa Trip', type: 'trip', isPersonal: false }],
      ['grp_home', { id: 'grp_home', name: 'Home', type: 'home', isPersonal: false }],
    ]),
    memberNameMap: new Map([
      ['u_1', 'Prashil'],
      ['u_2', 'Aarav'],
      ['u_3', 'Neha'],
    ]),
  });

  const commentEntries = timeline.filter((e) => e.eventKind === 'expense_comment');
  assert.strictEqual(
    commentEntries.length,
    3,
    `Expected 3 deduplicated comment activity items (mine, aarav synced, neha remote-only), got ${commentEntries.length}`
  );
  assert.strictEqual(
    filterActivityTimeline(timeline, { filter: 'events' }).filter(
      (e) => e.eventKind === 'expense_comment'
    ).length,
    3,
    'Group Events filter includes expense_comment items'
  );
  assert.strictEqual(
    filterActivityTimeline(timeline, { searchQuery: 'transferred today' }).length,
    1,
    'Search finds comment body text'
  );

  console.log('✅ [PASS] 5. Activity timeline integration and deduplication verified');
}

// ── 6. Architectural & No-FCM constraints verification ───────────────────────
{
  const pkgSrc = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
  const sqliteSrc = fs.readFileSync(path.join(root, 'src/db/sqlite.ts'), 'utf8');
  const cmtRepoSrc = fs.readFileSync(path.join(root, 'src/repositories/commentRepository.ts'), 'utf8');
  const expRepoSrc = fs.readFileSync(path.join(root, 'src/repositories/expenseRepository.ts'), 'utf8');
  const syncQueueSrc = fs.readFileSync(path.join(root, 'src/sync/syncQueue.ts'), 'utf8');
  const syncSvcSrc = fs.readFileSync(path.join(root, 'src/sync/syncService.ts'), 'utf8');
  const modalSrc = fs.readFileSync(path.join(root, 'src/components/expense/ExpenseDetailModal.tsx'), 'utf8');
  const detailsSrc = fs.readFileSync(path.join(root, 'src/screens/GroupDetailsScreen.tsx'), 'utf8');
  const activitySrc = fs.readFileSync(path.join(root, 'src/screens/ActivityScreen.tsx'), 'utf8');
  const appNavSrc = fs.readFileSync(path.join(root, 'src/navigation/AppNavigator.tsx'), 'utf8');

  // Product constraint: No FCM / push services introduced
  assert.ok(!pkgSrc.includes('@react-native-firebase/messaging'), 'Must NOT add @react-native-firebase/messaging');
  assert.ok(!pkgSrc.includes('onesignal') && !pkgSrc.includes('pusher'), 'Must NOT add paid push SDKs');
  assert.ok(!syncQueueSrc.includes('firebase/messaging') && !syncSvcSrc.includes('firebase/messaging'));

  // SQLite & repository atomicity
  assert.ok(sqliteSrc.includes('idx_comments_group') && sqliteSrc.includes('ADD COLUMN group_id'));
  assert.ok(cmtRepoSrc.includes('runInTransaction(') && cmtRepoSrc.includes('syncQueue.enqueueInTransaction('));
  assert.ok(cmtRepoSrc.includes("'pending', 0"), 'New local comments must start in pending sync_status');
  assert.ok(cmtRepoSrc.includes('upsertRemoteComments') && cmtRepoSrc.includes('getAllUserCommentsLocal'));
  assert.ok(expRepoSrc.includes('local_expense_comments'), 'Deleting an expense must cascade-clean comments');

  // SyncQueue & SyncService wiring
  assert.ok(syncQueueSrc.includes("case 'ADD_COMMENT':") && syncQueueSrc.includes("case 'DELETE_COMMENT':"));
  assert.ok(syncQueueSrc.includes("entityType === 'comment' && operation === 'DELETE_COMMENT'"));
  assert.ok(syncQueueSrc.includes("type: 'expense_comment'"));
  assert.ok(syncQueueSrc.includes("else if (entityType === 'comment')"));
  assert.ok(syncSvcSrc.includes("collection(db, 'splitwiser', 'data', 'groups', groupId, 'comments')"));
  assert.ok(syncSvcSrc.includes('subscribeToExpenseComments') && syncSvcSrc.includes('syncCommentsForGroups'));

  // UI, Activity & Notification routing
  assert.ok(modalSrc.includes('subscribeToExpenseComments') && modalSrc.includes('deleteExpenseCommentLocal'));
  assert.ok(modalSrc.includes('syncQueue.subscribe('));
  assert.ok(activitySrc.includes('getAllUserCommentsLocal') && activitySrc.includes('syncCommentsForGroups'));
  assert.ok(detailsSrc.includes('highlightExpenseId') && detailsSrc.includes('targetInitialExpenseId'));
  assert.ok(appNavSrc.includes('initialExpenseId: data.expenseId'));

  console.log('✅ [PASS] 6. Full stack repository, sync, UI, routing & no-FCM constraints verified');
}

console.log('\n🎉 All Shared Expense Comments & Offline Sync tests passed!\n');
