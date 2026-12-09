import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AdminApiService } from '../admin-api.service';
import { actionTypeLabel, formatDateTime } from '../admin-helpers';
import type { AuditLogEntry } from '../admin.models';

@Component({
  selector: 'app-admin-audit-logs',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div class="flex flex-wrap items-center gap-3">
          <select
            aria-label="Filter by audit action type"
            [ngModel]="actionType()"
            (ngModelChange)="actionType.set($event); reload()"
            class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs font-bold text-[var(--text-strong)]"
          >
            <option value="all">All Action Types</option>
            <option value="admin_login">Admin Login</option>
            <option value="account_reviewed">Eligibility Review</option>
            <option value="account_disabled">Account Disabled</option>
            <option value="account_enabled">Account Enabled</option>
            <option value="marked_for_deletion">Marked for Deletion</option>
            <option value="deletion_cancelled">Deletion Cancelled</option>
            <option value="ownership_transferred">Ownership Transferred</option>
            <option value="account_deleted">Account Deleted</option>
            <option value="personal_data_anonymized">Data Anonymized</option>
            <option value="deletion_failed">Deletion Failed</option>
          </select>

          <input
            type="search"
            aria-label="Filter by target user UID"
            [ngModel]="targetUid()"
            (ngModelChange)="targetUid.set($event)"
            (keyup.enter)="reload()"
            placeholder="Filter by target UID..."
            class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 font-mono text-xs text-[var(--text-strong)]"
          />
          <button
            type="button"
            (click)="reload()"
            class="rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-bold text-[var(--accent-contrast)]"
          >
            Filter
          </button>
        </div>

        <span class="rounded-full bg-[var(--surface-subtle)] px-3 py-1 text-[11px] font-bold text-[var(--text-muted)]">
          Immutable Append-Only Log (Read-Only)
        </span>
      </div>

      @if (error()) {
        <div class="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-4 text-sm text-rose-800 dark:text-rose-200">
          {{ error() }}
        </div>
      }

      <div class="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        <div class="overflow-x-auto">
          <table class="w-full min-w-[900px] text-left text-xs">
            <thead class="border-b border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-muted)]">
              <tr>
                <th class="px-4 py-3 font-bold">Timestamp</th>
                <th class="px-3 py-3 font-bold">Action</th>
                <th class="px-3 py-3 font-bold">Status</th>
                <th class="px-3 py-3 font-bold">Admin Actor</th>
                <th class="px-3 py-3 font-bold">Target UID</th>
                <th class="px-4 py-3 font-bold">Reason &amp; Result</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[var(--border)]/70">
              @if (loading()) {
                @for (n of [1,2,3,4]; track n) {
                  <tr><td colspan="6" class="px-4 py-3"><div class="h-5 animate-pulse rounded bg-[var(--surface-subtle)]"></div></td></tr>
                }
              } @else if (logs().length === 0) {
                <tr>
                  <td colspan="6" class="px-6 py-10 text-center text-[var(--text-muted)]">
                    No audit log entries match the current filters.
                  </td>
                </tr>
              } @else {
                @for (log of logs(); track log.auditId) {
                  <tr>
                    <td class="px-4 py-3 whitespace-nowrap text-[var(--text-muted)]">{{ fmtDt(log.timestamp) }}</td>
                    <td class="px-3 py-3 font-bold text-[var(--text-strong)]">{{ actionLabel(log.actionType) }}</td>
                    <td class="px-3 py-3">
                      <span
                        [class]="log.status === 'failed'
                          ? 'rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-bold text-rose-700 dark:text-rose-300'
                          : 'rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300'"
                      >
                        {{ log.status }}
                      </span>
                    </td>
                    <td class="px-3 py-3">
                      <p class="font-semibold text-[var(--text-strong)]">{{ log.actorEmail || 'Admin' }}</p>
                      <p class="font-mono text-[10px] text-[var(--text-muted)]">{{ log.actorUid }}</p>
                    </td>
                    <td class="px-3 py-3 font-mono text-[11px] text-[var(--text-muted)]">{{ log.targetUid || '—' }}</td>
                    <td class="px-4 py-3">
                      <p class="font-semibold text-[var(--text-strong)]">{{ log.reason || '—' }}</p>
                      @if (log.result) {
                        <p class="mt-0.5 text-[11px] text-[var(--text-muted)]">{{ log.result }}</p>
                      }
                    </td>
                  </tr>
                }
              }
            </tbody>
          </table>
        </div>

        <div class="flex items-center justify-between border-t border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3 text-xs">
          <span class="text-[var(--text-muted)]">Showing {{ logs().length }} entry(s)</span>
          <div class="flex gap-2">
            <button
              type="button"
              (click)="prevPage()"
              [disabled]="pageHistory().length === 0 || loading()"
              class="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 font-bold disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              (click)="nextPage()"
              [disabled]="!nextCursor() || loading()"
              class="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 font-bold disabled:opacity-40"
            >
              Next Page
            </button>
          </div>
        </div>
      </div>
    </div>
  `,
})
export class AdminAuditLogsComponent implements OnInit {
  private readonly api = inject(AdminApiService);

  readonly actionType = signal('all');
  readonly targetUid = signal('');
  readonly logs = signal<AuditLogEntry[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  readonly currentCursor = signal<string | null>(null);
  readonly nextCursor = signal<string | null>(null);
  readonly pageHistory = signal<(string | null)[]>([]);

  ngOnInit(): void {
    void this.fetchPage(null);
  }

  reload(): void {
    this.pageHistory.set([]);
    this.currentCursor.set(null);
    void this.fetchPage(null);
  }

  nextPage(): void {
    const next = this.nextCursor();
    if (!next) return;
    this.pageHistory.update((h) => [...h, this.currentCursor()]);
    this.currentCursor.set(next);
    void this.fetchPage(next);
  }

  prevPage(): void {
    const hist = this.pageHistory();
    if (hist.length === 0) return;
    const prev = hist[hist.length - 1];
    this.pageHistory.set(hist.slice(0, -1));
    this.currentCursor.set(prev);
    void this.fetchPage(prev);
  }

  async fetchPage(cursor: string | null): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const res = await this.api.listAuditLogs({
        limit: 30,
        pageToken: cursor,
        actionType: this.actionType(),
        targetUid: this.targetUid().trim() || null,
      });
      this.logs.set(res.items);
      this.nextCursor.set(res.nextCursor);
    } catch (err: any) {
      this.error.set(err?.message || 'Failed to load audit logs.');
    } finally {
      this.loading.set(false);
    }
  }

  fmtDt = formatDateTime;
  actionLabel = actionTypeLabel;
}
