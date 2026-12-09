import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AdminApiService } from '../admin-api.service';
import {
  buildAdminUsersCsv,
  formatDaysAgo,
  formatShortDate,
  statusBadgeMeta,
} from '../admin-helpers';
import type { AdminUserRow } from '../admin.models';

@Component({
  selector: 'app-admin-users-table',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-4">
      <!-- Search & Filters Card -->
      <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div class="grid gap-3 md:grid-cols-12">
          <div class="md:col-span-4">
            <label for="user-search-input" class="block text-xs font-bold text-[var(--text-muted)]">
              Search Name, Email, or Firebase UID
            </label>
            <div class="mt-1 flex gap-2">
              <input
                id="user-search-input"
                type="search"
                [ngModel]="searchQuery()"
                (ngModelChange)="searchQuery.set($event)"
                (keyup.enter)="reloadFromFirstPage()"
                placeholder="Search name, email or exact UID..."
                class="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--text-strong)]"
              />
              <button
                type="button"
                (click)="reloadFromFirstPage()"
                class="rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-bold text-[var(--accent-contrast)]"
              >
                Search
              </button>
            </div>
          </div>

          @if (mode() === 'inactive') {
            <div class="md:col-span-3">
              <label for="inactive-threshold" class="block text-xs font-bold text-[var(--text-muted)]">
                Inactivity Threshold
              </label>
              <select
                id="inactive-threshold"
                [ngModel]="inactiveThresholdDays()"
                (ngModelChange)="onInactiveThresholdChange($event)"
                class="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--text-strong)]"
              >
                <option [ngValue]="90">90+ days inactive</option>
                <option [ngValue]="180">180+ days inactive</option>
                <option [ngValue]="365">365+ days inactive</option>
                <option [ngValue]="-1">Custom days...</option>
              </select>
            </div>

            @if (showCustomThreshold()) {
              <div class="md:col-span-2">
                <label for="custom-threshold-days" class="block text-xs font-bold text-[var(--text-muted)]">Custom Days</label>
                <input
                  id="custom-threshold-days"
                  type="number"
                  min="1"
                  max="3650"
                  [ngModel]="customThresholdDays()"
                  (ngModelChange)="customThresholdDays.set(+$event || 90)"
                  (change)="reloadFromFirstPage()"
                  class="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--text-strong)]"
                />
              </div>
            }

            <div class="md:col-span-3">
              <label for="inactive-filter-select" class="block text-xs font-bold text-[var(--text-muted)]">
                Review Filter
              </label>
              <select
                id="inactive-filter-select"
                [ngModel]="inactiveFilter()"
                (ngModelChange)="inactiveFilter.set($event); reloadFromFirstPage()"
                class="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--text-strong)]"
              >
                <option value="all">All inactive users</option>
                <option value="never_used">Never opened app</option>
                <option value="90d">No activity for 90d+</option>
                <option value="180d">No activity for 180d+</option>
                <option value="365d">No activity for 365d+</option>
                <option value="eligible">Eligible for deletion</option>
                <option value="financial_review">Requires financial review</option>
              </select>
            </div>
          } @else {
            <div class="md:col-span-2">
              <label for="status-filter" class="block text-xs font-bold text-[var(--text-muted)]">Activity Status</label>
              <select
                id="status-filter"
                [ngModel]="statusFilter()"
                (ngModelChange)="statusFilter.set($event); reloadFromFirstPage()"
                class="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--text-strong)]"
              >
                <option value="all">All statuses</option>
                <option value="active">Active (&le;30d)</option>
                <option value="recently_inactive">Recently Inactive (30–89d)</option>
                <option value="inactive_any">All Inactive (90d+)</option>
                <option value="long_term_inactive">Long-Term (180d+)</option>
                <option value="recently_created">Newly Registered</option>
                <option value="activity_unavailable">Activity Unavailable</option>
                <option value="pending_deletion">Pending Deletion</option>
                <option value="disabled">Disabled</option>
              </select>
            </div>

            <div class="md:col-span-2">
              <label for="account-type-filter" class="block text-xs font-bold text-[var(--text-muted)]">Account Type</label>
              <select
                id="account-type-filter"
                [ngModel]="accountTypeFilter()"
                (ngModelChange)="accountTypeFilter.set($event); reloadFromFirstPage()"
                class="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--text-strong)]"
              >
                <option value="all">All accounts</option>
                <option value="permanent">Permanent</option>
                <option value="guest">Guest / Anonymous</option>
              </select>
            </div>

            <div class="md:col-span-2">
              <label for="sort-select" class="block text-xs font-bold text-[var(--text-muted)]">Sort</label>
              <select
                id="sort-select"
                [ngModel]="sortValue()"
                (ngModelChange)="sortValue.set($event); reloadFromFirstPage()"
                class="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm text-[var(--text-strong)]"
              >
                <option value="createdAt:desc">Newest signups</option>
                <option value="createdAt:asc">Oldest signups</option>
                <option value="lastActiveAt:desc">Most recent app activity</option>
                <option value="lastActiveAt:asc">Oldest app activity</option>
              </select>
            </div>
          }

          <div class="flex items-end gap-2 md:col-span-2">
            <button
              type="button"
              (click)="exportPageCsv()"
              [disabled]="rows().length === 0"
              class="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs font-bold text-[var(--text-strong)] hover:border-[var(--accent)] disabled:opacity-40"
            >
              Export Page CSV
            </button>
          </div>
        </div>

        @if (mode() !== 'inactive') {
          <div class="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3 text-xs">
            <div class="flex flex-wrap items-center gap-3">
              <div class="flex items-center gap-2">
                <label for="usage-filter" class="font-bold text-[var(--text-muted)]">Splitwiser Activity:</label>
                <select
                  id="usage-filter"
                  [ngModel]="usageFilter()"
                  (ngModelChange)="usageFilter.set($event); reloadFromFirstPage()"
                  class="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs font-semibold text-[var(--text-strong)]"
                >
                  <option value="all">All Splitwiser sign-ups (/splitwiser/data/users)</option>
                  <option value="engaged">Has Groups / Friends / Expenses</option>
                  <option value="onboarded">Onboarded or Has Splitwiser Data</option>
                  <option value="zero_activity">0 Groups, 0 Friends, 0 Expenses</option>
                </select>
              </div>

              <span class="hidden text-[var(--border)] sm:inline">|</span>

              <span class="font-bold text-[var(--text-muted)]">Registered Between:</span>
              <input
                type="date"
                aria-label="Registered from date"
                [ngModel]="registeredFrom()"
                (ngModelChange)="registeredFrom.set($event)"
                class="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs text-[var(--text-strong)]"
              />
              <span class="text-[var(--text-muted)]">to</span>
              <input
                type="date"
                aria-label="Registered to date"
                [ngModel]="registeredTo()"
                (ngModelChange)="registeredTo.set($event)"
                class="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs text-[var(--text-strong)]"
              />
              <button
                type="button"
                (click)="reloadFromFirstPage()"
                class="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 font-bold text-[var(--text-strong)] hover:border-[var(--accent)]"
              >
                Apply Date Filter
              </button>
              @if (registeredFrom() || registeredTo() || searchQuery() || usageFilter() !== 'all') {
                <button
                  type="button"
                  (click)="clearFilters()"
                  class="font-semibold text-[var(--accent)] hover:underline"
                >
                  Reset filters
                </button>
              }
            </div>
            <span class="text-[11px] text-[var(--text-muted)]">
              Collection: <code>splitwiser/data/users</code>
            </span>
          </div>
        } @else {
          <p class="mt-3 border-t border-[var(--border)] pt-2.5 text-xs text-[var(--text-muted)]">
            Inactivity alone never triggers automatic deletion. Open a user profile to run Stage 1 dependency &amp; balance eligibility checks before any removal.
          </p>
        }
      </div>

      @if (error()) {
        <div class="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-4 text-sm text-rose-800 dark:text-rose-200">
          {{ error() }}
        </div>
      }

      <!-- Server-Paginated Responsive User Table -->
      <div class="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        <div class="overflow-x-auto">
          <table class="w-full min-w-[1060px] text-left text-xs">
            <thead class="border-b border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-muted)]">
              <tr>
                <th class="px-4 py-3 font-bold">User</th>
                <th class="px-3 py-3 font-bold">UID</th>
                <th class="px-3 py-3 font-bold">Type / Provider</th>
                <th class="px-3 py-3 font-bold">Registered</th>
                <th class="px-3 py-3 font-bold">Last Sign-In</th>
                <th class="px-3 py-3 font-bold">Last App Activity</th>
                <th class="px-3 py-3 font-bold">Status</th>
                <th class="px-3 py-3 font-bold">Groups</th>
                <th class="px-3 py-3 font-bold">Expenses</th>
                <th class="px-4 py-3 text-right font-bold">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[var(--border)]/70">
              @if (loading()) {
                @for (sk of [1,2,3,4,5,6]; track sk) {
                  <tr>
                    <td colspan="10" class="px-4 py-3.5">
                      <div class="h-6 animate-pulse rounded bg-[var(--surface-subtle)]"></div>
                    </td>
                  </tr>
                }
              } @else if (rows().length === 0) {
                <tr>
                  <td colspan="10" class="px-6 py-12 text-center">
                    <p class="text-sm font-bold text-[var(--text-strong)]">No matching users found on this page</p>
                    <p class="mt-1 text-xs text-[var(--text-muted)]">Try broadening your search, activity status, or date filters.</p>
                  </td>
                </tr>
              } @else {
                @for (u of rows(); track u.uid) {
                  <tr
                    class="cursor-pointer transition hover:bg-[var(--surface-subtle)]/80"
                    (click)="inspectUser.emit(u.uid)"
                  >
                    <td class="px-4 py-3">
                      <div class="flex items-center gap-2.5">
                        @if (u.photoUrl) {
                          <img
                            [src]="u.photoUrl"
                            [alt]="u.name"
                            class="h-8 w-8 rounded-full border border-[var(--border)] object-cover"
                          />
                        } @else {
                          <div class="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent-soft)] text-xs font-extrabold text-[var(--accent)]">
                            {{ (u.name || 'U').slice(0, 1).toUpperCase() }}
                          </div>
                        }
                        <div class="min-w-0">
                          <div class="flex items-center gap-1.5">
                            <span class="truncate font-bold text-[var(--text-strong)]">{{ u.name }}</span>
                            @if (u.isAdmin) {
                              <span class="rounded bg-purple-500/15 px-1.5 py-0.5 text-[10px] font-bold text-purple-700 dark:text-purple-300">
                                ADMIN
                              </span>
                            }
                          </div>
                          <p class="truncate text-[11px] text-[var(--text-muted)]">{{ u.email || 'No email' }}</p>
                        </div>
                      </div>
                    </td>

                    <td class="px-3 py-3 font-mono text-[11px] text-[var(--text-muted)]" [title]="u.uid">
                      {{ u.uid.slice(0, 10) }}&hellip;
                    </td>

                    <td class="px-3 py-3">
                      <span class="font-semibold capitalize text-[var(--text-strong)]">{{ u.accountType }}</span>
                      <p class="text-[11px] text-[var(--text-muted)]">{{ u.primaryProvider }}</p>
                    </td>

                    <td class="px-3 py-3 text-[var(--text-strong)]">{{ formatDate(u.registrationDate) }}</td>

                    <td class="px-3 py-3">
                      @if (u.lastSignInAt) {
                        <span class="text-[var(--text-strong)]">{{ formatDate(u.lastSignInAt) }}</span>
                      } @else {
                        <span class="text-[var(--text-muted)]">Never signed in</span>
                      }
                    </td>

                    <td class="px-3 py-3">
                      @if (u.lastAppActivityAt) {
                        <span class="font-semibold text-[var(--text-strong)]">{{ formatDate(u.lastAppActivityAt) }}</span>
                        <p class="text-[11px] text-[var(--text-muted)]">{{ formatAgo(u.daysSinceAppActivity) }}</p>
                      } @else {
                        <span class="text-[var(--text-muted)]">{{ u.activityLabel || 'Activity data unavailable' }}</span>
                      }
                    </td>

                    <td class="px-3 py-3">
                      @let meta = statusMeta(u.accountStatus);
                      <span [class]="'inline-block rounded-full border px-2 py-0.5 text-[11px] font-bold ' + meta.toneClass">
                        {{ meta.label }}
                      </span>
                      @if (u.blockedReason) {
                        <p class="mt-0.5 text-[10px] text-amber-700 dark:text-amber-300">{{ u.blockedReason }}</p>
                      }
                    </td>

                    <td class="px-3 py-3 font-semibold text-[var(--text-strong)]">
                      {{ u.groupsCount }}
                      @if (u.groupsOwnedCount > 0) {
                        <span class="text-[11px] font-normal text-[var(--text-muted)]">({{ u.groupsOwnedCount }} owned)</span>
                      }
                      @if ((u.friendsCount || 0) > 0) {
                        <p class="text-[11px] font-normal text-[var(--text-muted)]">{{ u.friendsCount }} friend(s)</p>
                      }
                    </td>

                    <td class="px-3 py-3 font-semibold text-[var(--text-strong)]">{{ u.expenseCount }}</td>

                    <td class="px-4 py-3 text-right" (click)="$event.stopPropagation()">
                      <button
                        type="button"
                        (click)="inspectUser.emit(u.uid)"
                        class="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 font-bold text-[var(--text-strong)] hover:border-[var(--accent)]"
                      >
                        Review
                      </button>
                    </td>
                  </tr>
                }
              }
            </tbody>
          </table>
        </div>

        <!-- Server-Side Cursor Pagination Footer -->
        <div class="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3 text-xs">
          <span class="text-[var(--text-muted)]">
            Page {{ pageHistory().length + 1 }} &bull; Showing {{ rows().length }} record(s) (server-side paginated)
          </span>
          <div class="flex items-center gap-2">
            <button
              type="button"
              (click)="prevPage()"
              [disabled]="pageHistory().length === 0 || loading()"
              class="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 font-bold text-[var(--text-strong)] disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              (click)="nextPage()"
              [disabled]="!nextPageToken() || loading()"
              class="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 font-bold text-[var(--text-strong)] disabled:opacity-40"
            >
              Next Page
            </button>
          </div>
        </div>
      </div>
    </div>
  `,
})
export class AdminUsersTableComponent {
  private readonly api = inject(AdminApiService);

  readonly mode = input<'all' | 'active' | 'inactive' | 'guests'>('all');
  readonly inspectUser = output<string>();

  readonly rows = signal<AdminUserRow[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  readonly searchQuery = signal('');
  readonly statusFilter = signal('all');
  readonly accountTypeFilter = signal('all');
  readonly usageFilter = signal<'all' | 'engaged' | 'onboarded' | 'zero_activity'>('all');
  readonly sortValue = signal<'createdAt:desc' | 'createdAt:asc' | 'lastActiveAt:desc' | 'lastActiveAt:asc'>('createdAt:desc');
  readonly registeredFrom = signal('');
  readonly registeredTo = signal('');

  readonly inactiveThresholdDays = signal(90);
  readonly customThresholdDays = signal(120);
  readonly showCustomThreshold = signal(false);
  readonly inactiveFilter = signal('all');

  readonly currentToken = signal<string | null>(null);
  readonly nextPageToken = signal<string | null>(null);
  readonly pageHistory = signal<(string | null)[]>([]);

  constructor() {
    effect(() => {
      const m = this.mode();
      this.pageHistory.set([]);
      this.currentToken.set(null);
      if (m === 'active') {
        this.statusFilter.set('active');
        this.accountTypeFilter.set('all');
      } else if (m === 'guests') {
        this.statusFilter.set('all');
        this.accountTypeFilter.set('guest');
      } else {
        this.statusFilter.set('all');
        this.accountTypeFilter.set('all');
      }
      void this.fetchPage(null);
    });
  }

  onInactiveThresholdChange(val: number): void {
    const num = Number(val);
    if (num === -1) {
      this.showCustomThreshold.set(true);
    } else {
      this.showCustomThreshold.set(false);
      this.inactiveThresholdDays.set(num);
      this.reloadFromFirstPage();
    }
  }

  reloadFromFirstPage(): void {
    this.pageHistory.set([]);
    this.currentToken.set(null);
    void this.fetchPage(null);
  }

  clearFilters(): void {
    this.searchQuery.set('');
    this.usageFilter.set('all');
    this.registeredFrom.set('');
    this.registeredTo.set('');
    this.reloadFromFirstPage();
  }

  nextPage(): void {
    const next = this.nextPageToken();
    if (!next) return;
    this.pageHistory.update((h) => [...h, this.currentToken()]);
    this.currentToken.set(next);
    void this.fetchPage(next);
  }

  prevPage(): void {
    const hist = this.pageHistory();
    if (hist.length === 0) return;
    const prev = hist[hist.length - 1];
    this.pageHistory.set(hist.slice(0, -1));
    this.currentToken.set(prev);
    void this.fetchPage(prev);
  }

  async fetchPage(pageToken: string | null): Promise<void> {
    this.loading.set(true);
    this.error.set(null);

    try {
      if (this.mode() === 'inactive') {
        const thresholdDays = this.showCustomThreshold()
          ? this.customThresholdDays()
          : this.inactiveThresholdDays();
        const res = await this.api.listInactiveUsers({
          thresholdDays,
          filter: this.inactiveFilter(),
          limit: 25,
          pageToken,
        });
        this.rows.set(res.items);
        this.nextPageToken.set(res.nextPageToken);
      } else {
        const [sortBy, sortDir] = this.sortValue().split(':') as [
          'createdAt' | 'lastActiveAt',
          'asc' | 'desc',
        ];
        const res = await this.api.listUsers({
          limit: 25,
          pageToken,
          search: this.searchQuery(),
          status: this.statusFilter(),
          accountType: this.accountTypeFilter(),
          usageFilter: this.usageFilter(),
          registeredFrom: this.registeredFrom() || null,
          registeredTo: this.registeredTo() || null,
          sortBy,
          sortDir,
        });
        this.rows.set(res.items);
        this.nextPageToken.set(res.nextPageToken);
      }
    } catch (err: any) {
      this.error.set(err?.message || 'Failed to load paginated users.');
      this.rows.set([]);
    } finally {
      this.loading.set(false);
    }
  }

  exportPageCsv(): void {
    const csv = buildAdminUsersCsv(this.rows());
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `splitwiser-users-${this.mode()}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  formatDate = formatShortDate;
  formatAgo = formatDaysAgo;
  statusMeta = statusBadgeMeta;
}
