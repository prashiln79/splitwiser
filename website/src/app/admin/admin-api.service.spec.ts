import { provideRouter } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { AdminApiError, AdminApiService } from './admin-api.service';
import { AdminAuthService } from './admin-auth.service';
import { AdminDirectFirestoreService } from './admin-direct-firestore.service';
import { AdminPageComponent } from '../pages/admin-page.component';
import { AdminLoginComponent } from './components/admin-login.component';
import { SeoService } from '../services/seo.service';

describe('AdminApiService & Admin UI security boundary', () => {
  it('sends Bearer ID token to backend endpoints and retries once after 401 refresh', async () => {
    const authStub = {
      apiBaseUrl: () => 'https://us-central1-money-manager-b394e.cloudfunctions.net/adminApi',
      backendMode: () => 'backend',
      thresholds: () => ({
        activeMaxDays: 29,
        recentInactiveMaxDays: 89,
        inactiveMaxDays: 179,
        deletionCandidateDays: 90,
        recentlyCreatedGraceDays: 14,
      }),
      getFreshIdToken: jasmine.createSpy('getFreshIdToken').and.returnValues(
        Promise.resolve('EXPIRED_TOKEN_ONCE'),
        Promise.resolve('FRESH_ADMIN_TOKEN')
      ),
      handleBackendAuthFailure: jasmine.createSpy('handleBackendAuthFailure').and.resolveTo(),
    };

    TestBed.configureTestingModule({
      providers: [
        AdminApiService,
        { provide: AdminAuthService, useValue: authStub },
      ],
    });

    const api = TestBed.inject(AdminApiService);
    const originalFetch = window.fetch;
    let callCount = 0;

    spyOn(window, 'fetch').and.callFake(async (_input: RequestInfo | URL, init?: RequestInit) => {
      callCount += 1;
      const authHeader = (init?.headers as Record<string, string>)?.['Authorization'];
      if (callCount === 1) {
        expect(authHeader).toBe('Bearer EXPIRED_TOKEN_ONCE');
        return new Response(JSON.stringify({ error: { code: 'auth/id-token-expired', message: 'Expired' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      expect(authHeader).toBe('Bearer FRESH_ADMIN_TOKEN');
      return new Response(JSON.stringify({ items: [], nextCursor: null, hasMore: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    try {
      const res = await api.listAuditLogs();
      expect(res.items.length).toBe(0);
      expect(callCount).toBe(2);
      expect(authStub.getFreshIdToken).toHaveBeenCalledTimes(2);
    } finally {
      window.fetch = originalFetch;
    }
  });

  it('notifies AdminAuthService and throws AdminApiError when backend rejects non-admin user (403)', async () => {
    const authStub = {
      apiBaseUrl: () => 'https://us-central1-money-manager-b394e.cloudfunctions.net/adminApi',
      backendMode: () => 'backend',
      thresholds: () => ({
        activeMaxDays: 29,
        recentInactiveMaxDays: 89,
        inactiveMaxDays: 179,
        deletionCandidateDays: 90,
        recentlyCreatedGraceDays: 14,
      }),
      getFreshIdToken: jasmine.createSpy('getFreshIdToken').and.resolveTo('NON_ADMIN_TOKEN'),
      handleBackendAuthFailure: jasmine.createSpy('handleBackendAuthFailure').and.resolveTo(),
    };

    TestBed.configureTestingModule({
      providers: [
        AdminApiService,
        { provide: AdminAuthService, useValue: authStub },
      ],
    });

    const api = TestBed.inject(AdminApiService);
    const originalFetch = window.fetch;
    spyOn(window, 'fetch').and.resolveTo(
      new Response(
        JSON.stringify({ error: { code: 'auth/admin-claim-required', message: 'Forbidden' } }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      )
    );

    try {
      let caught: any = null;
      try {
        await api.getDashboard();
      } catch (err) {
        caught = err;
      }
      expect(caught instanceof AdminApiError).toBeTrue();
      expect(caught.status).toBe(403);
      expect(authStub.handleBackendAuthFailure).toHaveBeenCalledWith(
        403,
        'auth/admin-claim-required',
        'Forbidden'
      );
    } finally {
      window.fetch = originalFetch;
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

    const fixture = TestBed.createComponent(AdminPageComponent);
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(text).toContain('Splitwiser Administrator Sign-In');
    expect(text).not.toContain('All Registered Users');
    expect(seoSpy.update).toHaveBeenCalledWith(jasmine.objectContaining({ robots: 'noindex, nofollow' }));
  });

  it('delegates dashboard requests to AdminDirectFirestoreService when backendMode is direct_firestore', async () => {
    const authStub = {
      apiBaseUrl: () => 'https://us-central1-money-manager-b394e.cloudfunctions.net/adminApi',
      backendMode: () => 'direct_firestore',
      thresholds: () => ({
        activeMaxDays: 29,
        recentInactiveMaxDays: 89,
        inactiveMaxDays: 179,
        deletionCandidateDays: 90,
        recentlyCreatedGraceDays: 14,
      }),
    };
    const fakeStats = { generatedAt: '2026-12-09T00:00:00Z' } as any;
    const directFsSpy = jasmine.createSpyObj('AdminDirectFirestoreService', ['getDashboard']);
    directFsSpy.getDashboard.and.resolveTo(fakeStats);

    TestBed.configureTestingModule({
      providers: [
        AdminApiService,
        { provide: AdminAuthService, useValue: authStub },
        { provide: AdminDirectFirestoreService, useValue: directFsSpy },
      ],
    });

    const api = TestBed.inject(AdminApiService);
    const fetchSpy = spyOn(window, 'fetch');

    const res = await api.getDashboard({ range: '30d' });
    expect(res).toBe(fakeStats);
    expect(directFsSpy.getDashboard).toHaveBeenCalledWith({ range: '30d' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('authenticates allowlisted owner email (prashiln79@gmail.com) in direct_firestore Spark mode', async () => {
    TestBed.configureTestingModule({
      providers: [AdminAuthService],
    });
    const authService = TestBed.inject(AdminAuthService);
    spyOn(authService, 'getFirestoreRuntime').and.rejectWith(new Error('test-skip-firestore'));

    const fakeUser = {
      uid: 'owner-uid-1',
      email: 'prashiln79@gmail.com',
      displayName: 'Prashil',
      getIdTokenResult: async () => ({ claims: {}, token: 'ID_TOKEN' }),
    };

    await (authService as any).verifyFirebaseUserSession(fakeUser);
    expect(authService.status()).toBe('authenticated');
    expect(authService.backendMode()).toBe('direct_firestore');
    expect(authService.adminSource()).toBe('allowlist');
    expect(authService.adminIdentity()?.email).toBe('prashiln79@gmail.com');
  });

  it('falls back seamlessly to direct_firestore mode when custom claim exists but Cloud Functions /me is unreachable', async () => {
    TestBed.configureTestingModule({
      providers: [AdminAuthService],
    });
    const authService = TestBed.inject(AdminAuthService);
    spyOn(authService, 'getFirestoreRuntime').and.rejectWith(new Error('test-skip-firestore'));
    spyOn(window, 'fetch').and.rejectWith(new TypeError('Failed to fetch'));

    const fakeClaimUser = {
      uid: 'claim-admin-1',
      email: 'ops@example.com',
      displayName: 'Ops Admin',
      getIdTokenResult: async () => ({ claims: { admin: true }, token: 'CLAIM_TOKEN' }),
    };

    await (authService as any).verifyFirebaseUserSession(fakeClaimUser);
    expect(authService.status()).toBe('authenticated');
    expect(authService.backendMode()).toBe('direct_firestore');
    expect(authService.adminSource()).toBe('claim');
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
});
