'use strict';

const {
  MS_PER_DAY,
  parseTimestamp,
  normalizeThresholds,
  classifyUserActivity,
} = require('./activityClassification');
const {
  DELETION_REQUESTS_PATH,
  USER_ACTIVITY_PATH,
  assessDeletionEligibility,
  classifyGroupForCleanup,
  expenseReferencesUid,
} = require('./deletionEngine');

const DASHBOARD_AGGREGATE_DOC = 'splitwiser/admin/aggregates/dashboard';
const USERS_COL = 'splitwiser/data/users';
const GROUPS_COL = 'splitwiser/data/groups';
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

function resolveDateRange({ range = '30d', start = null, end = null, nowMs = Date.now() } = {}) {
  const cleanRange = String(range || '30d').toLowerCase();
  const endDate = new Date(nowMs);
  let startMs;
  let endMs = nowMs;

  if (cleanRange === 'today') {
    const d = new Date(endDate);
    d.setUTCHours(0, 0, 0, 0);
    startMs = d.getTime();
  } else if (cleanRange === '7d') {
    startMs = nowMs - 7 * MS_PER_DAY;
  } else if (cleanRange === '90d') {
    startMs = nowMs - 90 * MS_PER_DAY;
  } else if (cleanRange === 'custom' && start && end) {
    const parsedStart = new Date(start);
    const parsedEnd = new Date(end);
    if (!Number.isNaN(parsedStart.getTime()) && !Number.isNaN(parsedEnd.getTime())) {
      parsedStart.setUTCHours(0, 0, 0, 0);
      parsedEnd.setUTCHours(23, 59, 59, 999);
      startMs = Math.min(parsedStart.getTime(), parsedEnd.getTime());
      endMs = Math.max(parsedStart.getTime(), parsedEnd.getTime());
    } else {
      startMs = nowMs - 30 * MS_PER_DAY;
    }
  } else {
    startMs = nowMs - 30 * MS_PER_DAY;
  }

  return {
    range: cleanRange,
    startMs,
    endMs,
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(endMs).toISOString(),
  };
}

function getProviderList(authUser, fsUser) {
  const providers = Array.isArray(authUser?.providerData)
    ? authUser.providerData.map((p) => p.providerId).filter(Boolean)
    : [];
  if (providers.length > 0) return providers;
  if (fsUser?.authProvider) return [String(fsUser.authProvider)];
  if (!authUser?.email && !authUser?.phoneNumber) return ['anonymous'];
  return ['unknown'];
}

function buildAdminUserRow({
  uid,
  firestoreUser = null,
  authUser = null,
  userActivity = null,
  deletionRequest = null,
  thresholds = {},
  nowMs = Date.now(),
}) {
  const act = classifyUserActivity({
    firestoreUser,
    authUser,
    deletionRequest,
    hasProductActivity: Boolean(
      (userActivity?.groupsCount || 0) > 0 || (userActivity?.expenseCount || 0) > 0
    ),
    thresholds,
    nowMs,
  });

  const providers = getProviderList(authUser, firestoreUser);
  const groupsCount = Number(userActivity?.groupsCount ?? 0);
  const groupsOwnedCount = Number(userActivity?.groupsOwnedCount ?? 0);
  const personalExpenseCount = Number(userActivity?.personalExpenseCount ?? 0);
  const sharedExpenseCount = Number(userActivity?.sharedExpenseCount ?? 0);
  const expenseCount = Number(userActivity?.expenseCount ?? personalExpenseCount + sharedExpenseCount);
  const settlementCount = Number(userActivity?.settlementCount ?? 0);

  return {
    uid,
    name: firestoreUser?.name || authUser?.displayName || (act.isGuest ? 'Guest User' : 'Unnamed User'),
    email: firestoreUser?.email || authUser?.email || null,
    photoUrl:
      firestoreUser?.imageUrl ||
      firestoreUser?.customPhotoUrl ||
      firestoreUser?.googlePhotoUrl ||
      firestoreUser?.photoURL ||
      authUser?.photoURL ||
      null,
    accountType: act.isGuest ? 'guest' : 'permanent',
    authProviders: providers,
    primaryProvider: providers[0] || 'unknown',
    isAdmin: Boolean(authUser?.customClaims?.admin === true),
    currency: firestoreUser?.currency || 'INR',
    onboardingCompleted: Boolean(firestoreUser?.onboardingCompleted),
    hasCompletedProfile: Boolean(firestoreUser?.hasCompletedProfile),
    registrationDate: act.createdAt,
    lastSignInAt: act.lastSignInAt,
    lastAppActivityAt: act.lastAppActivityAt,
    activityDataUnavailable: act.activityDataUnavailable,
    activityLabel: act.activityLabel,
    daysSinceCreation: act.daysSinceCreation,
    daysSinceSignIn: act.daysSinceSignIn,
    daysSinceAppActivity: act.daysSinceAppActivity,
    effectiveInactiveDays: act.effectiveInactiveDays,
    neverSignedIn: act.neverSignedIn,
    neverOpenedApp: act.neverOpenedApp,
    recentlyCreatedNotYetActive: act.recentlyCreatedNotYetActive,
    accountStatus: act.classification,
    isDisabled: act.isDisabled,
    pendingDeletion: act.pendingDeletion,
    isDeletionCandidate: act.isDeletionCandidate && !Boolean(authUser?.customClaims?.admin === true),
    groupsCount,
    groupsOwnedCount,
    personalExpenseCount,
    sharedExpenseCount,
    expenseCount,
    settlementCount,
    hasOutstandingBalance: Boolean(userActivity?.hasOutstandingBalance),
    lastActivityUpdatedAt: userActivity?.updatedAt
      ? parseTimestamp(userActivity.updatedAt)?.toISOString() || null
      : null,
  };
}

