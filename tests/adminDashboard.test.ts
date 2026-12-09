/**
 * Spark Direct Firestore Admin Test Suite
 * Tests the actual Angular/web Spark admin engine (`admin-firestore-engine.ts`),
 * mobile 24-hour activity throttle (`activityTracker.ts`), and canonical financial balance
 * preservation (`balanceCalculator.ts`) with ZERO Cloud Functions dependencies.
 */

import assert from 'node:assert';
import { computeNetBalancesByCurrency } from '../src/utils/balanceCalculator';
import type { Expense, GroupMember, Settlement } from '../src/types';
import { ACTIVITY_UPDATE_THROTTLE_MS, shouldRecordActivityUpdate } from '../src/utils/activityTracker';
import { DEFAULT_ACTIVITY_THRESHOLDS } from '../website/src/app/admin/admin.config';
import {
  type AdminFirestoreContext,
  runAddAdminRegistry,
  runAssessEligibility,
  runCancelDeletion,
  runDisableUser,
  runEnableUser,
  runExecuteDeletion,
  runGetDashboard,
  runGetUserDetail,
  runListAuditLogs,
  runListInactiveUsers,
  runListUsers,
  runMarkForDeletion,
  runRemoveAdminRegistry,
  runTransferOwnership,
} from '../website/src/app/admin/admin-firestore-engine';

// ─── Modular Firestore Web SDK In-Memory Simulator ────────────────────────────

class SimDocRef {
  constructor(readonly path: string, readonly id: string) {}
}

class SimColRef {
  constructor(readonly path: string) {}
}

class SimDocSnap {
  constructor(
    readonly id: string,
    readonly ref: SimDocRef,
    private readonly payload: Record<string, any> | undefined
  ) {}
  exists(): boolean {
    return this.payload !== undefined;
  }
  data(): Record<string, any> | undefined {
    return this.payload ? { ...this.payload } : undefined;
  }
}

