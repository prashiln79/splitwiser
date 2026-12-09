import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { formatDateTime } from '../admin-helpers';
import type { AdminDashboardStats, AdminSectionId } from '../admin.models';

@Component({
  selector: 'app-admin-dashboard-overview',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-6">
      <!-- Filter Bar & Rebuild Controls -->
      <div class="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div class="flex flex-wrap items-center gap-2">
          @for (opt of rangeOptions; track opt.id) {
            <button
              type="button"
              (click)="selectRange(opt.id)"
              [class]="selectedRange() === opt.id
                ? 'rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-bold text-[var(--accent-contrast)]'
                : 'rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs font-bold text-[var(--text-strong)] hover:border-[var(--accent)]'"
            >
              {{ opt.label }}
            </button>
          }

          @if (selectedRange() === 'custom') {
            <div class="flex flex-wrap items-center gap-2 pl-1">
              <input
                type="date"
                aria-label="Custom start date"
                [ngModel]="customStart()"
                (ngModelChange)="customStart.set($event)"
                class="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs text-[var(--text-strong)]"
              />
              <span class="text-xs text-[var(--text-muted)]">to</span>
              <input
                type="date"
                aria-label="Custom end date"
                [ngModel]="customEnd()"
                (ngModelChange)="customEnd.set($event)"
                class="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs text-[var(--text-strong)]"
              />
              <button
                type="button"
                (click)="applyCustomRange()"
                class="rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-bold text-[var(--accent-contrast)]"
              >
                Apply
              </button>
            </div>
          }
        </div>

        <div class="flex flex-wrap items-center gap-2.5">
          @if (stats()) {
            <span class="text-xs text-[var(--text-muted)]">
              Updated {{ formatTs(stats()!.generatedAt) }}
              @if (stats()!.servedFromCache) {
                <span>(cached)</span>
              }
            </span>
          }
          <button
            type="button"
            (click)="refreshMetrics.emit(true)"
            [disabled]="loading()"
            class="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs font-bold text-[var(--text-strong)] hover:border-[var(--accent)] disabled:opacity-50"
          >
            {{ loading() ? 'Refreshing...' : 'Rebuild Aggregates' }}
          </button>
        </div>
      </div>

      @if (error()) {
        <div class="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-4 text-sm text-rose-800 dark:text-rose-200">
          {{ error() }}
        </div>
      }

      @if (loading() && !stats()) {
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          @for (n of [1,2,3,4,5,6,7,8]; track n) {
            <div class="h-28 animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-5"></div>
          }
        </div>
      } @else if (stats(); as s) {
        <!-- Section 1: User Statistics (Lifetime + Active / Inactive Health) -->
        <div>
          <div class="mb-3 flex items-center justify-between">
            <h2 class="text-base font-extrabold text-[var(--text-strong)]">User Directory &amp; Engagement</h2>
            <span class="text-xs text-[var(--text-muted)]">
              Active threshold: &le;{{ s.thresholds.activeMaxDays }}d app activity &bull; Deletion candidate: &ge;{{ s.thresholds.deletionCandidateDays }}d
            </span>
          </div>

          <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <p class="text-xs font-bold tracking-wider text-[var(--text-muted)] uppercase">Splitwiser Users (/splitwiser/data/users)</p>
              <p class="mt-2 text-3xl font-black text-[var(--text-strong)]">{{ s.userStatistics.totalRegisteredUsers }}</p>
              <p class="mt-2 text-xs text-[var(--text-muted)]">
                {{ s.userStatistics.permanentRegisteredAccounts }} permanent &bull; {{ s.userStatistics.anonymousGuestAccounts }} guest
              </p>
              <p class="mt-1 text-[11px] text-[var(--text-muted)]">
                {{ s.userStatistics.splitwiserEngagedUsers ?? 0 }} with groups/friends &bull; {{ s.userStatistics.splitwiserZeroActivityUsers ?? s.productUsage.lifetime.usersWithNoGroups }} 0-activity
              </p>
            </div>

            <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <p class="text-xs font-bold tracking-wider text-[var(--text-muted)] uppercase">New Signups (Today / 7d / 30d)</p>
              <p class="mt-2 text-3xl font-black text-[var(--accent)]">{{ s.userStatistics.newUsersInRange }}</p>
              <p class="mt-2 text-xs text-[var(--text-muted)]">
                Today: {{ s.userStatistics.newUsersToday }} &bull; 7d: {{ s.userStatistics.newUsersThisWeek }} &bull; 30d: {{ s.userStatistics.newUsersThisMonth }}
              </p>
            </div>

            <button
              type="button"
              (click)="navigateSection.emit('active')"
              class="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-5 text-left transition hover:border-emerald-500"
            >
              <p class="text-xs font-bold tracking-wider text-emerald-700 uppercase dark:text-emerald-300">Verified Active (7d / 30d)</p>
              <p class="mt-2 text-3xl font-black text-emerald-700 dark:text-emerald-300">
                {{ s.userStatistics.activeLast30Days }}
              </p>
              <p class="mt-2 text-xs text-[var(--text-muted)]">
                Last 7d: {{ s.userStatistics.activeLast7Days }} &bull; Based on app <code>lastActiveAt</code>
              </p>
            </button>

            <button
              type="button"
              (click)="navigateSection.emit('inactive')"
              class="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-5 text-left transition hover:border-amber-500"
            >
              <p class="text-xs font-bold tracking-wider text-amber-700 uppercase dark:text-amber-300">Deletion Candidates</p>
              <p class="mt-2 text-3xl font-black text-amber-700 dark:text-amber-300">
                {{ s.userStatistics.deletionCandidates }}
              </p>
              <p class="mt-2 text-xs text-[var(--text-muted)]">
                90d+: {{ s.userStatistics.inactive90Days }} &bull; 180d+: {{ s.userStatistics.inactive180Days }} &bull; Disabled: {{ s.userStatistics.disabledAccounts }}
              </p>
            </button>
          </div>

          <!-- Separate Activity Telemetry Breakdown -->
          <div class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3">
              <p class="text-xs font-semibold text-[var(--text-muted)]">Recently Inactive (30–89d)</p>
              <p class="mt-1 text-lg font-extrabold text-[var(--text-strong)]">{{ s.userStatistics.recentlyInactive30to89Days }}</p>
            </div>
            <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3">
              <p class="text-xs font-semibold text-[var(--text-muted)]">Newly Created (&le;14d, No Post-Signup Ping)</p>
              <p class="mt-1 text-lg font-extrabold text-[var(--text-strong)]">{{ s.userStatistics.recentlyCreatedPendingActivityCount }}</p>
            </div>
            <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3">
              <p class="text-xs font-semibold text-[var(--text-muted)]">Never Signed In / Never Opened App</p>
              <p class="mt-1 text-lg font-extrabold text-[var(--text-strong)]">
                {{ s.userStatistics.neverSignedInCount }} / {{ s.userStatistics.neverOpenedAppCount }}
              </p>
            </div>
            <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3">
              <p class="text-xs font-semibold text-[var(--text-muted)]">Activity Data Unavailable</p>
              <p class="mt-1 text-lg font-extrabold text-[var(--text-strong)]">{{ s.userStatistics.activityDataUnavailableCount }}</p>
            </div>
          </div>
        </div>

        <!-- Section 2: Product Usage (Lifetime vs Period Explicitly Separated) -->
        <div class="grid gap-5 lg:grid-cols-2">
          <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <div class="flex items-center justify-between">
              <h3 class="text-sm font-extrabold text-[var(--text-strong)]">Product Usage — Lifetime Totals</h3>
              <span class="rounded-full bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-bold text-[var(--text-muted)]">All-Time</span>
            </div>
            <div class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                <p class="text-xs text-[var(--text-muted)]">Total Groups</p>
                <p class="mt-1 text-xl font-black text-[var(--text-strong)]">{{ s.productUsage.lifetime.totalGroupsCreated }}</p>
                <p class="text-[11px] text-[var(--text-muted)]">{{ s.productUsage.lifetime.activeGroupsCount }} active</p>
              </div>
              <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                <p class="text-xs text-[var(--text-muted)]">Shared Expenses</p>
                <p class="mt-1 text-xl font-black text-[var(--text-strong)]">{{ s.productUsage.lifetime.totalSharedExpenses }}</p>
              </div>
              <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                <p class="text-xs text-[var(--text-muted)]">Personal Expenses</p>
                <p class="mt-1 text-xl font-black text-[var(--text-strong)]">{{ s.productUsage.lifetime.totalPersonalExpenses }}</p>
              </div>
              <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                <p class="text-xs text-[var(--text-muted)]">Settlements</p>
                <p class="mt-1 text-xl font-black text-[var(--text-strong)]">{{ s.productUsage.lifetime.totalSettlements }}</p>
              </div>
              <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                <p class="text-xs text-[var(--text-muted)]">Avg Groups / Active User</p>
                <p class="mt-1 text-xl font-black text-[var(--text-strong)]">
                  {{ s.productUsage.lifetime.averageGroupsPerActiveUser ?? 'N/A' }}
                </p>
              </div>
              <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                <p class="text-xs text-[var(--text-muted)]">Avg Expenses / Active User</p>
                <p class="mt-1 text-xl font-black text-[var(--text-strong)]">
                  {{ s.productUsage.lifetime.averageExpensesPerActiveUser ?? 'N/A' }}
                </p>
              </div>
            </div>
            <div class="mt-3 flex flex-wrap gap-4 text-xs text-[var(--text-muted)]">
              <span>Users with 0 groups: <strong class="text-[var(--text-strong)]">{{ s.productUsage.lifetime.usersWithNoGroups }}</strong></span>
              <span>Users with 0 expenses: <strong class="text-[var(--text-strong)]">{{ s.productUsage.lifetime.usersWithNoExpenses }}</strong></span>
            </div>
          </div>

          <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <div class="flex items-center justify-between">
              <h3 class="text-sm font-extrabold text-[var(--text-strong)]">Product Activity — Selected Period ({{ s.productUsage.period.range }})</h3>
              <span class="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--accent)]">Period Filter</span>
            </div>
            <div class="mt-4 grid grid-cols-2 gap-3">
              <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5">
                <p class="text-xs text-[var(--text-muted)]">Groups Created in Period</p>
                <p class="mt-1 text-2xl font-black text-[var(--text-strong)]">{{ s.productUsage.period.groupsCreated }}</p>
              </div>
              <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5">
                <p class="text-xs text-[var(--text-muted)]">Shared Expenses in Period</p>
                <p class="mt-1 text-2xl font-black text-[var(--text-strong)]">{{ s.productUsage.period.sharedExpenses }}</p>
              </div>
              <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5">
                <p class="text-xs text-[var(--text-muted)]">Personal Expenses in Period</p>
                <p class="mt-1 text-2xl font-black text-[var(--text-strong)]">{{ s.productUsage.period.personalExpenses }}</p>
              </div>
              <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5">
                <p class="text-xs text-[var(--text-muted)]">Settlements in Period</p>
                <p class="mt-1 text-2xl font-black text-[var(--text-strong)]">{{ s.productUsage.period.settlements }}</p>
              </div>
            </div>
            <p class="mt-3 text-xs text-[var(--text-muted)]">
              Window: {{ s.productUsage.period.startIso.slice(0, 10) }} &rarr; {{ s.productUsage.period.endIso.slice(0, 10) }}
            </p>
          </div>
        </div>

        <!-- Section 3: Growth Analytics & Retention -->
        <div class="grid gap-5 lg:grid-cols-3">
          <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <h3 class="text-sm font-extrabold text-[var(--text-strong)]">Daily New Signups ({{ s.range.range }})</h3>
            @if (s.growthAnalytics.dailyRegistrations.length === 0) {
              <p class="mt-4 text-xs text-[var(--text-muted)]">No registrations recorded inside this date range.</p>
            } @else {
              <div class="mt-4 space-y-2">
                @for (pt of recentDaily(); track pt.date) {
                  <div class="flex items-center gap-2 text-xs">
                    <span class="w-24 shrink-0 font-mono text-[var(--text-muted)]">{{ pt.date }}</span>
                    <div class="h-2.5 flex-1 overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                      <div
                        class="h-full rounded-full bg-[var(--accent)]"
                        [style.width.%]="(pt.count / maxDailyCount()) * 100"
                      ></div>
                    </div>
                    <span class="w-8 text-right font-bold text-[var(--text-strong)]">{{ pt.count }}</span>
                  </div>
                }
              </div>
            }
          </div>

          <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <h3 class="text-sm font-extrabold text-[var(--text-strong)]">Monthly Signups &amp; Weekly Pace</h3>
            @if (s.growthAnalytics.monthlyRegistrations.length === 0) {
              <p class="mt-4 text-xs text-[var(--text-muted)]">No historical monthly registration records found.</p>
            } @else {
              <div class="mt-4 space-y-2">
                @for (m of s.growthAnalytics.monthlyRegistrations; track m.month) {
                  <div class="flex items-center gap-2 text-xs">
                    <span class="w-16 shrink-0 font-mono text-[var(--text-muted)]">{{ m.month }}</span>
                    <div class="h-2.5 flex-1 overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                      <div
                        class="h-full rounded-full bg-sky-600"
                        [style.width.%]="(m.count / maxMonthlyCount()) * 100"
                      ></div>
                    </div>
                    <span class="w-8 text-right font-bold text-[var(--text-strong)]">{{ m.count }}</span>
                  </div>
                }
              </div>
            }
            @if (s.growthAnalytics.weeklyRegistrations.length > 0) {
              <p class="mt-4 text-[11px] font-semibold text-[var(--text-muted)]">
                Latest week ({{ s.growthAnalytics.weeklyRegistrations[s.growthAnalytics.weeklyRegistrations.length - 1].week }}):
                {{ s.growthAnalytics.weeklyRegistrations[s.growthAnalytics.weeklyRegistrations.length - 1].count }} signups
              </p>
            }
          </div>

          <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <h3 class="text-sm font-extrabold text-[var(--text-strong)]">Verified Retention Cohorts</h3>
            <p class="mt-1.5 text-xs text-[var(--text-muted)]">{{ s.growthAnalytics.retention.note }}</p>
            @if (!s.growthAnalytics.retention.reliable) {
              <div class="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-4 text-xs text-[var(--text-muted)]">
                Insufficient verified <code>lastActiveAt</code> retention telemetry yet. No simulated retention metrics are shown.
              </div>
            } @else {
              <div class="mt-4 overflow-x-auto">
                <table class="w-full text-left text-xs">
                  <thead>
                    <tr class="border-b border-[var(--border)] text-[var(--text-muted)]">
                      <th class="py-1.5 font-bold">Cohort</th>
                      <th class="py-1.5 font-bold">Verified</th>
                      <th class="py-1.5 font-bold">7d+</th>
                      <th class="py-1.5 font-bold">30d+</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (c of s.growthAnalytics.retention.cohorts; track c.month) {
                      <tr class="border-b border-[var(--border)]/60">
                        <td class="py-1.5 font-mono text-[var(--text-strong)]">{{ c.month }}</td>
                        <td class="py-1.5">{{ c.verifiedTelemetryCount }}/{{ c.cohortSize }}</td>
                        <td class="py-1.5 font-bold text-emerald-600">{{ c.retention7dPct !== null ? c.retention7dPct + '%' : '—' }}</td>
                        <td class="py-1.5 font-bold text-emerald-600">{{ c.retention30dPct !== null ? c.retention30dPct + '%' : '—' }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </div>
        </div>
      }
    </div>
  `,
})
export class AdminDashboardOverviewComponent {
  readonly stats = input<AdminDashboardStats | null>(null);
  readonly loading = input(false);
  readonly error = input<string | null>(null);

  readonly rangeChanged = output<{ range: string; start?: string | null; end?: string | null }>();
  readonly refreshMetrics = output<boolean>();
  readonly navigateSection = output<AdminSectionId>();

  readonly selectedRange = signal<'today' | '7d' | '30d' | '90d' | 'custom'>('30d');
  readonly customStart = signal('');
  readonly customEnd = signal('');

  readonly rangeOptions: readonly { id: 'today' | '7d' | '30d' | '90d' | 'custom'; label: string }[] = [
    { id: 'today', label: 'Today' },
    { id: '7d', label: 'Last 7 days' },
    { id: '30d', label: 'Last 30 days' },
    { id: '90d', label: 'Last 90 days' },
    { id: 'custom', label: 'Custom range' },
  ];

  readonly recentDaily = computed(() => {
    const list = this.stats()?.growthAnalytics.dailyRegistrations ?? [];
    return list.slice(-10);
  });

  readonly maxDailyCount = computed(() => {
    const counts = this.recentDaily().map((d) => d.count);
    return Math.max(1, ...counts);
  });

  readonly maxMonthlyCount = computed(() => {
    const counts = (this.stats()?.growthAnalytics.monthlyRegistrations ?? []).map((m) => m.count);
    return Math.max(1, ...counts);
  });

  selectRange(range: 'today' | '7d' | '30d' | '90d' | 'custom'): void {
    this.selectedRange.set(range);
    if (range !== 'custom') {
      this.rangeChanged.emit({ range });
    }
  }

  applyCustomRange(): void {
    if (!this.customStart() || !this.customEnd()) return;
    this.rangeChanged.emit({
      range: 'custom',
      start: this.customStart(),
      end: this.customEnd(),
    });
  }

  formatTs(iso: string): string {
    return formatDateTime(iso);
  }
}