/**
 * Fetches Auth records in batches of up to 100 UIDs (Firebase Admin SDK limit).
 */
async function batchGetAuthUsersByUid(authAdmin, uids) {
  const authMap = new Map();
  if (!uids || uids.length === 0) return authMap;

  for (let i = 0; i < uids.length; i += 100) {
    const chunk = uids.slice(i, i + 100).map((uid) => ({ uid }));
    try {
      const res = await authAdmin.getUsers(chunk);
      for (const u of res.users || []) {
        authMap.set(u.uid, u);
      }
    } catch {
      // Fallback individual lookup on mock or partial failure
      for (const item of chunk) {
        try {
          const u = await authAdmin.getUser(item.uid);
          if (u) authMap.set(u.uid, u);
        } catch {}
      }
    }
  }
  return authMap;
}

/**
 * Iterates all Firebase Auth users safely via 1,000-user cursor pages.
 */
async function iterateAllAuthUsers(authAdmin, onBatch) {
  let pageToken = undefined;
  do {
    const res = await authAdmin.listUsers(1000, pageToken);
    await onBatch(res.users || []);
    pageToken = res.pageToken;
  } while (pageToken);
}

/**
 * Cursor-paginated Firestore collection helper to avoid holding massive collections unnecessarily.
 */
async function iterateCollectionInBatches(colRef, batchSize, onDocs) {
  let lastDoc = null;
  while (true) {
    let q = colRef.orderBy('__name__').limit(batchSize);
    if (lastDoc) q = q.startAfter(lastDoc);
    const snap = await q.get();
    if (snap.empty) break;
    await onDocs(snap.docs);
    lastDoc = snap.docs[snap.docs.length - 1];
    if (snap.size < batchSize) break;
  }
}

function isoDateKey(date) {
  return date.toISOString().slice(0, 10);
}

function isoWeekKey(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / MS_PER_DAY) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function isoMonthKey(date) {
  return date.toISOString().slice(0, 7);
}

/**
 * Rebuilds reliable cached dashboard aggregates and syncs `splitwiser/admin/userActivity/{uid}`
 * using cursor-batched Auth + Firestore queries (safe for 1,000-10,000+ users).
 */