function createSimFirestore() {
  const store = new Map<string, Record<string, any>>();
  let serverTick = 1700000000000;

  const normalizeValue = (val: any, existingVal?: any): any => {
    if (val && typeof val === 'object' && val.__type === 'serverTimestamp') {
      serverTick += 1;
      return new Date(serverTick);
    }
    if (val && typeof val === 'object' && val.__type === 'arrayRemove') {
      const base = Array.isArray(existingVal) ? [...existingVal] : [];
      return base.filter((x) => x !== val.value);
    }
    if (Array.isArray(val)) return val.map((v) => normalizeValue(v));
    if (val instanceof Date) return new Date(val.getTime());
    if (val && typeof val === 'object') {
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(val)) {
        out[k] = normalizeValue(v, existingVal?.[k]);
      }
      return out;
    }
    return val;
  };

  const toComparable = (v: any): any => {
    if (v instanceof Date) return v.getTime();
    if (v && typeof v === 'object' && typeof v.toDate === 'function') return v.toDate().getTime();
    return v ?? null;
  };

  const fs = {
    collection: (_db: any, ...segments: string[]) => new SimColRef(segments.join('/')),
    doc: (_db: any, ...segments: string[]) => {
      const path = segments.join('/');
      const parts = path.split('/');
      return new SimDocRef(path, parts[parts.length - 1]);
    },
    where: (field: string, op: '==' | 'array-contains', value: any) => ({
      kind: 'where',
      field,
      op,
      value,
    }),
    orderBy: (field: string, dir: 'asc' | 'desc' = 'asc') => ({ kind: 'orderBy', field, dir }),
    limit: (n: number) => ({ kind: 'limit', n }),
    startAfter: (snap: SimDocSnap) => ({ kind: 'startAfter', snap }),
    serverTimestamp: () => ({ __type: 'serverTimestamp' }),
    arrayRemove: (value: any) => ({ __type: 'arrayRemove', value }),
    query: (col: SimColRef, ...constraints: any[]) => ({ col, constraints }),

    async getDoc(ref: SimDocRef): Promise<SimDocSnap> {
      return new SimDocSnap(ref.id, ref, store.get(ref.path));
    },

    async getDocs(target: SimColRef | { col: SimColRef; constraints: any[] }) {
      const col = target instanceof SimColRef ? target : target.col;
      const constraints = target instanceof SimColRef ? [] : target.constraints;

      const filters = constraints.filter((c) => c?.kind === 'where');
      const orders = constraints.filter((c) => c?.kind === 'orderBy');
      const limitClause = constraints.find((c) => c?.kind === 'limit');
      const afterClause = constraints.find((c) => c?.kind === 'startAfter');

      // Strictly forbid multi-field / cross-field composite index queries so Basic/Spark plan never hits index errors
      const distinctFields = new Set<string>();
      for (const f of filters) distinctFields.add(f.field);
      for (const o of orders) {
        if (o.field !== '__name__') distinctFields.add(o.field);
      }
      if (
        filters.length > 1 ||
        (filters.length >= 1 && orders.some((o) => o.field !== '__name__' && o.field !== filters[0].field)) ||
        distinctFields.size > 1
      ) {
        throw new Error(
          `The query requires an index: col=${col.path} filters=${JSON.stringify(filters)} orders=${JSON.stringify(orders)}`
        );
      }

      const prefix = `${col.path}/`;
      let docs: SimDocSnap[] = [];
      for (const [p, data] of store.entries()) {
        if (!p.startsWith(prefix)) continue;
        const rest = p.slice(prefix.length);
        if (rest.includes('/')) continue;
        docs.push(new SimDocSnap(rest, new SimDocRef(p, rest), data));
      }

      for (const f of filters) {
        docs = docs.filter((d) => {
          const val = d.data()?.[f.field];
          if (f.op === '==') return val === f.value;
          if (f.op === 'array-contains') return Array.isArray(val) && val.includes(f.value);
          return true;
        });
      }

      for (const o of orders) {
        if (o.field !== '__name__') {
          docs = docs.filter((d) => d.data()?.[o.field] !== undefined && d.data()?.[o.field] !== null);
        }
      }

      docs.sort((a, b) => {
        for (const o of orders) {
          const va = o.field === '__name__' ? a.id : toComparable(a.data()?.[o.field]);
          const vb = o.field === '__name__' ? b.id : toComparable(b.data()?.[o.field]);
          if (va === vb) continue;
          const cmp = va < vb ? -1 : 1;
          return o.dir === 'asc' ? cmp : -cmp;
        }
        return a.id.localeCompare(b.id);
      });

      if (afterClause?.snap) {
        const idx = docs.findIndex((d) => d.id === afterClause.snap.id);
        if (idx >= 0) docs = docs.slice(idx + 1);
      }

      if (limitClause) {
        docs = docs.slice(0, limitClause.n);
      }

      return { docs, empty: docs.length === 0, size: docs.length };
    },

    async setDoc(ref: SimDocRef, data: Record<string, any>, opts?: { merge?: boolean }) {
      const existing = store.get(ref.path) || {};
      const next = normalizeValue(data, existing);
      store.set(ref.path, opts?.merge ? { ...existing, ...next } : next);
    },

    async updateDoc(ref: SimDocRef, data: Record<string, any>) {
      const existing = store.get(ref.path);
      if (!existing) throw new Error(`Missing document: ${ref.path}`);
      const next = normalizeValue(data, existing);
      store.set(ref.path, { ...existing, ...next });
    },

    async deleteDoc(ref: SimDocRef) {
      store.delete(ref.path);
    },

    writeBatch: (_db: any) => {
      const ops: (() => Promise<void>)[] = [];
      return {
        set: (ref: SimDocRef, data: Record<string, any>, opts?: { merge?: boolean }) =>
          ops.push(() => fs.setDoc(ref, data, opts)),
        delete: (ref: SimDocRef) => ops.push(() => fs.deleteDoc(ref)),
        commit: async () => {
          for (const op of ops) await op();
        },
      };
    },
  };

  return { db: {}, fs, store };
}

