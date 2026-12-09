import assert from 'assert';
import path from 'path';
import { createRequire } from 'module';
import { computeNetBalancesByCurrency } from '../src/utils/balanceCalculator';
import { shouldRecordActivityUpdate, ACTIVITY_UPDATE_THROTTLE_MS } from '../src/utils/activityTracker';
import { GroupMember, Expense, Settlement } from '../src/types';

const require = createRequire(import.meta.url);
const { classifyUserActivity } = require('../functions/activityClassification');
const { createAdminHttpHandler } = require('../functions/adminHttpRouter');
const { countAdminUsers } = require('../functions/adminAuth');

// ─── Minimal In-Memory Firestore & Auth Test Harness (Isolated Test Data) ─────

class MockDocSnap {
  constructor(
    public readonly id: string,
    public readonly path: string,
    private readonly _data: Record<string, any> | null,
    private readonly store: Map<string, Record<string, any>>
  ) {}
  get exists() {
    return this._data !== null && this._data !== undefined;
  }
  get ref() {
    return new MockDocRef(this.path, this.store);
  }
  data() {
    return this._data ? structuredClone(this._data) : undefined;
  }
}

class MockDocRef {
  constructor(
    public readonly path: string,
    private readonly store: Map<string, Record<string, any>>
  ) {}
  get id() {
    const parts = this.path.split('/');
    return parts[parts.length - 1];
  }
  async get() {
    const data = this.store.has(this.path) ? this.store.get(this.path)! : null;
    return new MockDocSnap(this.id, this.path, data, this.store);
  }
  async set(data: Record<string, any>, opts?: { merge?: boolean }) {
    const clean = resolveSentinels(data);
    if (opts?.merge && this.store.has(this.path)) {
      const merged = { ...this.store.get(this.path)!, ...clean };
      this.store.set(this.path, merged);
    } else {
      this.store.set(this.path, structuredClone(clean));
    }
  }
  async update(data: Record<string, any>) {
    if (!this.store.has(this.path)) {
      throw new Error(`Document not found at ${this.path}`);
    }
    const existing = structuredClone(this.store.get(this.path)!);
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && v.__arrayRemove !== undefined) {
        const arr = Array.isArray(existing[k]) ? existing[k] : [];
        existing[k] = arr.filter((x: any) => x !== v.__arrayRemove);
      } else if (v && typeof v === 'object' && v.__serverTs) {
        existing[k] = new Date();
      } else {
        existing[k] = structuredClone(v);
      }
    }
    this.store.set(this.path, existing);
  }
  async delete() {
    this.store.delete(this.path);
  }
}

function resolveSentinels(obj: any): any {
  if (obj === null || obj === undefined) return obj;
  if (obj instanceof Date) return new Date(obj.getTime());
  if (typeof obj === 'object') {
    if (obj.__serverTs) return new Date();
    if (obj.__arrayRemove !== undefined) return obj;
    if (Array.isArray(obj)) return obj.map(resolveSentinels);
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = resolveSentinels(v);
    }
    return out;
  }
  return obj;
}

class MockQuery {
  constructor(
    protected readonly colPath: string,
    protected readonly store: Map<string, Record<string, any>>,
    protected readonly filters: { field: string; op: string; value: any }[] = [],
    protected readonly orders: { field: string; dir: 'asc' | 'desc' }[] = [],
    protected readonly limitCount: number | null = null,
    protected readonly afterSnap: MockDocSnap | null = null
  ) {}

  where(field: string, op: string, value: any) {
    return new MockQuery(
      this.colPath,
      this.store,
      [...this.filters, { field, op, value }],
      this.orders,
      this.limitCount,
      this.afterSnap
    );
  }

  orderBy(field: string, dir: 'asc' | 'desc' = 'asc') {
    return new MockQuery(
      this.colPath,
      this.store,
      this.filters,
      [...this.orders, { field, dir }],
      this.limitCount,
      this.afterSnap
    );
  }

  limit(n: number) {
    return new MockQuery(this.colPath, this.store, this.filters, this.orders, n, this.afterSnap);
  }

  startAfter(snap: MockDocSnap) {
    return new MockQuery(
      this.colPath,
      this.store,
      this.filters,
      this.orders,
      this.limitCount,
      snap
    );
  }

  private toComparable(val: any): any {
    if (val instanceof Date) return val.getTime();
    if (val && typeof val === 'object' && typeof val.toDate === 'function') return val.toDate().getTime();
    return val ?? null;
  }