async function rebuildDashboardAndUserActivity(
  { db, authAdmin, serverTimestamp = null },
  { thresholds: rawThresholds = {}, nowMs = Date.now(), rangeOpts = {} } = {}
) {
  const thresholds = normalizeThresholds(rawThresholds);
  const rangeInfo = resolveDateRange({ ...rangeOpts, nowMs });

  const startToday = new Date(nowMs);
  startToday.setUTCHours(0, 0, 0, 0);
  const todayStartMs = startToday.getTime();
  const weekStartMs = nowMs - 7 * MS_PER_DAY;
  const monthStartMs = nowMs - 30 * MS_PER_DAY;

  const authMap = new Map();
  await iterateAllAuthUsers(authAdmin, async (batch) => {
    for (const u of batch) {
      authMap.set(u.uid, u);
    }
  });

  const fsUserMap = new Map();
  await iterateCollectionInBatches(db.collection(USERS_COL), 500, async (docs) => {
    for (const d of docs) {
      fsUserMap.set(d.id, { uid: d.id, ...(d.data() || {}) });
    }
  });

  const delReqMap = new Map();
  await iterateCollectionInBatches(db.collection(DELETION_REQUESTS_PATH), 500, async (docs) => {
    for (const d of docs) {
      delReqMap.set(d.id, d.data() || {});
    }
  });

  // Accumulate per-user group + expense + settlement usage via cursor-batched scans
  const perUserUsage = new Map();
  const ensureUsage = (uid) => {
    if (!perUserUsage.has(uid)) {
      perUserUsage.set(uid, {
        groupsCount: 0,
        groupsOwnedCount: 0,
        personalGroupsCount: 0,
        sharedGroupsCount: 0,
        personalExpenseCount: 0,
        sharedExpenseCount: 0,
        settlementCount: 0,
      });
    }
    return perUserUsage.get(uid);
  };

  let totalGroupsCreated = 0;
  let activeGroupsCount = 0;
  let periodGroupsCreated = 0;
  let totalPersonalExpenses = 0;
  let totalSharedExpenses = 0;
  let totalSettlements = 0;
  let periodPersonalExpenses = 0;
  let periodSharedExpenses = 0;
  let periodSettlements = 0;

  await iterateCollectionInBatches(db.collection(GROUPS_COL), 250, async (groupDocs) => {
    for (const gDoc of groupDocs) {
      const g = gDoc.data() || {};
      if (g.isDeleted) continue;
      totalGroupsCreated += 1;
      const gCreated = parseTimestamp(g.createdAt);
      if (gCreated && gCreated.getTime() >= rangeInfo.startMs && gCreated.getTime() <= rangeInfo.endMs) {
        periodGroupsCreated += 1;
      }

      const isPersonalGroup = Boolean(g.isPersonal || g.type === 'personal' || g.icon === 'personal');
      const memberIds = Array.isArray(g.memberIds) ? g.memberIds : [];
      if (!g.isArchived && memberIds.length > 0) {
        activeGroupsCount += 1;
      }

      for (const uid of memberIds) {
        const u = ensureUsage(uid);
        u.groupsCount += 1;
        if (isPersonalGroup) u.personalGroupsCount += 1;
        else u.sharedGroupsCount += 1;
        if (g.createdBy === uid) u.groupsOwnedCount += 1;
      }

      const [expSnap, stlSnap] = await Promise.all([
        db.collection(`${GROUPS_COL}/${gDoc.id}/expenses`).get(),
        db.collection(`${GROUPS_COL}/${gDoc.id}/settlements`).get(),
      ]);

      for (const eDoc of expSnap.docs) {
        const e = eDoc.data() || {};
        if (e.isDeleted) continue;
        const isPersonalExp = Boolean(e.isPersonal || isPersonalGroup);
        if (isPersonalExp) totalPersonalExpenses += 1;
        else totalSharedExpenses += 1;

        const eCreated = parseTimestamp(e.createdAt);
        const inRange = Boolean(
          eCreated && eCreated.getTime() >= rangeInfo.startMs && eCreated.getTime() <= rangeInfo.endMs
        );
        if (inRange) {
          if (isPersonalExp) periodPersonalExpenses += 1;
          else periodSharedExpenses += 1;
        }

        const refs = new Set();
        if (e.createdBy) refs.add(e.createdBy);
        if (e.paidBy && e.paidBy !== '__MULTIPLE__') refs.add(e.paidBy);
        for (const s of e.splits || []) {
          if (s.userId) refs.add(s.userId);
        }
        for (const uid of refs) {
          if (uid === 'Deleted user') continue;
          const u = ensureUsage(uid);
          if (isPersonalExp) u.personalExpenseCount += 1;
          else u.sharedExpenseCount += 1;
        }
      }

      for (const sDoc of stlSnap.docs) {
        const s = sDoc.data() || {};
        if (s.isDeleted) continue;
        totalSettlements += 1;
        const sCreated = parseTimestamp(s.createdAt);
        if (sCreated && sCreated.getTime() >= rangeInfo.startMs && sCreated.getTime() <= rangeInfo.endMs) {
          periodSettlements += 1;
        }
        if (s.fromUserId) ensureUsage(s.fromUserId).settlementCount += 1;
        if (s.toUserId && s.toUserId !== s.fromUserId) ensureUsage(s.toUserId).settlementCount += 1;
      }
    }
  });

  const allUids = new Set([...authMap.keys(), ...fsUserMap.keys()]);
  let totalRegisteredUsers = 0;
  let newUsersToday = 0;
  let newUsersThisWeek = 0;
  let newUsersThisMonth = 0;
  let newUsersInRange = 0;
  let activeLast7Days = 0;
  let activeLast30Days = 0;
  let recentlyInactive30to89Days = 0;
  let inactive90Days = 0;
  let inactive180Days = 0;
  let anonymousGuestAccounts = 0;
  let permanentRegisteredAccounts = 0;
  let disabledAccounts = 0;
  let deletionCandidates = 0;
  let neverSignedInCount = 0;
  let neverOpenedAppCount = 0;
  let recentlyCreatedPendingActivityCount = 0;
  let activityDataUnavailableCount = 0;
  let usersWithNoGroups = 0;
  let usersWithNoExpenses = 0;

  let activeUserGroupsSum = 0;
  let activeUserExpensesSum = 0;

  const dailyMap = new Map();
  const weeklyMap = new Map();
  const monthlyMap = new Map();
  const activeDailyMap = new Map();
  const cohortMap = new Map(); // YYYY-MM -> { cohortSize, verifiedTelemetryCount, retained30dCount }

  const activityWrites = [];

  for (const uid of allUids) {
    const authUser = authMap.get(uid) || null;
    const firestoreUser = fsUserMap.get(uid) || null;
    const deletionReq = delReqMap.get(uid) || null;
    const usage = perUserUsage.get(uid) || {
      groupsCount: 0,
      groupsOwnedCount: 0,
      personalExpenseCount: 0,
      sharedExpenseCount: 0,
      settlementCount: 0,
    };

    const row = buildAdminUserRow({
      uid,
      firestoreUser,
      authUser,
      userActivity: {
        ...usage,
        expenseCount: usage.personalExpenseCount + usage.sharedExpenseCount,
      },
      deletionRequest: deletionReq,
      thresholds,
      nowMs,
    });

    totalRegisteredUsers += 1;
    if (row.isGuest || row.accountType === 'guest') anonymousGuestAccounts += 1;
    else permanentRegisteredAccounts += 1;

    if (row.isDisabled) disabledAccounts += 1;
    if (row.isDeletionCandidate) deletionCandidates += 1;
    if (row.neverSignedIn) neverSignedInCount += 1;
    if (row.neverOpenedApp) neverOpenedAppCount += 1;
    if (row.recentlyCreatedNotYetActive) recentlyCreatedPendingActivityCount += 1;
    if (row.activityDataUnavailable) activityDataUnavailableCount += 1;
    if (row.groupsCount === 0) usersWithNoGroups += 1;
    if (row.expenseCount === 0) usersWithNoExpenses += 1;

    const regDate = row.registrationDate ? new Date(row.registrationDate) : null;
    if (regDate) {
      const regMs = regDate.getTime();
      if (regMs >= todayStartMs) newUsersToday += 1;
      if (regMs >= weekStartMs) newUsersThisWeek += 1;
      if (regMs >= monthStartMs) newUsersThisMonth += 1;
      if (regMs >= rangeInfo.startMs && regMs <= rangeInfo.endMs) {
        newUsersInRange += 1;
        const dKey = isoDateKey(regDate);
        dailyMap.set(dKey, (dailyMap.get(dKey) || 0) + 1);
      }

      const wKey = isoWeekKey(regDate);
      weeklyMap.set(wKey, (weeklyMap.get(wKey) || 0) + 1);

      const mKey = isoMonthKey(regDate);
      monthlyMap.set(mKey, (monthlyMap.get(mKey) || 0) + 1);

      if (!cohortMap.has(mKey)) {
        cohortMap.set(mKey, { month: mKey, cohortSize: 0, verifiedTelemetryCount: 0, retained7dCount: 0, retained30dCount: 0 });
      }
      const cBucket = cohortMap.get(mKey);
      cBucket.cohortSize += 1;
      if (row.lastAppActivityAt) {
        cBucket.verifiedTelemetryCount += 1;
        const actDate = new Date(row.lastAppActivityAt);
        const daysAfterSignup = Math.floor((actDate.getTime() - regMs) / MS_PER_DAY);
        if (daysAfterSignup >= 7) cBucket.retained7dCount += 1;
        if (daysAfterSignup >= 30) cBucket.retained30dCount += 1;
      }
    }

    if (row.daysSinceAppActivity !== null) {
      const actDate = new Date(row.lastAppActivityAt);
      const actMs = actDate.getTime();
      if (row.daysSinceAppActivity <= 7) activeLast7Days += 1;
      if (row.daysSinceAppActivity <= 30) {
        activeLast30Days += 1;
        activeUserGroupsSum += row.groupsCount;
        activeUserExpensesSum += row.expenseCount;
      }
      if (actMs >= rangeInfo.startMs && actMs <= rangeInfo.endMs) {
        const aKey = isoDateKey(actDate);
        activeDailyMap.set(aKey, (activeDailyMap.get(aKey) || 0) + 1);
      }
    }

    if (row.accountStatus === 'recently_inactive') recentlyInactive30to89Days += 1;
    if (row.effectiveInactiveDays !== null && row.effectiveInactiveDays >= 90 && !row.isDisabled) {
      inactive90Days += 1;
    }
    if (row.effectiveInactiveDays !== null && row.effectiveInactiveDays >= 180 && !row.isDisabled) {
      inactive180Days += 1;
    }

    activityWrites.push({
      uid,
      payload: {
        uid,
        name: row.name,
        email: row.email,
        accountType: row.accountType,
        primaryProvider: row.primaryProvider,
        createdAt: firestoreUser?.createdAt || (regDate ? regDate : null),
        lastSignInAt: row.lastSignInAt ? new Date(row.lastSignInAt) : null,
        lastActiveAt: firestoreUser?.lastActiveAt || null,
        groupsCount: row.groupsCount,
        groupsOwnedCount: row.groupsOwnedCount,
        personalExpenseCount: row.personalExpenseCount,
        sharedExpenseCount: row.sharedExpenseCount,
        expenseCount: row.expenseCount,
        settlementCount: row.settlementCount,
        disabled: row.isDisabled,
        pendingDeletion: row.pendingDeletion,
        updatedAt: serverTimestamp ? serverTimestamp() : new Date(nowMs),
      },
    });
  }

  // Persist userActivity summaries in Firestore batches of 400
  for (let i = 0; i < activityWrites.length; i += 400) {
    const chunk = activityWrites.slice(i, i + 400);
    const batch = db.batch();
    for (const item of chunk) {
      batch.set(db.doc(`${USER_ACTIVITY_PATH}/${item.uid}`), item.payload, { merge: true });
    }
    await batch.commit();
  }

  const dailyRegistrations = Array.from(dailyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, count]) => ({ date, count }));
  const weeklyRegistrations = Array.from(weeklyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-12)
    .map(([week, count]) => ({ week, count }));
  const monthlyRegistrations = Array.from(monthlyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-12)
    .map(([month, count]) => ({ month, count }));
  const activeUsersTrend = Array.from(activeDailyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, count]) => ({ date, count }));

  const cohorts = Array.from(cohortMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-6)
    .map((c) => ({
      ...c,
      retention7dPct:
        c.verifiedTelemetryCount > 0
          ? Number(((c.retained7dCount / c.verifiedTelemetryCount) * 100).toFixed(1))
          : null,
      retention30dPct:
        c.verifiedTelemetryCount > 0
          ? Number(((c.retained30dCount / c.verifiedTelemetryCount) * 100).toFixed(1))
          : null,
    }));

  const verifiedTelemetryUsers = totalRegisteredUsers - activityDataUnavailableCount;
  const retentionReliable = verifiedTelemetryUsers > 0 && cohorts.some((c) => c.verifiedTelemetryCount > 0);

  const summary = {
    generatedAt: new Date(nowMs).toISOString(),
    range: rangeInfo,
    thresholds,
    userStatistics: {
      totalRegisteredUsers,
      newUsersToday,
      newUsersThisWeek,
      newUsersThisMonth,
      newUsersInRange,
      activeLast7Days,
      activeLast30Days,
      recentlyInactive30to89Days,
      inactive90Days,
      inactive180Days,
      anonymousGuestAccounts,
      permanentRegisteredAccounts,
      disabledAccounts,
      deletionCandidates,
      neverSignedInCount,
      neverOpenedAppCount,
      recentlyCreatedPendingActivityCount,
      activityDataUnavailableCount,
    },
    growthAnalytics: {
      dailyRegistrations,
      weeklyRegistrations,
      monthlyRegistrations,
      activeUsersTrend,
      retention: {
        reliable: retentionReliable,
        note: retentionReliable
          ? 'Calculated strictly from cohorts with verified post-signup lastActiveAt telemetry.'
          : 'Retention unavailable until users record verified post-signup lastActiveAt activity.',
        cohorts,
      },
    },
    productUsage: {
      lifetime: {
        totalGroupsCreated,
        activeGroupsCount,
        totalPersonalExpenses,
        totalSharedExpenses,
        totalSettlements,
        averageGroupsPerActiveUser:
          activeLast30Days > 0 ? Number((activeUserGroupsSum / activeLast30Days).toFixed(2)) : null,
        averageExpensesPerActiveUser:
          activeLast30Days > 0 ? Number((activeUserExpensesSum / activeLast30Days).toFixed(2)) : null,
        usersWithNoGroups,
        usersWithNoExpenses,
      },
      period: {
        range: rangeInfo.range,
        startIso: rangeInfo.startIso,
        endIso: rangeInfo.endIso,
        groupsCreated: periodGroupsCreated,
        personalExpenses: periodPersonalExpenses,
        sharedExpenses: periodSharedExpenses,
        settlements: periodSettlements,
      },
    },
  };

  await db.doc(DASHBOARD_AGGREGATE_DOC).set(
    {
      ...summary,
      cachedAtMs: nowMs,
    },
    { merge: true }
  );

  return summary;
}

