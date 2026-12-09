import { isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, PLATFORM_ID, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AdminApiService } from '../admin/admin-api.service';
import { AdminAuthService } from '../admin/admin-auth.service';
import type { AdminDashboardStats, AdminSectionId } from '../admin/admin.models';
import { AdminAuditLogsComponent } from '../admin/components/admin-audit-logs.component';
import { AdminDashboardOverviewComponent } from '../admin/components/admin-dashboard-overview.component';
import { AdminDeletionReviewComponent } from '../admin/components/admin-deletion-review.component';
import { AdminLoginComponent } from '../admin/components/admin-login.component';
import { AdminSettingsComponent } from '../admin/components/admin-settings.component';
import { AdminUserDetailComponent } from '../admin/components/admin-user-detail.component';
import { AdminUsersTableComponent } from '../admin/components/admin-users-table.component';
import { SeoService } from '../services/seo.service';

interface NavItem {
  id: Exclude<AdminSectionId, 'user-detail'>;
  label: string;
  routePath: string;
}

const ADMIN_NAV_ITEMS: readonly NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', routePath: '/admin' },
  { id: 'users', label: 'All Users', routePath: '/admin/users' },
  { id: 'active', label: 'Active Users', routePath: '/admin/active' },
  { id: 'inactive', label: 'Inactive Users', routePath: '/admin/inactive' },
  { id: 'guests', label: 'Guest Users', routePath: '/admin/guests' },
  { id: 'deletion-review', label: 'Deletion Review', routePath: '/admin/deletion-review' },
  { id: 'audit-logs', label: 'Audit Logs', routePath: '/admin/audit-logs' },
  { id: 'settings', label: 'Settings', routePath: '/admin/settings' },
];