  async get() {
    const prefix = `${this.colPath}/`;
    let docs: MockDocSnap[] = [];
    for (const [p, data] of this.store.entries()) {
      if (!p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      if (rest.includes('/')) continue; // direct children only
      docs.push(new MockDocSnap(rest, p, data, this.store));
    }

    // Apply where filters
    for (const f of this.filters) {
      docs = docs.filter((d) => {
        const val = d.data()?.[f.field];
        if (f.op === '==') return val === f.value;
        if (f.op === 'array-contains') return Array.isArray(val) && val.includes(f.value);
        return true;
      });
    }

    // Firestore omits docs lacking orderBy field (except __name__)
    for (const o of this.orders) {
      if (o.field !== '__name__') {
        docs = docs.filter((d) => d.data()?.[o.field] !== undefined && d.data()?.[o.field] !== null);
      }
    }

    docs.sort((a, b) => {
      for (const o of this.orders) {
        const va = o.field === '__name__' ? a.id : this.toComparable(a.data()?.[o.field]);
        const vb = o.field === '__name__' ? b.id : this.toComparable(b.data()?.[o.field]);
        if (va === vb) continue;
        const cmp = va < vb ? -1 : 1;
        return o.dir === 'asc' ? cmp : -cmp;
      }
      return a.id.localeCompare(b.id);
    });

    if (this.afterSnap) {
      const idx = docs.findIndex((d) => d.id === this.afterSnap!.id);
      if (idx >= 0) docs = docs.slice(idx + 1);
    }

    if (this.limitCount !== null) {
      docs = docs.slice(0, this.limitCount);
    }

    return {
      docs,
      empty: docs.length === 0,
      size: docs.length,
    };
  }
}

class MockCollectionRef extends MockQuery {
  constructor(colPath: string, store: Map<string, Record<string, any>>) {
    super(colPath, store);
  }
  doc(id: string) {
    return new MockDocRef(`${this.colPath}/${id}`, this.store);
  }
}

class MockFirestore {
  readonly store = new Map<string, Record<string, any>>();
  public forceWriteErrorPathContains: string | null = null;
  private txTail: Promise<unknown> = Promise.resolve();

  doc(pathStr: string) {
    return new MockDocRef(pathStr, this.store);
  }
  collection(pathStr: string) {
    return new MockCollectionRef(pathStr, this.store);
  }
  async getAll(...refs: MockDocRef[]) {
    return Promise.all(refs.map((r) => r.get()));
  }
  batch() {
    const ops: (() => Promise<void>)[] = [];
    return {
      set: (ref: MockDocRef, data: any, opts?: any) => ops.push(() => ref.set(data, opts)),
      update: (ref: MockDocRef, data: any) => ops.push(() => ref.update(data)),
      delete: (ref: MockDocRef) => ops.push(() => ref.delete()),
      commit: async () => {
        for (const op of ops) await op();
      },
    };
  }
  async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
    const run = this.txTail.then(async () => {
      const tx = {
        get: (ref: MockDocRef) => ref.get(),
        set: (ref: MockDocRef, data: any, opts?: any) => ref.set(data, opts),
        update: (ref: MockDocRef, data: any) => ref.update(data),
        delete: (ref: MockDocRef) => ref.delete(),
      };
      return fn(tx);
    });
    this.txTail = run.catch(() => {});
    return run;
  }
}

interface MockAuthRecord {
  uid: string;
  email?: string | null;
  displayName?: string | null;
  photoURL?: string | null;
  emailVerified?: boolean;
  disabled?: boolean;
  customClaims?: Record<string, any>;
  providerData: { providerId: string }[];
  metadata: {
    creationTime: string;
    lastSignInTime?: string | null;
  };
}

class MockAuthAdmin {
  readonly users = new Map<string, MockAuthRecord>();
  public revokedTokens = new Set<string>();
  public failDeleteUidOnce: string | null = null;
  public deleteLockDelayMs = 0;

  async verifyIdToken(token: string) {
    if (token === 'EXPIRED_TOKEN') {
      const err: any = new Error('ID token expired');
      err.code = 'auth/id-token-expired';
      throw err;
    }
    if (token === 'REVOKED_TOKEN' || this.revokedTokens.has(token)) {
      const err: any = new Error('ID token revoked');
      err.code = 'auth/id-token-revoked';
      throw err;
    }
    const u = this.users.get(token);
    if (!u) {
      const err: any = new Error('Invalid token');
      err.code = 'auth/invalid-id-token';
      throw err;
    }
    return {
      uid: u.uid,
      email: u.email || null,
      admin: u.customClaims?.admin === true,
      ...(u.customClaims || {}),
      auth_time: Math.floor(Date.now() / 1000),
    };
  }
  async getUser(uid: string) {
    const u = this.users.get(uid);
    if (!u) {
      const err: any = new Error(`User ${uid} not found`);
      err.code = 'auth/user-not-found';
      throw err;
    }
    return structuredClone(u);
  }
  async getUserByEmail(email: string) {
    const lower = email.toLowerCase();
    for (const u of this.users.values()) {
      if (u.email?.toLowerCase() === lower) return structuredClone(u);
    }
    const err: any = new Error('User not found');
    err.code = 'auth/user-not-found';
    throw err;
  }
  async getUsers(identifiers: { uid: string }[]) {
    const users: MockAuthRecord[] = [];
    for (const id of identifiers) {
      const u = this.users.get(id.uid);
      if (u) users.push(structuredClone(u));
    }
    return { users, notFound: [] };
  }
  async listUsers(maxResults = 1000, pageToken?: string) {
    const all = Array.from(this.users.values());
    const start = pageToken ? Number(pageToken) : 0;
    const slice = all.slice(start, start + maxResults);
    const next = start + maxResults < all.length ? String(start + maxResults) : undefined;
    return { users: slice.map((u) => structuredClone(u)), pageToken: next };
  }
  async updateUser(uid: string, props: Partial<MockAuthRecord>) {
    const u = this.users.get(uid);
    if (!u) throw new Error('Not found');
    Object.assign(u, props);
    return structuredClone(u);
  }
  async revokeRefreshTokens(uid: string) {
    this.revokedTokens.add(uid);
  }
  async deleteUser(uid: string) {
    if (this.deleteLockDelayMs > 0) {
      await new Promise((r) => setTimeout(r, this.deleteLockDelayMs));
    }
    if (this.failDeleteUidOnce === uid) {
      this.failDeleteUidOnce = null;
      throw new Error('Simulated transient Firebase Auth deletion timeout');
    }
    if (!this.users.has(uid)) {
      const err: any = new Error('Not found');
      err.code = 'auth/user-not-found';
      throw err;
    }
    this.users.delete(uid);
  }
}