/**
 * Returns dashboard statistics, using cached summary when fresh on default requests
 * or computing accurately for custom ranges / explicit refresh.
 */
async function getDashboardStats(
  { db, authAdmin, serverTimestamp = null },
  { range = '30d', start = null, end = null, thresholds = {}, forceRebuild = false, nowMs = Date.now() } = {}
) {
  if (!forceRebuild && !start && !end) {
    const cacheSnap = await db.doc(DASHBOARD_AGGREGATE_DOC).get();
    if (cacheSnap.exists) {
      const cached = cacheSnap.data();
      const sameRange = cached?.range?.range === String(range || '30d').toLowerCase();
      const fresh = typeof cached?.cachedAtMs === 'number' && nowMs - cached.cachedAtMs <= CACHE_TTL_MS;
      if (sameRange && fresh) {
        return { ...cached, servedFromCache: true };
      }
    }
  }

  const rebuilt = await rebuildDashboardAndUserActivity(
    { db, authAdmin, serverTimestamp },
    { thresholds, nowMs, rangeOpts: { range, start, end } }
  );
  return { ...rebuilt, servedFromCache: false };
}

/**
 * Server-side paginated user listing with indexed Firestore queries, O(1) exact UID/email lookup,
 * and batched `auth.getUsers(<=100)` + batched `db.getAll` per page (no unbounded client downloads).
 */
