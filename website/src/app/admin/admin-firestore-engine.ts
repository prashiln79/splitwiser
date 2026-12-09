import {
  ADMIN_ALLOWED_EMAILS,
  DEFAULT_ACTIVITY_THRESHOLDS,
  type ActivityThresholdsConfig,
} from './admin.config';
import type {
  AccountActivityStatus,
  AdminDashboardStats,
  AdminUserDetail,
  AdminUserRow,
  AuditLogEntry,
  DeletionEligibilityResult,
  DeletionRequestRecord,
  GroupRelationshipSummary,
  InactiveUsersResponse,
  PaginatedUsersResponse,
} from './admin.models';

export const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DASHBOARD_CACHE_TTL_MS = 10 * 60 * 1000;

export interface FirestoreAdminEntry {
  id: string;
  email: string;
  note?: string;
  active: boolean;
  addedAt: number;
  addedBy?: string;
}

export interface AdminFirestoreActor {
  uid: string;
  email: string | null;
}

export interface AdminFirestoreRuntime {
  db: any;
  fs: any;
}

export interface AdminFirestoreContext extends AdminFirestoreRuntime {
  actor: AdminFirestoreActor;
  thresholds: ActivityThresholdsConfig;
  nowMs?: number;
}

export function parseTs(value: any): Date | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'object') {
    if (typeof value.toDate === 'function') {
      const d = value.toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
    }
    const sec = value.seconds ?? value._seconds;
    if (typeof sec === 'number' && Number.isFinite(sec)) {
      return new Date(sec * 1000);
    }
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value < 1e12 ? value * 1000 : value);
  }
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function daysBetween(date: Date | null, nowMs: number): number | null {
  if (!date) return null;
  return Math.max(0, Math.floor((nowMs - date.getTime()) / MS_PER_DAY));
}

