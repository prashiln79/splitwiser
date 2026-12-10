import { Router, provideRouter } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { AdminApiService } from './admin-api.service';
import { AdminAuthService } from './admin-auth.service';
import { AdminDirectFirestoreService } from './admin-direct-firestore.service';
import { AdminPageComponent } from '../pages/admin-page.component';
import { AdminLoginComponent } from './components/admin-login.component';
import { SeoService } from '../services/seo.service';
import { routes } from '../app.routes';

describe('Admin Direct Firestore & Spark Plan Security Boundary', () => {
  it('delegates all AdminApiService calls directly to AdminDirectFirestoreService without Cloud Functions fetch()', async () => {
    const fakeStats = { generatedAt: '2026-12-09T00:00:00Z' } as any;
    const directFsSpy = jasmine.createSpyObj('AdminDirectFirestoreService', [
      'getDashboard',
      'listUsers',
      'listAuditLogs',
    ]);
    directFsSpy.getDashboard.and.resolveTo(fakeStats);
    directFsSpy.listUsers.and.resolveTo({ items: [], nextPageToken: null, hasMore: false, pageSize: 25 });
    directFsSpy.listAuditLogs.and.resolveTo({ items: [], nextCursor: null, hasMore: false });

    TestBed.configureTestingModule({
      providers: [
        AdminApiService,
        { provide: AdminDirectFirestoreService, useValue: directFsSpy },
      ],
    });

    const api = TestBed.inject(AdminApiService);
    const fetchSpy = spyOn(window, 'fetch');

    const stats = await api.getDashboard({ range: '30d' });
    await api.listUsers({ accountType: 'guest' });
    await api.listAuditLogs({ limit: 10 });

    expect(stats).toBe(fakeStats);
    expect(directFsSpy.getDashboard).toHaveBeenCalledWith({ range: '30d' });
    expect(directFsSpy.listUsers).toHaveBeenCalledWith({ accountType: 'guest' });
    expect(directFsSpy.listAuditLogs).toHaveBeenCalledWith({ limit: 10 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('authenticates allowlisted owner email (prashiln79@gmail.com) in Direct Firestore Spark mode', async () => {
    TestBed.configureTestingModule({
      providers: [AdminAuthService],
    });
    const authService = TestBed.inject(AdminAuthService);
    spyOn(authService, 'getFirestoreRuntime').and.rejectWith(new Error('test-skip-firestore'));
    const fetchSpy = spyOn(window, 'fetch');

    const fakeUser = {
      uid: 'owner-uid-1',
      email: 'prashiln79@gmail.com',
      displayName: 'Prashil',
      getIdTokenResult: async () => ({ claims: {}, token: 'ID_TOKEN' }),
    };

    await (authService as any).verifyFirebaseUserSession(fakeUser);
    expect(authService.status()).toBe('authenticated');
    expect(authService.adminSource()).toBe('allowlist');
    expect(authService.adminIdentity()?.email).toBe('prashiln79@gmail.com');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('authenticates Firestore admin registry members (splitwiser/admin/admins/{email}) without Cloud Functions', async () => {
    TestBed.configureTestingModule({
      providers: [AdminAuthService],
    });
    const authService = TestBed.inject(AdminAuthService);
    const fetchSpy = spyOn(window, 'fetch');

    const fakeFs = {
      doc: (_db: any, ...segments: string[]) => segments.join('/'),
      collection: (_db: any, ...segments: string[]) => segments.join('/'),
      serverTimestamp: () => new Date(),
      getDoc: async (path: string) => ({
        exists: () => path === 'splitwiser/admin/admins/ops@example.com',
        data: () => ({ email: 'ops@example.com', active: true }),
      }),
      getDocs: async () => ({
        docs: [{ id: 'ops@example.com', data: () => ({ email: 'ops@example.com', active: true }) }],
      }),
      setDoc: async () => {},
    };
    spyOn(authService, 'getFirestoreRuntime').and.resolveTo({ db: {}, fs: fakeFs });

    const registryAdmin = {
      uid: 'ops-uid-1',
      email: 'ops@example.com',
      displayName: 'Ops Admin',
      getIdTokenResult: async () => ({ claims: {}, token: 'OPS_TOKEN' }),
    };

    await (authService as any).verifyFirebaseUserSession(registryAdmin);
    expect(authService.status()).toBe('authenticated');
    expect(authService.adminSource()).toBe('firestore');
    expect(authService.adminCount()).toBe(2); // prashiln79@gmail.com + ops@example.com
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects unallowlisted user without custom claims or Firestore registry entry', async () => {
    TestBed.configureTestingModule({
      providers: [AdminAuthService],
    });
    const authService = TestBed.inject(AdminAuthService);
    spyOn(authService, 'getFirestoreRuntime').and.rejectWith(new Error('offline'));

    const ordinaryUser = {
      uid: 'user-ordinary-1',
      email: 'ordinary@example.com',
      displayName: 'Ordinary User',
      getIdTokenResult: async () => ({ claims: {}, token: 'USER_TOKEN' }),
    };

    await (authService as any).verifyFirebaseUserSession(ordinaryUser);
    expect(authService.status()).toBe('unauthorized');
    expect(authService.isAuthenticated()).toBeFalse();
  });

  it('avoids composite-index queries when filtering guest/permanent users or audit logs in Spark mode', async () => {
    const recordedQueries: { filters: number; orders: number }[] = [];
    const fakeFs = {
      collection: (_db: any, ...segments: string[]) => ({ col: segments.join('/') }),
      doc: (_db: any, ...segments: string[]) => ({ doc: segments.join('/') }),
      where: (field: string, op: string, value: any) => ({ kind: 'where', field, op, value }),
      orderBy: (field: string, dir: string) => ({ kind: 'orderBy', field, dir }),
      limit: (n: number) => ({ kind: 'limit', n }),
      startAfter: (snap: any) => ({ kind: 'startAfter', snap }),
      query: (_col: any, ...constraints: any[]) => {
        const filters = constraints.filter((c) => c?.kind === 'where').length;
        const orders = constraints.filter((c) => c?.kind === 'orderBy').length;
        recordedQueries.push({ filters, orders });
        return { constraints };
      },
      getDocs: async () => ({ empty: true, docs: [] }),
      getDoc: async () => ({ exists: () => false, data: () => ({}) }),
    };

    const authStub = {
      adminIdentity: () => ({ uid: 'owner-uid', email: 'prashiln79@gmail.com', displayName: 'Owner', authTime: null }),
      thresholds: () => ({
        activeMaxDays: 29,
        recentInactiveMaxDays: 89,
        inactiveMaxDays: 179,
        deletionCandidateDays: 90,
        recentlyCreatedGraceDays: 14,
      }),
      getFirestoreRuntime: async () => ({ db: {}, fs: fakeFs }),
    };

    TestBed.configureTestingModule({
      providers: [
        AdminDirectFirestoreService,
        { provide: AdminAuthService, useValue: authStub },
      ],
    });

    const directFs = TestBed.inject(AdminDirectFirestoreService);
    await directFs.listUsers({ accountType: 'guest', usageFilter: 'engaged', sortBy: 'createdAt', sortDir: 'desc' });
    await directFs.listUsers({ accountType: 'all', usageFilter: 'zero_activity', sortBy: 'lastActiveAt', sortDir: 'desc' });
    await directFs.listAuditLogs({ actionType: 'admin_login', targetUid: 'u1' });

    expect(recordedQueries.length).toBeGreaterThanOrEqual(3);
    for (const q of recordedQueries) {
      expect(q.filters + q.orders).toBeLessThanOrEqual(1);
    }
  });

  it('renders login gate instead of dashboard workspace when AdminAuthService is unauthenticated', async () => {
    const seoSpy = jasmine.createSpyObj('SeoService', ['update']);
    await TestBed.configureTestingModule({
      imports: [AdminPageComponent, AdminLoginComponent],
      providers: [
        provideRouter([]),
        { provide: SeoService, useValue: seoSpy },
      ],
    }).compileComponents();

    const authService = TestBed.inject(AdminAuthService);
    expect(authService.status()).toBe('signed_out');

    const fixture = TestBed.createComponent(AdminPageComponent);
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(text).toContain('Splitwiser Administrator Sign-In');
    expect(text).toContain('Continue with Google Administrator Account');
    expect(text).not.toContain('All Registered Users');
    expect(text).not.toContain('Cloud Functions');
    expect(seoSpy.update).toHaveBeenCalledWith(jasmine.objectContaining({ robots: 'noindex, nofollow' }));
  });

  it('registers /admin and dynamic /admin/users/:uid routes cleanly in Router', () => {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes)],
    });
    const router = TestBed.inject(Router);
    const paths = router.config.map((r) => r.path);
    expect(paths).toContain('admin');
    expect(paths).toContain('admin/users');
    expect(paths).toContain('admin/users/:uid');
    expect(paths).toContain('admin/settings');
  });
});