async function listPaginatedUsers(
  { db, authAdmin },
  {
    limit = 25,
    pageToken = null,
    search = '',
    status = 'all',
    accountType = 'all',
    registeredFrom = null,
    registeredTo = null,
    sortBy = 'createdAt',
    sortDir = 'desc',
    thresholds = {},
    nowMs = Date.now(),
  } = {}
) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 25), 50);
  const cleanSearch = String(search || '').trim();

  // O(1) direct UID/Email fast-path when searching exact identifier
  if (cleanSearch && !pageToken) {
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanSearch)) {
      try {
        const authUser = await authAdmin.getUserByEmail(cleanSearch);
        const [fsSnap, actSnap, delSnap] = await Promise.all([
          db.doc(`${USERS_COL}/${authUser.uid}`).get(),
          db.doc(`${USER_ACTIVITY_PATH}/${authUser.uid}`).get(),
          db.doc(`${DELETION_REQUESTS_PATH}/${authUser.uid}`).get(),
        ]);
        const row = buildAdminUserRow({
          uid: authUser.uid,
          firestoreUser: fsSnap.exists ? fsSnap.data() : null,
          authUser,
          userActivity: actSnap.exists ? actSnap.data() : null,
          deletionRequest: delSnap.exists ? delSnap.data() : null,
          thresholds,
          nowMs,
        });
        return { items: [row], nextPageToken: null, hasMore: false, pageSize: safeLimit };
      } catch {
        // Fall through to general search
      }
    } else if (!cleanSearch.includes(' ') && cleanSearch.length >= 16) {
      try {
        const [authRes, fsSnap, actSnap, delSnap] = await Promise.all([
          authAdmin.getUser(cleanSearch).catch(() => null),
          db.doc(`${USERS_COL}/${cleanSearch}`).get(),
          db.doc(`${USER_ACTIVITY_PATH}/${cleanSearch}`).get(),
          db.doc(`${DELETION_REQUESTS_PATH}/${cleanSearch}`).get(),
        ]);
        if (authRes || fsSnap.exists) {
          const row = buildAdminUserRow({
            uid: cleanSearch,
            firestoreUser: fsSnap.exists ? fsSnap.data() : null,
            authUser: authRes,
            userActivity: actSnap.exists ? actSnap.data() : null,
            deletionRequest: delSnap.exists ? delSnap.data() : null,
            thresholds,
            nowMs,
          });
          return { items: [row], nextPageToken: null, hasMore: false, pageSize: safeLimit };
        }
      } catch {}
    }
  }

  const normalizedSortField = sortBy === 'lastActiveAt' ? 'lastActiveAt' : 'createdAt';
  const normalizedSortDir = sortDir === 'asc' ? 'asc' : 'desc';

  const hasFilters = Boolean(
    cleanSearch ||
      (status && status !== 'all') ||
      (accountType && accountType !== 'all') ||
      registeredFrom ||
      registeredTo
  );

  // Server-side indexed query on /splitwiser/data/users (with cursor pagination)
  const batchChunkSize = hasFilters ? Math.min(safeLimit * 3, 100) : safeLimit + 1;
  const maxScannedPerCall = hasFilters ? 400 : safeLimit + 1;

  let cursorDoc = null;
  if (pageToken) {
    const cSnap = await db.doc(`${USERS_COL}/${String(pageToken)}`).get();
    if (cSnap.exists) cursorDoc = cSnap;
  }

  const matchedRows = [];
  let scannedTotal = 0;
  let lastScannedDocId = null;
  let reachedEnd = false;

  const regFromMs = registeredFrom ? new Date(registeredFrom).setUTCHours(0, 0, 0, 0) : null;
  const regToMs = registeredTo ? new Date(registeredTo).setUTCHours(23, 59, 59, 999) : null;

  while (matchedRows.length < safeLimit + 1 && scannedTotal < maxScannedPerCall) {
    let q = db.collection(USERS_COL);

    if (accountType === 'guest') {
      q = q.where('isAnonymous', '==', true);
    } else if (accountType === 'permanent') {
      q = q.where('isAnonymous', '==', false);
    }

    q = q.orderBy(normalizedSortField, normalizedSortDir);

    if (cursorDoc) {
      q = q.startAfter(cursorDoc);
    }

    const snap = await q.limit(batchChunkSize).get();
    if (snap.empty) {
      reachedEnd = true;
      break;
    }

    scannedTotal += snap.docs.length;
    cursorDoc = snap.docs[snap.docs.length - 1];
    lastScannedDocId = cursorDoc.id;

    const pageUids = snap.docs.map((d) => d.id);
    const authMap = await batchGetAuthUsersByUid(authAdmin, pageUids);

    // Batch read corresponding userActivity & deletionRequests docs ONLY for this page
    const actRefs = pageUids.map((id) => db.doc(`${USER_ACTIVITY_PATH}/${id}`));
    const delRefs = pageUids.map((id) => db.doc(`${DELETION_REQUESTS_PATH}/${id}`));
    const [actSnaps, delSnaps] = await Promise.all([
      actRefs.length ? db.getAll(...actRefs) : [],
      delRefs.length ? db.getAll(...delRefs) : [],
    ]);
    const actMap = new Map(actSnaps.map((s) => [s.id, s.exists ? s.data() : null]));
    const delMap = new Map(delSnaps.map((s) => [s.id, s.exists ? s.data() : null]));

    const searchLower = cleanSearch.toLowerCase();

    for (const d of snap.docs) {
      const fsData = d.data() || {};
      const row = buildAdminUserRow({
        uid: d.id,
        firestoreUser: fsData,
        authUser: authMap.get(d.id) || null,
        userActivity: actMap.get(d.id) || null,
        deletionRequest: delMap.get(d.id) || null,
        thresholds,
        nowMs,
      });

      if (searchLower) {
        const hay = `${row.name || ''} ${row.email || ''} ${row.uid}`.toLowerCase();
        if (!hay.includes(searchLower)) continue;
      }

      if (status && status !== 'all') {
        if (status === 'inactive_any') {
          if (
            row.accountStatus !== 'inactive' &&
            row.accountStatus !== 'long_term_inactive' &&
            !row.isDeletionCandidate
          ) {
            continue;
          }
        } else if (row.accountStatus !== status) {
          continue;
        }
      }

      if (regFromMs || regToMs) {
        const rMs = row.registrationDate ? new Date(row.registrationDate).getTime() : null;
        if (!rMs) continue;
        if (regFromMs && rMs < regFromMs) continue;
        if (regToMs && rMs > regToMs) continue;
      }

      matchedRows.push(row);
      if (matchedRows.length >= safeLimit + 1) break;
    }

    if (snap.docs.length < batchChunkSize) {
      reachedEnd = true;
      break;
    }
  }

  const hasMore = matchedRows.length > safeLimit || (!reachedEnd && scannedTotal >= maxScannedPerCall);
  const items = matchedRows.slice(0, safeLimit);
  const nextPageToken =
    hasMore && items.length > 0
      ? matchedRows.length > safeLimit
        ? items[items.length - 1].uid
        : lastScannedDocId
      : null;

  return {
    items,
    nextPageToken,
    hasMore: Boolean(nextPageToken),
    pageSize: safeLimit,
  };
}