@Component({
  selector: 'app-admin-page',
  imports: [
    AdminLoginComponent,
    AdminDashboardOverviewComponent,
    AdminUsersTableComponent,
    AdminUserDetailComponent,
    AdminDeletionReviewComponent,
    AdminAuditLogsComponent,
    AdminSettingsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="min-h-[75vh] bg-[var(--surface-subtle)]/45 py-6 sm:py-8">
      <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        @if (!authService.isAuthenticated()) {
          <app-admin-login />
        } @else {
          <!-- Authenticated SaaS Admin Shell -->
          <div class="flex flex-col gap-6 lg:flex-row">
            <!-- Mobile Sidebar Toggle -->
            <div class="flex items-center justify-between rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 lg:hidden">
              <div>
                <p class="text-xs font-bold text-[var(--accent)] uppercase">Admin Console</p>
                <p class="text-sm font-black text-[var(--text-strong)]">{{ pageTitle() }}</p>
              </div>
              <button
                type="button"
                (click)="mobileNavOpen.set(!mobileNavOpen())"
                class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs font-bold text-[var(--text-strong)]"
              >
                {{ mobileNavOpen() ? 'Close Menu' : 'Navigation' }}
              </button>
            </div>

            <!-- Sidebar -->
            <aside
              [class]="(mobileNavOpen() ? 'block' : 'hidden') + ' lg:block lg:w-64 lg:shrink-0'"
              aria-label="Admin workspace navigation"
            >
              <div class="sticky top-6 space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
                <div class="border-b border-[var(--border)] pb-3">
                  <span class="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-bold tracking-wider text-[var(--accent)] uppercase">
                    Verified Admin &bull; {{ authService.adminSource() || 'allowlist' }}
                  </span>
                  <p class="mt-2 truncate text-xs font-extrabold text-[var(--text-strong)]">
                    {{ authService.adminIdentity()?.email || authService.adminIdentity()?.uid }}
                  </p>
                  <p class="mt-1 text-[11px] font-semibold text-[var(--text-muted)]">
                    {{ authService.backendMode() === 'backend' ? 'Cloud Functions (Admin SDK)' : 'Direct Firestore (Spark Free Tier)' }}
                  </p>
                </div>

                <nav class="space-y-1">
                  @for (item of navItems; track item.id) {
                    <button
                      type="button"
                      (click)="goToSection(item.id)"
                      [class]="activeSection() === item.id || (activeSection() === 'user-detail' && item.id === 'users')
                        ? 'flex w-full items-center justify-between rounded-xl bg-[var(--accent)] px-3 py-2 text-left text-xs font-bold text-[var(--accent-contrast)]'
                        : 'flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-bold text-[var(--text-strong)] hover:bg-[var(--surface-subtle)]'"
                    >
                      <span>{{ item.label }}</span>
                    </button>
                  }
                </nav>

                <div class="border-t border-[var(--border)] pt-3">
                  <button
                    type="button"
                    (click)="authService.signOut()"
                    class="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs font-bold text-rose-700 hover:border-rose-500/40 dark:text-rose-300"
                  >
                    Sign Out Safely
                  </button>
                </div>
              </div>
            </aside>

            <!-- Main Content Workspace -->
            <section class="min-w-0 flex-1 space-y-5">
              <div class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4">
                <div>
                  <span class="text-[11px] font-bold tracking-wider text-[var(--accent)] uppercase">
                    Splitwiser Operations &bull; Internal
                  </span>
                  <h1 class="mt-0.5 text-xl font-black tracking-tight text-[var(--text-strong)] sm:text-2xl">
                    {{ pageTitle() }}
                  </h1>
                </div>
                <span class="rounded-full border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1 text-xs font-semibold text-[var(--text-strong)]">
                  {{ authService.backendMode() === 'backend' ? 'Backend Cloud Functions (Admin SDK)' : 'Direct Firestore Mode (Spark Free Tier)' }}
                </span>
              </div>

              @switch (activeSection()) {
                @case ('dashboard') {
                  <app-admin-dashboard-overview
                    [stats]="dashboardStats()"
                    [loading]="dashboardLoading()"
                    [error]="dashboardError()"
                    (rangeChanged)="onDashboardRangeChange($event)"
                    (refreshMetrics)="loadDashboard(true)"
                    (navigateSection)="goToSection($event)"
                  />
                }
                @case ('users') {
                  <app-admin-users-table
                    mode="all"
                    (inspectUser)="openUserDetail($event)"
                  />
                }
                @case ('active') {
                  <app-admin-users-table
                    mode="active"
                    (inspectUser)="openUserDetail($event)"
                  />
                }
                @case ('inactive') {
                  <app-admin-users-table
                    mode="inactive"
                    (inspectUser)="openUserDetail($event)"
                  />
                }
                @case ('guests') {
                  <app-admin-users-table
                    mode="guests"
                    (inspectUser)="openUserDetail($event)"
                  />
                }
                @case ('user-detail') {
                  @if (selectedUserUid()) {
                    <app-admin-user-detail
                      [uid]="selectedUserUid()!"
                      (back)="goToSection('users')"
                      (deleted)="onUserDeleted()"
                    />
                  }
                }
                @case ('deletion-review') {
                  <app-admin-deletion-review
                    (inspectUser)="openUserDetail($event)"
                  />
                }
                @case ('audit-logs') {
                  <app-admin-audit-logs />
                }
                @case ('settings') {
                  <app-admin-settings />
                }
              }
            </section>
          </div>
        }
      </div>
    </div>
  `,
})
export class AdminPageComponent implements OnInit {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly seo = inject(SeoService);
  private readonly api = inject(AdminApiService);
  readonly authService = inject(AdminAuthService);

  readonly navItems = ADMIN_NAV_ITEMS;
  readonly mobileNavOpen = signal(false);

  readonly activeSection = signal<AdminSectionId>('dashboard');
  readonly selectedUserUid = signal<string | null>(null);

  readonly dashboardStats = signal<AdminDashboardStats | null>(null);
  readonly dashboardLoading = signal(false);
  readonly dashboardError = signal<string | null>(null);
  private currentRange: { range: string; start?: string | null; end?: string | null } = {
    range: '30d',
  };

  readonly pageTitle = computed(() => {
    switch (this.activeSection()) {
      case 'dashboard':
        return 'Dashboard Overview';
      case 'users':
        return 'All Registered Users';
      case 'active':
        return 'Active Users';
      case 'inactive':
        return 'Inactive User Management';
      case 'guests':
        return 'Guest / Anonymous Accounts';
      case 'user-detail':
        return 'User Profile & Safety Review';
      case 'deletion-review':
        return 'Pending & Failed Deletion Review';
      case 'audit-logs':
        return 'Administrative Audit Logs';
      case 'settings':
        return 'Admin Settings & Security';
    }
  });

  constructor() {
    this.seo.update({
      title: 'Splitwiser Admin Console',
      description: 'Internal Splitwiser administrative user management and analytics console.',
      path: '/admin',
      robots: 'noindex, nofollow',
    });

    effect(() => {
      if (
        isPlatformBrowser(this.platformId) &&
        this.authService.isAuthenticated() &&
        this.activeSection() === 'dashboard' &&
        !this.dashboardStats() &&
        !this.dashboardLoading() &&
        !this.dashboardError()
      ) {
        void this.loadDashboard(false);
      }
    });
  }

  ngOnInit(): void {
    this.route.data.subscribe((data) => {
      const section = (data['adminSection'] as AdminSectionId) || 'dashboard';
      this.activeSection.set(section);
      if (section === 'dashboard' && this.authService.isAuthenticated() && !this.dashboardStats()) {
        void this.loadDashboard(false);
      }
    });

    this.route.queryParamMap.subscribe((qp) => {
      const uid = qp.get('uid');
      if (uid) {
        this.selectedUserUid.set(uid);
        this.activeSection.set('user-detail');
      }
    });

    this.route.paramMap.subscribe((pm) => {
      const uid = pm.get('uid');
      if (uid) {
        this.selectedUserUid.set(uid);
        this.activeSection.set('user-detail');
      }
    });

    if (isPlatformBrowser(this.platformId)) {
      void this.initAuthAndDashboard();
    }
  }

  private async initAuthAndDashboard(): Promise<void> {
    await this.authService.ensureInitialized();
    // Poll briefly for auth completion if still verifying on first mount
    if (this.authService.isAuthenticated()) {
      if (this.activeSection() === 'dashboard') {
        void this.loadDashboard(false);
      }
    }
  }

  goToSection(section: AdminSectionId): void {
    this.mobileNavOpen.set(false);
    const navMatch = ADMIN_NAV_ITEMS.find((i) => i.id === section);
    if (navMatch) {
      this.selectedUserUid.set(null);
      this.activeSection.set(section);
      void this.router.navigate([navMatch.routePath]);
      if (section === 'dashboard' && this.authService.isAuthenticated()) {
        void this.loadDashboard(false);
      }
    }
  }

  openUserDetail(uid: string): void {
    this.mobileNavOpen.set(false);
    this.selectedUserUid.set(uid);
    this.activeSection.set('user-detail');
    void this.router.navigate(['/admin/user'], { queryParams: { uid } });
  }

  onUserDeleted(): void {
    // Refresh dashboard aggregates on next visit cleanly
    this.dashboardStats.set(null);
  }

  onDashboardRangeChange(evt: { range: string; start?: string | null; end?: string | null }): void {
    this.currentRange = evt;
    void this.loadDashboard(true);
  }

  async loadDashboard(forceRebuild: boolean): Promise<void> {
    if (!this.authService.isAuthenticated()) return;
    this.dashboardLoading.set(true);
    this.dashboardError.set(null);
    try {
      const stats = forceRebuild
        ? await this.api.rebuildDashboard(this.currentRange)
        : await this.api.getDashboard(this.currentRange);
      this.dashboardStats.set(stats);
    } catch (err: any) {
      this.dashboardError.set(err?.message || 'Failed to load dashboard statistics.');
    } finally {
      this.dashboardLoading.set(false);
    }
  }
}
