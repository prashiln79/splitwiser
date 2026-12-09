import { Injectable, inject } from '@angular/core';
import { AdminAuthService } from './admin-auth.service';
import { ADMIN_ALLOWED_EMAILS, DEFAULT_ACTIVITY_THRESHOLDS } from './admin.config';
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

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DASHBOARD_CACHE_TTL_MS = 10 * 60 * 1000;

export interface FirestoreAdminEntry {
  id: string;
  email: string;
  note?: string;
  active: boolean;
  addedAt: number;
  addedBy?: string;
}

function parseTs(value: any): Date | null {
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

@Injectable({ providedIn: 'root' })
export class AdminDirectFirestoreService {
  private readonly authService = inject(AdminAuthService);

  private getActor(): { uid: string; email: string | null } {
    const id = this.authService.adminIdentity();
    if (!id) throw new Error('Administrator sign-in is required.');
    return { uid: id.uid, email: id.email };
  }

  private async writeAudit(
    actionType: string,
    targetUid: string | null,
    reason: string,
    result: string,
    status = 'success',
    metadata: Record<string, unknown> = {}
  ): Promise<void> {
    const { uid, email } = this.getActor();
    const { db, fs } = await this.authService.getFirestoreRuntime();
    const auditId = `audit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await fs.setDoc(fs.doc(db, 'splitwiser', 'admin', 'auditLogs', auditId), {
      auditId,
      actionId: auditId,
      actorUid: uid,
      actorEmail: email,
      targetUid,
      actionType,
      timestamp: fs.serverTimestamp(),
      reason: String(reason || '').trim(),
      result: String(result || '').trim(),
      status,
      metadata,
    });
  }

  private resolveRange(range = '30d', start?: string | null, end?: string | null, nowMs = Date.now()) {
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

  private buildRowFromFirestore(
    uid: string,
    uData: Record<string, any>,
    usage: Record<string, any> | null,
    delReq: DeletionRequestRecord | null,
    nowMs = Date.now()
  ): AdminUserRow {
    const th = this.authService.thresholds() || DEFAULT_ACTIVITY_THRESHOLDS;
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
    const personalExpenseCount = Number(usage?.['personalExpenseCount'] ?? 0);
    const sharedExpenseCount = Number(usage?.['sharedExpenseCount'] ?? 0);
    const expenseCount = Number(usage?.['expenseCount'] ?? personalExpenseCount + sharedExpenseCount);
    const settlementCount = Number(usage?.['settlementCount'] ?? 0);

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
    const isAdmin =
      Boolean(email && ADMIN_ALLOWED_EMAILS.some((a) => a.toLowerCase() === String(email).toLowerCase()));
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
      lastSignInAt: null, // Not stored in client Firestore without Auth Admin SDK
      lastAppActivityAt: lastAppActivityAt ? lastAppActivityAt.toISOString() : null,
      activityDataUnavailable: !lastAppActivityAt,
      activityLabel: !lastAppActivityAt ? 'Activity data unavailable' : null,
      daysSinceCreation,
      daysSinceSignIn: null,
      daysSinceAppActivity,
      effectiveInactiveDays: effInactiveDays,
      neverSignedIn: false,
      neverOpenedApp: !lastAppActivityAt && groupsCount === 0 && expenseCount === 0 && !fallbackUpdateAt,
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
      personalExpenseCount,
      sharedExpenseCount,
      expenseCount,
      settlementCount,
      hasOutstandingBalance: Boolean(usage?.['hasOutstandingBalance']),
    };
  }

  async getDashboard(params: {
    range?: string;
    start?: string | null;
    end?: string | null;
    rebuild?: boolean;
  }): Promise<AdminDashboardStats> {
    const { db, fs } = await this.authService.getFirestoreRuntime();
    const nowMs = Date.now();

    if (!params.rebuild && !params.start && !params.end) {
      const cacheSnap = await fs.getDoc(fs.doc(db, 'splitwiser', 'admin', 'aggregates', 'dashboard'));
      if (cacheSnap.exists()) {
        const cached = cacheSnap.data() as any;
        const fresh =
          typeof cached?.cachedAtMs === 'number' && nowMs - cached.cachedAtMs <= DASHBOARD_CACHE_TTL_MS;
        if (fresh && cached?.range?.range === String(params.range || '30d')) {
          return { ...cached, servedFromCache: true };
        }
      }
    }

    return this.rebuildDashboard(params);
  }

  async rebuildDashboard(params: {
    range?: string;
    start?: string | null;
    end?: string | null;
    reason?: string;
  } = {}): Promise<AdminDashboardStats> {
    const { db, fs } = await this.authService.getFirestoreRuntime();
    const nowMs = Date.now();
    const th = this.authService.thresholds() || DEFAULT_ACTIVITY_THRESHOLDS;
    const rangeInfo = this.resolveRange(params.range, params.start, params.end, nowMs);

    const startToday = new Date(nowMs);
    startToday.setUTCHours(0, 0, 0, 0);
    const todayMs = startToday.getTime();
    const weekMs = nowMs - 7 * MS_PER_DAY;
    const monthMs = nowMs - 30 * MS_PER_DAY;

    const [usersSnap, groupsSnap, delSnap] = await Promise.all([
      fs.getDocs(fs.collection(db, 'splitwiser', 'data', 'users')),
      fs.getDocs(fs.collection(db, 'splitwiser', 'data', 'groups')),
      fs.getDocs(fs.collection(db, 'splitwiser', 'admin', 'deletionRequests')),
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
          personalExpenseCount: 0,
          sharedExpenseCount: 0,
          settlementCount: 0,
        });
      }
      return usageMap.get(uid);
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

    // Fetch group subcollections in small batches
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
            fs.getDocs(fs.collection(db, 'splitwiser', 'data', 'groups', gDoc.id, 'expenses')),
            fs.getDocs(fs.collection(db, 'splitwiser', 'data', 'groups', gDoc.id, 'settlements')),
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
    let usersWithNoGroups = 0;
    let usersWithNoExpenses = 0;
    let activeUserGroupsSum = 0;
    let activeUserExpensesSum = 0;

    const dailyMap = new Map<string, number>();
    const monthlyMap = new Map<string, number>();
    const activeTrendMap = new Map<string, number>();
    const cohortMap = new Map<string, { month: string; cohortSize: number; verifiedTelemetryCount: number; retained7dCount: number; retained30dCount: number }>();

    const actWrites: { uid: string; payload: any }[] = [];

    for (const uDoc of usersSnap.docs) {
      const uid = uDoc.id;
      const uData = uDoc.data() || {};
      const usage = ensureUsage(uid);
      usage.expenseCount = usage.personalExpenseCount + usage.sharedExpenseCount;

      const row = this.buildRowFromFirestore(uid, uData, usage, delMap.get(uid) || null, nowMs);
      totalRegisteredUsers += 1;
      if (row.accountType === 'guest') anonymousGuestAccounts += 1;
      else permanentRegisteredAccounts += 1;
      if (row.isDisabled) disabledAccounts += 1;
      if (row.isDeletionCandidate) deletionCandidates += 1;
      if (row.neverOpenedApp) neverOpenedAppCount += 1;
      if (row.recentlyCreatedNotYetActive) recentlyCreatedPendingActivityCount += 1;
      if (row.activityDataUnavailable) activityDataUnavailableCount += 1;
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
          cohortMap.set(mKey, { month: mKey, cohortSize: 0, verifiedTelemetryCount: 0, retained7dCount: 0, retained30dCount: 0 });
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
          personalExpenseCount: row.personalExpenseCount,
          sharedExpenseCount: row.sharedExpenseCount,
          expenseCount: row.expenseCount,
          settlementCount: row.settlementCount,
          updatedAt: fs.serverTimestamp(),
        },
      });
    }

    // Save per-user usage summary batches to Firestore
    for (let i = 0; i < actWrites.length; i += 400) {
      const batch = fs.writeBatch(db);
      for (const item of actWrites.slice(i, i + 400)) {
        batch.set(fs.doc(db, 'splitwiser', 'admin', 'userActivity', item.uid), item.payload, { merge: true });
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
            ? 'Calculated from verified lastActiveAt telemetry (Spark Direct Firestore mode).'
            : 'Insufficient lastActiveAt telemetry yet (Auth lastSignInTime requires Cloud Functions backend).',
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

    await fs.setDoc(
      fs.doc(db, 'splitwiser', 'admin', 'aggregates', 'dashboard'),
      { ...summary, cachedAtMs: nowMs },
      { merge: true }
    );

    if (params.reason) {
      await this.writeAudit('dashboard_rebuilt', null, params.reason, `Rebuilt stats across ${totalRegisteredUsers} users`);
    }

    return summary;
  }

  async listUsers(params: {
    limit?: number;
    pageToken?: string | null;
    search?: string;
    status?: string;
    accountType?: string;
    registeredFrom?: string | null;
    registeredTo?: string | null;
    sortBy?: 'createdAt' | 'lastActiveAt';
    sortDir?: 'asc' | 'desc';
  } = {}): Promise<PaginatedUsersResponse> {
    const { db, fs } = await this.authService.getFirestoreRuntime();
    const safeLimit = Math.min(Math.max(1, Number(params.limit) || 25), 50);
    const cleanSearch = String(params.search || '').trim();

    if (cleanSearch && !params.pageToken && !cleanSearch.includes(' ') && cleanSearch.length >= 16) {
      const directSnap = await fs.getDoc(fs.doc(db, 'splitwiser', 'data', 'users', cleanSearch));
      if (directSnap.exists()) {
        const [actSnap, delSnap] = await Promise.all([
          fs.getDoc(fs.doc(db, 'splitwiser', 'admin', 'userActivity', cleanSearch)),
          fs.getDoc(fs.doc(db, 'splitwiser', 'admin', 'deletionRequests', cleanSearch)),
        ]);
        const row = this.buildRowFromFirestore(
          cleanSearch,
          directSnap.data() || {},
          actSnap.exists() ? actSnap.data() : null,
          delSnap.exists() ? (delSnap.data() as DeletionRequestRecord) : null
        );
        return { items: [row], nextPageToken: null, hasMore: false, pageSize: safeLimit };
      }
    }

    const sortField = params.sortBy === 'lastActiveAt' ? 'lastActiveAt' : 'createdAt';
    const sortDir = params.sortDir === 'asc' ? 'asc' : 'desc';
    const hasFilter = Boolean(
      cleanSearch ||
        (params.status && params.status !== 'all') ||
        (params.accountType && params.accountType !== 'all') ||
        params.registeredFrom ||
        params.registeredTo
    );

    const chunkSize = hasFilter ? 100 : safeLimit + 1;
    let cursorDoc: any = null;
    if (params.pageToken) {
      const cs = await fs.getDoc(fs.doc(db, 'splitwiser', 'data', 'users', params.pageToken));
      if (cs.exists()) cursorDoc = cs;
    }

    const matched: AdminUserRow[] = [];
    let scanned = 0;
    let lastId: string | null = null;
    let reachedEnd = false;
    const regFromMs = params.registeredFrom ? new Date(params.registeredFrom).setUTCHours(0, 0, 0, 0) : null;
    const regToMs = params.registeredTo ? new Date(params.registeredTo).setUTCHours(23, 59, 59, 999) : null;
    const searchLower = cleanSearch.toLowerCase();

    while (matched.length < safeLimit + 1 && scanned < 400) {
      const constraints: any[] = [];
      if (params.accountType === 'guest') constraints.push(fs.where('isAnonymous', '==', true));
      else if (params.accountType === 'permanent') constraints.push(fs.where('isAnonymous', '==', false));
      constraints.push(fs.orderBy(sortField, sortDir));
      if (cursorDoc) constraints.push(fs.startAfter(cursorDoc));
      constraints.push(fs.limit(chunkSize));

      const snap = await fs.getDocs(fs.query(fs.collection(db, 'splitwiser', 'data', 'users'), ...constraints));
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
            fs.getDoc(fs.doc(db, 'splitwiser', 'admin', 'userActivity', d.id)).catch(() => null),
            fs.getDoc(fs.doc(db, 'splitwiser', 'admin', 'deletionRequests', d.id)).catch(() => null),
          ]);
          return {
            act: a?.exists() ? a.data() : null,
            del: del?.exists() ? (del.data() as DeletionRequestRecord) : null,
          };
        })
      );

      for (let i = 0; i < snap.docs.length; i++) {
        const d = snap.docs[i];
        const row = this.buildRowFromFirestore(d.id, d.data() || {}, metaList[i].act, metaList[i].del);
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

    return { items, nextPageToken, hasMore: Boolean(nextPageToken), pageSize: safeLimit };
  }

  async listInactiveUsers(params: {
    thresholdDays?: number;
    filter?: string;
    limit?: number;
    pageToken?: string | null;
  } = {}): Promise<InactiveUsersResponse> {
    const thresholdDays = Math.max(1, Number(params.thresholdDays) || 90);
    const page = await this.listUsers({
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

  async assessEligibility(targetUid: string): Promise<DeletionEligibilityResult> {
    const actor = this.getActor();
    const { db, fs } = await this.authService.getFirestoreRuntime();

    const userSnap = await fs.getDoc(fs.doc(db, 'splitwiser', 'data', 'users', targetUid));
    if (!userSnap.exists()) {
      throw new Error(`User ${targetUid} does not exist in Firestore.`);
    }
    const uData = userSnap.data() || {};
    const email = uData['email'] || null;
    const isSelf = actor.uid === targetUid;
    const isTargetAdmin = Boolean(
      email && ADMIN_ALLOWED_EMAILS.some((a) => a.toLowerCase() === String(email).toLowerCase())
    );

    const groupsSnap = await fs.getDocs(
      fs.query(fs.collection(db, 'splitwiser', 'data', 'groups'), fs.where('memberIds', 'array-contains', targetUid))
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
        fs.getDocs(fs.collection(db, 'splitwiser', 'data', 'groups', gDoc.id, 'members')),
        fs.getDocs(fs.collection(db, 'splitwiser', 'data', 'groups', gDoc.id, 'expenses')),
        fs.getDocs(fs.collection(db, 'splitwiser', 'data', 'groups', gDoc.id, 'settlements')),
        fs.getDocs(fs.collection(db, 'splitwiser', 'data', 'groups', gDoc.id, 'conversions')),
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

    const friendsSnap = await fs.getDocs(
      fs.query(fs.collection(db, 'splitwiser', 'data', 'friendships'), fs.where('memberUids', 'array-contains', targetUid))
    );
    const delReqSnap = await fs.getDoc(fs.doc(db, 'splitwiser', 'admin', 'deletionRequests', targetUid));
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

    await this.writeAudit(
      'account_reviewed',
      targetUid,
      'Stage 1 eligibility check',
      `Eligibility: ${eligibilityState}`
    ).catch(() => {});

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
      checkedAt: new Date().toISOString(),
    };
  }

  async getUserDetail(targetUid: string): Promise<AdminUserDetail> {
    const { db, fs } = await this.authService.getFirestoreRuntime();
    const [uSnap, delSnap, eligibility] = await Promise.all([
      fs.getDoc(fs.doc(db, 'splitwiser', 'data', 'users', targetUid)),
      fs.getDoc(fs.doc(db, 'splitwiser', 'admin', 'deletionRequests', targetUid)),
      this.assessEligibility(targetUid),
    ]);
    if (!uSnap.exists()) throw new Error(`User ${targetUid} not found in Firestore.`);

    const uData = uSnap.data() || {};
    const groupsSnap = await fs.getDocs(
      fs.query(fs.collection(db, 'splitwiser', 'data', 'groups'), fs.where('memberIds', 'array-contains', targetUid))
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
        fs.getDocs(fs.collection(db, 'splitwiser', 'data', 'groups', gDoc.id, 'members')),
        fs.getDocs(fs.collection(db, 'splitwiser', 'data', 'groups', gDoc.id, 'expenses')),
        fs.getDocs(fs.collection(db, 'splitwiser', 'data', 'groups', gDoc.id, 'settlements')),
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
      const refStl = sSnap.docs.map((d: any) => d.data() || {}).filter((s: any) => !s.isDeleted && (s.fromUserId === targetUid || s.toUserId === targetUid));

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

    const row = this.buildRowFromFirestore(
      targetUid,
      uData,
      {
        groupsCount: groupRelationships.length,
        groupsOwnedCount,
        personalExpenseCount: personalExpensesCount,
        sharedExpenseCount: sharedExpensesCount,
        expenseCount: personalExpensesCount + sharedExpensesCount,
        settlementCount: settlementsCount,
        hasOutstandingBalance: eligibility.hasOutstandingBalance,
      },
      delSnap.exists() ? (delSnap.data() as DeletionRequestRecord) : null
    );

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
        note: 'Direct Firestore mode preserves historical financial data intact without exposing itemized descriptions.',
      },
      eligibility,
    };
  }

  async transferOwnership(targetUid: string, payload: { groupId: string; newOwnerUid: string; reason: string }) {
    const { db, fs } = await this.authService.getFirestoreRuntime();
    await fs.setDoc(fs.doc(db, 'splitwiser', 'data', 'groups', payload.groupId, 'members', payload.newOwnerUid), { role: 'admin' }, { merge: true });
    await fs.setDoc(fs.doc(db, 'splitwiser', 'data', 'groups', payload.groupId, 'members', targetUid), { role: 'member' }, { merge: true });
    const gRef = fs.doc(db, 'splitwiser', 'data', 'groups', payload.groupId);
    const gSnap = await fs.getDoc(gRef);
    if (gSnap.exists() && gSnap.data()?.['createdBy'] === targetUid) {
      await fs.updateDoc(gRef, { createdBy: payload.newOwnerUid });
    }
    await this.writeAudit('ownership_transferred', targetUid, payload.reason, `Group ${payload.groupId} -> ${payload.newOwnerUid}`);
    return { groupId: payload.groupId, previousOwnerUid: targetUid, newOwnerUid: payload.newOwnerUid };
  }

  async disableUser(targetUid: string, reason: string) {
    const { uid } = this.getActor();
    if (uid === targetUid) throw new Error('Self-disable is blocked.');
    const { db, fs } = await this.authService.getFirestoreRuntime();
    await fs.setDoc(fs.doc(db, 'splitwiser', 'data', 'users', targetUid), { accountStatus: 'disabled' }, { merge: true });
    await fs.setDoc(fs.doc(db, 'splitwiser', 'admin', 'userActivity', targetUid), { disabled: true, updatedAt: fs.serverTimestamp() }, { merge: true });
    await this.writeAudit('account_disabled', targetUid, reason, 'Marked disabled in Firestore (deploy Cloud Functions to revoke Firebase Auth sessions)');
    return { uid: targetUid, disabled: true };
  }

  async enableUser(targetUid: string, reason: string) {
    const { db, fs } = await this.authService.getFirestoreRuntime();
    await fs.setDoc(fs.doc(db, 'splitwiser', 'data', 'users', targetUid), { accountStatus: 'active' }, { merge: true });
    await fs.setDoc(fs.doc(db, 'splitwiser', 'admin', 'userActivity', targetUid), { disabled: false, updatedAt: fs.serverTimestamp() }, { merge: true });
    await this.writeAudit('account_enabled', targetUid, reason, 'Re-enabled in Firestore');
    return { uid: targetUid, disabled: false };
  }

  async markForDeletion(targetUid: string, reason: string, gracePeriodDays = 14): Promise<DeletionRequestRecord> {
    const actor = this.getActor();
    const elig = await this.assessEligibility(targetUid);
    if (elig.isSelf || elig.isTargetAdmin) throw new Error('Cannot mark administrator account for deletion.');
    const { db, fs } = await this.authService.getFirestoreRuntime();
    const graceEnds = new Date(Date.now() + gracePeriodDays * MS_PER_DAY).toISOString();
    const rec: DeletionRequestRecord = {
      requestId: targetUid,
      targetUid,
      targetEmail: elig.targetEmail,
      targetName: elig.targetName,
      status: 'pending_deletion',
      reason,
      requestedBy: actor.uid,
      requestedByEmail: actor.email || undefined,
      gracePeriodDays,
      gracePeriodEndsAt: graceEnds,
      eligibilityState: elig.eligibilityState,
    };
    await fs.setDoc(fs.doc(db, 'splitwiser', 'admin', 'deletionRequests', targetUid), { ...rec, requestedAt: fs.serverTimestamp() }, { merge: true });
    await fs.setDoc(fs.doc(db, 'splitwiser', 'data', 'users', targetUid), { accountStatus: 'pending_deletion' }, { merge: true });
    await this.writeAudit('marked_for_deletion', targetUid, reason, `Marked pending (${gracePeriodDays}d grace)`);
    return rec;
  }

  async cancelDeletion(targetUid: string, reason: string) {
    const { db, fs } = await this.authService.getFirestoreRuntime();
    await fs.setDoc(
      fs.doc(db, 'splitwiser', 'admin', 'deletionRequests', targetUid),
      { status: 'cancelled', cancelledReason: reason, cancelledAt: fs.serverTimestamp() },
      { merge: true }
    );
    await fs.setDoc(fs.doc(db, 'splitwiser', 'data', 'users', targetUid), { accountStatus: 'active' }, { merge: true });
    await this.writeAudit('deletion_cancelled', targetUid, reason, 'Pending deletion cancelled');
    return { targetUid, status: 'cancelled' };
  }

  async executeDeletion(
    targetUid: string,
    payload: {
      operation: 'delete_auth_only' | 'anonymize_and_delete_auth' | 'delete_personal_and_auth';
      reason: string;
      confirmInput: string;
      manualFinancialOverride: boolean;
      idempotencyKey: string;
    }
  ) {
    const elig = await this.assessEligibility(targetUid);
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
      throw new Error('Deleting Firebase Auth login records requires deploying Cloud Functions (Blaze plan). Use "Anonymize & Clean Firestore Data" in Spark Direct mode.');
    }

    const { db, fs } = await this.authService.getFirestoreRuntime();
    const reqRef = fs.doc(db, 'splitwiser', 'admin', 'deletionRequests', targetUid);
    const steps: Record<string, boolean> = {
      personalGroupsDeleted: false,
      sharedGroupsAnonymized: false,
      friendshipsHandled: false,
      personalDataRemoved: false,
      authDeleted: false,
    };

    await fs.setDoc(reqRef, { requestId: targetUid, targetUid, status: 'in_progress', operation: payload.operation, reason: payload.reason, steps }, { merge: true });

    try {
      const groupsSnap = await fs.getDocs(
        fs.query(fs.collection(db, 'splitwiser', 'data', 'groups'), fs.where('memberIds', 'array-contains', targetUid))
      );
      const subCols = ['expenses', 'settlements', 'members', 'budgets', 'conversions', 'activities', 'comments', 'member_preferences'];

      for (const gDoc of groupsSnap.docs) {
        const g = gDoc.data() || {};
        const memberIds: string[] = Array.isArray(g.memberIds) ? g.memberIds : [];
        const remaining = memberIds.filter((id) => id !== targetUid);
        const isPersonal = Boolean(g.isPersonal || g.type === 'personal' || g.icon === 'personal');

        if (isPersonal || remaining.length === 0) {
          for (const sub of subCols) {
            const subSnap = await fs.getDocs(fs.collection(db, 'splitwiser', 'data', 'groups', gDoc.id, sub));
            for (let i = 0; i < subSnap.docs.length; i += 400) {
              const batch = fs.writeBatch(db);
              subSnap.docs.slice(i, i + 400).forEach((d: any) => batch.delete(d.ref));
              await batch.commit();
            }
          }
          await fs.deleteDoc(gDoc.ref);
        } else {
          await fs.updateDoc(gDoc.ref, {
            memberIds: fs.arrayRemove(targetUid),
            ...(g.createdBy === targetUid && remaining[0] ? { createdBy: remaining[0] } : {}),
          });
          await fs.setDoc(
            fs.doc(db, 'splitwiser', 'data', 'groups', gDoc.id, 'members', targetUid),
            { userId: targetUid, userName: 'Deleted user', role: 'member', imageUrl: null, isDeletedUser: true, anonymizedAt: fs.serverTimestamp() },
            { merge: true }
          );
          const stlSnap = await fs.getDocs(fs.collection(db, 'splitwiser', 'data', 'groups', gDoc.id, 'settlements'));
          for (const sDoc of stlSnap.docs) {
            const s = sDoc.data() || {};
            const upd: any = {};
            if (s.fromUserId === targetUid && s.fromUserName !== 'Deleted user') upd.fromUserName = 'Deleted user';
            if (s.toUserId === targetUid && s.toUserName !== 'Deleted user') upd.toUserName = 'Deleted user';
            if (Object.keys(upd).length > 0) await fs.updateDoc(sDoc.ref, upd);
          }
        }
      }
      steps['personalGroupsDeleted'] = true;
      steps['sharedGroupsAnonymized'] = true;

      const fSnap = await fs.getDocs(
        fs.query(fs.collection(db, 'splitwiser', 'data', 'friendships'), fs.where('memberUids', 'array-contains', targetUid))
      );
      for (const fDoc of fSnap.docs) {
        const f = fDoc.data() || {};
        if (payload.operation === 'delete_personal_and_auth' && !elig.requiresFinancialPreservation) {
          await fs.deleteDoc(fDoc.ref);
        } else {
          const names = { ...(f.names || {}), [targetUid]: 'Deleted user' };
          const emails = { ...(f.emails || {}) };
          const photos = { ...(f.photos || {}) };
          delete emails[targetUid];
          delete photos[targetUid];
          await fs.updateDoc(fDoc.ref, { names, emails, photos });
        }
      }
      steps['friendshipsHandled'] = true;

      for (const userSub of ['notifications', 'notificationMeta', 'metadata']) {
        const subSnap = await fs.getDocs(fs.collection(db, 'splitwiser', 'data', 'users', targetUid, userSub));
        for (const d of subSnap.docs) await fs.deleteDoc(d.ref);
      }
      await fs.deleteDoc(fs.doc(db, 'splitwiser', 'data', 'users', targetUid));
      steps['personalDataRemoved'] = true;

      await fs.setDoc(reqRef, { status: 'completed', steps, completedAt: fs.serverTimestamp() }, { merge: true });
      await this.writeAudit(
        'personal_data_anonymized',
        targetUid,
        payload.reason,
        'Firestore cleanup complete; shared financial history preserved as "Deleted user" (Auth login deletion requires Cloud Functions)',
        'success',
        { mode: 'direct_firestore', steps }
      );
      return { status: 'completed', targetUid, steps };
    } catch (err: any) {
      await fs.setDoc(reqRef, { status: 'failed', steps, lastError: err?.message || 'Error' }, { merge: true });
      await this.writeAudit('deletion_failed', targetUid, payload.reason, err?.message || 'Failed', 'failed', { steps }).catch(() => {});
      throw err;
    }
  }

  async listDeletionRequests(status = 'all'): Promise<{ items: DeletionRequestRecord[] }> {
    const { db, fs } = await this.authService.getFirestoreRuntime();
    const colRef = fs.collection(db, 'splitwiser', 'admin', 'deletionRequests');
    const q = status && status !== 'all' ? fs.query(colRef, fs.where('status', '==', status), fs.limit(50)) : fs.query(colRef, fs.limit(50));
    const snap = await fs.getDocs(q);
    return {
      items: snap.docs.map((d: any) => ({ requestId: d.id, ...(d.data() || {}) })),
    };
  }

  async listAuditLogs(params: {
    limit?: number;
    pageToken?: string | null;
    actionType?: string | null;
    targetUid?: string | null;
  } = {}): Promise<{ items: AuditLogEntry[]; nextCursor: string | null; hasMore: boolean }> {
    const { db, fs } = await this.authService.getFirestoreRuntime();
    const safeLimit = Math.min(Math.max(1, Number(params.limit) || 30), 100);
    const colRef = fs.collection(db, 'splitwiser', 'admin', 'auditLogs');
    const constraints: any[] = [];
    if (params.actionType && params.actionType !== 'all') {
      constraints.push(fs.where('actionType', '==', params.actionType));
    }
    if (params.targetUid) {
      constraints.push(fs.where('targetUid', '==', params.targetUid));
    }
    constraints.push(fs.orderBy('timestamp', 'desc'));
    if (params.pageToken) {
      const cs = await fs.getDoc(fs.doc(db, 'splitwiser', 'admin', 'auditLogs', params.pageToken));
      if (cs.exists()) constraints.push(fs.startAfter(cs));
    }
    constraints.push(fs.limit(safeLimit + 1));

    const snap = await fs.getDocs(fs.query(colRef, ...constraints));
    const hasMore = snap.docs.length > safeLimit;
    const docs = hasMore ? snap.docs.slice(0, safeLimit) : snap.docs;
    const items: AuditLogEntry[] = docs.map((d: any) => {
      const data = d.data() || {};
      const ts = parseTs(data.timestamp);
      return {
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
      };
    });

    return {
      items,
      nextCursor: hasMore && docs.length > 0 ? docs[docs.length - 1].id : null,
      hasMore,
    };
  }

  // ─── Admin Registry & Firestore Ping (matching Goa-SolarTrack) ─────────────

  async pingFirestore(): Promise<{ ok: boolean; latencyMs: number; message: string }> {
    const started = performance.now();
    try {
      const { db, fs } = await this.authService.getFirestoreRuntime();
      await fs.getDocs(fs.query(fs.collection(db, 'splitwiser', 'data', 'users'), fs.limit(1)));
      const ms = Math.round(performance.now() - started);
      return { ok: true, latencyMs: ms, message: `Firestore connected (${ms} ms)` };
    } catch (err: any) {
      const ms = Math.round(performance.now() - started);
      return { ok: false, latencyMs: ms, message: err?.message || 'Firestore ping failed' };
    }
  }

  async listAdminRegistry(): Promise<FirestoreAdminEntry[]> {
    const { db, fs } = await this.authService.getFirestoreRuntime();
    const snap = await fs.getDocs(fs.collection(db, 'splitwiser', 'admin', 'admins'));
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

  async addAdminRegistry(email: string, note: string): Promise<void> {
    const clean = email.trim().toLowerCase();
    if (!clean || !clean.includes('@')) throw new Error('Enter a valid email address.');
    const actor = this.getActor();
    const { db, fs } = await this.authService.getFirestoreRuntime();
    await fs.setDoc(fs.doc(db, 'splitwiser', 'admin', 'admins', clean), {
      email: clean,
      role: 'admin',
      note: note.trim(),
      active: true,
      addedAt: Date.now(),
      addedBy: actor.email || actor.uid,
    });
  }

  async removeAdminRegistry(id: string): Promise<void> {
    const { db, fs } = await this.authService.getFirestoreRuntime();
    await fs.deleteDoc(fs.doc(db, 'splitwiser', 'admin', 'admins', id));
  }
}