/**
 * Dedicated Inactive Users listing with threshold filtering and deletion eligibility status.
 */
async function listInactiveUsers(
  { db, authAdmin },
  {
    thresholdDays = 90,
    filter = 'all', // all | never_used | 90d | 180d | 365d | eligible | financial_review
    limit = 25,
    pageToken = null,
    nowMs = Date.now(),
  } = {}
) {
  const safeThreshold = Math.max(1, Number(thresholdDays) || 90);
  const safeLimit = Math.min(Math.max(1, Number(limit) || 25), 50);

  const page = await listPaginatedUsers(
    { db, authAdmin },
    {
      limit: safeLimit * 2,
      pageToken,
      status: 'all',
      sortBy: 'createdAt',
      sortDir: 'asc',
      thresholds: { deletionCandidateDays: safeThreshold },
      nowMs,
    }
  );

  const filtered = [];
  for (const user of page.items) {
    if (user.isAdmin) continue;

    const effDays = user.effectiveInactiveDays;
    const isOverThreshold = Boolean(
      !user.recentlyCreatedNotYetActive && effDays !== null && effDays >= safeThreshold
    );

    let matches = false;
    if (filter === 'never_used') {
      matches = user.neverOpenedApp || (user.neverSignedIn && user.groupsCount === 0);
    } else if (filter === '90d') {
      matches = effDays !== null && effDays >= 90 && !user.recentlyCreatedNotYetActive;
    } else if (filter === '180d') {
      matches = effDays !== null && effDays >= 180 && !user.recentlyCreatedNotYetActive;
    } else if (filter === '365d') {
      matches = effDays !== null && effDays >= 365 && !user.recentlyCreatedNotYetActive;
    } else if (filter === 'eligible') {
      matches = isOverThreshold && user.groupsOwnedCount === 0 && !user.hasOutstandingBalance;
    } else if (filter === 'financial_review') {
      matches = isOverThreshold && (user.hasOutstandingBalance || user.sharedExpenseCount > 0);
    } else {
      matches = isOverThreshold || user.pendingDeletion || user.neverOpenedApp;
    }

    if (!matches) continue;

    let eligibilitySummary = 'eligible';
    let blockedReason = null;
    if (user.groupsOwnedCount > 0 && user.groupsCount > 0) {
      eligibilitySummary = 'requires_review';
      blockedReason = 'Check sole ownership status before deletion';
    } else if (user.hasOutstandingBalance) {
      eligibilitySummary = 'requires_financial_review';
      blockedReason = 'Has unsettled balance in shared group(s)';
    } else if (user.sharedExpenseCount > 0 || user.settlementCount > 0) {
      eligibilitySummary = 'requires_financial_review';
      blockedReason = 'Shared transaction history requires "Deleted user" anonymization';
    }

    filtered.push({
      ...user,
      eligibilitySummary,
      blockedReason,
    });
  }

  const sliced = filtered.slice(0, safeLimit);
  return {
    items: sliced,
    nextPageToken: page.nextPageToken,
    hasMore: page.hasMore,
    thresholdDays: safeThreshold,
  };
}