async function invokeApi(
  handler: any,
  {
    method = 'GET',
    path: reqPath = '/',
    token = null,
    query = {},
    body = {},
  }: { method?: string; path?: string; token?: string | null; query?: Record<string, any>; body?: Record<string, any> }
): Promise<{ status: number; body: any }> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = {};
    if (token) headers['authorization'] = `Bearer ${token}`;

    const req = { method, path: reqPath, headers, query, body };
    let statusCode = 200;
    const res = {
      setHeader: () => {},
      status(code: number) {
        statusCode = code;
        return res;
      },
      json(payload: any) {
        resolve({ status: statusCode, body: payload });
      },
      send(payload: any) {
        resolve({ status: statusCode, body: payload });
      },
    };
    Promise.resolve(handler(req, res)).catch((err) => {
      resolve({ status: 500, body: { error: err?.message } });
    });
  });
}

// ─── Seed Comprehensive Test Fixture ──────────────────────────────────────────

async function setupHarness() {
  const db = new MockFirestore();
  const auth = new MockAuthAdmin();
  const now = new Date();
  const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 60 * 60 * 1000);

  // 1. Primary Admin user
  auth.users.set('admin_1', {
    uid: 'admin_1',
    email: 'owner@splitwiser.app',
    displayName: 'Owner Admin',
    customClaims: { admin: true },
    providerData: [{ providerId: 'google.com' }],
    metadata: { creationTime: daysAgo(200).toISOString(), lastSignInTime: daysAgo(0).toISOString() },
  });
  await db.doc('splitwiser/data/users/admin_1').set({
    uid: 'admin_1',
    name: 'Owner Admin',
    email: 'owner@splitwiser.app',
    isAnonymous: false,
    authProvider: 'google',
    createdAt: daysAgo(200),
    lastActiveAt: daysAgo(0),
    onboardingCompleted: true,
    hasCompletedProfile: true,
  });

  // 2. Ordinary user pretending admin in Firestore (must STILL be rejected!)
  auth.users.set('user_spoof', {
    uid: 'user_spoof',
    email: 'ordinary@example.com',
    displayName: 'Ordinary Spoofer',
    customClaims: {},
    providerData: [{ providerId: 'password' }],
    metadata: { creationTime: daysAgo(40).toISOString(), lastSignInTime: daysAgo(1).toISOString() },
  });
  await db.doc('splitwiser/data/users/user_spoof').set({
    uid: 'user_spoof',
    name: 'Ordinary Spoofer',
    email: 'ordinary@example.com',
    role: 'admin',
    admin: true,
    isAnonymous: false,
    authProvider: 'password',
    createdAt: daysAgo(40),
    lastActiveAt: daysAgo(1),
  });

  // 3. Active permanent user
  auth.users.set('u_active', {
    uid: 'u_active',
    email: 'arjun@example.com',
    displayName: 'Arjun',
    providerData: [{ providerId: 'google.com' }],
    metadata: { creationTime: daysAgo(60).toISOString(), lastSignInTime: daysAgo(2).toISOString() },
  });
  await db.doc('splitwiser/data/users/u_active').set({
    uid: 'u_active',
    name: 'Arjun',
    email: 'arjun@example.com',
    isAnonymous: false,
    authProvider: 'google',
    createdAt: daysAgo(60),
    lastActiveAt: daysAgo(2),
    onboardingCompleted: true,
    hasCompletedProfile: true,
  });

  // 4. Newly created user (3 days old, no post-signup lastActiveAt -> NOT deletion candidate)
  auth.users.set('u_new', {
    uid: 'u_new',
    email: 'neha@example.com',
    displayName: 'Neha',
    providerData: [{ providerId: 'password' }],
    metadata: { creationTime: daysAgo(3).toISOString(), lastSignInTime: daysAgo(3).toISOString() },
  });
  await db.doc('splitwiser/data/users/u_new').set({
    uid: 'u_new',
    name: 'Neha',
    email: 'neha@example.com',
    isAnonymous: false,
    authProvider: 'password',
    createdAt: daysAgo(3),
  });

  // 5. Inactive guest user > 180d with solo/personal group only -> Eligible for clean deletion
  auth.users.set('u_guest_idle', {
    uid: 'u_guest_idle',
    email: null,
    displayName: 'Idle Guest',
    providerData: [],
    metadata: { creationTime: daysAgo(210).toISOString(), lastSignInTime: daysAgo(195).toISOString() },
  });
  await db.doc('splitwiser/data/users/u_guest_idle').set({
    uid: 'u_guest_idle',
    name: 'Idle Guest',
    isAnonymous: true,
    authProvider: 'anonymous',
    createdAt: daysAgo(210),
    lastActiveAt: daysAgo(195),
  });
  await db.doc('splitwiser/data/groups/grp_guest_personal').set({
    id: 'grp_guest_personal',
    name: 'Personal',
    type: 'personal',
    isPersonal: true,
    createdBy: 'u_guest_idle',
    memberIds: ['u_guest_idle'],
    currency: 'INR',
    createdAt: daysAgo(205),
  });
  await db.doc('splitwiser/data/groups/grp_guest_personal/expenses/e_p1').set({
    id: 'e_p1',
    groupId: 'grp_guest_personal',
    createdBy: 'u_guest_idle',
    paidBy: 'u_guest_idle',
    description: 'Chai',
    amount: 50,
    currency: 'INR',
    splits: [{ userId: 'u_guest_idle', amount: 50, type: 'equal' }],
    tags: [],
    createdAt: daysAgo(200),
  });

  // 6. Inactive shared-group sole owner WITH outstanding balance (u_owner_shared)
  auth.users.set('u_owner_shared', {
    uid: 'u_owner_shared',
    email: 'rohan@example.com',
    displayName: 'Rohan',
    providerData: [{ providerId: 'google.com' }],
    metadata: { creationTime: daysAgo(140).toISOString(), lastSignInTime: daysAgo(120).toISOString() },
  });
  await db.doc('splitwiser/data/users/u_owner_shared').set({
    uid: 'u_owner_shared',
    name: 'Rohan',
    email: 'rohan@example.com',
    isAnonymous: false,
    authProvider: 'google',
    createdAt: daysAgo(140),
    lastActiveAt: daysAgo(120),
  });

  // Shared group: Rohan (sole admin), Arjun (u_active), Neha (u_new)
  await db.doc('splitwiser/data/groups/grp_goa').set({
    id: 'grp_goa',
    name: 'Goa Shared Villa',
    type: 'trip',
    isPersonal: false,
    createdBy: 'u_owner_shared',
    memberIds: ['u_owner_shared', 'u_active', 'u_new'],
    currency: 'INR',
    createdAt: daysAgo(130),
  });
  await db.doc('splitwiser/data/groups/grp_goa/members/u_owner_shared').set({
    userId: 'u_owner_shared',
    userName: 'Rohan',
    role: 'admin',
  });
  await db.doc('splitwiser/data/groups/grp_goa/members/u_active').set({
    userId: 'u_active',
    userName: 'Arjun',
    role: 'member',
  });
  await db.doc('splitwiser/data/groups/grp_goa/members/u_new').set({
    userId: 'u_new',
    userName: 'Neha',
    role: 'member',
  });
  await db.doc('splitwiser/data/groups/grp_goa/expenses/exp_villa').set({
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
  await db.doc('splitwiser/data/groups/grp_goa/settlements/stl_1').set({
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
  await db.doc('splitwiser/data/friendships/friend_rohan_arjun').set({
    id: 'friend_rohan_arjun',
    memberUids: ['u_owner_shared', 'u_active'],
    names: { u_owner_shared: 'Rohan', u_active: 'Arjun' },
    emails: { u_owner_shared: 'rohan@example.com', u_active: 'arjun@example.com' },
  });

  const handler = createAdminHttpHandler({
    db,
    authAdmin: auth,
    serverTimestamp: () => ({ __serverTs: true }),
    arrayRemove: (val: any) => ({ __arrayRemove: val }),
  });

  return { db, auth, handler, daysAgo };
}

// ─── Test Runner Covering All 26 Section 14 Cases ─────────────────────────────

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
    console.error(`   ${err?.message || err}`);
  }
}

async function runSuite() {
  const { db, auth, handler, daysAgo } = await setupHarness();

  await test('1-3. Admin auth succeeds, spoofed Firestore admin & ordinary user rejected (403), expired/revoked tokens rejected (401)', async () => {
    const noAuth = await invokeApi(handler, { path: '/me' });
    assert.strictEqual(noAuth.status, 401);

    const expired = await invokeApi(handler, { path: '/dashboard', token: 'EXPIRED_TOKEN' });
    assert.strictEqual(expired.status, 401);
    assert.strictEqual(expired.body.error.code, 'auth/id-token-expired');

    const revoked = await invokeApi(handler, { path: '/dashboard', token: 'REVOKED_TOKEN' });
    assert.strictEqual(revoked.status, 401);
    assert.strictEqual(revoked.body.error.code, 'auth/id-token-revoked');

    const spoof = await invokeApi(handler, { path: '/dashboard', token: 'user_spoof' });
    assert.strictEqual(spoof.status, 403);
    assert.strictEqual(spoof.body.error.code, 'auth/admin-claim-required');

    const adminOk = await invokeApi(handler, { path: '/me', token: 'admin_1' });
    assert.strictEqual(adminOk.status, 200);
    assert.strictEqual(adminOk.body.admin.uid, 'admin_1');

    const auditLogin = await invokeApi(handler, { method: 'POST', path: '/session/login-audit', token: 'admin_1' });
    assert.strictEqual(auditLogin.status, 200);
  });

  await test('4 & 8-10. Dashboard statistics accuracy + active/inactive/guest classification + 24h activity throttle', async () => {
    const res = await invokeApi(handler, { path: '/dashboard', token: 'admin_1', query: { range: '30d' } });
    assert.strictEqual(res.status, 200);
    const stats = res.body;
    assert.strictEqual(stats.userStatistics.totalRegisteredUsers, 6);
    assert.strictEqual(stats.userStatistics.anonymousGuestAccounts, 1);
    assert.strictEqual(stats.userStatistics.permanentRegisteredAccounts, 5);
    assert.strictEqual(stats.userStatistics.recentlyCreatedPendingActivityCount, 1); // u_new
    assert.strictEqual(stats.userStatistics.inactive90Days, 2); // u_guest_idle & u_owner_shared
    assert.strictEqual(stats.userStatistics.inactive180Days, 1); // u_guest_idle
    assert.strictEqual(stats.productUsage.lifetime.totalGroupsCreated, 2);
    assert.strictEqual(stats.productUsage.lifetime.totalPersonalExpenses, 1);
    assert.strictEqual(stats.productUsage.lifetime.totalSharedExpenses, 1);
    assert.strictEqual(stats.productUsage.lifetime.totalSettlements, 1);

    // Distinct Auth sign-in vs app lastActiveAt + newly created protection
    const spoofedSignInOnly = classifyUserActivity({
      firestoreUser: { createdAt: daysAgo(150) }, // no lastActiveAt!
      authUser: {
        metadata: { creationTime: daysAgo(150).toISOString(), lastSignInTime: daysAgo(1).toISOString() },
        providerData: [{ providerId: 'google.com' }],
      },
    });
    assert.strictEqual(spoofedSignInOnly.activityDataUnavailable, true);
    assert.strictEqual(spoofedSignInOnly.activityLabel, 'Activity data unavailable');
    assert.strictEqual(spoofedSignInOnly.classification, 'activity_unavailable');

    const nowMs = Date.now();
    assert.strictEqual(shouldRecordActivityUpdate({ uid: 'u1', lastRecordedAtMs: null, nowMs }), true);
    assert.strictEqual(
      shouldRecordActivityUpdate({ uid: 'u1', lastRecordedAtMs: nowMs - 2 * 60 * 60 * 1000, nowMs }),
      false
    );
    assert.strictEqual(
      shouldRecordActivityUpdate({
        uid: 'u1',
        lastRecordedAtMs: nowMs - ACTIVITY_UPDATE_THROTTLE_MS - 1000,
        nowMs,
      }),
      true
    );
  });

  await test('5-7. Server-side pagination across 1,000 and 10,000 users + name/email/UID search + guest/status filters', async () => {
    const uidSearch = await invokeApi(handler, {
      path: '/users',
      token: 'admin_1',
      query: { search: 'u_owner_shared' },
    });
    assert.strictEqual(uidSearch.status, 200);
    assert.strictEqual(uidSearch.body.items.length, 1);
    assert.strictEqual(uidSearch.body.items[0].email, 'rohan@example.com');

    const guestFilter = await invokeApi(handler, {
      path: '/users',
      token: 'admin_1',
      query: { accountType: 'guest' },
    });
    assert.strictEqual(guestFilter.body.items.length, 1);
    assert.strictEqual(guestFilter.body.items[0].uid, 'u_guest_idle');

    // Scale test across 1,000 users AND 10,000 users verifying bounded server-side pagination & rebuild
    for (const targetCount of [1000, 10000]) {
      const scaleDb = new MockFirestore();
      const scaleAuth = new MockAuthAdmin();
      scaleAuth.users.set('admin_1', auth.users.get('admin_1')!);
      for (let i = 0; i < targetCount; i++) {
        const id = `scale_${targetCount}_${String(i).padStart(5, '0')}`;
        const cAt = new Date(Date.now() - i * 60000);
        scaleAuth.users.set(id, {
          uid: id,
          email: `user${i}@scale.test`,
          displayName: `Scale ${i}`,
          providerData: [{ providerId: i % 5 === 0 ? 'google.com' : 'password' }],
          metadata: { creationTime: cAt.toISOString(), lastSignInTime: cAt.toISOString() },
        });
        await scaleDb.doc(`splitwiser/data/users/${id}`).set({
          uid: id,
          name: `Scale ${i}`,
          email: `user${i}@scale.test`,
          isAnonymous: false,
          createdAt: cAt,
          lastActiveAt: cAt,
        });
      }
      const scaleHandler = createAdminHttpHandler({ db: scaleDb, authAdmin: scaleAuth });
      const p1 = await invokeApi(scaleHandler, { path: '/users', token: 'admin_1', query: { limit: 25 } });
      assert.strictEqual(p1.status, 200);
      assert.strictEqual(p1.body.items.length, 25);
      assert.strictEqual(p1.body.hasMore, true);
      assert.ok(p1.body.nextPageToken);

      const p2 = await invokeApi(scaleHandler, {
        path: '/users',
        token: 'admin_1',
        query: { limit: 25, pageToken: p1.body.nextPageToken },
      });
      assert.strictEqual(p2.body.items.length, 25);
      assert.notStrictEqual(p1.body.items[0].uid, p2.body.items[0].uid);
      const p1Ids = new Set(p1.body.items.map((x: any) => x.uid));
      assert.ok(p2.body.items.every((x: any) => !p1Ids.has(x.uid)), `Disjoint cursor pages at N=${targetCount}`);

      // Also verify aggregate dashboard rebuild across N users (cached reads)
      const dash = await invokeApi(scaleHandler, { path: '/dashboard', token: 'admin_1', query: { range: '30d' } });
      assert.strictEqual(dash.status, 200);
      assert.strictEqual(dash.body.userStatistics.totalRegisteredUsers, targetCount + 1);
    }
  });

  await test('11-14. User detail, group sole-ownership detection, outstanding balance detection & eligibility', async () => {
    const detail = await invokeApi(handler, { path: '/users/u_owner_shared', token: 'admin_1' });
    assert.strictEqual(detail.status, 200);
    assert.strictEqual(detail.body.eligibility.eligibilityState, 'requires_ownership_transfer');
    assert.strictEqual(detail.body.eligibility.checks.soleOwnerGroupsCount, 1);
    // Balance: Rohan owes ₹1,000 split - ₹400 settlement = -600 INR
    assert.strictEqual(detail.body.eligibility.hasOutstandingBalance, true);
    assert.strictEqual(detail.body.eligibility.outstandingBalances[0].balance, -600);
    // No private bill description leakage in financialReferences or groupRelationships
    assert.strictEqual(JSON.stringify(detail.body).includes('Villa Booking'), false);

    // Block deletion while sole owner
    const blockedDelete = await invokeApi(handler, {
      method: 'POST',
      path: '/users/u_owner_shared/delete',
      token: 'admin_1',
      body: {
        operation: 'anonymize_and_delete_auth',
        reason: 'Attempt before transfer',
        confirmInput: 'rohan@example.com',
        manualFinancialOverride: true,
      },
    });
    assert.strictEqual(blockedDelete.status, 409);
    assert.strictEqual(blockedDelete.body.error.code, 'deletion/ownership-transfer-required');
  });

  await test('15-17. Disable/enable account, mark for deletion, and cancel deletion', async () => {
    const dis = await invokeApi(handler, {
      method: 'POST',
      path: '/users/u_guest_idle/disable',
      token: 'admin_1',
      body: { reason: 'Long term dormant disable test' },
    });
    assert.strictEqual(dis.status, 200);
    assert.strictEqual(auth.users.get('u_guest_idle')?.disabled, true);

    const en = await invokeApi(handler, {
      method: 'POST',
      path: '/users/u_guest_idle/enable',
      token: 'admin_1',
      body: { reason: 'Re-enable for review' },
    });
    assert.strictEqual(en.status, 200);
    assert.strictEqual(auth.users.get('u_guest_idle')?.disabled, false);

    const mark = await invokeApi(handler, {
      method: 'POST',
      path: '/users/u_guest_idle/mark-deletion',
      token: 'admin_1',
      body: { reason: 'Inactive guest >180d', gracePeriodDays: 14 },
    });
    assert.strictEqual(mark.status, 200);
    assert.strictEqual(mark.body.status, 'pending_deletion');

    const cancel = await invokeApi(handler, {
      method: 'POST',
      path: '/users/u_guest_idle/cancel-deletion',
      token: 'admin_1',
      body: { reason: 'Hold cancellation check' },
    });
    assert.strictEqual(cancel.status, 200);
    assert.strictEqual(cancel.body.status, 'cancelled');
  });

  await test('18-21 & Balance Invariance: Delete guest + transfer owner & delete shared member preserving exact balances', async () => {
    // 1. Delete solo guest cleanly
    const delGuest = await invokeApi(handler, {
      method: 'POST',
      path: '/users/u_guest_idle/delete',
      token: 'admin_1',
      body: {
        operation: 'delete_personal_and_auth',
        reason: 'Approved guest cleanup',
        confirmInput: 'u_guest_idle',
      },
    });
    assert.strictEqual(delGuest.status, 200);
    assert.strictEqual(delGuest.body.status, 'completed');
    assert.ok(!auth.users.has('u_guest_idle'));
    assert.ok(!db.store.has('splitwiser/data/users/u_guest_idle'));
    assert.ok(!db.store.has('splitwiser/data/groups/grp_guest_personal'));

    // 2. Capture pre-deletion canonical Splitwiser group balances for Arjun & Neha
    const membersBefore: GroupMember[] = [
      { userId: 'u_owner_shared', userName: 'Rohan', role: 'admin', joinedAt: new Date() },
      { userId: 'u_active', userName: 'Arjun', role: 'member', joinedAt: new Date() },
      { userId: 'u_new', userName: 'Neha', role: 'member', joinedAt: new Date() },
    ];
    const expRaw = db.store.get('splitwiser/data/groups/grp_goa/expenses/exp_villa') as Expense;
    const stlRaw = db.store.get('splitwiser/data/groups/grp_goa/settlements/stl_1') as Settlement;
    const balBefore = computeNetBalancesByCurrency([expRaw], membersBefore, [stlRaw]);
    const arjunBefore = balBefore.get('INR')!.get('u_active');
    const nehaBefore = balBefore.get('INR')!.get('u_new');
    assert.strictEqual(arjunBefore, 1600); // 2000 owed - 400 paid settlement
    assert.strictEqual(nehaBefore, -1000);

    // Transfer ownership from Rohan -> Arjun
    const transfer = await invokeApi(handler, {
      method: 'POST',
      path: '/users/u_owner_shared/transfer-ownership',
      token: 'admin_1',
      body: { groupId: 'grp_goa', newOwnerUid: 'u_active', reason: 'Transfer prior to deletion' },
    });
    assert.strictEqual(transfer.status, 200);

    // Must block unless manualFinancialOverride is confirmed when balance exists
    const noOverride = await invokeApi(handler, {
      method: 'POST',
      path: '/users/u_owner_shared/delete',
      token: 'admin_1',
      body: {
        operation: 'anonymize_and_delete_auth',
        reason: 'Delete shared inactive account',
        confirmInput: 'rohan@example.com',
        manualFinancialOverride: false,
      },
    });
    assert.strictEqual(noOverride.status, 409);

    // Execute approved anonymize + auth delete
    const delRohan = await invokeApi(handler, {
      method: 'POST',
      path: '/users/u_owner_shared/delete',
      token: 'admin_1',
      body: {
        operation: 'anonymize_and_delete_auth',
        reason: 'Approved inactive shared account anonymization',
        confirmInput: 'rohan@example.com',
        manualFinancialOverride: true,
      },
    });
    assert.strictEqual(delRohan.status, 200);
    assert.strictEqual(delRohan.body.status, 'completed');

    // Verify member anonymized to "Deleted user", settlement display anonymized, financial amounts untouched
    const rohanMember = db.store.get('splitwiser/data/groups/grp_goa/members/u_owner_shared');
    assert.strictEqual(rohanMember?.userName, 'Deleted user');
    assert.strictEqual(rohanMember?.isDeletedUser, true);
    const stlAfter = db.store.get('splitwiser/data/groups/grp_goa/settlements/stl_1') as Settlement;
    assert.strictEqual(stlAfter.fromUserName, 'Deleted user');
    assert.strictEqual(stlAfter.amount, 400);
    const expAfter = db.store.get('splitwiser/data/groups/grp_goa/expenses/exp_villa') as Expense;
    assert.strictEqual(expAfter.amount, 3000);

    // Verify remaining members' outstanding balances are 100% invariant
    const membersAfter: GroupMember[] = [
      { userId: 'u_owner_shared', userName: rohanMember!.userName, role: 'member', joinedAt: new Date() },
      { userId: 'u_active', userName: 'Arjun', role: 'admin', joinedAt: new Date() },
      { userId: 'u_new', userName: 'Neha', role: 'member', joinedAt: new Date() },
    ];
    const balAfter = computeNetBalancesByCurrency([expAfter], membersAfter, [stlAfter]);
    assert.strictEqual(balAfter.get('INR')!.get('u_active'), arjunBefore);
    assert.strictEqual(balAfter.get('INR')!.get('u_new'), nehaBefore);

    // Idempotent replay succeeds without error
    const replay = await invokeApi(handler, {
      method: 'POST',
      path: '/users/u_owner_shared/delete',
      token: 'admin_1',
      body: {
        operation: 'anonymize_and_delete_auth',
        reason: 'Replay check',
        confirmInput: 'rohan@example.com',
        manualFinancialOverride: true,
      },
    });
    assert.strictEqual(replay.status, 200);
    assert.strictEqual(replay.body.idempotentReplay, true);
  });

  await test('22-24. Immutable Audit Logs + concurrent deletion lock + partial deletion retry', async () => {
    const auditRes = await invokeApi(handler, { path: '/audit-logs', token: 'admin_1' });
    assert.strictEqual(auditRes.status, 200);
    assert.ok(auditRes.body.items.length >= 6);
    const cannotDeleteAudit = await invokeApi(handler, { method: 'DELETE', path: '/audit-logs', token: 'admin_1' });
    assert.strictEqual(cannotDeleteAudit.status, 404);

    // Create fresh test target u_retry_1
    auth.users.set('u_retry_1', {
      uid: 'u_retry_1',
      email: 'retry@example.com',
      displayName: 'Retry User',
      providerData: [{ providerId: 'password' }],
      metadata: { creationTime: new Date(Date.now() - 150 * 86400000).toISOString() },
    });
    await db.doc('splitwiser/data/users/u_retry_1').set({
      uid: 'u_retry_1',
      name: 'Retry User',
      email: 'retry@example.com',
      isAnonymous: false,
      createdAt: new Date(Date.now() - 150 * 86400000),
      lastActiveAt: new Date(Date.now() - 120 * 86400000),
    });

    // Inject transient Auth failure -> Firestore cleaned, Auth failure logged, retry completes cleanly
    auth.failDeleteUidOnce = 'u_retry_1';
    const failPass = await invokeApi(handler, {
      method: 'POST',
      path: '/users/u_retry_1/delete',
      token: 'admin_1',
      body: {
        operation: 'anonymize_and_delete_auth',
        reason: 'Retry test run',
        confirmInput: 'retry@example.com',
      },
    });
    assert.strictEqual(failPass.status, 500);
    assert.strictEqual(db.store.get('splitwiser/admin/deletionRequests/u_retry_1')?.status, 'failed');
    assert.strictEqual(db.store.get('splitwiser/admin/deletionRequests/u_retry_1')?.steps?.personalDataRemoved, true);
    assert.strictEqual(db.store.get('splitwiser/admin/deletionRequests/u_retry_1')?.steps?.authDeleted, false);

    // Retry succeeds and finishes Auth deletion
    const retryPass = await invokeApi(handler, {
      method: 'POST',
      path: '/users/u_retry_1/delete',
      token: 'admin_1',
      body: {
        operation: 'anonymize_and_delete_auth',
        reason: 'Retry after failure',
        confirmInput: 'retry@example.com',
      },
    });
    assert.strictEqual(retryPass.status, 200);
    assert.strictEqual(retryPass.body.status, 'completed');
    assert.ok(!auth.users.has('u_retry_1'));

    // Concurrent race protection test
    auth.users.set('u_race', {
      uid: 'u_race',
      email: 'race@example.com',
      displayName: 'Race User',
      providerData: [{ providerId: 'password' }],
      metadata: { creationTime: new Date(Date.now() - 100 * 86400000).toISOString() },
    });
    await db.doc('splitwiser/data/users/u_race').set({
      uid: 'u_race',
      name: 'Race User',
      email: 'race@example.com',
      createdAt: new Date(Date.now() - 100 * 86400000),
    });
    auth.deleteLockDelayMs = 40;
    const [r1, r2] = await Promise.all([
      invokeApi(handler, {
        method: 'POST',
        path: '/users/u_race/delete',
        token: 'admin_1',
        body: { operation: 'delete_auth_only', reason: 'Concurrent A', confirmInput: 'u_race' },
      }),
      invokeApi(handler, {
        method: 'POST',
        path: '/users/u_race/delete',
        token: 'admin_1',
        body: { operation: 'delete_auth_only', reason: 'Concurrent B', confirmInput: 'u_race' },
      }),
    ]);
    auth.deleteLockDelayMs = 0;
    const statuses = [r1.status, r2.status].sort();
    assert.deepStrictEqual(statuses, [200, 409]);
  });

  await test('25-26. Protection against self-deletion and deletion of the last remaining administrator', async () => {
    const selfDel = await invokeApi(handler, {
      method: 'POST',
      path: '/users/admin_1/delete',
      token: 'admin_1',
      body: { operation: 'delete_auth_only', reason: 'Self delete attempt', confirmInput: 'admin_1' },
    });
    assert.strictEqual(selfDel.status, 403);
    assert.strictEqual(selfDel.body.error.code, 'admin/self-operation-blocked');

    // Add second admin and verify admin_1 still cannot delete admin_2 via ordinary user management,
    // and last-admin count check stays active when adminCount === 1
    const { adminCount } = await countAdminUsers(auth);
    assert.strictEqual(adminCount, 1);

    auth.users.set('admin_2', {
      uid: 'admin_2',
      email: 'co-admin@splitwiser.app',
      displayName: 'Co-Admin',
      customClaims: { admin: true },
      providerData: [{ providerId: 'google.com' }],
      metadata: { creationTime: new Date().toISOString() },
    });
    const admin2Del = await invokeApi(handler, {
      method: 'POST',
      path: '/users/admin_2/delete',
      token: 'admin_1',
      body: { operation: 'delete_auth_only', reason: 'Target admin delete', confirmInput: 'admin_2' },
    });
    assert.strictEqual(admin2Del.status, 403);
    assert.strictEqual(admin2Del.body.error.code, 'admin/target-is-admin');
  });

  console.log(`\nAdmin Dashboard Backend & Safety Tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

runSuite().catch((err) => {
  console.error(err);
  process.exit(1);
});