async function seedSparkEnvironment() {
  const sim = createSimFirestore();
  const now = Date.now();
  const daysAgo = (n: number) => new Date(now - n * 24 * 60 * 60 * 1000);

  const ctx: AdminFirestoreContext = {
    db: sim.db,
    fs: sim.fs,
    actor: { uid: 'admin_1', email: 'prashiln79@gmail.com' },
    thresholds: { ...DEFAULT_ACTIVITY_THRESHOLDS },
    nowMs: now,
  };

  // Owner admin user doc
  await sim.fs.setDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'users', 'admin_1'), {
    uid: 'admin_1',
    name: 'Prashil Owner',
    email: 'prashiln79@gmail.com',
    isAnonymous: false,
    authProvider: 'google',
    createdAt: daysAgo(240),
    lastActiveAt: daysAgo(1),
  });

  // Active permanent user
  await sim.fs.setDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'users', 'u_active'), {
    uid: 'u_active',
    name: 'Arjun',
    email: 'arjun@example.com',
    isAnonymous: false,
    authProvider: 'google',
    createdAt: daysAgo(60),
    lastActiveAt: daysAgo(2),
  });

  // Newly created user with no lastActiveAt yet (within 14d grace period -> recently_created, NOT candidate)
  await sim.fs.setDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'users', 'u_new'), {
    uid: 'u_new',
    name: 'Neha',
    email: 'neha@example.com',
    isAnonymous: false,
    authProvider: 'password',
    createdAt: daysAgo(3),
  });

  // Inactive permanent user 120d
  await sim.fs.setDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'users', 'u_inactive_120'), {
    uid: 'u_inactive_120',
    name: 'Karan Inactive',
    email: 'karan@example.com',
    isAnonymous: false,
    authProvider: 'password',
    createdAt: daysAgo(200),
    lastActiveAt: daysAgo(120),
  });

  // Long-term inactive solo guest > 180d with personal expense
  await sim.fs.setDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'users', 'u_guest_idle'), {
    uid: 'u_guest_idle',
    name: 'Guest Explorer',
    email: null,
    isAnonymous: true,
    authProvider: 'anonymous',
    createdAt: daysAgo(210),
    lastActiveAt: daysAgo(200),
  });
  await sim.fs.setDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'groups', 'grp_guest_personal'), {
    id: 'grp_guest_personal',
    name: 'Personal Expenses',
    type: 'personal',
    isPersonal: true,
    createdBy: 'u_guest_idle',
    memberIds: ['u_guest_idle'],
    currency: 'INR',
    createdAt: daysAgo(210),
  });
  await sim.fs.setDoc(
    sim.fs.doc(sim.db, 'splitwiser', 'data', 'groups', 'grp_guest_personal', 'expenses', 'exp_personal_1'),
    {
      id: 'exp_personal_1',
      groupId: 'grp_guest_personal',
      createdBy: 'u_guest_idle',
      paidBy: 'u_guest_idle',
      isPersonal: true,
      description: 'Chai',
      amount: 50,
      currency: 'INR',
      splits: [{ userId: 'u_guest_idle', amount: 50, type: 'equal' }],
      tags: [],
      createdAt: daysAgo(200),
    }
  );

  // Inactive shared-group sole owner WITH outstanding balance (u_owner_shared)
  await sim.fs.setDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'users', 'u_owner_shared'), {
    uid: 'u_owner_shared',
    name: 'Rohan',
    email: 'rohan@example.com',
    isAnonymous: false,
    authProvider: 'google',
    createdAt: daysAgo(140),
    lastActiveAt: daysAgo(120),
  });
  await sim.fs.setDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'groups', 'grp_goa'), {
    id: 'grp_goa',
    name: 'Goa Shared Villa',
    type: 'trip',
    isPersonal: false,
    createdBy: 'u_owner_shared',
    memberIds: ['u_owner_shared', 'u_active', 'u_new'],
    currency: 'INR',
    createdAt: daysAgo(130),
  });
  await sim.fs.setDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'groups', 'grp_goa', 'members', 'u_owner_shared'), {
    userId: 'u_owner_shared',
    userName: 'Rohan',
    role: 'admin',
  });
  await sim.fs.setDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'groups', 'grp_goa', 'members', 'u_active'), {
    userId: 'u_active',
    userName: 'Arjun',
    role: 'member',
  });
  await sim.fs.setDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'groups', 'grp_goa', 'members', 'u_new'), {
    userId: 'u_new',
    userName: 'Neha',
    role: 'member',
  });
  await sim.fs.setDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'groups', 'grp_goa', 'expenses', 'exp_villa'), {
    id: 'exp_villa',
    groupId: 'grp_goa',
    createdBy: 'u_active',
    paidBy: 'u_active',
    description: 'Villa Booking',
    amount: 3000,
    currency: 'INR',
    splits: [
      { userId: 'u_owner_shared', amount: 1000, type: 'equal' },
      { userId: 'u_active', amount: 1000, type: 'equal' },
      { userId: 'u_new', amount: 1000, type: 'equal' },
    ],
    tags: [],
    createdAt: daysAgo(125),
  });
  await sim.fs.setDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'groups', 'grp_goa', 'settlements', 'stl_1'), {
    id: 'stl_1',
    groupId: 'grp_goa',
    fromUserId: 'u_owner_shared',
    toUserId: 'u_active',
    fromUserName: 'Rohan',
    toUserName: 'Arjun',
    amount: 400,
    currency: 'INR',
    status: 'completed',
    createdAt: daysAgo(121),
  });
  await sim.fs.setDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'friendships', 'friend_rohan_arjun'), {
    id: 'friend_rohan_arjun',
    memberUids: ['u_owner_shared', 'u_active'],
    names: { u_owner_shared: 'Rohan', u_active: 'Arjun' },
    emails: { u_owner_shared: 'rohan@example.com', u_active: 'arjun@example.com' },
  });

  return { sim, ctx, daysAgo };
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`✅ [PASS] ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`❌ [FAIL] ${name}`);
    console.error(err);
  }
}

async function main() {
  const { sim, ctx } = await seedSparkEnvironment();

  await test('1. Dashboard statistics accuracy + personal vs shared metrics + active/inactive/guest counts', async () => {
    const dash = await runGetDashboard(ctx, { range: '30d', rebuild: true });
    assert.strictEqual(dash.userStatistics.totalRegisteredUsers, 6);
    assert.strictEqual(dash.userStatistics.anonymousGuestAccounts, 1);
    assert.strictEqual(dash.userStatistics.permanentRegisteredAccounts, 5);
    assert.strictEqual(dash.userStatistics.activeLast7Days, 2); // admin_1 + u_active
    assert.strictEqual(dash.userStatistics.recentlyCreatedPendingActivityCount, 1); // u_new
    assert.strictEqual(dash.userStatistics.inactive90Days, 3); // u_inactive_120, u_guest_idle, u_owner_shared
    assert.strictEqual(dash.userStatistics.splitwiserEngagedUsers, 4); // u_guest_idle, u_owner_shared, u_active, u_new
    assert.strictEqual(dash.userStatistics.splitwiserZeroActivityUsers, 2); // admin_1, u_inactive_120
    assert.strictEqual(dash.productUsage.lifetime.totalGroupsCreated, 2);
    assert.strictEqual(dash.productUsage.lifetime.totalPersonalExpenses, 1);
    assert.strictEqual(dash.productUsage.lifetime.totalSharedExpenses, 1);
    assert.strictEqual(dash.productUsage.lifetime.totalSettlements, 1);

    // Served from Firestore aggregates cache on immediate repeat read
    const cachedDash = await runGetDashboard(ctx, { range: '30d' });
    assert.strictEqual(cachedDash.servedFromCache, true);
  });

  await test('2. Mobile app 24-hour activity throttle prevents redundant Firestore writes', () => {
    const nowMs = Date.now();
    assert.strictEqual(shouldRecordActivityUpdate({ uid: 'u1', lastRecordedAtMs: 0, nowMs }), true);
    assert.strictEqual(
      shouldRecordActivityUpdate({ uid: 'u1', lastRecordedAtMs: nowMs - 10 * 60 * 1000, nowMs }),
      false
    );
    assert.strictEqual(
      shouldRecordActivityUpdate({ uid: 'u1', lastRecordedAtMs: nowMs - ACTIVITY_UPDATE_THROTTLE_MS - 1000, nowMs }),
      true
    );
  });

  await test('3. Single-index queries (no composite index) + search + guest/lastActiveAt + 1,000/10,000 user pagination', async () => {
    const uidSearch = await runListUsers(ctx, { search: 'u_owner_shared' });
    assert.strictEqual(uidSearch.items.length, 1);
    assert.strictEqual(uidSearch.items[0].email, 'rohan@example.com');

    const guestFilter = await runListUsers(ctx, {
      accountType: 'guest',
      sortBy: 'createdAt',
      sortDir: 'desc',
    });
    assert.strictEqual(guestFilter.items.length, 1);
    assert.strictEqual(guestFilter.items[0].uid, 'u_guest_idle');

    const lastActiveSort = await runListUsers(ctx, {
      accountType: 'all',
      sortBy: 'lastActiveAt',
      sortDir: 'desc',
    });
    assert.ok(lastActiveSort.items.length >= 6);
    assert.strictEqual(lastActiveSort.items[0].uid, 'admin_1');

    const inactive = await runListInactiveUsers(ctx, { thresholdDays: 90, filter: 'all' });
    assert.ok(inactive.items.some((u) => u.uid === 'u_guest_idle'));
    assert.ok(inactive.items.some((u) => u.uid === 'u_owner_shared'));
    assert.ok(!inactive.items.some((u) => u.uid === 'admin_1'));

    const engagedOnly = await runListUsers(ctx, { usageFilter: 'engaged' });
    assert.strictEqual(engagedOnly.items.length, 4);
    assert.ok(engagedOnly.items.every((u) => u.hasSplitwiserUsage === true));

    const zeroActivityOnly = await runListUsers(ctx, { usageFilter: 'zero_activity' });
    assert.strictEqual(zeroActivityOnly.items.length, 2);
    assert.ok(zeroActivityOnly.items.every((u) => u.hasSplitwiserUsage === false));

    // Scale pagination test across 1,000 and 10,000 users without full client downloads on listUsers
    for (const targetCount of [1000, 10000]) {
      const sSim = createSimFirestore();
      const sCtx: AdminFirestoreContext = {
        db: sSim.db,
        fs: sSim.fs,
        actor: ctx.actor,
        thresholds: ctx.thresholds,
      };
      for (let i = 0; i < targetCount; i++) {
        const id = `scale_${targetCount}_${String(i).padStart(5, '0')}`;
        const cAt = new Date(Date.now() - i * 60000);
        await sSim.fs.setDoc(sSim.fs.doc(sSim.db, 'splitwiser', 'data', 'users', id), {
          uid: id,
          name: `Scale ${i}`,
          email: `user${i}@scale.test`,
          isAnonymous: false,
          createdAt: cAt,
          lastActiveAt: cAt,
        });
      }
      const p1 = await runListUsers(sCtx, { limit: 25 });
      assert.strictEqual(p1.items.length, 25);
      assert.strictEqual(p1.hasMore, true);
      assert.ok(p1.nextPageToken);

      const p2 = await runListUsers(sCtx, { limit: 25, pageToken: p1.nextPageToken });
      assert.strictEqual(p2.items.length, 25);
      const p1Ids = new Set(p1.items.map((x) => x.uid));
      assert.ok(p2.items.every((x) => !p1Ids.has(x.uid)), `Disjoint pages at N=${targetCount}`);
    }
  });

  await test('4. User detail, sole ownership blocking, unsettled balance detection & privacy protection', async () => {
    const detail = await runGetUserDetail(ctx, 'u_owner_shared');
    assert.strictEqual(detail.eligibility.eligibilityState, 'requires_ownership_transfer');
    assert.strictEqual(detail.eligibility.requiresOwnershipTransfer, true);
    assert.strictEqual(detail.eligibility.hasOutstandingBalance, true);
    assert.strictEqual(detail.eligibility.outstandingBalances[0].balance, -600); // -1000 split + 400 settlement
    assert.strictEqual(JSON.stringify(detail).includes('Villa Booking'), false);

    await assert.rejects(
      () =>
        runExecuteDeletion(ctx, 'u_owner_shared', {
          operation: 'anonymize_and_delete_auth',
          reason: 'Attempt before transfer',
          confirmInput: 'rohan@example.com',
          manualFinancialOverride: true,
          idempotencyKey: 'k1',
        }),
      /ownership transfer/i
    );
  });

  await test('5. Disable/enable account, mark for deletion, and cancel deletion', async () => {
    await runDisableUser(ctx, 'u_guest_idle', 'Dormant guest review');
    let snap = await sim.fs.getDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'users', 'u_guest_idle'));
    assert.strictEqual(snap.data()?.['accountStatus'], 'disabled');

    await runEnableUser(ctx, 'u_guest_idle', 'Re-enable');
    snap = await sim.fs.getDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'users', 'u_guest_idle'));
    assert.strictEqual(snap.data()?.['accountStatus'], 'active');

    const mark = await runMarkForDeletion(ctx, 'u_guest_idle', '14d grace period', 14);
    assert.strictEqual(mark.status, 'pending_deletion');

    const cancel = await runCancelDeletion(ctx, 'u_guest_idle', 'Hold cancelled');
    assert.strictEqual(cancel.status, 'cancelled');
  });

  await test('6. Safe deletion + shared history anonymization preserving exact canonical group balances', async () => {
    const delGuest = await runExecuteDeletion(ctx, 'u_guest_idle', {
      operation: 'delete_personal_and_auth',
      reason: 'Approved dormant guest cleanup',
      confirmInput: 'u_guest_idle',
      manualFinancialOverride: false,
      idempotencyKey: 'del_guest',
    });
    assert.strictEqual(delGuest.status, 'completed');
    assert.ok(!sim.store.has('splitwiser/data/users/u_guest_idle'));
    assert.ok(!sim.store.has('splitwiser/data/groups/grp_guest_personal'));

    // Capture canonical balances BEFORE deleting u_owner_shared
    const membersBefore: GroupMember[] = [
      { userId: 'u_owner_shared', userName: 'Rohan', role: 'admin', joinedAt: new Date() },
      { userId: 'u_active', userName: 'Arjun', role: 'member', joinedAt: new Date() },
      { userId: 'u_new', userName: 'Neha', role: 'member', joinedAt: new Date() },
    ];
    const expRaw = sim.store.get('splitwiser/data/groups/grp_goa/expenses/exp_villa') as Expense;
    const stlRaw = sim.store.get('splitwiser/data/groups/grp_goa/settlements/stl_1') as Settlement;
    const balBefore = computeNetBalancesByCurrency([expRaw], membersBefore, [stlRaw]);
    const arjunBefore = balBefore.get('INR')!.get('u_active');
    const nehaBefore = balBefore.get('INR')!.get('u_new');

    await runTransferOwnership(ctx, 'u_owner_shared', {
      groupId: 'grp_goa',
      newOwnerUid: 'u_active',
      reason: 'Handover to Arjun',
    });

    const delRohan = await runExecuteDeletion(ctx, 'u_owner_shared', {
      operation: 'anonymize_and_delete_auth',
      reason: 'Approved anonymization',
      confirmInput: 'rohan@example.com',
      manualFinancialOverride: true,
      idempotencyKey: 'del_rohan',
    });
    assert.strictEqual(delRohan.status, 'completed');

    const rohanMember = sim.store.get('splitwiser/data/groups/grp_goa/members/u_owner_shared');
    assert.strictEqual(rohanMember?.['userName'], 'Deleted user');
    assert.strictEqual(rohanMember?.['isDeletedUser'], true);

    const expAfter = sim.store.get('splitwiser/data/groups/grp_goa/expenses/exp_villa') as Expense;
    const stlAfter = sim.store.get('splitwiser/data/groups/grp_goa/settlements/stl_1') as Settlement;
    assert.strictEqual(expAfter.amount, 3000);
    assert.strictEqual(stlAfter.fromUserName, 'Deleted user');
    assert.strictEqual(stlAfter.amount, 400);

    const membersAfter: GroupMember[] = [
      { userId: 'u_owner_shared', userName: rohanMember!['userName'], role: 'member', joinedAt: new Date() },
      { userId: 'u_active', userName: 'Arjun', role: 'admin', joinedAt: new Date() },
      { userId: 'u_new', userName: 'Neha', role: 'member', joinedAt: new Date() },
    ];
    const balAfter = computeNetBalancesByCurrency([expAfter], membersAfter, [stlAfter]);
    assert.strictEqual(balAfter.get('INR')!.get('u_active'), arjunBefore);
    assert.strictEqual(balAfter.get('INR')!.get('u_new'), nehaBefore);

    const replay = await runExecuteDeletion(ctx, 'u_owner_shared', {
      operation: 'anonymize_and_delete_auth',
      reason: 'Replay check',
      confirmInput: 'rohan@example.com',
      manualFinancialOverride: true,
      idempotencyKey: 'del_rohan_2',
    });
    assert.strictEqual(replay.idempotentReplay, true);
  });

  await test('7. Filtered Audit Logs (single-index) & retry after partial failure', async () => {
    const filteredAudit = await runListAuditLogs(
      { db: sim.db, fs: sim.fs },
      { actionType: 'account_disabled', targetUid: 'u_guest_idle' }
    );
    assert.strictEqual(filteredAudit.items.length, 1);
    assert.strictEqual(filteredAudit.items[0].targetUid, 'u_guest_idle');

    // Simulate transient error during deletion then clean retry
    const retryUid = 'u_retry';
    await sim.fs.setDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'users', retryUid), {
      uid: retryUid,
      name: 'Retry User',
      email: 'retry@example.com',
      isAnonymous: false,
      createdAt: new Date(Date.now() - 150 * 86400000),
      lastActiveAt: new Date(Date.now() - 120 * 86400000),
    });

    const failingFs = {
      ...sim.fs,
      deleteDoc: async (ref: any) => {
        if (ref.path.includes(`users/${retryUid}`)) {
          throw new Error('Transient Firestore error');
        }
        return sim.fs.deleteDoc(ref);
      },
    };
    await assert.rejects(() =>
      runExecuteDeletion(
        { ...ctx, fs: failingFs },
        retryUid,
        {
          operation: 'delete_personal_and_auth',
          reason: 'Simulate transient failure',
          confirmInput: retryUid,
          manualFinancialOverride: false,
          idempotencyKey: 'retry_1',
        }
      )
    );
    const failedReq = await sim.fs.getDoc(sim.fs.doc(sim.db, 'splitwiser', 'admin', 'deletionRequests', retryUid));
    assert.strictEqual(failedReq.data()?.['status'], 'failed');

    const retried = await runExecuteDeletion(ctx, retryUid, {
      operation: 'delete_personal_and_auth',
      reason: 'Retry after recovery',
      confirmInput: retryUid,
      manualFinancialOverride: false,
      idempotencyKey: 'retry_2',
    });
    assert.strictEqual(retried.status, 'completed');
  });

  await test('8. Self-deletion, admin-deletion, and last-admin protection', async () => {
    const selfElig = await runAssessEligibility(ctx, 'admin_1', false);
    assert.strictEqual(selfElig.isSelf, true);
    assert.strictEqual(selfElig.eligibilityState, 'admin_blocked');

    await assert.rejects(() => runDisableUser(ctx, 'admin_1', 'Self disable'));
    await assert.rejects(() => runRemoveAdminRegistry(ctx, 'prashiln79@gmail.com'));

    // Add second admin in Firestore registry, verify they are protected, then remove cleanly
    await runAddAdminRegistry(ctx, 'ops@example.com', 'Second admin');
    await sim.fs.setDoc(sim.fs.doc(sim.db, 'splitwiser', 'data', 'users', 'u_second_admin'), {
      uid: 'u_second_admin',
      name: 'Ops Admin',
      email: 'ops@example.com',
      isAnonymous: false,
      createdAt: new Date(Date.now() - 120 * 86400000),
    });
    const opsElig = await runAssessEligibility(ctx, 'u_second_admin', false);
    assert.strictEqual(opsElig.isTargetAdmin, true);
    assert.strictEqual(opsElig.eligibilityState, 'admin_blocked');

    await runRemoveAdminRegistry(ctx, 'ops@example.com');
  });

  console.log(`\nSpark Admin Engine & Safety Tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