/**
 * Full single-user inspection profile (account metadata, app usage, group relationships,
 * financial reference counts without exposing private line-item descriptions, plus Stage 1 eligibility).
 */
async function getUserDetail({ db, authAdmin }, targetUid, actorUid, { nowMs = Date.now() } = {}) {
  const [authRes, fsSnap, delSnap, eligibility] = await Promise.all([
    authAdmin.getUser(targetUid).catch(() => null),
    db.doc(`${USERS_COL}/${targetUid}`).get(),
    db.doc(`${DELETION_REQUESTS_PATH}/${targetUid}`).get(),
    assessDeletionEligibility({ db, authAdmin }, targetUid, actorUid),
  ]);

  const firestoreUser = fsSnap.exists ? fsSnap.data() : null;
  const deletionRequest = delSnap.exists ? delSnap.data() : null;

  // Inspect group relationships cleanly (names + members + ownership + balance flags only)
  const groupsSnap = await db
    .collection(GROUPS_COL)
    .where('memberIds', 'array-contains', targetUid)
    .get();

  const groupRelationships = [];
  let personalExpensesCount = 0;
  let sharedExpensesCount = 0;
  let settlementsCount = 0;
  let groupsOwnedCount = 0;

  for (const gDoc of groupsSnap.docs) {
    const gData = gDoc.data() || {};
    if (gData.isDeleted) continue;

    const isPersonal = Boolean(gData.isPersonal || gData.type === 'personal');
    const [membersSnap, expSnap, stlSnap] = await Promise.all([
      db.collection(`${GROUPS_COL}/${gDoc.id}/members`).get(),
      db.collection(`${GROUPS_COL}/${gDoc.id}/expenses`).get(),
      db.collection(`${GROUPS_COL}/${gDoc.id}/settlements`).get(),
    ]);

    const members = membersSnap.docs.map((m) => ({
      userId: m.id,
      userName: m.data()?.userName || 'Member',
      role: m.data()?.role || 'member',
      isDeletedUser: Boolean(m.data()?.isDeletedUser),
    }));

    const isOwner =
      gData.createdBy === targetUid ||
      members.some((m) => m.userId === targetUid && m.role === 'admin');
    if (isOwner) groupsOwnedCount += 1;

    const activeExpenses = expSnap.docs
      .map((d) => d.data() || {})
      .filter((e) => !e.isDeleted && expenseReferencesUid(e, targetUid));
    const activeSettlements = stlSnap.docs
      .map((d) => d.data() || {})
      .filter((s) => !s.isDeleted && (s.fromUserId === targetUid || s.toUserId === targetUid));

    for (const e of activeExpenses) {
      if (isPersonal || e.isPersonal) personalExpensesCount += 1;
      else sharedExpensesCount += 1;
    }
    settlementsCount += activeSettlements.length;

    const cleanup = classifyGroupForCleanup(gData, targetUid);
    const matchingSharedMeta = eligibility.sharedGroupsToAnonymize.find((s) => s.groupId === gDoc.id);

    groupRelationships.push({
      groupId: gDoc.id,
      groupName: gData.name || 'Unnamed Group',
      groupType: gData.type || (isPersonal ? 'personal' : 'other'),
      currency: gData.currency || 'INR',
      isPersonal,
      isArchived: Boolean(gData.isArchived),
      isOwner,
      isSoleOwner: Boolean(matchingSharedMeta?.isSoleOwner),
      cleanupActionOnDelete: cleanup.action,
      membersCount: members.length,
      members,
      outstandingBalances: matchingSharedMeta?.outstandingBalances || [],
      expensesReferencingUser: activeExpenses.length,
      settlementsReferencingUser: activeSettlements.length,
    });
  }

  const userRow = buildAdminUserRow({
    uid: targetUid,
    firestoreUser,
    authUser: authRes,
    userActivity: {
      groupsCount: groupRelationships.length,
      groupsOwnedCount,
      personalExpenseCount: personalExpensesCount,
      sharedExpenseCount: sharedExpensesCount,
      expenseCount: personalExpensesCount + sharedExpensesCount,
      settlementCount: settlementsCount,
      hasOutstandingBalance: eligibility.hasOutstandingBalance,
    },
    deletionRequest,
    nowMs,
  });

  return {
    account: {
      ...userRow,
      emailVerified: Boolean(authRes?.emailVerified),
      language: firestoreUser?.language || 'en',
      timezone: firestoreUser?.timezone || null,
    },
    usage: {
      groupsCreated: groupsOwnedCount,
      groupsJoined: groupRelationships.length,
      personalExpensesCount,
      sharedExpensesCount,
      settlementsCount,
      directFriendshipsCount: eligibility.directFriendshipsCount,
      lastAppActivityAt: userRow.lastAppActivityAt,
      lastSignInAt: userRow.lastSignInAt,
      activityLabel: userRow.activityLabel,
    },
    groupRelationships,
    financialReferences: {
      outstandingBalances: eligibility.outstandingBalances,
      hasOutstandingBalance: eligibility.hasOutstandingBalance,
      historicalSharedReferencesCount: eligibility.checks.historicalSharedReferencesCount,
      settlementRecordsCount: settlementsCount,
      note: 'Itemized bill details and amounts stay read-only to protect member privacy and accounting integrity.',
    },
    eligibility,
  };
}

module.exports = {
  DASHBOARD_AGGREGATE_DOC,
  resolveDateRange,
  buildAdminUserRow,
  rebuildDashboardAndUserActivity,
  getDashboardStats,
  listPaginatedUsers,
  listInactiveUsers,
  getUserDetail,
};
