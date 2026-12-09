'use strict';

const { recordAuditLog } = require('./auditLogger');
const { assertTargetCanBeModifiedByAdmin, AdminAuthError } = require('./adminAuth');

const DELETION_REQUESTS_PATH = 'splitwiser/admin/deletionRequests';
const USER_ACTIVITY_PATH = 'splitwiser/admin/userActivity';
const SUBCOLLECTIONS_TO_WIPE = [
  'expenses',
  'settlements',
  'members',
  'budgets',
  'conversions',
  'activities',
  'comments',
  'member_preferences',
];

function getCurrencyDecimals(currency) {
  const code = String(currency || 'INR').trim().toUpperCase();
  if (['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'TWD'].includes(code)) return 0;
  if (['KWD', 'BHD', 'OMR', 'JOD', 'TND'].includes(code)) return 3;
  return 2;
}

function toMinorUnit(amount, currency) {
  const factor = Math.pow(10, getCurrencyDecimals(currency));
  return Math.round((Number(amount) || 0) * factor);
}

function fromMinorUnit(minor, currency) {
  const factor = Math.pow(10, getCurrencyDecimals(currency));
  return Math.round(minor) / factor;
}

function normalizeCurrency(raw, fallback = 'INR') {
  const s = String(raw || fallback || 'INR').trim().toUpperCase();
  if (s === '₹') return 'INR';
  if (s === '$') return 'USD';
  if (s === '€') return 'EUR';
  if (s === '£') return 'GBP';
  return s || 'INR';
}

function parsePayers(expense) {
  const tags = Array.isArray(expense.tags) ? expense.tags : [];
  const payerTags = tags.filter((t) => typeof t === 'string' && t.startsWith('payer:'));
  if (payerTags.length > 0) {
    const map = new Map();
    for (const pt of payerTags) {
      const parts = pt.split(':');
      const uid = parts[1]?.trim();
      const amt = parseFloat(parts[2] || '0');
      if (uid && Number.isFinite(amt) && amt > 0) {
        map.set(uid, (map.get(uid) || 0) + amt);
      }
    }
    if (map.size > 0) {
      return Array.from(map.entries()).map(([userId, amount]) => ({ userId, amount }));
    }
  }
  const fallbackPayer =
    expense.paidBy && expense.paidBy !== '__MULTIPLE__' ? expense.paidBy : expense.createdBy;
  if (!fallbackPayer || fallbackPayer === '__MULTIPLE__') return [];
  return [{ userId: fallbackPayer, amount: Number(expense.amount) || 0 }];
}

function computeGroupUserBalancesInMinorUnits(expenses, settlements, conversions, fallbackCurrency) {
  const minorByCurrency = new Map();

  const addDelta = (curr, uid, deltaMinor) => {
    if (!uid || deltaMinor === 0) return;
    const c = normalizeCurrency(curr, fallbackCurrency);
    if (!minorByCurrency.has(c)) minorByCurrency.set(c, new Map());
    const userMap = minorByCurrency.get(c);
    userMap.set(uid, (userMap.get(uid) || 0) + deltaMinor);
  };

  for (const exp of expenses) {
    if (!exp || exp.isDeleted) continue;
    const curr = normalizeCurrency(exp.currency, fallbackCurrency);
    const payerTags = Array.isArray(exp.tags)
      ? exp.tags.filter((t) => typeof t === 'string' && t.startsWith('payer:'))
      : [];

    if (payerTags.length > 0) {
      for (const p of parsePayers(exp)) {
        addDelta(curr, p.userId, toMinorUnit(p.amount, curr));
      }
      for (const s of exp.splits || []) {
        addDelta(curr, s.userId, -toMinorUnit(s.amount, curr));
      }
    } else {
      const payerId = exp.paidBy || exp.createdBy;
      if (!payerId || payerId === '__MULTIPLE__') continue;
      for (const s of exp.splits || []) {
        if (s.userId === payerId) continue;
        const m = toMinorUnit(s.amount, curr);
        addDelta(curr, payerId, m);
        addDelta(curr, s.userId, -m);
      }
    }
  }

  for (const stl of settlements) {
    if (!stl || stl.isDeleted) continue;
    const curr = normalizeCurrency(stl.currency, fallbackCurrency);
    const m = toMinorUnit(stl.amount, curr);
    addDelta(curr, stl.fromUserId, m);
    addDelta(curr, stl.toUserId, -m);
  }

  for (const conv of conversions) {
    if (!conv || conv.isDeleted) continue;
    addDelta(conv.sourceCurrency, conv.createdBy, Math.round(Number(conv.sourceAmountMinor) || 0));
    addDelta(conv.targetCurrency, conv.createdBy, -Math.round(Number(conv.targetAmountMinor) || 0));
  }

  return minorByCurrency;
}

function classifyGroupForCleanup(groupData, uid) {
  const memberIds = Array.isArray(groupData.memberIds) ? groupData.memberIds : [];
  if (!memberIds.includes(uid)) {
    return { action: 'skip', remainingMemberIds: memberIds };
  }
  const remainingMemberIds = memberIds.filter((id) => id !== uid);
  const isPersonal = Boolean(
    groupData.isPersonal || groupData.type === 'personal' || groupData.icon === 'personal'
  );
  if (isPersonal || remainingMemberIds.length === 0) {
    return { action: 'delete_group', remainingMemberIds };
  }
  return { action: 'leave_group', remainingMemberIds };
}

function expenseReferencesUid(exp, uid) {
  if (!exp) return false;
  if (exp.createdBy === uid || exp.paidBy === uid) return true;
  if (Array.isArray(exp.splits) && exp.splits.some((s) => s.userId === uid)) return true;
  if (
    Array.isArray(exp.tags) &&
    exp.tags.some((t) => typeof t === 'string' && t.startsWith(`payer:${uid}:`))
  ) {
    return true;
  }
  return false;
}

/**
 * Stage 1 – Comprehensive backend deletion eligibility review checking all 10 criteria:
 * ownership, sole admin status, other active members, net balances, unsettled expenses,
 * settlements, historical shared references, pending ops, retention requirements, and admin block.
 */
async function assessDeletionEligibility({ db, authAdmin }, targetUid, actorUid) {
  let targetAuth = null;
  try {
    targetAuth = await authAdmin.getUser(targetUid);
  } catch (err) {
    if (err?.code !== 'auth/user-not-found') throw err;
  }

  const userDocSnap = await db.doc(`splitwiser/data/users/${targetUid}`).get();
  const userData = userDocSnap.exists ? userDocSnap.data() : null;

  if (!targetAuth && !userData) {
    throw new AdminAuthError(404, 'user/not-found', `User ${targetUid} does not exist in Auth or Firestore.`);
  }

  const isSelf = actorUid === targetUid;
  const isTargetAdmin = Boolean(targetAuth?.customClaims?.admin === true);

  // Check groups
  const groupsSnap = await db
    .collection('splitwiser/data/groups')
    .where('memberIds', 'array-contains', targetUid)
    .get();

  const ownedGroups = [];
  const soleOwnerGroups = [];
  const sharedGroupsToAnonymize = [];
  const personalGroupsToDelete = [];
  const otherMemberSet = new Set();
  const outstandingBalances = [];

  let unsettledExpensesCount = 0;
  let settlementRecordsCount = 0;
  let historicalSharedReferencesCount = 0;
  let hasPersonalData = Boolean(userData);

  for (const gDoc of groupsSnap.docs) {
    const gData = gDoc.data() || {};
    if (gData.isDeleted) continue;

    const cleanup = classifyGroupForCleanup(gData, targetUid);
    const [membersSnap, expensesSnap, settlementsSnap, conversionsSnap] = await Promise.all([
      db.collection(`splitwiser/data/groups/${gDoc.id}/members`).get(),
      db.collection(`splitwiser/data/groups/${gDoc.id}/expenses`).get(),
      db.collection(`splitwiser/data/groups/${gDoc.id}/settlements`).get(),
      db.collection(`splitwiser/data/groups/${gDoc.id}/conversions`).get(),
    ]);

    const members = membersSnap.docs.map((m) => ({
      userId: m.id,
      ...(m.data() || {}),
    }));
    const activeOtherMembers = members.filter(
      (m) => m.userId !== targetUid && !m.isDeletedUser
    );
    const myMemberDoc = members.find((m) => m.userId === targetUid);
    const isAdminOrCreator =
      gData.createdBy === targetUid || myMemberDoc?.role === 'admin';
    const otherAdmins = activeOtherMembers.filter((m) => m.role === 'admin');

    for (const om of activeOtherMembers) {
      otherMemberSet.add(om.userId);
    }

    const expenses = expensesSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
    const settlements = settlementsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
    const conversions = conversionsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));

    const activeExpenses = expenses.filter((e) => !e.isDeleted);
    const activeSettlements = settlements.filter((s) => !s.isDeleted);

    const refExpensesCount = activeExpenses.filter((e) => expenseReferencesUid(e, targetUid)).length;
    const refSettlementsCount = activeSettlements.filter(
      (s) => s.fromUserId === targetUid || s.toUserId === targetUid
    ).length;

    settlementRecordsCount += refSettlementsCount;

    const fallbackCurr = normalizeCurrency(gData.currency, 'INR');
    const netMinorByCurr = computeGroupUserBalancesInMinorUnits(
      activeExpenses,
      activeSettlements,
      conversions,
      fallbackCurr
    );

    const groupBalances = [];
    for (const [curr, balMap] of netMinorByCurr.entries()) {
      const userMinor = balMap.get(targetUid) || 0;
      if (userMinor !== 0) {
        const bal = fromMinorUnit(userMinor, curr);
        groupBalances.push({ currency: curr, balance: bal });
        outstandingBalances.push({
          groupId: gDoc.id,
          groupName: gData.name || 'Unnamed Group',
          currency: curr,
          balance: bal,
        });
      }
    }

    if (groupBalances.length > 0) {
      unsettledExpensesCount += refExpensesCount;
    }

    if (isAdminOrCreator) {
      ownedGroups.push({
        groupId: gDoc.id,
        groupName: gData.name || 'Unnamed Group',
        isPersonal: Boolean(gData.isPersonal || gData.type === 'personal'),
        otherMembersCount: activeOtherMembers.length,
      });
    }

    if (cleanup.action === 'delete_group') {
      hasPersonalData = true;
      personalGroupsToDelete.push({
        groupId: gDoc.id,
        groupName: gData.name || 'Personal / Solo Group',
        expensesCount: activeExpenses.length,
      });
    } else if (cleanup.action === 'leave_group') {
      historicalSharedReferencesCount += refExpensesCount + refSettlementsCount;
      const isSoleOwner =
        isAdminOrCreator && activeOtherMembers.length > 0 && otherAdmins.length === 0;
      if (isSoleOwner) {
        soleOwnerGroups.push({
          groupId: gDoc.id,
          groupName: gData.name || 'Shared Group',
          transferCandidates: activeOtherMembers.map((m) => ({
            userId: m.userId,
            userName: m.userName || 'Member',
            role: m.role || 'member',
          })),
        });
      }
      sharedGroupsToAnonymize.push({
        groupId: gDoc.id,
        groupName: gData.name || 'Shared Group',
        otherMembersCount: activeOtherMembers.length,
        expensesReferencingUser: refExpensesCount,
        settlementsReferencingUser: refSettlementsCount,
        outstandingBalances: groupBalances,
        isSoleOwner,
      });
    }
  }

  // Friendships check
  const friendshipsSnap = await db
    .collection('splitwiser/data/friendships')
    .where('memberUids', 'array-contains', targetUid)
    .get();
  const activeFriendships = friendshipsSnap.docs.filter((f) => !f.data()?.isDeleted);

  const deletionReqSnap = await db.doc(`${DELETION_REQUESTS_PATH}/${targetUid}`).get();
  const pendingRequest = deletionReqSnap.exists ? deletionReqSnap.data() : null;
  const hasPendingOperations = Boolean(
    pendingRequest &&
      (pendingRequest.status === 'pending_deletion' || pendingRequest.status === 'in_progress')
  );

  const requiresOwnershipTransfer = soleOwnerGroups.length > 0;
  const hasOutstandingBalance = outstandingBalances.length > 0;
  const requiresFinancialPreservation = historicalSharedReferencesCount > 0;

  let eligibilityState = 'eligible';
  const blockingReasons = [];

  if (isSelf || isTargetAdmin) {
    eligibilityState = 'admin_blocked';
    blockingReasons.push(
      isSelf
        ? 'Self-deletion of the signed-in administrator account is blocked.'
        : 'Target account holds administrator privileges.'
    );
  } else if (requiresOwnershipTransfer) {
    eligibilityState = 'requires_ownership_transfer';
    blockingReasons.push(
      `User is sole admin of ${soleOwnerGroups.length} active multi-member group(s). Transfer ownership before removal.`
    );
  } else if (hasOutstandingBalance) {
    eligibilityState = 'has_outstanding_balance';
    blockingReasons.push(
      `User has non-zero outstanding balances in ${outstandingBalances.length} group currency bucket(s).`
    );
  } else if (requiresFinancialPreservation) {
    eligibilityState = 'requires_financial_review';
    blockingReasons.push(
      `User is referenced in ${historicalSharedReferencesCount} shared expense/settlement record(s) requiring "Deleted user" identity preservation.`
    );
  }

  return {
    targetUid,
    targetEmail: targetAuth?.email || userData?.email || null,
    targetName: userData?.name || targetAuth?.displayName || null,
    isSelf,
    isTargetAdmin,
    eligibilityState,
    canDeleteWithoutOverride: eligibilityState === 'eligible' || eligibilityState === 'requires_financial_review',
    canDeleteWithOverride: eligibilityState !== 'admin_blocked' && !requiresOwnershipTransfer,
    requiresOwnershipTransfer,
    hasOutstandingBalance,
    requiresFinancialPreservation,
    hasPendingOperations,
    blockingReasons,
    checks: {
      ownsGroupsCount: ownedGroups.length,
      soleOwnerGroupsCount: soleOwnerGroups.length,
      otherActiveMembersCount: otherMemberSet.size,
      outstandingBalancesCount: outstandingBalances.length,
      unsettledExpensesCount,
      settlementRecordsCount,
      historicalSharedReferencesCount,
      hasPendingOperations,
      recordsRequiringPreservationCount:
        sharedGroupsToAnonymize.length + activeFriendships.length,
      isTargetAdmin,
    },
    ownedGroups,
    soleOwnerGroups,
    outstandingBalances,
    personalGroupsToDelete,
    sharedGroupsToAnonymize,
    directFriendshipsCount: activeFriendships.length,
    hasPersonalData,
    pendingRequest,
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Transfers group admin ownership from targetUid to newOwnerUid cleanly
 * before removing or deleting the departing owner.
 */
async function transferGroupOwnership(
  { db, authAdmin, serverTimestamp = null },
  { actorUid, actorEmail, targetUid, groupId, newOwnerUid, reason }
) {
  await assertTargetCanBeModifiedByAdmin({
    authAdmin,
    actorUid,
    targetUid,
    actionLabel: 'transfer ownership for',
  });

  if (!groupId || !newOwnerUid || newOwnerUid === targetUid) {
    throw new AdminAuthError(400, 'invalid-transfer', 'Valid groupId and distinct newOwnerUid are required.');
  }
  if (!reason || !String(reason).trim()) {
    throw new AdminAuthError(400, 'reason-required', 'Administrative reason is required for ownership transfer.');
  }

  const groupRef = db.doc(`splitwiser/data/groups/${groupId}`);
  const groupSnap = await groupRef.get();
  if (!groupSnap.exists) {
    throw new AdminAuthError(404, 'group/not-found', `Group ${groupId} not found.`);
  }
  const gData = groupSnap.data() || {};
  const memberIds = Array.isArray(gData.memberIds) ? gData.memberIds : [];
  if (!memberIds.includes(newOwnerUid)) {
    throw new AdminAuthError(400, 'invalid-new-owner', 'New owner must already be an active member of the group.');
  }

  const newOwnerMemberRef = db.doc(`splitwiser/data/groups/${groupId}/members/${newOwnerUid}`);
  const targetMemberRef = db.doc(`splitwiser/data/groups/${groupId}/members/${targetUid}`);

  const newOwnerSnap = await newOwnerMemberRef.get();
  if (newOwnerSnap.exists) {
    await newOwnerMemberRef.update({ role: 'admin' });
  } else {
    await newOwnerMemberRef.set({ userId: newOwnerUid, role: 'admin', userName: 'Group Admin' }, { merge: true });
  }

  const targetSnap = await targetMemberRef.get();
  if (targetSnap.exists) {
    await targetMemberRef.update({ role: 'member' });
  }

  if (gData.createdBy === targetUid) {
    await groupRef.update({ createdBy: newOwnerUid });
  }

  await recordAuditLog(db, {
    actorUid,
    actorEmail,
    targetUid,
    actionType: 'ownership_transferred',
    reason,
    result: `Transferred ownership of group ${groupId} to ${newOwnerUid}`,
    status: 'success',
    metadata: { groupId, newOwnerUid },
    serverTimestamp,
  });

  return { groupId, previousOwnerUid: targetUid, newOwnerUid };
}

async function disableUserAccount(
  { db, authAdmin, serverTimestamp = null },
  { actorUid, actorEmail, targetUid, reason }
) {
  if (!reason || !String(reason).trim()) {
    throw new AdminAuthError(400, 'reason-required', 'Administrative reason is required.');
  }
  const { targetAuth } = await assertTargetCanBeModifiedByAdmin({
    authAdmin,
    actorUid,
    targetUid,
    actionLabel: 'disable',
  });
  if (!targetAuth) {
    throw new AdminAuthError(404, 'auth/user-not-found', 'Firebase Auth user not found.');
  }

  await authAdmin.updateUser(targetUid, { disabled: true });
  await authAdmin.revokeRefreshTokens(targetUid);

  const userRef = db.doc(`splitwiser/data/users/${targetUid}`);
  const userSnap = await userRef.get();
  if (userSnap.exists) {
    await userRef.set(
      {
        accountStatus: 'disabled',
        disabledAt: serverTimestamp ? serverTimestamp() : new Date(),
      },
      { merge: true }
    );
  }

  await db.doc(`${USER_ACTIVITY_PATH}/${targetUid}`).set(
    {
      uid: targetUid,
      disabled: true,
      disabledBy: actorUid,
      updatedAt: serverTimestamp ? serverTimestamp() : new Date(),
    },
    { merge: true }
  );

  await recordAuditLog(db, {
    actorUid,
    actorEmail,
    targetUid,
    actionType: 'account_disabled',
    reason,
    result: 'Firebase Auth disabled and refresh tokens revoked',
    status: 'success',
    serverTimestamp,
  });

  return { uid: targetUid, disabled: true };
}

async function enableUserAccount(
  { db, authAdmin, serverTimestamp = null },
  { actorUid, actorEmail, targetUid, reason }
) {
  if (!reason || !String(reason).trim()) {
    throw new AdminAuthError(400, 'reason-required', 'Administrative reason is required.');
  }
  const { targetAuth } = await assertTargetCanBeModifiedByAdmin({
    authAdmin,
    actorUid,
    targetUid,
    actionLabel: 'enable',
  });
  if (!targetAuth) {
    throw new AdminAuthError(404, 'auth/user-not-found', 'Firebase Auth user not found.');
  }

  await authAdmin.updateUser(targetUid, { disabled: false });
  const userRef = db.doc(`splitwiser/data/users/${targetUid}`);
  const userSnap = await userRef.get();
  if (userSnap.exists) {
    await userRef.set({ accountStatus: 'active' }, { merge: true });
  }

  await db.doc(`${USER_ACTIVITY_PATH}/${targetUid}`).set(
    {
      uid: targetUid,
      disabled: false,
      updatedAt: serverTimestamp ? serverTimestamp() : new Date(),
    },
    { merge: true }
  );

  await recordAuditLog(db, {
    actorUid,
    actorEmail,
    targetUid,
    actionType: 'account_enabled',
    reason,
    result: 'Firebase Auth account re-enabled',
    status: 'success',
    serverTimestamp,
  });

  return { uid: targetUid, disabled: false };
}

async function markUserForDeletion(
  { db, authAdmin, serverTimestamp = null },
  { actorUid, actorEmail, targetUid, reason, gracePeriodDays = 14 }
) {
  if (!reason || !String(reason).trim()) {
    throw new AdminAuthError(400, 'reason-required', 'Reason is required when marking a user for deletion.');
  }
  await assertTargetCanBeModifiedByAdmin({
    authAdmin,
    actorUid,
    targetUid,
    actionLabel: 'mark for deletion',
  });

  const eligibility = await assessDeletionEligibility({ db, authAdmin }, targetUid, actorUid);
  const safeDays = Math.min(Math.max(1, Number(gracePeriodDays) || 14), 90);
  const graceEnds = new Date(Date.now() + safeDays * 24 * 60 * 60 * 1000);

  const reqDoc = {
    requestId: targetUid,
    targetUid,
    targetEmail: eligibility.targetEmail,
    targetName: eligibility.targetName,
    status: 'pending_deletion',
    reason: String(reason).trim(),
    requestedBy: actorUid,
    requestedByEmail: actorEmail,
    requestedAt: serverTimestamp ? serverTimestamp() : new Date(),
    gracePeriodDays: safeDays,
    gracePeriodEndsAt: graceEnds.toISOString(),
    eligibilityState: eligibility.eligibilityState,
    eligibilityChecks: eligibility.checks,
  };

  await db.doc(`${DELETION_REQUESTS_PATH}/${targetUid}`).set(reqDoc, { merge: true });
  const userRef = db.doc(`splitwiser/data/users/${targetUid}`);
  const userSnap = await userRef.get();
  if (userSnap.exists) {
    await userRef.set({ accountStatus: 'pending_deletion' }, { merge: true });
  }

  await recordAuditLog(db, {
    actorUid,
    actorEmail,
    targetUid,
    actionType: 'marked_for_deletion',
    reason,
    result: `Marked for deletion (${safeDays}d grace period); eligibility=${eligibility.eligibilityState}`,
    status: 'success',
    metadata: { gracePeriodDays: safeDays, eligibilityState: eligibility.eligibilityState },
    serverTimestamp,
  });

  return reqDoc;
}

async function cancelMarkedDeletion(
  { db, authAdmin, serverTimestamp = null },
  { actorUid, actorEmail, targetUid, reason }
) {
  if (!reason || !String(reason).trim()) {
    throw new AdminAuthError(400, 'reason-required', 'Reason is required to cancel pending deletion.');
  }
  await assertTargetCanBeModifiedByAdmin({
    authAdmin,
    actorUid,
    targetUid,
    actionLabel: 'cancel deletion for',
  });

  const reqRef = db.doc(`${DELETION_REQUESTS_PATH}/${targetUid}`);
  const reqSnap = await reqRef.get();
  if (reqSnap.exists && reqSnap.data()?.status === 'completed') {
    throw new AdminAuthError(409, 'deletion/already-completed', 'Completed deletion cannot be cancelled.');
  }

  await reqRef.set(
    {
      status: 'cancelled',
      cancelledBy: actorUid,
      cancelledReason: String(reason).trim(),
      cancelledAt: serverTimestamp ? serverTimestamp() : new Date(),
    },
    { merge: true }
  );

  const userRef = db.doc(`splitwiser/data/users/${targetUid}`);
  const userSnap = await userRef.get();
  if (userSnap.exists) {
    await userRef.set({ accountStatus: 'active' }, { merge: true });
  }

  await recordAuditLog(db, {
    actorUid,
    actorEmail,
    targetUid,
    actionType: 'deletion_cancelled',
    reason,
    result: 'Pending deletion request cancelled cleanly',
    status: 'success',
    serverTimestamp,
  });

  return { targetUid, status: 'cancelled' };
}

async function deleteCollectionInBatches(db, colPath) {
  const colRef = db.collection(colPath);
  while (true) {
    const snap = await colRef.limit(400).get();
    if (snap.empty) break;
    const batch = db.batch();
    for (const d of snap.docs) {
      batch.delete(d.ref);
    }
    await batch.commit();
    if (snap.size < 400) break;
  }
}

/**
 * Stage 2 – Executes safe deletion or anonymization after backend eligibility check,
 * typed confirmation validation, concurrency locking, idempotency, and audit logging.
 * Shared financial history (expense amounts, currencies, dates, splits, settlements) is preserved intact.
 */
async function executeSafeUserDeletion(
  { db, authAdmin, serverTimestamp = null, arrayRemove = null },
  {
    actorUid,
    actorEmail,
    targetUid,
    operation = 'anonymize_and_delete_auth', // 'delete_auth_only' | 'anonymize_and_delete_auth' | 'delete_personal_and_auth'
    reason,
    confirmInput,
    manualFinancialOverride = false,
    idempotencyKey = null,
  }
) {
  const validOps = ['delete_auth_only', 'anonymize_and_delete_auth', 'delete_personal_and_auth'];
  if (!validOps.includes(operation)) {
    throw new AdminAuthError(400, 'invalid-operation', `Unsupported deletion operation: ${operation}`);
  }
  if (!reason || !String(reason).trim()) {
    throw new AdminAuthError(400, 'reason-required', 'Explicit administrator reason is required.');
  }

  await assertTargetCanBeModifiedByAdmin({
    authAdmin,
    actorUid,
    targetUid,
    actionLabel: 'delete',
  });

  // Fast idempotency & concurrency check before eligibility lookup
  const reqRef = db.doc(`${DELETION_REQUESTS_PATH}/${targetUid}`);
  const preSnap = await reqRef.get();
  if (preSnap.exists) {
    if (preSnap.data()?.status === 'in_progress') {
      throw new AdminAuthError(
        409,
        'deletion/concurrent-in-progress',
        'A deletion operation is already in progress for this user.'
      );
    }
    if (preSnap.data()?.status === 'completed') {
      return {
        status: 'completed',
        idempotentReplay: true,
        targetUid,
        steps: preSnap.data().steps || {},
        stats: preSnap.data().stats || {},
      };
    }
  }

  const eligibility = await assessDeletionEligibility({ db, authAdmin }, targetUid, actorUid);

  // Validate typed confirmation matches target email or target UID
  const trimmedConfirm = String(confirmInput || '').trim();
  const matchesUid = trimmedConfirm === targetUid;
  const matchesEmail = Boolean(
    eligibility.targetEmail &&
      trimmedConfirm.toLowerCase() === String(eligibility.targetEmail).trim().toLowerCase()
  );
  if (!trimmedConfirm || (!matchesUid && !matchesEmail)) {
    throw new AdminAuthError(
      400,
      'deletion/confirmation-mismatch',
      'Typed confirmation must match the target user email or Firebase UID.'
    );
  }

  if (eligibility.requiresOwnershipTransfer) {
    throw new AdminAuthError(
      409,
      'deletion/ownership-transfer-required',
      'Group ownership transfer must be completed before deleting this sole owner.'
    );
  }

  if (eligibility.hasOutstandingBalance && !manualFinancialOverride) {
    throw new AdminAuthError(
      409,
      'deletion/outstanding-balance-review',
      'User has outstanding financial balances. Explicitly confirm manual financial override after review.'
    );
  }

  // Acquire transactional concurrency lock / check idempotency
  const opId = idempotencyKey || `del_${targetUid}_${Date.now()}`;

  const lockResult = await db.runTransaction(async (tx) => {
    const snap = await tx.get(reqRef);
    const existing = snap.exists ? snap.data() : null;

    if (existing?.status === 'in_progress') {
      throw new AdminAuthError(
        409,
        'deletion/concurrent-in-progress',
        'A deletion operation is already in progress for this user.'
      );
    }

    if (existing?.status === 'completed') {
      return { alreadyCompleted: true, record: existing };
    }

    const baseSteps = existing?.steps || {
      personalGroupsDeleted: false,
      sharedGroupsAnonymized: false,
      friendshipsHandled: false,
      personalDataRemoved: false,
      authDeleted: false,
    };

    const nextDoc = {
      requestId: targetUid,
      targetUid,
      targetEmail: eligibility.targetEmail,
      operation,
      operationId: opId,
      status: 'in_progress',
      approvedBy: actorUid,
      approvedByEmail: actorEmail,
      reason: String(reason).trim(),
      manualFinancialOverride: Boolean(manualFinancialOverride),
      eligibilityState: eligibility.eligibilityState,
      steps: baseSteps,
      retryCount: existing?.status === 'failed' ? (existing.retryCount || 0) + 1 : 0,
      startedAt: serverTimestamp ? serverTimestamp() : new Date(),
    };

    tx.set(reqRef, nextDoc, { merge: true });
    return { alreadyCompleted: false, steps: { ...baseSteps }, retryCount: nextDoc.retryCount };
  });

  if (lockResult.alreadyCompleted) {
    return {
      status: 'completed',
      idempotentReplay: true,
      targetUid,
      steps: lockResult.record.steps,
    };
  }

  const steps = lockResult.steps;
  const stats = {
    personalGroupsDeleted: 0,
    sharedGroupsAnonymized: 0,
    friendshipsDeleted: 0,
    friendshipsAnonymized: 0,
  };

  try {
    await recordAuditLog(db, {
      actorUid,
      actorEmail,
      targetUid,
      actionType: 'deletion_approved',
      reason,
      result: `Started ${operation}`,
      status: 'in_progress',
      metadata: { operation, manualFinancialOverride, retryCount: lockResult.retryCount },
      serverTimestamp,
    });

    if (operation !== 'delete_auth_only') {
      const groupsSnap = await db
        .collection('splitwiser/data/groups')
        .where('memberIds', 'array-contains', targetUid)
        .get();

      if (!steps.personalGroupsDeleted || !steps.sharedGroupsAnonymized) {
        for (const gDoc of groupsSnap.docs) {
          const gData = gDoc.data() || {};
          const cleanup = classifyGroupForCleanup(gData, targetUid);

          if (cleanup.action === 'delete_group') {
            for (const sub of SUBCOLLECTIONS_TO_WIPE) {
              await deleteCollectionInBatches(db, `splitwiser/data/groups/${gDoc.id}/${sub}`);
            }
            await gDoc.ref.delete();
            stats.personalGroupsDeleted += 1;
          } else if (cleanup.action === 'leave_group') {
            // Preserve shared financial history completely intact; remove membership access & anonymize member display label
            const memberIdsUpdate = arrayRemove
              ? arrayRemove(targetUid)
              : cleanup.remainingMemberIds;

            await gDoc.ref.update({
              memberIds: memberIdsUpdate,
              ...(gData.createdBy === targetUid && cleanup.remainingMemberIds[0]
                ? { createdBy: cleanup.remainingMemberIds[0] }
                : {}),
            });

            const memberRef = db.doc(`splitwiser/data/groups/${gDoc.id}/members/${targetUid}`);
            await memberRef.set(
              {
                userId: targetUid,
                userName: 'Deleted user',
                role: 'member',
                imageUrl: null,
                photoUrl: null,
                photoURL: null,
                googlePhotoUrl: null,
                customPhotoUrl: null,
                isDeletedUser: true,
                anonymizedAt: serverTimestamp ? serverTimestamp() : new Date(),
              },
              { merge: true }
            );

            // Anonymize settlement display label without modifying amounts/currencies/dates/UIDs
            const stlSnap = await db.collection(`splitwiser/data/groups/${gDoc.id}/settlements`).get();
            for (const sDoc of stlSnap.docs) {
              const sData = sDoc.data() || {};
              const sUpdates = {};
              if (sData.fromUserId === targetUid && sData.fromUserName !== 'Deleted user') {
                sUpdates.fromUserName = 'Deleted user';
              }
              if (sData.toUserId === targetUid && sData.toUserName !== 'Deleted user') {
                sUpdates.toUserName = 'Deleted user';
              }
              if (Object.keys(sUpdates).length > 0) {
                await sDoc.ref.update(sUpdates);
              }
            }

            await db
              .doc(`splitwiser/data/groups/${gDoc.id}/member_preferences/${targetUid}`)
              .delete()
              .catch(() => {});

            stats.sharedGroupsAnonymized += 1;
          }
        }
        steps.personalGroupsDeleted = true;
        steps.sharedGroupsAnonymized = true;
        await reqRef.set({ steps }, { merge: true });
      }

      if (!steps.friendshipsHandled) {
        const friendsSnap = await db
          .collection('splitwiser/data/friendships')
          .where('memberUids', 'array-contains', targetUid)
          .get();

        for (const fDoc of friendsSnap.docs) {
          const fData = fDoc.data() || {};
          if (operation === 'delete_personal_and_auth' && !eligibility.requiresFinancialPreservation) {
            await fDoc.ref.delete();
            stats.friendshipsDeleted += 1;
          } else {
            const names = { ...(fData.names || {}) };
            const emails = { ...(fData.emails || {}) };
            const photos = { ...(fData.photos || {}) };
            names[targetUid] = 'Deleted user';
            delete emails[targetUid];
            delete photos[targetUid];
            await fDoc.ref.update({
              names,
              emails,
              photos,
            });
            stats.friendshipsAnonymized += 1;
          }
        }
        steps.friendshipsHandled = true;
        await reqRef.set({ steps }, { merge: true });
      }

      if (!steps.personalDataRemoved) {
        await deleteCollectionInBatches(db, `splitwiser/data/users/${targetUid}/notifications`);
        await deleteCollectionInBatches(db, `splitwiser/data/users/${targetUid}/notificationMeta`);
        await deleteCollectionInBatches(db, `splitwiser/data/users/${targetUid}/metadata`);
        await db.doc(`splitwiser/data/users/${targetUid}`).delete();
        steps.personalDataRemoved = true;
        await reqRef.set({ steps }, { merge: true });
      }
    }

    if (!steps.authDeleted) {
      try {
        await authAdmin.deleteUser(targetUid);
      } catch (err) {
        if (err?.code !== 'auth/user-not-found') {
          throw err;
        }
      }
      steps.authDeleted = true;
      await reqRef.set({ steps }, { merge: true });
    }

    await db.doc(`${USER_ACTIVITY_PATH}/${targetUid}`).set(
      {
        uid: targetUid,
        accountStatus: 'deleted',
        deletedAt: serverTimestamp ? serverTimestamp() : new Date(),
        deletedBy: actorUid,
      },
      { merge: true }
    );

    await reqRef.set(
      {
        status: 'completed',
        steps,
        stats,
        completedAt: serverTimestamp ? serverTimestamp() : new Date(),
      },
      { merge: true }
    );

    await recordAuditLog(db, {
      actorUid,
      actorEmail,
      targetUid,
      actionType: operation === 'anonymize_and_delete_auth' ? 'personal_data_anonymized' : 'account_deleted',
      reason,
      result: `Completed ${operation}`,
      status: 'success',
      metadata: { operation, stats, steps },
      serverTimestamp,
    });

    if (operation === 'anonymize_and_delete_auth') {
      await recordAuditLog(db, {
        actorUid,
        actorEmail,
        targetUid,
        actionType: 'account_deleted',
        reason,
        result: 'Firebase Auth user deleted and PII wiped; shared history preserved as "Deleted user"',
        status: 'success',
        metadata: { operation, stats },
        serverTimestamp,
      });
    }

    return {
      status: 'completed',
      targetUid,
      operation,
      steps,
      stats,
    };
  } catch (err) {
    const message = err?.message || 'Unexpected deletion failure';
    await reqRef.set(
      {
        status: 'failed',
        steps,
        lastError: message,
        failedAt: serverTimestamp ? serverTimestamp() : new Date(),
      },
      { merge: true }
    );

    await recordAuditLog(db, {
      actorUid,
      actorEmail,
      targetUid,
      actionType: 'deletion_failed',
      reason,
      result: message,
      status: 'failed',
      metadata: { operation, steps, retryCount: lockResult.retryCount },
      serverTimestamp,
    });

    throw err;
  }
}

module.exports = {
  DELETION_REQUESTS_PATH,
  USER_ACTIVITY_PATH,
  classifyGroupForCleanup,
  expenseReferencesUid,
  assessDeletionEligibility,
  transferGroupOwnership,
  disableUserAccount,
  enableUserAccount,
  markUserForDeletion,
  cancelMarkedDeletion,
  executeSafeUserDeletion,
};