function getCurrencyDecimals(curr: string): number {
  const c = String(curr || 'INR').trim().toUpperCase();
  if (['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'TWD'].includes(c)) return 0;
  if (['KWD', 'BHD', 'OMR', 'JOD', 'TND'].includes(c)) return 3;
  return 2;
}

function normCurrency(raw: any, fallback = 'INR'): string {
  const s = String(raw || fallback || 'INR').trim().toUpperCase();
  if (s === '₹') return 'INR';
  if (s === '$') return 'USD';
  if (s === '€') return 'EUR';
  if (s === '£') return 'GBP';
  return s || 'INR';
}

function toMinor(amt: number, curr: string): number {
  return Math.round((Number(amt) || 0) * Math.pow(10, getCurrencyDecimals(curr)));
}

function fromMinor(minor: number, curr: string): number {
  return Math.round(minor) / Math.pow(10, getCurrencyDecimals(curr));
}

function parseExpensePayersList(exp: any): { userId: string; amount: number }[] {
  const tags: string[] = Array.isArray(exp.tags) ? exp.tags : [];
  const payerTags = tags.filter((t) => typeof t === 'string' && t.startsWith('payer:'));
  if (payerTags.length > 0) {
    const byUid = new Map<string, number>();
    for (const pt of payerTags) {
      const parts = pt.split(':');
      const uid = parts[1]?.trim();
      const amt = parseFloat(parts[2] || '0');
      if (uid && Number.isFinite(amt) && amt > 0) {
        byUid.set(uid, (byUid.get(uid) || 0) + amt);
      }
    }
    if (byUid.size > 0) {
      return Array.from(byUid.entries()).map(([userId, amount]) => ({ userId, amount }));
    }
  }
  const fallback = exp.paidBy && exp.paidBy !== '__MULTIPLE__' ? exp.paidBy : exp.createdBy;
  if (!fallback || fallback === '__MULTIPLE__') return [];
  return [{ userId: fallback, amount: Number(exp.amount) || 0 }];
}

function expenseReferencesUser(exp: any, uid: string): boolean {
  if (!exp) return false;
  if (exp.createdBy === uid || exp.paidBy === uid) return true;
  if (Array.isArray(exp.splits) && exp.splits.some((s: any) => s.userId === uid)) return true;
  if (Array.isArray(exp.tags) && exp.tags.some((t: any) => typeof t === 'string' && t.startsWith(`payer:${uid}:`))) {
    return true;
  }
  return false;
}

async function loadActiveAdminIdentifiers(runtime: AdminFirestoreRuntime): Promise<Set<string>> {
  const set = new Set<string>(ADMIN_ALLOWED_EMAILS.map((e) => e.trim().toLowerCase()));
  try {
    const snap = await runtime.fs.getDocs(runtime.fs.collection(runtime.db, 'splitwiser', 'admin', 'admins'));
    for (const d of snap.docs) {
      const data = d.data() || {};
      if (data['active'] === false) continue;
      set.add(String(d.id).toLowerCase());
      if (data['email']) set.add(String(data['email']).trim().toLowerCase());
    }
  } catch {
    // Allow allowlist fallback if registry cannot be read
  }
  return set;
}

async function isProtectedAdminAccount(
  runtime: AdminFirestoreRuntime,
  targetUid: string,
  email: string | null,
  preloadedAdminSet?: Set<string>
): Promise<boolean> {
  const cleanEmail = email ? String(email).trim().toLowerCase() : null;
  if (cleanEmail && ADMIN_ALLOWED_EMAILS.some((e) => e.toLowerCase() === cleanEmail)) {
    return true;
  }
  if (preloadedAdminSet) {
    if (preloadedAdminSet.has(targetUid.toLowerCase())) return true;
    if (cleanEmail && preloadedAdminSet.has(cleanEmail)) return true;
    return false;
  }
  const set = await loadActiveAdminIdentifiers(runtime);
  return set.has(targetUid.toLowerCase()) || Boolean(cleanEmail && set.has(cleanEmail));
}

export async function writeAuditEntry(
  ctx: AdminFirestoreContext,
  actionType: string,
  targetUid: string | null,
  reason: string,
  result: string,
  status = 'success',
  metadata: Record<string, unknown> = {}
): Promise<string> {
  const auditId = `audit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  await ctx.fs.setDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'auditLogs', auditId), {
    auditId,
    actionId: auditId,
    actorUid: ctx.actor.uid,
    actorEmail: ctx.actor.email,
    targetUid,
    actionType,
    timestamp: ctx.fs.serverTimestamp(),
    reason: String(reason || '').trim(),
    result: String(result || '').trim(),
    status,
    metadata,
  });
  return auditId;
}

function resolveRange(range = '30d', start?: string | null, end?: string | null, nowMs = Date.now()) {
  const r = String(range || '30d').toLowerCase();
  let startMs = nowMs - 30 * MS_PER_DAY;
  let endMs = nowMs;
  if (r === 'today') {
    const d = new Date(nowMs);
    d.setUTCHours(0, 0, 0, 0);
    startMs = d.getTime();
  } else if (r === '7d') {
    startMs = nowMs - 7 * MS_PER_DAY;
  } else if (r === '90d') {
    startMs = nowMs - 90 * MS_PER_DAY;
  } else if (r === 'custom' && start && end) {
    const ps = new Date(start);
    const pe = new Date(end);
    if (!Number.isNaN(ps.getTime()) && !Number.isNaN(pe.getTime())) {
      ps.setUTCHours(0, 0, 0, 0);
      pe.setUTCHours(23, 59, 59, 999);
      startMs = Math.min(ps.getTime(), pe.getTime());
      endMs = Math.max(ps.getTime(), pe.getTime());
    }
  }
  return {
    range: r,
    startMs,
    endMs,
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(endMs).toISOString(),
  };
}

export function buildAdminUserRowFromData(params: {
  uid: string;
  uData: Record<string, any>;
  usage: Record<string, any> | null;
  delReq: DeletionRequestRecord | null;
  thresholds: ActivityThresholdsConfig;
  adminIdentifiers?: Set<string>;
  nowMs?: number;
}): AdminUserRow {
  const { uid, uData, usage, delReq } = params;
  const nowMs = params.nowMs ?? Date.now();
  const th = params.thresholds || DEFAULT_ACTIVITY_THRESHOLDS;

  const createdAt = parseTs(uData['createdAt']);
  const lastAppActivityAt = parseTs(uData['lastActiveAt']);
  const fallbackUpdateAt = parseTs(uData['updatedAt']) || parseTs(uData['accountLinkedAt']);
  const daysSinceCreation = daysBetween(createdAt, nowMs);
  const daysSinceAppActivity = daysBetween(lastAppActivityAt, nowMs);
  const fallbackDays = daysBetween(fallbackUpdateAt, nowMs);

  const isDisabled = uData['accountStatus'] === 'disabled' || Boolean(usage?.['disabled']);
  const pendingDeletion =
    delReq?.status === 'pending_deletion' || uData['accountStatus'] === 'pending_deletion';

  const recentlyCreatedNotYetActive = Boolean(
    daysSinceCreation !== null && daysSinceCreation <= th.recentlyCreatedGraceDays && !lastAppActivityAt
  );

  const groupsCount = Number(usage?.['groupsCount'] ?? 0);
  const groupsOwnedCount = Number(usage?.['groupsOwnedCount'] ?? 0);
  const friendsCount = Number(usage?.['friendsCount'] ?? 0);
  const personalExpenseCount = Number(usage?.['personalExpenseCount'] ?? 0);
  const sharedExpenseCount = Number(usage?.['sharedExpenseCount'] ?? 0);
  const expenseCount = Number(usage?.['expenseCount'] ?? personalExpenseCount + sharedExpenseCount);
  const settlementCount = Number(usage?.['settlementCount'] ?? 0);
  const hasSplitwiserUsage =
    groupsCount > 0 || friendsCount > 0 || expenseCount > 0 || settlementCount > 0;

  let accountStatus: AccountActivityStatus = 'activity_unavailable';
  if (isDisabled) accountStatus = 'disabled';
  else if (pendingDeletion) accountStatus = 'pending_deletion';
  else if (daysSinceAppActivity !== null) {
    if (daysSinceAppActivity <= th.activeMaxDays) accountStatus = 'active';
    else if (daysSinceAppActivity <= th.recentInactiveMaxDays) accountStatus = 'recently_inactive';
    else if (daysSinceAppActivity <= th.inactiveMaxDays) accountStatus = 'inactive';
    else accountStatus = 'long_term_inactive';
  } else if (recentlyCreatedNotYetActive) {
    accountStatus = 'recently_created';
  } else if (fallbackDays !== null) {
    accountStatus = 'activity_unavailable';
  }

  const effInactiveDays =
    daysSinceAppActivity !== null
      ? daysSinceAppActivity
      : !recentlyCreatedNotYetActive
      ? fallbackDays ?? daysSinceCreation
      : null;

  const email = uData['email'] || null;
  const emailLower = email ? String(email).trim().toLowerCase() : null;
  const isAdmin = Boolean(
    (emailLower && ADMIN_ALLOWED_EMAILS.some((a) => a.toLowerCase() === emailLower)) ||
      (emailLower && params.adminIdentifiers?.has(emailLower)) ||
      params.adminIdentifiers?.has(uid.toLowerCase())
  );
  const isGuest = Boolean(uData['isAnonymous'] ?? !email);
  const provider = String(uData['authProvider'] || (isGuest ? 'anonymous' : 'unknown'));

  return {
    uid,
    name: uData['name'] || (isGuest ? 'Guest User' : 'Unnamed User'),
    email,
    photoUrl: uData['imageUrl'] || uData['customPhotoUrl'] || uData['googlePhotoUrl'] || uData['photoURL'] || null,
    accountType: isGuest ? 'guest' : 'permanent',
    authProviders: [provider],
    primaryProvider: provider,
    isAdmin,
    currency: uData['currency'] || 'INR',
    onboardingCompleted: Boolean(uData['onboardingCompleted']),
    hasCompletedProfile: Boolean(uData['hasCompletedProfile']),
    registrationDate: createdAt ? createdAt.toISOString() : null,
    lastSignInAt: null, // Client SDK operates directly via Firestore without Cloud Functions
    lastAppActivityAt: lastAppActivityAt ? lastAppActivityAt.toISOString() : null,
    activityDataUnavailable: !lastAppActivityAt,
    activityLabel: !lastAppActivityAt ? 'Activity data unavailable' : null,
    daysSinceCreation,
    daysSinceSignIn: null,
    daysSinceAppActivity,
    effectiveInactiveDays: effInactiveDays,
    neverSignedIn: false,
    neverOpenedApp: !lastAppActivityAt && !hasSplitwiserUsage && !fallbackUpdateAt,
    recentlyCreatedNotYetActive,
    accountStatus,
    isDisabled,
    pendingDeletion,
    isDeletionCandidate: Boolean(
      !isAdmin &&
        !isDisabled &&
        !recentlyCreatedNotYetActive &&
        effInactiveDays !== null &&
        effInactiveDays >= th.deletionCandidateDays
    ),
    groupsCount,
    groupsOwnedCount,
    friendsCount,
    personalExpenseCount,
    sharedExpenseCount,
    expenseCount,
    settlementCount,
    hasSplitwiserUsage,
    hasOutstandingBalance: Boolean(usage?.['hasOutstandingBalance']),
  };
}

export async function runGetDashboard(
  ctx: AdminFirestoreContext,
  params: { range?: string; start?: string | null; end?: string | null; rebuild?: boolean } = {}
): Promise<AdminDashboardStats> {
  const nowMs = ctx.nowMs ?? Date.now();
  if (!params.rebuild && !params.start && !params.end) {
    const cacheSnap = await ctx.fs.getDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'aggregates', 'dashboard'));
    if (cacheSnap.exists()) {
      const cached = cacheSnap.data() as any;
      const fresh =
        typeof cached?.cachedAtMs === 'number' &&
        nowMs - cached.cachedAtMs <= DASHBOARD_CACHE_TTL_MS &&
        typeof cached?.userStatistics?.splitwiserEngagedUsers === 'number';
      if (fresh && cached?.range?.range === String(params.range || '30d')) {
        return { ...cached, servedFromCache: true };
      }
    }
  }
  return runRebuildDashboard(ctx, params);
}

export async function runRebuildDashboard(
  ctx: AdminFirestoreContext,
  params: { range?: string; start?: string | null; end?: string | null; reason?: string } = {}
): Promise<AdminDashboardStats> {
  const nowMs = ctx.nowMs ?? Date.now();
  const th = ctx.thresholds || DEFAULT_ACTIVITY_THRESHOLDS;
  const rangeInfo = resolveRange(params.range, params.start, params.end, nowMs);

  const startToday = new Date(nowMs);
  startToday.setUTCHours(0, 0, 0, 0);
  const todayMs = startToday.getTime();
  const weekMs = nowMs - 7 * MS_PER_DAY;
  const monthMs = nowMs - 30 * MS_PER_DAY;

  const [usersSnap, groupsSnap, friendsSnap, delSnap, adminIdentifiers] = await Promise.all([
    ctx.fs.getDocs(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'users')),
    ctx.fs.getDocs(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'groups')),
    ctx.fs.getDocs(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'friendships')),
    ctx.fs.getDocs(ctx.fs.collection(ctx.db, 'splitwiser', 'admin', 'deletionRequests')),
    loadActiveAdminIdentifiers(ctx),
  ]);

  const delMap = new Map<string, DeletionRequestRecord>(
    delSnap.docs.map((d: any) => [d.id, d.data() as DeletionRequestRecord])
  );

  const usageMap = new Map<string, any>();
  const ensureUsage = (uid: string) => {
    if (!usageMap.has(uid)) {
      usageMap.set(uid, {
        groupsCount: 0,
        groupsOwnedCount: 0,
        friendsCount: 0,
        personalExpenseCount: 0,
        sharedExpenseCount: 0,
        settlementCount: 0,
      });
    }
    return usageMap.get(uid);
  };

  for (const fDoc of friendsSnap.docs) {
    const f = fDoc.data() || {};
    if (f.isDeleted) continue;
    const fUids: string[] = Array.isArray(f.memberUids) ? f.memberUids : [];
    for (const uid of fUids) {
      if (uid) ensureUsage(uid).friendsCount += 1;
    }
  }

  let totalGroupsCreated = 0;
  let activeGroupsCount = 0;
  let periodGroupsCreated = 0;
  let totalPersonalExpenses = 0;
  let totalSharedExpenses = 0;
  let totalSettlements = 0;
  let periodPersonalExpenses = 0;
  let periodSharedExpenses = 0;
  let periodSettlements = 0;

  const groupDocs = groupsSnap.docs;
  for (let i = 0; i < groupDocs.length; i += 20) {
    const slice = groupDocs.slice(i, i + 20);
    await Promise.all(
      slice.map(async (gDoc: any) => {
        const g = gDoc.data() || {};
        if (g.isDeleted) return;
        totalGroupsCreated += 1;
        const gc = parseTs(g.createdAt);
        if (gc && gc.getTime() >= rangeInfo.startMs && gc.getTime() <= rangeInfo.endMs) {
          periodGroupsCreated += 1;
        }
        const isPersonal = Boolean(g.isPersonal || g.type === 'personal' || g.icon === 'personal');
        const memberIds: string[] = Array.isArray(g.memberIds) ? g.memberIds : [];
        if (!g.isArchived && memberIds.length > 0) activeGroupsCount += 1;

        for (const uid of memberIds) {
          const u = ensureUsage(uid);
          u.groupsCount += 1;
          if (g.createdBy === uid) u.groupsOwnedCount += 1;
        }

        const [expSnap, stlSnap] = await Promise.all([
          ctx.fs.getDocs(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'groups', gDoc.id, 'expenses')),
          ctx.fs.getDocs(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'groups', gDoc.id, 'settlements')),
        ]);

        for (const eDoc of expSnap.docs) {
          const e = eDoc.data() || {};
          if (e.isDeleted) continue;
          const pExp = Boolean(e.isPersonal || isPersonal);
          if (pExp) totalPersonalExpenses += 1;
          else totalSharedExpenses += 1;

          const ec = parseTs(e.createdAt);
          if (ec && ec.getTime() >= rangeInfo.startMs && ec.getTime() <= rangeInfo.endMs) {
            if (pExp) periodPersonalExpenses += 1;
            else periodSharedExpenses += 1;
          }

          const refs = new Set<string>();
          if (e.createdBy) refs.add(e.createdBy);
          if (e.paidBy && e.paidBy !== '__MULTIPLE__') refs.add(e.paidBy);
          for (const s of e.splits || []) {
            if (s.userId) refs.add(s.userId);
          }
          for (const uid of refs) {
            const u = ensureUsage(uid);
            if (pExp) u.personalExpenseCount += 1;
            else u.sharedExpenseCount += 1;
          }
        }

        for (const sDoc of stlSnap.docs) {
          const s = sDoc.data() || {};
          if (s.isDeleted) continue;
          totalSettlements += 1;
          const sc = parseTs(s.createdAt);
          if (sc && sc.getTime() >= rangeInfo.startMs && sc.getTime() <= rangeInfo.endMs) {
            periodSettlements += 1;
          }
          if (s.fromUserId) ensureUsage(s.fromUserId).settlementCount += 1;
          if (s.toUserId && s.toUserId !== s.fromUserId) ensureUsage(s.toUserId).settlementCount += 1;
        }
      })
    );
  }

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
  let neverOpenedAppCount = 0;
  let recentlyCreatedPendingActivityCount = 0;
  let activityDataUnavailableCount = 0;
  let splitwiserEngagedUsers = 0;
  let splitwiserZeroActivityUsers = 0;
  let usersWithNoGroups = 0;
  let usersWithNoExpenses = 0;
  let activeUserGroupsSum = 0;
  let activeUserExpensesSum = 0;

  const dailyMap = new Map<string, number>();
  const monthlyMap = new Map<string, number>();
  const activeTrendMap = new Map<string, number>();
  const cohortMap = new Map<
    string,
    { month: string; cohortSize: number; verifiedTelemetryCount: number; retained7dCount: number; retained30dCount: number }
  >();

  const actWrites: { uid: string; payload: any }[] = [];

  for (const uDoc of usersSnap.docs) {
    const uid = uDoc.id;
    const uData = uDoc.data() || {};
    const usage = ensureUsage(uid);
    usage.expenseCount = usage.personalExpenseCount + usage.sharedExpenseCount;

    const row = buildAdminUserRowFromData({
      uid,
      uData,
      usage,
      delReq: delMap.get(uid) || null,
      thresholds: th,
      adminIdentifiers,
      nowMs,
    });

    totalRegisteredUsers += 1;
    if (row.accountType === 'guest') anonymousGuestAccounts += 1;
    else permanentRegisteredAccounts += 1;
    if (row.isDisabled) disabledAccounts += 1;
    if (row.isDeletionCandidate) deletionCandidates += 1;
    if (row.neverOpenedApp) neverOpenedAppCount += 1;
    if (row.recentlyCreatedNotYetActive) recentlyCreatedPendingActivityCount += 1;
    if (row.activityDataUnavailable) activityDataUnavailableCount += 1;
    if (row.hasSplitwiserUsage) splitwiserEngagedUsers += 1;
    else splitwiserZeroActivityUsers += 1;
    if (row.groupsCount === 0) usersWithNoGroups += 1;
    if (row.expenseCount === 0) usersWithNoExpenses += 1;

    const regDate = row.registrationDate ? new Date(row.registrationDate) : null;
    if (regDate) {
      const ms = regDate.getTime();
      if (ms >= todayMs) newUsersToday += 1;
      if (ms >= weekMs) newUsersThisWeek += 1;
      if (ms >= monthMs) newUsersThisMonth += 1;
      if (ms >= rangeInfo.startMs && ms <= rangeInfo.endMs) {
        newUsersInRange += 1;
        const dKey = regDate.toISOString().slice(0, 10);
        dailyMap.set(dKey, (dailyMap.get(dKey) || 0) + 1);
      }
      const mKey = regDate.toISOString().slice(0, 7);
      monthlyMap.set(mKey, (monthlyMap.get(mKey) || 0) + 1);
      if (!cohortMap.has(mKey)) {
        cohortMap.set(mKey, {
          month: mKey,
          cohortSize: 0,
          verifiedTelemetryCount: 0,
          retained7dCount: 0,
          retained30dCount: 0,
        });
      }
      const cb = cohortMap.get(mKey)!;
      cb.cohortSize += 1;
      if (row.lastAppActivityAt) {
        cb.verifiedTelemetryCount += 1;
        const actMs = new Date(row.lastAppActivityAt).getTime();
        const diff = Math.floor((actMs - ms) / MS_PER_DAY);
        if (diff >= 7) cb.retained7dCount += 1;
        if (diff >= 30) cb.retained30dCount += 1;
      }
    }

    if (row.daysSinceAppActivity !== null && row.lastAppActivityAt) {
      const actDate = new Date(row.lastAppActivityAt);
      if (row.daysSinceAppActivity <= 7) activeLast7Days += 1;
      if (row.daysSinceAppActivity <= 30) {
        activeLast30Days += 1;
        activeUserGroupsSum += row.groupsCount;
        activeUserExpensesSum += row.expenseCount;
      }
      if (actDate.getTime() >= rangeInfo.startMs && actDate.getTime() <= rangeInfo.endMs) {
        const aKey = actDate.toISOString().slice(0, 10);
        activeTrendMap.set(aKey, (activeTrendMap.get(aKey) || 0) + 1);
      }
    }

    if (row.accountStatus === 'recently_inactive') recentlyInactive30to89Days += 1;
    if (row.effectiveInactiveDays !== null && row.effectiveInactiveDays >= 90 && !row.isDisabled) {
      inactive90Days += 1;
    }
    if (row.effectiveInactiveDays !== null && row.effectiveInactiveDays >= 180 && !row.isDisabled) {
      inactive180Days += 1;
    }

    actWrites.push({
      uid,
      payload: {
        uid,
        groupsCount: row.groupsCount,
        groupsOwnedCount: row.groupsOwnedCount,
        friendsCount: row.friendsCount ?? 0,
        personalExpenseCount: row.personalExpenseCount,
        sharedExpenseCount: row.sharedExpenseCount,
        expenseCount: row.expenseCount,
        settlementCount: row.settlementCount,
        updatedAt: ctx.fs.serverTimestamp(),
      },
    });
  }

  for (let i = 0; i < actWrites.length; i += 400) {
    const batch = ctx.fs.writeBatch(ctx.db);
    for (const item of actWrites.slice(i, i + 400)) {
      batch.set(ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'userActivity', item.uid), item.payload, { merge: true });
    }
    await batch.commit();
  }

  const cohorts = Array.from(cohortMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-6)
    .map((c) => ({
      ...c,
      retention7dPct:
        c.verifiedTelemetryCount > 0 ? Number(((c.retained7dCount / c.verifiedTelemetryCount) * 100).toFixed(1)) : null,
      retention30dPct:
        c.verifiedTelemetryCount > 0 ? Number(((c.retained30dCount / c.verifiedTelemetryCount) * 100).toFixed(1)) : null,
    }));

  const retentionReliable = cohorts.some((c) => c.verifiedTelemetryCount > 0);

  const summary: AdminDashboardStats = {
    generatedAt: new Date(nowMs).toISOString(),
    servedFromCache: false,
    range: {
      range: rangeInfo.range,
      startIso: rangeInfo.startIso,
      endIso: rangeInfo.endIso,
    },
    thresholds: th,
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
      neverSignedInCount: 0,
      neverOpenedAppCount,
      recentlyCreatedPendingActivityCount,
      activityDataUnavailableCount,
      splitwiserEngagedUsers,
      splitwiserZeroActivityUsers,
    },
    growthAnalytics: {
      dailyRegistrations: Array.from(dailyMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, count]) => ({ date, count })),
      weeklyRegistrations: [],
      monthlyRegistrations: Array.from(monthlyMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(-12)
        .map(([month, count]) => ({ month, count })),
      activeUsersTrend: Array.from(activeTrendMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, count]) => ({ date, count })),
      retention: {
        reliable: retentionReliable,
        note: retentionReliable
          ? 'Calculated from verified lastActiveAt telemetry in Direct Firestore.'
          : 'Insufficient lastActiveAt telemetry yet (recorded automatically during app sessions).',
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

  await ctx.fs.setDoc(
    ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'aggregates', 'dashboard'),
    { ...summary, cachedAtMs: nowMs },
    { merge: true }
  );

  if (params.reason) {
    await writeAuditEntry(ctx, 'dashboard_rebuilt', null, params.reason, `Rebuilt stats across ${totalRegisteredUsers} users`);
  }

  return summary;
}

export async function runListUsers(
  ctx: AdminFirestoreContext,
  params: {
    limit?: number;
    pageToken?: string | null;
    search?: string;
    status?: string;
    accountType?: string;
    usageFilter?: string;
    registeredFrom?: string | null;
    registeredTo?: string | null;
    sortBy?: 'createdAt' | 'lastActiveAt';
    sortDir?: 'asc' | 'desc';
  } = {}
): Promise<PaginatedUsersResponse> {
  const nowMs = ctx.nowMs ?? Date.now();
  const safeLimit = Math.min(Math.max(1, Number(params.limit) || 25), 50);
  const cleanSearch = String(params.search || '').trim();
  const adminIdentifiers = await loadActiveAdminIdentifiers(ctx);

  if (cleanSearch && !params.pageToken && !cleanSearch.includes(' ') && cleanSearch.length >= 16) {
    const directSnap = await ctx.fs.getDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'data', 'users', cleanSearch));
    if (directSnap.exists()) {
      const [actSnap, delSnap] = await Promise.all([
        ctx.fs.getDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'userActivity', cleanSearch)),
        ctx.fs.getDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'deletionRequests', cleanSearch)),
      ]);
      const row = buildAdminUserRowFromData({
        uid: cleanSearch,
        uData: directSnap.data() || {},
        usage: actSnap.exists() ? actSnap.data() : null,
        delReq: delSnap.exists() ? (delSnap.data() as DeletionRequestRecord) : null,
        thresholds: ctx.thresholds,
        adminIdentifiers,
        nowMs,
      });
      return { items: [row], nextPageToken: null, hasMore: false, pageSize: safeLimit };
    }
  }

  const requestedSortField = params.sortBy === 'lastActiveAt' ? 'lastActiveAt' : 'createdAt';
  const sortDir = params.sortDir === 'asc' ? 'asc' : 'desc';
  const hasFilter = Boolean(
    cleanSearch ||
      (params.status && params.status !== 'all') ||
      (params.accountType && params.accountType !== 'all') ||
      (params.usageFilter && params.usageFilter !== 'all') ||
      params.registeredFrom ||
      params.registeredTo
  );

  const chunkSize = hasFilter ? 100 : safeLimit + 1;
  let cursorDoc: any = null;
  if (params.pageToken) {
    const cs = await ctx.fs.getDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'data', 'users', params.pageToken));
    if (cs.exists()) cursorDoc = cs;
  }

  const matched: AdminUserRow[] = [];
  let scanned = 0;
  let lastId: string | null = null;
  let reachedEnd = false;
  const regFromMs = params.registeredFrom ? new Date(params.registeredFrom).setUTCHours(0, 0, 0, 0) : null;
  const regToMs = params.registeredTo ? new Date(params.registeredTo).setUTCHours(23, 59, 59, 999) : null;
  const searchLower = cleanSearch.toLowerCase();

  // Single-field / default indexes ONLY (never combine where + orderBy so no composite index is required):
  const useAnonymousFilterQuery =
    params.accountType === 'guest' || params.accountType === 'permanent';
  let fallbackUnordered = false;

  while (matched.length < safeLimit + 1 && scanned < 400) {
    const constraints: any[] = [];
    if (useAnonymousFilterQuery) {
      constraints.push(ctx.fs.where('isAnonymous', '==', params.accountType === 'guest'));
    } else if (!fallbackUnordered) {
      constraints.push(ctx.fs.orderBy('createdAt', sortDir));
    }
    if (cursorDoc) constraints.push(ctx.fs.startAfter(cursorDoc));
    constraints.push(ctx.fs.limit(chunkSize));

    let snap = await ctx.fs.getDocs(ctx.fs.query(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'users'), ...constraints));
    if (snap.empty && !useAnonymousFilterQuery && !fallbackUnordered && !params.pageToken && scanned === 0) {
      fallbackUnordered = true;
      snap = await ctx.fs.getDocs(ctx.fs.query(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'users'), ctx.fs.limit(chunkSize)));
    }
    if (snap.empty) {
      reachedEnd = true;
      break;
    }

    scanned += snap.docs.length;
    cursorDoc = snap.docs[snap.docs.length - 1];
    lastId = cursorDoc.id;

    const metaList = await Promise.all(
      snap.docs.map(async (d: any) => {
        const [a, del] = await Promise.all([
          ctx.fs.getDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'userActivity', d.id)).catch(() => null),
          ctx.fs.getDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'deletionRequests', d.id)).catch(() => null),
        ]);
        return {
          act: a?.exists() ? a.data() : null,
          del: del?.exists() ? (del.data() as DeletionRequestRecord) : null,
        };
      })
    );

    for (let i = 0; i < snap.docs.length; i++) {
      const d = snap.docs[i];
      const row = buildAdminUserRowFromData({
        uid: d.id,
        uData: d.data() || {},
        usage: metaList[i].act,
        delReq: metaList[i].del,
        thresholds: ctx.thresholds,
        adminIdentifiers,
        nowMs,
      });
      if (searchLower) {
        const hay = `${row.name} ${row.email || ''} ${row.uid}`.toLowerCase();
        if (!hay.includes(searchLower)) continue;
      }
      if (params.status && params.status !== 'all') {
        if (params.status === 'inactive_any') {
          if (row.accountStatus !== 'inactive' && row.accountStatus !== 'long_term_inactive' && !row.isDeletionCandidate) {
            continue;
          }
        } else if (row.accountStatus !== params.status) {
          continue;
        }
      }
      if (params.usageFilter && params.usageFilter !== 'all') {
        if (params.usageFilter === 'engaged' && !row.hasSplitwiserUsage) continue;
        if (
          params.usageFilter === 'onboarded' &&
          !row.hasSplitwiserUsage &&
          !row.onboardingCompleted &&
          !row.hasCompletedProfile
        ) {
          continue;
        }
        if (params.usageFilter === 'zero_activity' && row.hasSplitwiserUsage) continue;
      }
      if (regFromMs || regToMs) {
        const rMs = row.registrationDate ? new Date(row.registrationDate).getTime() : null;
        if (!rMs) continue;
        if (regFromMs && rMs < regFromMs) continue;
        if (regToMs && rMs > regToMs) continue;
      }
      matched.push(row);
      if (matched.length >= safeLimit + 1) break;
    }

    if (snap.docs.length < chunkSize) {
      reachedEnd = true;
      break;
    }
  }

  const items = matched.slice(0, safeLimit);
  const hasMore = matched.length > safeLimit || (!reachedEnd && scanned >= 400);
  const nextPageToken = hasMore && items.length > 0 ? (matched.length > safeLimit ? items[items.length - 1].uid : lastId) : null;

  if (!nextPageToken && !params.pageToken && (useAnonymousFilterQuery || requestedSortField === 'lastActiveAt' || fallbackUnordered)) {
    const dir = sortDir === 'asc' ? 1 : -1;
    items.sort((a, b) => {
      const rawA = requestedSortField === 'lastActiveAt' ? a.lastAppActivityAt : a.registrationDate;
      const rawB = requestedSortField === 'lastActiveAt' ? b.lastAppActivityAt : b.registrationDate;
      const tA = rawA ? new Date(rawA).getTime() : null;
      const tB = rawB ? new Date(rawB).getTime() : null;
      if (tA === null && tB === null) return a.uid.localeCompare(b.uid);
      if (tA === null) return 1;
      if (tB === null) return -1;
      return (tA - tB) * dir;
    });
  }

  return { items, nextPageToken, hasMore: Boolean(nextPageToken), pageSize: safeLimit };
}

export async function runListInactiveUsers(
  ctx: AdminFirestoreContext,
  params: { thresholdDays?: number; filter?: string; limit?: number; pageToken?: string | null } = {}
): Promise<InactiveUsersResponse> {
  const thresholdDays = Math.max(1, Number(params.thresholdDays) || 90);
  const page = await runListUsers(ctx, {
    limit: Math.min(50, (Number(params.limit) || 25) * 2),
    pageToken: params.pageToken,
    sortBy: 'createdAt',
    sortDir: 'asc',
  });

  const filtered: AdminUserRow[] = [];
  for (const u of page.items) {
    if (u.isAdmin) continue;
    const eff = u.effectiveInactiveDays;
    const over = Boolean(!u.recentlyCreatedNotYetActive && eff !== null && eff >= thresholdDays);
    let ok = false;
    if (params.filter === 'never_used') ok = u.neverOpenedApp;
    else if (params.filter === '90d') ok = eff !== null && eff >= 90 && !u.recentlyCreatedNotYetActive;
    else if (params.filter === '180d') ok = eff !== null && eff >= 180 && !u.recentlyCreatedNotYetActive;
    else if (params.filter === '365d') ok = eff !== null && eff >= 365 && !u.recentlyCreatedNotYetActive;
    else if (params.filter === 'eligible') ok = over && u.groupsOwnedCount === 0 && !u.hasOutstandingBalance;
    else if (params.filter === 'financial_review') ok = over && (u.hasOutstandingBalance || u.sharedExpenseCount > 0);
    else ok = over || u.pendingDeletion || u.neverOpenedApp;

    if (!ok) continue;

    let eligibilitySummary: 'eligible' | 'requires_review' | 'requires_financial_review' = 'eligible';
    let blockedReason: string | null = null;
    if (u.groupsOwnedCount > 0) {
      eligibilitySummary = 'requires_review';
      blockedReason = 'Check sole ownership status before deletion';
    } else if (u.sharedExpenseCount > 0 || u.settlementCount > 0) {
      eligibilitySummary = 'requires_financial_review';
      blockedReason = 'Shared transactions preserved as "Deleted user"';
    }

    filtered.push({ ...u, eligibilitySummary, blockedReason });
  }

  return {
    items: filtered.slice(0, Number(params.limit) || 25),
    nextPageToken: page.nextPageToken,
    hasMore: page.hasMore,
    thresholdDays,
  };
}

export async function runAssessEligibility(
  ctx: AdminFirestoreContext,
  targetUid: string,
  writeReviewAudit = true
): Promise<DeletionEligibilityResult> {
  const userSnap = await ctx.fs.getDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'data', 'users', targetUid));
  if (!userSnap.exists()) {
    throw new Error(`User ${targetUid} does not exist in Firestore.`);
  }
  const uData = userSnap.data() || {};
  const email = uData['email'] || null;
  const isSelf = ctx.actor.uid === targetUid;
  const isTargetAdmin = await isProtectedAdminAccount(ctx, targetUid, email);

  const groupsSnap = await ctx.fs.getDocs(
    ctx.fs.query(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'groups'), ctx.fs.where('memberIds', 'array-contains', targetUid))
  );

  const ownedGroups: any[] = [];
  const soleOwnerGroups: any[] = [];
  const sharedGroupsToAnonymize: any[] = [];
  const personalGroupsToDelete: any[] = [];
  const otherMembersSet = new Set<string>();
  const outstandingBalances: any[] = [];
  let unsettledExpensesCount = 0;
  let settlementRecordsCount = 0;
  let historicalSharedReferencesCount = 0;

  for (const gDoc of groupsSnap.docs) {
    const g = gDoc.data() || {};
    if (g.isDeleted) continue;

    const memberIds: string[] = Array.isArray(g.memberIds) ? g.memberIds : [];
    const remaining = memberIds.filter((id) => id !== targetUid);
    const isPersonal = Boolean(g.isPersonal || g.type === 'personal' || g.icon === 'personal');

    const [mSnap, eSnap, sSnap, cSnap] = await Promise.all([
      ctx.fs.getDocs(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'groups', gDoc.id, 'members')),
      ctx.fs.getDocs(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'groups', gDoc.id, 'expenses')),
      ctx.fs.getDocs(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'groups', gDoc.id, 'settlements')),
      ctx.fs.getDocs(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'groups', gDoc.id, 'conversions')),
    ]);

    const members = mSnap.docs.map((m: any) => ({ userId: m.id, ...(m.data() || {}) }));
    const otherMembers = members.filter((m: any) => m.userId !== targetUid && !m.isDeletedUser);
    otherMembers.forEach((m: any) => otherMembersSet.add(m.userId));

    const isAdminOrCreator =
      g.createdBy === targetUid || members.some((m: any) => m.userId === targetUid && m.role === 'admin');
    const otherAdmins = otherMembers.filter((m: any) => m.role === 'admin');

    const exps = eSnap.docs.map((d: any) => d.data() || {}).filter((e: any) => !e.isDeleted);
    const stls = sSnap.docs.map((d: any) => d.data() || {}).filter((s: any) => !s.isDeleted);
    const convs = cSnap.docs.map((d: any) => d.data() || {}).filter((c: any) => !c.isDeleted);

    const refExp = exps.filter((e: any) => expenseReferencesUser(e, targetUid)).length;
    const refStl = stls.filter((s: any) => s.fromUserId === targetUid || s.toUserId === targetUid).length;
    settlementRecordsCount += refStl;

    const fallbackCurr = normCurrency(g.currency, 'INR');
    const minorByCurr = new Map<string, Map<string, number>>();
    const addDelta = (curr: string, uid: string, delta: number) => {
      if (!uid || delta === 0) return;
      const c = normCurrency(curr, fallbackCurr);
      if (!minorByCurr.has(c)) minorByCurr.set(c, new Map());
      const m = minorByCurr.get(c)!;
      m.set(uid, (m.get(uid) || 0) + delta);
    };

    for (const exp of exps) {
      const curr = normCurrency(exp.currency, fallbackCurr);
      const payerTags = Array.isArray(exp.tags) ? exp.tags.filter((t: any) => typeof t === 'string' && t.startsWith('payer:')) : [];
      if (payerTags.length > 0) {
        for (const p of parseExpensePayersList(exp)) addDelta(curr, p.userId, toMinor(p.amount, curr));
        for (const sp of exp.splits || []) addDelta(curr, sp.userId, -toMinor(sp.amount, curr));
      } else {
        const payerId = exp.paidBy || exp.createdBy;
        if (!payerId || payerId === '__MULTIPLE__') continue;
        for (const sp of exp.splits || []) {
          if (sp.userId === payerId) continue;
          const m = toMinor(sp.amount, curr);
          addDelta(curr, payerId, m);
          addDelta(curr, sp.userId, -m);
        }
      }
    }
    for (const stl of stls) {
      const curr = normCurrency(stl.currency, fallbackCurr);
      const m = toMinor(stl.amount, curr);
      addDelta(curr, stl.fromUserId, m);
      addDelta(curr, stl.toUserId, -m);
    }
    for (const conv of convs) {
      addDelta(conv.sourceCurrency, conv.createdBy, Math.round(Number(conv.sourceAmountMinor) || 0));
      addDelta(conv.targetCurrency, conv.createdBy, -Math.round(Number(conv.targetAmountMinor) || 0));
    }

    const groupBalances: { currency: string; balance: number }[] = [];
    for (const [curr, bMap] of minorByCurr.entries()) {
      const minor = bMap.get(targetUid) || 0;
      if (minor !== 0) {
        const bal = fromMinor(minor, curr);
        groupBalances.push({ currency: curr, balance: bal });
        outstandingBalances.push({
          groupId: gDoc.id,
          groupName: g.name || 'Unnamed Group',
          currency: curr,
          balance: bal,
        });
      }
    }
    if (groupBalances.length > 0) unsettledExpensesCount += refExp;

    if (isAdminOrCreator) {
      ownedGroups.push({
        groupId: gDoc.id,
        groupName: g.name || 'Unnamed Group',
        isPersonal,
        otherMembersCount: otherMembers.length,
      });
    }

    if (isPersonal || remaining.length === 0) {
      personalGroupsToDelete.push({
        groupId: gDoc.id,
        groupName: g.name || 'Personal / Solo Group',
        expensesCount: exps.length,
      });
    } else {
      historicalSharedReferencesCount += refExp + refStl;
      const isSoleOwner = isAdminOrCreator && otherMembers.length > 0 && otherAdmins.length === 0;
      if (isSoleOwner) {
        soleOwnerGroups.push({
          groupId: gDoc.id,
          groupName: g.name || 'Shared Group',
          transferCandidates: otherMembers.map((m: any) => ({
            userId: m.userId,
            userName: m.userName || 'Member',
            role: m.role || 'member',
          })),
        });
      }
      sharedGroupsToAnonymize.push({
        groupId: gDoc.id,
        groupName: g.name || 'Shared Group',
        otherMembersCount: otherMembers.length,
        expensesReferencingUser: refExp,
        settlementsReferencingUser: refStl,
        outstandingBalances: groupBalances,
        isSoleOwner,
      });
    }
  }

  const friendsSnap = await ctx.fs.getDocs(
    ctx.fs.query(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'friendships'), ctx.fs.where('memberUids', 'array-contains', targetUid))
  );
  const delReqSnap = await ctx.fs.getDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'deletionRequests', targetUid));
  const pendingRequest = delReqSnap.exists() ? (delReqSnap.data() as DeletionRequestRecord) : null;
  const hasPendingOperations = Boolean(
    pendingRequest && (pendingRequest.status === 'pending_deletion' || pendingRequest.status === 'in_progress')
  );

  const requiresOwnershipTransfer = soleOwnerGroups.length > 0;
  const hasOutstandingBalance = outstandingBalances.length > 0;
  const requiresFinancialPreservation = historicalSharedReferencesCount > 0;

  let eligibilityState: DeletionEligibilityResult['eligibilityState'] = 'eligible';
  const blockingReasons: string[] = [];

  if (isSelf || isTargetAdmin) {
    eligibilityState = 'admin_blocked';
    blockingReasons.push(isSelf ? 'Self-deletion is blocked.' : 'Administrator account is protected.');
  } else if (requiresOwnershipTransfer) {
    eligibilityState = 'requires_ownership_transfer';
    blockingReasons.push(`User is sole admin of ${soleOwnerGroups.length} shared group(s). Transfer ownership first.`);
  } else if (hasOutstandingBalance) {
    eligibilityState = 'has_outstanding_balance';
    blockingReasons.push(`User has unsettled balances in ${outstandingBalances.length} group currency bucket(s).`);
  } else if (requiresFinancialPreservation) {
    eligibilityState = 'requires_financial_review';
    blockingReasons.push(`Shared history (${historicalSharedReferencesCount} records) will be anonymized to "Deleted user".`);
  }

  if (writeReviewAudit) {
    await writeAuditEntry(
      ctx,
      'account_reviewed',
      targetUid,
      'Stage 1 eligibility check',
      `Eligibility: ${eligibilityState}`
    ).catch(() => {});
  }

  return {
    targetUid,
    targetEmail: email,
    targetName: uData['name'] || null,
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
      otherActiveMembersCount: otherMembersSet.size,
      outstandingBalancesCount: outstandingBalances.length,
      unsettledExpensesCount,
      settlementRecordsCount,
      historicalSharedReferencesCount,
      hasPendingOperations,
      recordsRequiringPreservationCount: sharedGroupsToAnonymize.length + friendsSnap.docs.length,
      isTargetAdmin,
    },
    ownedGroups,
    soleOwnerGroups,
    outstandingBalances,
    personalGroupsToDelete,
    sharedGroupsToAnonymize,
    directFriendshipsCount: friendsSnap.docs.length,
    hasPersonalData: true,
    pendingRequest,
    checkedAt: new Date(ctx.nowMs ?? Date.now()).toISOString(),
  };
}

export async function runGetUserDetail(ctx: AdminFirestoreContext, targetUid: string): Promise<AdminUserDetail> {
  const [uSnap, delSnap, eligibility, adminIdentifiers] = await Promise.all([
    ctx.fs.getDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'data', 'users', targetUid)),
    ctx.fs.getDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'deletionRequests', targetUid)),
    runAssessEligibility(ctx, targetUid, false),
    loadActiveAdminIdentifiers(ctx),
  ]);
  if (!uSnap.exists()) throw new Error(`User ${targetUid} not found in Firestore.`);

  const uData = uSnap.data() || {};
  const groupsSnap = await ctx.fs.getDocs(
    ctx.fs.query(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'groups'), ctx.fs.where('memberIds', 'array-contains', targetUid))
  );

  const groupRelationships: GroupRelationshipSummary[] = [];
  let personalExpensesCount = 0;
  let sharedExpensesCount = 0;
  let settlementsCount = 0;
  let groupsOwnedCount = 0;

  for (const gDoc of groupsSnap.docs) {
    const g = gDoc.data() || {};
    if (g.isDeleted) continue;
    const isPersonal = Boolean(g.isPersonal || g.type === 'personal' || g.icon === 'personal');
    const memberIds: string[] = Array.isArray(g.memberIds) ? g.memberIds : [];
    const remaining = memberIds.filter((id) => id !== targetUid);

    const [mSnap, eSnap, sSnap] = await Promise.all([
      ctx.fs.getDocs(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'groups', gDoc.id, 'members')),
      ctx.fs.getDocs(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'groups', gDoc.id, 'expenses')),
      ctx.fs.getDocs(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'groups', gDoc.id, 'settlements')),
    ]);

    const members = mSnap.docs.map((m: any) => ({
      userId: m.id,
      userName: m.data()?.userName || 'Member',
      role: m.data()?.role || 'member',
      isDeletedUser: Boolean(m.data()?.isDeletedUser),
    }));
    const isOwner = g.createdBy === targetUid || members.some((m: any) => m.userId === targetUid && m.role === 'admin');
    if (isOwner) groupsOwnedCount += 1;

    const refExp = eSnap.docs.map((d: any) => d.data() || {}).filter((e: any) => !e.isDeleted && expenseReferencesUser(e, targetUid));
    const refStl = sSnap.docs
      .map((d: any) => d.data() || {})
      .filter((s: any) => !s.isDeleted && (s.fromUserId === targetUid || s.toUserId === targetUid));

    for (const e of refExp) {
      if (isPersonal || e.isPersonal) personalExpensesCount += 1;
      else sharedExpensesCount += 1;
    }
    settlementsCount += refStl.length;

    const sharedMeta = eligibility.sharedGroupsToAnonymize.find((s) => s.groupId === gDoc.id);
    groupRelationships.push({
      groupId: gDoc.id,
      groupName: g.name || 'Unnamed Group',
      groupType: g.type || (isPersonal ? 'personal' : 'other'),
      currency: g.currency || 'INR',
      isPersonal,
      isArchived: Boolean(g.isArchived),
      isOwner,
      isSoleOwner: Boolean(sharedMeta?.isSoleOwner),
      cleanupActionOnDelete: isPersonal || remaining.length === 0 ? 'delete_group' : 'leave_group',
      membersCount: members.length,
      members,
      outstandingBalances: sharedMeta?.outstandingBalances || [],
      expensesReferencingUser: refExp.length,
      settlementsReferencingUser: refStl.length,
    });
  }

  const row = buildAdminUserRowFromData({
    uid: targetUid,
    uData,
    usage: {
      groupsCount: groupRelationships.length,
      groupsOwnedCount,
      friendsCount: eligibility.directFriendshipsCount,
      personalExpenseCount: personalExpensesCount,
      sharedExpenseCount: sharedExpensesCount,
      expenseCount: personalExpensesCount + sharedExpensesCount,
      settlementCount: settlementsCount,
      hasOutstandingBalance: eligibility.hasOutstandingBalance,
    },
    delReq: delSnap.exists() ? (delSnap.data() as DeletionRequestRecord) : null,
    thresholds: ctx.thresholds,
    adminIdentifiers,
    nowMs: ctx.nowMs,
  });

  return {
    account: {
      ...row,
      emailVerified: Boolean(uData['email']),
      language: uData['language'] || 'en',
      timezone: uData['timezone'] || null,
    },
    usage: {
      groupsCreated: groupsOwnedCount,
      groupsJoined: groupRelationships.length,
      personalExpensesCount,
      sharedExpensesCount,
      settlementsCount,
      directFriendshipsCount: eligibility.directFriendshipsCount,
      lastAppActivityAt: row.lastAppActivityAt,
      lastSignInAt: null,
      activityLabel: row.activityLabel,
    },
    groupRelationships,
    financialReferences: {
      outstandingBalances: eligibility.outstandingBalances,
      hasOutstandingBalance: eligibility.hasOutstandingBalance,
      historicalSharedReferencesCount: eligibility.checks.historicalSharedReferencesCount,
      settlementRecordsCount: settlementsCount,
      note: 'Historical financial amounts, currencies, and timestamps are preserved intact without exposing itemized bill descriptions.',
    },
    eligibility,
  };
}

export async function runTransferOwnership(
  ctx: AdminFirestoreContext,
  targetUid: string,
  payload: { groupId: string; newOwnerUid: string; reason: string }
) {
  await ctx.fs.setDoc(
    ctx.fs.doc(ctx.db, 'splitwiser', 'data', 'groups', payload.groupId, 'members', payload.newOwnerUid),
    { role: 'admin' },
    { merge: true }
  );
  await ctx.fs.setDoc(
    ctx.fs.doc(ctx.db, 'splitwiser', 'data', 'groups', payload.groupId, 'members', targetUid),
    { role: 'member' },
    { merge: true }
  );
  const gRef = ctx.fs.doc(ctx.db, 'splitwiser', 'data', 'groups', payload.groupId);
  const gSnap = await ctx.fs.getDoc(gRef);
  if (gSnap.exists() && gSnap.data()?.['createdBy'] === targetUid) {
    await ctx.fs.updateDoc(gRef, { createdBy: payload.newOwnerUid });
  }
  await writeAuditEntry(
    ctx,
    'ownership_transferred',
    targetUid,
    payload.reason,
    `Group ${payload.groupId} -> ${payload.newOwnerUid}`
  );
  return { groupId: payload.groupId, previousOwnerUid: targetUid, newOwnerUid: payload.newOwnerUid };
}

export async function runDisableUser(ctx: AdminFirestoreContext, targetUid: string, reason: string) {
  if (ctx.actor.uid === targetUid) throw new Error('Self-disable is blocked.');
  const uSnap = await ctx.fs.getDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'data', 'users', targetUid));
  const email = uSnap.exists() ? uSnap.data()?.['email'] || null : null;
  if (await isProtectedAdminAccount(ctx, targetUid, email)) {
    throw new Error('Cannot disable an administrator account.');
  }
  await ctx.fs.setDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'data', 'users', targetUid), { accountStatus: 'disabled' }, { merge: true });
  await ctx.fs.setDoc(
    ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'userActivity', targetUid),
    { disabled: true, updatedAt: ctx.fs.serverTimestamp() },
    { merge: true }
  );
  await writeAuditEntry(ctx, 'account_disabled', targetUid, reason, 'Marked disabled in Firestore');
  return { uid: targetUid, disabled: true };
}

export async function runEnableUser(ctx: AdminFirestoreContext, targetUid: string, reason: string) {
  await ctx.fs.setDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'data', 'users', targetUid), { accountStatus: 'active' }, { merge: true });
  await ctx.fs.setDoc(
    ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'userActivity', targetUid),
    { disabled: false, updatedAt: ctx.fs.serverTimestamp() },
    { merge: true }
  );
  await writeAuditEntry(ctx, 'account_enabled', targetUid, reason, 'Re-enabled in Firestore');
  return { uid: targetUid, disabled: false };
}

export async function runMarkForDeletion(
  ctx: AdminFirestoreContext,
  targetUid: string,
  reason: string,
  gracePeriodDays = 14
): Promise<DeletionRequestRecord> {
  const elig = await runAssessEligibility(ctx, targetUid, false);
  if (elig.isSelf || elig.isTargetAdmin) throw new Error('Cannot mark administrator account for deletion.');
  const graceEnds = new Date((ctx.nowMs ?? Date.now()) + gracePeriodDays * MS_PER_DAY).toISOString();
  const rec: DeletionRequestRecord = {
    requestId: targetUid,
    targetUid,
    targetEmail: elig.targetEmail,
    targetName: elig.targetName,
    status: 'pending_deletion',
    reason,
    requestedBy: ctx.actor.uid,
    requestedByEmail: ctx.actor.email || undefined,
    gracePeriodDays,
    gracePeriodEndsAt: graceEnds,
    eligibilityState: elig.eligibilityState,
  };
  await ctx.fs.setDoc(
    ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'deletionRequests', targetUid),
    { ...rec, requestedAt: ctx.fs.serverTimestamp() },
    { merge: true }
  );
  await ctx.fs.setDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'data', 'users', targetUid), { accountStatus: 'pending_deletion' }, { merge: true });
  await writeAuditEntry(ctx, 'marked_for_deletion', targetUid, reason, `Marked pending (${gracePeriodDays}d grace)`);
  return rec;
}

export async function runCancelDeletion(ctx: AdminFirestoreContext, targetUid: string, reason: string) {
  await ctx.fs.setDoc(
    ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'deletionRequests', targetUid),
    { status: 'cancelled', cancelledReason: reason, cancelledAt: ctx.fs.serverTimestamp() },
    { merge: true }
  );
  await ctx.fs.setDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'data', 'users', targetUid), { accountStatus: 'active' }, { merge: true });
  await writeAuditEntry(ctx, 'deletion_cancelled', targetUid, reason, 'Pending deletion cancelled');
  return { targetUid, status: 'cancelled' };
}

export async function runExecuteDeletion(
  ctx: AdminFirestoreContext,
  targetUid: string,
  payload: {
    operation: 'delete_auth_only' | 'anonymize_and_delete_auth' | 'delete_personal_and_auth';
    reason: string;
    confirmInput: string;
    manualFinancialOverride: boolean;
    idempotencyKey: string;
  }
) {
  const reqRef = ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'deletionRequests', targetUid);
  const existingReqSnap = await ctx.fs.getDoc(reqRef);
  if (existingReqSnap.exists()) {
    const existing = existingReqSnap.data() || {};
    if (existing['status'] === 'completed') {
      return {
        status: 'completed',
        idempotentReplay: true,
        targetUid,
        steps: (existing['steps'] as Record<string, boolean>) || {},
      };
    }
    if (existing['status'] === 'in_progress') {
      throw new Error('Deletion is already in progress for this user.');
    }
  }

  const elig = await runAssessEligibility(ctx, targetUid, false);
  if (elig.isSelf || elig.isTargetAdmin) throw new Error('Cannot delete administrator accounts.');
  if (elig.requiresOwnershipTransfer) throw new Error('Complete group ownership transfer before deletion.');
  if (elig.hasOutstandingBalance && !payload.manualFinancialOverride) {
    throw new Error('Confirm manual financial override due to non-zero outstanding balance.');
  }

  const cleanConfirm = payload.confirmInput.trim();
  const matchesEmail = Boolean(elig.targetEmail && cleanConfirm.toLowerCase() === elig.targetEmail.toLowerCase());
  if (!cleanConfirm || (cleanConfirm !== targetUid && !matchesEmail)) {
    throw new Error('Typed confirmation does not match target email or UID.');
  }

  if (payload.operation === 'delete_auth_only') {
    await runDisableUser(ctx, targetUid, payload.reason);
    const steps = {
      personalGroupsDeleted: false,
      sharedGroupsAnonymized: false,
      friendshipsHandled: false,
      personalDataRemoved: false,
      authDeleted: false,
    };
    await ctx.fs.setDoc(
      reqRef,
      { requestId: targetUid, targetUid, status: 'completed', operation: payload.operation, steps, completedAt: ctx.fs.serverTimestamp() },
      { merge: true }
    );
    return { status: 'completed', targetUid, steps };
  }

  const steps: Record<string, boolean> = {
    personalGroupsDeleted: false,
    sharedGroupsAnonymized: false,
    friendshipsHandled: false,
    personalDataRemoved: false,
    authDeleted: false,
  };

  await ctx.fs.setDoc(
    reqRef,
    { requestId: targetUid, targetUid, status: 'in_progress', operation: payload.operation, reason: payload.reason, steps },
    { merge: true }
  );

  try {
    const groupsSnap = await ctx.fs.getDocs(
      ctx.fs.query(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'groups'), ctx.fs.where('memberIds', 'array-contains', targetUid))
    );
    const subCols = ['expenses', 'settlements', 'members', 'budgets', 'conversions', 'activities', 'comments', 'member_preferences'];

    for (const gDoc of groupsSnap.docs) {
      const g = gDoc.data() || {};
      const memberIds: string[] = Array.isArray(g.memberIds) ? g.memberIds : [];
      const remaining = memberIds.filter((id) => id !== targetUid);
      const isPersonal = Boolean(g.isPersonal || g.type === 'personal' || g.icon === 'personal');

      if (isPersonal || remaining.length === 0) {
        for (const sub of subCols) {
          const subSnap = await ctx.fs.getDocs(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'groups', gDoc.id, sub));
          for (let i = 0; i < subSnap.docs.length; i += 400) {
            const batch = ctx.fs.writeBatch(ctx.db);
            subSnap.docs.slice(i, i + 400).forEach((d: any) => batch.delete(d.ref));
            await batch.commit();
          }
        }
        await ctx.fs.deleteDoc(gDoc.ref);
      } else {
        await ctx.fs.updateDoc(gDoc.ref, {
          memberIds: ctx.fs.arrayRemove(targetUid),
          ...(g.createdBy === targetUid && remaining[0] ? { createdBy: remaining[0] } : {}),
        });
        await ctx.fs.setDoc(
          ctx.fs.doc(ctx.db, 'splitwiser', 'data', 'groups', gDoc.id, 'members', targetUid),
          { userId: targetUid, userName: 'Deleted user', role: 'member', imageUrl: null, isDeletedUser: true, anonymizedAt: ctx.fs.serverTimestamp() },
          { merge: true }
        );
        const stlSnap = await ctx.fs.getDocs(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'groups', gDoc.id, 'settlements'));
        for (const sDoc of stlSnap.docs) {
          const s = sDoc.data() || {};
          const upd: any = {};
          if (s.fromUserId === targetUid && s.fromUserName !== 'Deleted user') upd.fromUserName = 'Deleted user';
          if (s.toUserId === targetUid && s.toUserName !== 'Deleted user') upd.toUserName = 'Deleted user';
          if (Object.keys(upd).length > 0) await ctx.fs.updateDoc(sDoc.ref, upd);
        }
      }
    }
    steps['personalGroupsDeleted'] = true;
    steps['sharedGroupsAnonymized'] = true;

    const fSnap = await ctx.fs.getDocs(
      ctx.fs.query(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'friendships'), ctx.fs.where('memberUids', 'array-contains', targetUid))
    );
    for (const fDoc of fSnap.docs) {
      const f = fDoc.data() || {};
      if (payload.operation === 'delete_personal_and_auth' && !elig.requiresFinancialPreservation) {
        await ctx.fs.deleteDoc(fDoc.ref);
      } else {
        const names = { ...(f.names || {}), [targetUid]: 'Deleted user' };
        const emails = { ...(f.emails || {}) };
        const photos = { ...(f.photos || {}) };
        delete emails[targetUid];
        delete photos[targetUid];
        await ctx.fs.updateDoc(fDoc.ref, { names, emails, photos });
      }
    }
    steps['friendshipsHandled'] = true;

    for (const userSub of ['notifications', 'notificationMeta', 'metadata']) {
      const subSnap = await ctx.fs.getDocs(ctx.fs.collection(ctx.db, 'splitwiser', 'data', 'users', targetUid, userSub));
      for (const d of subSnap.docs) await ctx.fs.deleteDoc(d.ref);
    }
    await ctx.fs.deleteDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'data', 'users', targetUid));
    steps['personalDataRemoved'] = true;

    await ctx.fs.setDoc(reqRef, { status: 'completed', steps, completedAt: ctx.fs.serverTimestamp() }, { merge: true });
    await writeAuditEntry(
      ctx,
      'personal_data_anonymized',
      targetUid,
      payload.reason,
      'Firestore cleanup complete; shared financial history preserved as "Deleted user"',
      'success',
      { mode: 'direct_firestore', steps }
    );
    return { status: 'completed', targetUid, steps };
  } catch (err: any) {
    await ctx.fs.setDoc(reqRef, { status: 'failed', steps, lastError: err?.message || 'Error' }, { merge: true });
    await writeAuditEntry(ctx, 'deletion_failed', targetUid, payload.reason, err?.message || 'Failed', 'failed', { steps }).catch(() => {});
    throw err;
  }
}

export async function runListDeletionRequests(
  runtime: AdminFirestoreRuntime,
  status = 'all'
): Promise<{ items: DeletionRequestRecord[] }> {
  const colRef = runtime.fs.collection(runtime.db, 'splitwiser', 'admin', 'deletionRequests');
  const q =
    status && status !== 'all'
      ? runtime.fs.query(colRef, runtime.fs.where('status', '==', status), runtime.fs.limit(50))
      : runtime.fs.query(colRef, runtime.fs.limit(50));
  const snap = await runtime.fs.getDocs(q);
  return {
    items: snap.docs.map((d: any) => ({ requestId: d.id, ...(d.data() || {}) })),
  };
}

export async function runListAuditLogs(
  runtime: AdminFirestoreRuntime,
  params: { limit?: number; pageToken?: string | null; actionType?: string | null; targetUid?: string | null } = {}
): Promise<{ items: AuditLogEntry[]; nextCursor: string | null; hasMore: boolean }> {
  const safeLimit = Math.min(Math.max(1, Number(params.limit) || 30), 100);
  const colRef = runtime.fs.collection(runtime.db, 'splitwiser', 'admin', 'auditLogs');
  const filterActionType = params.actionType && params.actionType !== 'all' ? String(params.actionType) : null;
  const filterTargetUid = params.targetUid ? String(params.targetUid).trim() : null;
  const hasFilter = Boolean(filterActionType || filterTargetUid);

  const chunkSize = hasFilter ? 100 : safeLimit + 1;
  const maxScanned = hasFilter ? 500 : safeLimit + 1;
  let cursorDoc: any = null;
  if (params.pageToken) {
    const cs = await runtime.fs.getDoc(runtime.fs.doc(runtime.db, 'splitwiser', 'admin', 'auditLogs', params.pageToken));
    if (cs.exists()) cursorDoc = cs;
  }

  const matched: { docId: string; entry: AuditLogEntry }[] = [];
  let scanned = 0;
  let lastDocId: string | null = null;
  let reachedEnd = false;

  while (matched.length < safeLimit + 1 && scanned < maxScanned) {
    const constraints: any[] = [runtime.fs.orderBy('timestamp', 'desc')];
    if (cursorDoc) constraints.push(runtime.fs.startAfter(cursorDoc));
    constraints.push(runtime.fs.limit(chunkSize));

    const snap = await runtime.fs.getDocs(runtime.fs.query(colRef, ...constraints));
    if (snap.empty) {
      reachedEnd = true;
      break;
    }

    scanned += snap.docs.length;
    cursorDoc = snap.docs[snap.docs.length - 1];
    lastDocId = cursorDoc.id;

    for (const d of snap.docs) {
      const data = d.data() || {};
      if (filterActionType && data.actionType !== filterActionType) continue;
      if (filterTargetUid && String(data.targetUid || '') !== filterTargetUid) continue;
      const ts = parseTs(data.timestamp);
      matched.push({
        docId: d.id,
        entry: {
          auditId: data.auditId || d.id,
          actionId: data.actionId || d.id,
          actorUid: data.actorUid || null,
          actorEmail: data.actorEmail || null,
          targetUid: data.targetUid || null,
          actionType: data.actionType || 'unknown',
          timestamp: ts ? ts.toISOString() : null,
          reason: data.reason || '',
          result: data.result || '',
          status: data.status || 'success',
          metadata: data.metadata || {},
        },
      });
      if (matched.length >= safeLimit + 1) break;
    }

    if (snap.docs.length < chunkSize) {
      reachedEnd = true;
      break;
    }
  }

  const items = matched.slice(0, safeLimit).map((m) => m.entry);
  const hasMore = matched.length > safeLimit || (!reachedEnd && scanned >= maxScanned);
  const nextCursor =
    hasMore && items.length > 0
      ? matched.length > safeLimit
        ? matched[safeLimit - 1].docId
        : lastDocId
      : null;

  return {
    items,
    nextCursor,
    hasMore: Boolean(nextCursor),
  };
}

export async function runPingFirestore(
  runtime: AdminFirestoreRuntime
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    await runtime.fs.getDocs(runtime.fs.query(runtime.fs.collection(runtime.db, 'splitwiser', 'data', 'users'), runtime.fs.limit(1)));
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const ms = Math.round(now - started);
    return { ok: true, latencyMs: ms, message: `Firestore connected (${ms} ms)` };
  } catch (err: any) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const ms = Math.round(now - started);
    return { ok: false, latencyMs: ms, message: err?.message || 'Firestore ping failed' };
  }
}

export async function runListAdminRegistry(runtime: AdminFirestoreRuntime): Promise<FirestoreAdminEntry[]> {
  const snap = await runtime.fs.getDocs(runtime.fs.collection(runtime.db, 'splitwiser', 'admin', 'admins'));
  return snap.docs
    .map((d: any) => ({
      id: d.id,
      email: (d.data()['email'] as string) || d.id,
      note: d.data()['note'] as string | undefined,
      active: d.data()['active'] !== false,
      addedAt: Number(d.data()['addedAt']) || 0,
      addedBy: d.data()['addedBy'] as string | undefined,
    }))
    .sort((a: FirestoreAdminEntry, b: FirestoreAdminEntry) => a.email.localeCompare(b.email));
}

export async function runAddAdminRegistry(ctx: AdminFirestoreContext, email: string, note: string): Promise<void> {
  const clean = email.trim().toLowerCase();
  if (!clean || !clean.includes('@')) throw new Error('Enter a valid email address.');
  await ctx.fs.setDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'admins', clean), {
    email: clean,
    role: 'admin',
    note: note.trim(),
    active: true,
    addedAt: Date.now(),
    addedBy: ctx.actor.email || ctx.actor.uid,
  });
}

export async function runRemoveAdminRegistry(ctx: AdminFirestoreContext, id: string): Promise<void> {
  const targetClean = id.trim().toLowerCase();
  if (ctx.actor.email && targetClean === ctx.actor.email.toLowerCase()) {
    throw new Error('Cannot remove your own active administrator entry.');
  }
  const allAdmins = await loadActiveAdminIdentifiers(ctx);
  if (allAdmins.size <= 1) {
    throw new Error('Cannot remove the last remaining administrator.');
  }
  await ctx.fs.deleteDoc(ctx.fs.doc(ctx.db, 'splitwiser', 'admin', 'admins', id));
}
